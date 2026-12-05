import type { PlatformCredentialReference } from '../domain/admin-contract.js'
import { randomBytes } from 'node:crypto'
import { lockCredentialBinding, replaceCredentialReference, resolvePlatformCredential } from './postgres-platform-credentials.js'
import { platformCredentialRules, sharedModelReference } from '../domain/platform-credential.js'
import { BusinessRuleError } from '../domain/business-error.js'
import type { PlatformSecretEnvelope } from '../domain/platform-secret.js'
import { normalizeSharedModelState, type SharedModelState, type SharedProvider } from '../domain/shared-models.js'
import type { SharedModelProjectionPort, SharedModelStorePort } from '../ports/shared-models.js'
import { PlatformDatabase } from './platform-database.js'
import { PlatformStoreLifecycle } from './platform-store-lifecycle.js'
import { protectedTable } from './platform-secret-codec.js'

interface ProviderRow extends Record<string, unknown> {
  id: string
  configuration: Omit<SharedProvider, 'id' | 'apiKey'>
  credential_secret: PlatformSecretEnvelope | null
  api_key: PlatformSecretEnvelope
}
const providerSecrets = protectedTable('shared_model_providers')

/** PostgreSQL owns protected model settings; the initialized plaintext view stays in this process. */
export class PostgresSharedModelStore implements SharedModelStorePort {
  private state: SharedModelState | undefined
  private refreshRequired = false
  private recovery: Promise<void> | undefined
  private publicationPending = false
  private readonly lifecycle = new PlatformStoreLifecycle('Shared model storage')
  constructor(
    private readonly database: PlatformDatabase,
    private readonly projection: SharedModelProjectionPort,
    private readonly rules = platformCredentialRules,
  ) {}
  initialize(): Promise<void> {
    return this.lifecycle.initialize(() => this.load())
  }
  close(): Promise<void> {
    return this.lifecycle.close(() => {
      this.state = undefined
    })
  }
  read(): SharedModelState {
    this.lifecycle.assertOpen()
    if (this.refreshRequired) {
      this.recovery ??= this.lifecycle
        .write(() => this.load())
        .catch(() => {})
        .finally(() => {
          this.recovery = undefined
        })
      throw Error('Shared model credentials are being refreshed')
    }
    if (!this.state) throw Error('Shared model storage is not ready')
    return this.state
  }
  newId(): string {
    return randomBytes(16).toString('hex')
  }
  save(state: SharedModelState): Promise<void> {
    const next = structuredClone(state)
    return this.lifecycle.write(() => this.persist(next))
  }
  /** Republish committed bytes without creating a new provider or revision. */
  retry(revision: number): Promise<void> {
    return this.lifecycle.write(async () => {
      this.state = await this.loadCommitted()
      if (this.read().revision !== revision) throw new BusinessRuleError('conflict', 'Model settings changed. Reload before saving.', 'model-revision-conflict')
      this.publishCommitted()
    })
  }
  async credentialsRotated(references: readonly PlatformCredentialReference[]): Promise<void> {
    if (!references.some(ref => ref.ownerKind === 'shared-model')) return
    await this.lifecycle.write(async () => {
      this.refreshRequired = true
      await this.load()
    })
  }
  private async load(): Promise<void> {
    this.state = await this.loadCommitted()
    this.refreshRequired = false
    this.publishCommitted()
  }
  private async loadCommitted(): Promise<SharedModelState> {
    return this.database.transaction(async sql => {
      const [settings] = await sql.query<{ revision: string; default_model_id: string | null }>(
        'SELECT revision,default_model_id FROM dsh_phalanx.shared_model_settings WHERE id=1 FOR UPDATE',
      )
      const providers =
        await sql.query<ProviderRow>(`SELECT p.id,p.configuration,p.api_key,c.secret AS credential_secret FROM dsh_phalanx.shared_model_providers p
         LEFT JOIN dsh_phalanx.platform_credentials c ON c.id=p.configuration->>'credentialId' ORDER BY p.position,p.id`)
      return normalizeSharedModelState({
        revision: Number(settings!.revision),
        defaultModelId: settings!.default_model_id,
        providers: providers.map(row => ({
          ...row.configuration,
          id: row.id,
          apiKey: row.configuration.credentialId
            ? resolvePlatformCredential(this.database.cipher(), row.configuration.credentialId, row.credential_secret!)
            : providerSecrets.decrypt(this.database.cipher(), row.id, 'api_key', row.api_key),
        })),
      })
    })
  }
  /** Attach the per-space projection owner after construction; publication fans out through it. */
  attachMembers(members: { publish(state: SharedModelState): void }): void {
    this.members = members
  }
  private members?: { publish(state: SharedModelState): void }
  private publishCommitted(): void {
    const state = this.read()
    this.publicationPending = true
    try {
      const prepared = this.projection.prepare(state)
      try {
        prepared.publish()
        this.members?.publish(state)
      } finally {
        prepared.discard()
      }
      this.publicationPending = false
    } catch {
      throw this.pendingPublication(state.revision)
    }
  }
  private pendingPublication(revision: number): BusinessRuleError {
    return new BusinessRuleError(
      'conflict',
      'Model settings are committed, but runtime publication is pending. Correct the model directory and retry.',
      'model-projection-pending',
      { revision },
    )
  }
  private async persist(next: SharedModelState): Promise<void> {
    this.read()
    if (this.publicationPending) {
      this.state = await this.loadCommitted()
      this.publishCommitted()
    }
    const prepared = this.projection.prepare(next)
    let committed = next
    try {
      await this.database.transaction(async sql => {
        const resolved = new Map<string, string>()
        for (const provider of [...next.providers].sort((a, b) => (a.credentialId ?? '').localeCompare(b.credentialId ?? ''))) {
          if (provider.credentialId) {
            const key = await lockCredentialBinding(sql, this.database.cipher(), provider.credentialId, sharedModelReference(provider.id), this.rules)
            resolved.set(provider.id, key)
          }
        }
        committed = { ...next, providers: next.providers.map(provider => ({ ...provider, apiKey: resolved.get(provider.id) ?? provider.apiKey })) }
        const [settings] = await sql.query<{ revision: string }>('SELECT revision FROM dsh_phalanx.shared_model_settings WHERE id=1 FOR UPDATE')
        const revision = Number(settings!.revision)
        if (next.revision !== revision + 1)
          throw new BusinessRuleError('conflict', 'Model settings changed. Reload before saving.', 'model-revision-conflict', {
            expectedRevision: revision,
            receivedRevision: next.revision - 1,
          })
        const old = await sql.query<{ id: string; api_key: PlatformSecretEnvelope }>('DELETE FROM dsh_phalanx.shared_model_providers RETURNING id,api_key')
        const oldKeys = new Map(old.map(row => [row.id, row.api_key]))
        await sql.query("DELETE FROM dsh_phalanx.platform_credential_references WHERE owner_kind='shared-model'")
        for (const [position, provider] of next.providers.entries()) {
          const { id, apiKey, ...configuration } = provider
          const previous = this.read().providers.find(row => row.id === id)
          const envelope = provider.credentialId
            ? null
            : previous && !previous.credentialId && previous.apiKey === apiKey && oldKeys.get(id)
              ? oldKeys.get(id)
              : providerSecrets.encrypt(this.database.cipher(), id, 'api_key', apiKey)
          if (provider.credentialId) await replaceCredentialReference(sql, sharedModelReference(id), provider.credentialId)
          await sql.query('INSERT INTO dsh_phalanx.shared_model_providers(id,position,configuration,api_key) VALUES($1,$2,$3,$4)', [
            id,
            position,
            JSON.stringify(configuration),
            JSON.stringify(envelope),
          ])
        }
        await sql.query('UPDATE dsh_phalanx.shared_model_settings SET revision=$1,default_model_id=$2 WHERE id=1', [next.revision, next.defaultModelId])
      })
    } catch (error) {
      prepared.discard()
      throw error
    }
    this.state = committed
    this.publicationPending = true
    try {
      prepared.publish()
      this.members?.publish(committed)
      this.publicationPending = false
    } catch {
      throw this.pendingPublication(next.revision)
    } finally {
      prepared.discard()
    }
  }
}
