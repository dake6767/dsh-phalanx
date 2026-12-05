import type { PlatformCredentialChange, PlatformCredentialReference } from '../domain/admin-contract.js'
import { BusinessRuleError } from '../domain/business-error.js'
import { CommunityAuthenticationError, type CommunityAccountActor } from '../domain/community-account.js'
import { platformCredentialRules, credentialMetadata, credentialReferenceError, credentialValue, invalidCredential } from '../domain/platform-credential.js'
import type { CommunityAccountReaderPort } from '../ports/community-accounts.js'
import type { PlatformCredentialStore } from '../ports/platform-credentials.js'

export class PlatformCredentials {
  constructor(
    private readonly accounts: Pick<CommunityAccountReaderPort, 'get'>,
    private readonly store: PlatformCredentialStore,
    private readonly rules = platformCredentialRules,
    private readonly afterRotate?: (id: string, references: readonly PlatformCredentialReference[]) => Promise<void>,
  ) {}

  private async authorize(actor: CommunityAccountActor) {
    const current = await this.accounts.get(actor.username)
    if (!current || current.disabled || current.spaceId !== actor.spaceId || current.sessionEpoch !== actor.sessionEpoch)
      throw new CommunityAuthenticationError('Sign in is required', 'sign-in-required')
    if (!current.admin) throw new BusinessRuleError('forbidden', 'Administrator access is required', 'admin-required')
  }

  async list(actor: CommunityAccountActor) {
    await this.authorize(actor)
    return this.store.list()
  }

  async get(actor: CommunityAccountActor, id: string) {
    await this.authorize(actor)
    return this.store.get(id)
  }

  async create(actor: CommunityAccountActor, input: unknown) {
    await this.authorize(actor)
    const row = fields(input)
    return this.store.create({ ...credentialMetadata(row.name, row.notes === undefined ? '' : row.notes), secret: credentialValue(row.secret) })
  }

  async change(actor: CommunityAccountActor, id: string, input: unknown) {
    await this.authorize(actor)
    const row = fields(input)
    const revision = row.revision
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw invalidCredential()
    let change: PlatformCredentialChange
    switch (row.action) {
      case 'edit':
        change = { action: 'edit', revision, ...credentialMetadata(row.name, row.notes) }
        break
      case 'rotate':
        change = { action: 'rotate', revision, secret: credentialValue(row.secret) }
        break
      case 'delete':
        change = { action: 'delete', revision }
        break
      default:
        throw invalidCredential()
    }
    const result = await this.store.change(id, change, current => {
      if (revision !== current.revision)
        throw new BusinessRuleError('conflict', 'Platform credential changed. Reload before saving.', 'platform-configuration-conflict')
      if (change.action === 'delete' && current.references.length) throw credentialReferenceError(current.references)
      if (change.action === 'rotate') this.rules.check(change.secret, current.references)
    })
    if (change.action === 'rotate') await this.afterRotate?.(id, result.references)
    return result
  }
}

function fields(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidCredential()
  return input as Record<string, unknown>
}
