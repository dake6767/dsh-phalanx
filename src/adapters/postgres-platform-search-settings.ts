import { lockCredentialBinding, replaceCredentialReference, resolvePlatformCredential } from './postgres-platform-credentials.js'
import { platformCredentialRules, searchCredentialReference } from '../domain/platform-credential.js'
import { BusinessRuleError } from '../domain/business-error.js'
import type { PlatformSecretEnvelope } from '../domain/platform-secret.js'
import type { PlatformSearchSettingsChange, PlatformSearchSettingsView } from '../domain/admin-contract.js'
import type { PlatformSearchSettingsStore } from '../ports/platform-search-settings.js'
import type { PlatformDatabase } from './platform-database.js'
import { protectedTable } from './platform-secret-codec.js'

interface Row extends Record<string, unknown> {
  revision: string
  credential_id: string | null
  enabled: boolean
  api_key: PlatformSecretEnvelope | null
}

const secrets = protectedTable('platform_search_settings')
const view = (row: Row): PlatformSearchSettingsView => ({
  revision: Number(row.revision),
  enabled: row.enabled,
  hasKey: row.api_key !== null || row.credential_id !== null,
  ...(row.credential_id ? { credentialId: row.credential_id } : {}),
})

export class PostgresPlatformSearchSettings implements PlatformSearchSettingsStore {
  constructor(
    private readonly database: PlatformDatabase,
    private readonly credentialRules = platformCredentialRules,
  ) {}

  async view(): Promise<PlatformSearchSettingsView> {
    const [row] = await this.database.query<Row>('SELECT revision,enabled,api_key,credential_id FROM dsh_phalanx.platform_search_settings WHERE id=1')
    return view(row!)
  }

  async credential(): Promise<string | undefined> {
    const [row] = await this.database.query<
      Pick<Row, 'credential_id' | 'api_key'> & { secret: PlatformSecretEnvelope | null }
    >(`SELECT s.api_key,s.credential_id,c.secret
      FROM dsh_phalanx.platform_search_settings s LEFT JOIN dsh_phalanx.platform_credentials c ON c.id=s.credential_id WHERE s.id=1 AND s.enabled`)
    if (row?.credential_id && row.secret) return resolvePlatformCredential(this.database.cipher(), row.credential_id, row.secret)
    return row?.api_key ? secrets.decrypt(this.database.cipher(), '1', 'api_key', row.api_key) : undefined
  }

  async save(change: PlatformSearchSettingsChange): Promise<PlatformSearchSettingsView> {
    return await this.database.transaction(async sql => {
      if (change.action === 'save' && change.credentialId)
        await lockCredentialBinding(sql, this.database.cipher(), change.credentialId, searchCredentialReference, this.credentialRules)
      const [row] = await sql.query<Row>('SELECT revision,enabled,api_key,credential_id FROM dsh_phalanx.platform_search_settings WHERE id=1 FOR UPDATE')
      if (!row || Number(row.revision) !== change.revision)
        throw new BusinessRuleError('conflict', 'Platform search settings changed. Reload before saving.', 'platform-configuration-conflict')
      const enabled = change.action === 'save' && change.enabled
      const apiKey =
        change.action === 'clear' || change.credentialId
          ? null
          : change.apiKey === undefined
            ? row.api_key
            : secrets.encrypt(this.database.cipher(), '1', 'api_key', change.apiKey)
      const id = change.action === 'clear' || change.apiKey !== undefined ? null : (change.credentialId ?? row.credential_id)
      if (id !== row.credential_id) await replaceCredentialReference(sql, searchCredentialReference, id)
      if (enabled && apiKey === null && id === null)
        throw new BusinessRuleError('invalid', 'A DeepSeek Search API key is required.', 'platform-search-key-required')
      const [saved] = await sql.query<Row>(
        'UPDATE dsh_phalanx.platform_search_settings SET enabled=$1,api_key=$2,credential_id=$3,revision=revision+1 WHERE id=1 RETURNING revision,enabled,api_key,credential_id',
        [enabled, apiKey === null ? null : JSON.stringify(apiKey), id],
      )
      return view(saved!)
    })
  }
}
