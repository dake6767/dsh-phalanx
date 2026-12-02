import type { CommunityAccountRecord, CommunityProvisionAccountInput } from '../domain/community-account.js'
import type { WithinAccountTransaction } from '../adapters/postgres-community-accounts.js'
import type { PlatformSql } from '../adapters/platform-database.js'
import type { TrustedSuiteCatalogKey } from '../domain/suite-catalog-signature.js'
import type { PublicEntryBinding } from '../inbound/stable-public-entry.js'
import type { Clock } from '../ports/clock.js'
import type { CommunityRuntimePort } from '../ports/community-runtime.js'
import type { CommunitySystemUpdatePort } from '../ports/community-system-update.js'
import type { ExecutionDeadlinePort } from '../ports/execution-control.js'
import type { MemberNativePluginManagerPort } from '../ports/member-native-plugins.js'
import type { PluginArchiveInspectorPort, PluginPreparerPort } from '../ports/plugin-library.js'
import type { UsageDecisionPort } from '../ports/usage-records.js'

import type { CommunityEnvironmentPort } from '../ports/community-environment.js'

export interface CommunityAccountContext {
  /** Await caller-owned writes on the supplied SQL handle before committing the new account. */
  provisionMember(input: CommunityProvisionAccountInput, withinTransaction?: WithinAccountTransaction): Promise<CommunityAccountRecord>
  verifyMemberPassword(username: string, password: string): Promise<CommunityAccountRecord | undefined>
  resetMemberPassword(username: string, password: string): Promise<CommunityAccountRecord>
  onAccountCreated(listener: (account: import('../domain/community-account.js').CommunityAccountRecord) => void | Promise<void>): () => void
  issueSession(
    request: import('node:http').IncomingMessage,
    response: import('node:http').ServerResponse,
    verified: import('../domain/community-account.js').CommunityAccountActor,
  ): Promise<void>
}

export interface CommunityCompositionContext extends CommunityAccountContext {
  /** Aborted as soon as the graph begins shutting down, including during activation. */
  readonly signal: AbortSignal
  readonly database: PlatformSql & {
    transaction<T>(operation: (sql: PlatformSql) => Promise<T>, onCommitted?: (value: T) => void): Promise<T>
  }
  readonly secrets: import('../adapters/platform-secret-codec.js').PlatformSecretCipher
  readonly origin: string
  readonly getAccount: import('../ports/community-accounts.js').CommunityAccountReaderPort['get']
  readonly manageAccount: import('../use-cases/community-account-administration.js').CommunityAccountAdministration['execute']
  readonly listGroups: import('../ports/community-accounts.js').CommunityAccountStorePort['listGroups']
  readonly catalog: {
    readonly models: import('../use-cases/shared-model-administration.js').SharedModelAdministration['list']
    readonly plugins: import('../use-cases/plugin-library.js').PluginLibrary['list']
    readonly upstreams: import('../use-cases/plugin-upstream-administration.js').PluginUpstreamAdministration['list']
    readonly mcp: import('../use-cases/mcp-services.js').McpServices['list']
    readonly skills: import('../use-cases/skill-library.js').SkillLibrary['list']
    readonly execution: import('../use-cases/execution-administration.js').ExecutionAdministration['view']
    readonly webTools: readonly string[]
  }
  registerInterface(contribution: import('../domain/community-interface.js').CommunityInterfaceRegistration): void
  registerRoute(route: import('../inbound/community-extension-routes.js').CommunityExtensionRoute): void
  registerLifecycle(hook: import('./community-extensions.js').CommunityExtensionLifecycle): void
}
export interface CommunityApplicationOptions {
  readonly schemas?: readonly import('../adapters/platform-schema-registry.js').PlatformSchema[]
  readonly compose?: (context: CommunityCompositionContext) => void | Promise<void>
  /** Build-time catalog additions with official DSH entry bindings. */
  readonly nativeFeatures?: readonly import('../dsh/native-features.js').DshNativeFeatureRegistration[]
  readonly publicEntry?: PublicEntryBinding
  readonly mcpPresets?: readonly import('../domain/mcp-catalog.js').McpPreset[]
  /** Test-only online catalog override: production startup reads the configured address and official keys. */
  readonly suiteCatalog?: { readonly address: string; readonly trustedKeys: readonly TrustedSuiteCatalogKey[] }
  readonly mcpTransport?: import('../ports/plugin-upstreams.js').PluginUpstreamTransportPort
  readonly clock?: Clock
  readonly executionDeadlines?: ExecutionDeadlinePort
  readonly pluginManager?: MemberNativePluginManagerPort | ((native: MemberNativePluginManagerPort) => MemberNativePluginManagerPort)
  readonly pluginArchiveInspector?: PluginArchiveInspectorPort
  readonly pluginPreparer?: PluginPreparerPort
  /** Test seams: a fake GitHub and a host-local packer running the same packing script. */
  readonly githubPluginSource?: import('../ports/plugin-source.js').GithubPluginSourcePort
  readonly pluginSourcePacker?: import('../ports/plugin-source.js').PluginSourcePackerPort
  readonly runtime?: CommunityRuntimePort
  readonly environment?: CommunityEnvironmentPort
  readonly systemUpdate?: CommunitySystemUpdatePort
  readonly usageDecision?: UsageDecisionPort
  /** Test seam: the DeepSeek retrieval destination; production always uses the public host. */
  readonly testOnlyWebToolsUpstreamBaseUrl?: string
}
