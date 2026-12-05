import type { PlatformCredentialReference } from '../domain/admin-contract.js'
import type { PlatformDatabase } from '../adapters/platform-database.js'
import { PostgresPlatformCredentials } from '../adapters/postgres-platform-credentials.js'
import { PostgresPlatformSearchSettings } from '../adapters/postgres-platform-search-settings.js'
import { platformCredentialRules } from '../domain/platform-credential.js'
import type { CommunityAccountReaderPort } from '../ports/community-accounts.js'
import { PlatformCredentials } from '../use-cases/platform-credentials.js'

export function createPlatformCredentialServices(
  database: PlatformDatabase,
  accounts: Pick<CommunityAccountReaderPort, 'get'>,
  models: { credentialsRotated(references: readonly PlatformCredentialReference[]): Promise<void> },
  mcp: import('../ports/mcp-shared-runtime.js').McpCredentialRetirement,
  rules = platformCredentialRules,
) {
  return {
    credentials: new PlatformCredentials(accounts, new PostgresPlatformCredentials(database, mcp), rules, (_id, refs) => models.credentialsRotated(refs)),
    platformSearch: new PostgresPlatformSearchSettings(database, rules),
  }
}
