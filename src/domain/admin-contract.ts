export type {
  PlatformCredentialReference,
  PlatformCredentialSummary,
  PlatformCredentialDetail,
  PlatformCredentialInput,
  PlatformCredentialChange,
} from './platform-credential-contract.js'
import type { CommunityErrorCode } from './admin-error-contract.js'
import type { DownloadSourcePreset, DownloadSourceSelection, DownloadSourceValues } from './download-source.js'
/** Single management wire contract for the server and browser. Types only. */
import type { CommunityCreateAccountInput } from './community-account.js'
import type { CommunityGroupRecord } from './community-group.js'
export type { McpRemovalImpact as CommunityMcpRemovalImpact } from './mcp-removal.js'
export type { CommunityNativeFeatureGroup, CommunityNativeFeatureInput } from './native-feature-contract.js'

export type {
  CommunityExpertGroup,
  CommunityExpertImpact,
  CommunityExpertInput,
  CommunityExpertLibrary,
  CommunityExpertMarket,
} from './expert-admin-contract.js'

export type InstanceState = 'stopped' | 'starting' | 'ready' | 'draining'

export type CommunityInstanceResourceLimits = import('./instance-resources.js').InstanceResourceLimits
export type CommunityInstanceResourceMember = import('./instance-resources.js').InstanceResourceMember
export type CommunityInstanceResourceSettings = import('./instance-resources.js').InstanceResourceSettingsView
export type CommunityInstanceResourceTarget = import('./instance-resources.js').InstanceResourceTarget
export type CommunityInstanceResourceApplication = import('./instance-resources.js').InstanceResourceApplication
export type CommunityInstanceResourceAction =
  | { readonly action: 'save-defaults'; readonly idleSeconds?: number; readonly revision: number; readonly limits: CommunityInstanceResourceLimits }
  | {
      readonly action: 'save-member'
      readonly resident?: boolean
      readonly revision: number
      readonly username: string
      readonly spaceId: string
      readonly override: CommunityInstanceResourceLimits | null
    }
  | { readonly action: 'apply'; readonly revision: number; readonly confirmed: boolean; readonly targets: readonly CommunityInstanceResourceTarget[] }

export type PlatformVoicePrecision = 'int8' | 'fp32'
export interface PlatformVoiceSettingsView {
  readonly revision: number
  readonly enabled: boolean
  readonly precision: PlatformVoicePrecision
  readonly activePrecision: PlatformVoicePrecision | null
  readonly status: 'off' | 'preparing' | 'ready' | 'failed'
  readonly progress?: { readonly received: number; readonly total: number }
  readonly failure?: import('./platform-voice.js').PlatformVoiceFailureCode
}
export type PlatformVoiceSettingsChange = {
  readonly revision: number
  readonly enabled: boolean
  readonly precision: PlatformVoicePrecision
}

export interface PlatformSearchSettingsView {
  readonly revision: number
  readonly enabled: boolean
  readonly credentialId?: string
  readonly hasKey: boolean
}

export type PlatformSearchSettingsChange =
  | { readonly action: 'save'; readonly revision: number; readonly enabled: boolean; readonly apiKey?: string; readonly credentialId?: string }
  | { readonly action: 'clear'; readonly revision: number }

export interface CommunitySessionInfo {
  readonly username: string
  readonly admin: boolean
}
/** Accounts may read only their own display identity and current administrator role. */
export interface CommunitySelfIdentity {
  readonly menuAvailable?: true
  readonly menuItems?: readonly import('./community-interface.js').CommunityAccountMenuItem[]
  readonly admin: boolean
  readonly username: string
}

export interface CommunityManagementSession extends CommunitySessionInfo {
  readonly navigation?: readonly import('./community-interface.js').CommunityAdminPage[]
  readonly modelState: 'unconfigured' | 'configured'
}

export interface CommunityAccountView extends CommunitySessionInfo {
  readonly hasLocalPassword: boolean
  readonly groupId: string
  readonly spaceId: string
  readonly email: string
  readonly disabled: boolean
  readonly lastEnvironmentReset?: import('./environment-reset-history.js').EnvironmentResetRequest
  readonly instance: { readonly state: InstanceState; readonly resourcePending?: boolean }
}

export interface CommunityAccountsPageData {
  readonly total: number
  readonly page: number
  readonly pageCount: number
  readonly items: readonly CommunityAccountView[]
}

export type CommunityCreateAccountRequest = CommunityCreateAccountInput

export type CommunityUsageQuery = import('./usage-record.js').UsageQuery
export type CommunityUsageRecords = import('./usage-record.js').UsageRecordsView
export interface CommunityUsageSettings {
  readonly retentionDays: number
}

export type { CommunitySystemStatusView } from './system-status-contract.js'

export type * from './admin-error-contract.js'

export type CommunityAccountActionRequest =
  | { readonly action: 'reset-password'; readonly password: string }
  | { readonly action: 'set-email'; readonly email: string; readonly groupId?: string }
  | { readonly action: 'set-disabled'; readonly disabled: boolean }
  | { readonly action: 'set-admin'; readonly admin: boolean; readonly groupId?: string }
  | { readonly action: 'delete' }

export type CommunityAccountActionResult =
  | { readonly kind: 'updated'; readonly account: CommunityAccountView }
  | { readonly kind: 'deleted'; readonly username: string; readonly userSpace: 'preserved' }

/** Declared input kinds of one shared model. `text+image` is the DSH `['text', 'image']` declaration. */
export type CommunityModelInput = 'text' | 'text+image'
/** Upstream protocols one shared supplier may use. Each value is also the DSH provider `api` value. */
export type CommunityProviderProtocol = 'anthropic-messages' | 'openai-completions' | 'openai-responses'
export interface CommunityProviderInput {
  readonly id?: string
  readonly name: string
  readonly baseUrl: string
  readonly apiFormat: CommunityProviderProtocol
  readonly apiKey?: string
  readonly credentialId?: string
  readonly enabled: boolean
  /** An omitted input keeps older management clients compatible; the server reuses the stored row's declaration, or the known model default for a new row. */
  readonly models: readonly {
    readonly id?: string
    readonly name: string
    readonly enabled: boolean
    readonly input?: CommunityModelInput
    readonly reasoning?: boolean
  }[]
}
export interface CommunityProviderView extends Omit<CommunityProviderInput, 'id' | 'apiKey' | 'models'> {
  readonly id: string
  readonly apiKey: { readonly configured: boolean; readonly last4: string }
  readonly models: readonly {
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly input: CommunityModelInput
    readonly reasoning?: boolean
  }[]
}
export interface CommunityModelSettings {
  readonly revision: number
  readonly providers: readonly CommunityProviderView[]
  readonly defaultModelId: string | null
}
export type CommunityModelAction = { readonly revision: number; readonly defaultModelId?: string | null } & (
  | { readonly action: 'save-provider'; readonly provider: CommunityProviderInput }
  | { readonly action: 'delete-provider'; readonly providerId: string }
  | { readonly action: 'set-default'; readonly defaultModelId: string | null }
)
export interface CommunityRestartResult {
  readonly entry: string
}
export type CommunityStartupStage = 'preparing' | 'starting' | 'connecting'
export type CommunityStartupView = { readonly state: CommunityStartupStage | 'ready' } | { readonly state: 'failed'; readonly code: CommunityErrorCode }

export type CommunityEnvironmentBackup = import('./community-environment.js').EnvironmentBackup
export type CommunityEnvironmentResetResult = import('./community-environment.js').EnvironmentResetResult
export type CommunityEnvironmentResetRequest = import('./community-environment.js').EnvironmentResetConfirmation
export type CommunityEnvironmentResetFailure = import('./community-environment.js').EnvironmentResetFailure
export type CommunitySelfEnvironmentResetResult = import('./community-environment.js').SelfEnvironmentResetResult
export type CommunitySelfEnvironmentResetFailure = import('./community-environment.js').SelfEnvironmentResetFailure

export type {
  CommunitySystemUpdateAction,
  CommunitySystemUpdateCheck,
  CommunitySystemUpdateCheckResult,
  CommunitySystemUpdateCleanup,
  CommunitySystemUpdateEvent,
  CommunitySystemUpdateOperation,
  CommunitySystemUpdatePhase,
  CommunitySystemUpdateSpace,
  CommunitySystemUpdateStatus,
  CommunitySystemUpdateSubmission,
} from './system-update-contract.js'

export type CommunityGroupView = CommunityGroupRecord & { readonly pluginCount?: number; readonly skillCount?: number }
export type CommunityGroupAction =
  | { readonly action: 'create'; readonly name: string }
  | { readonly action: 'rename'; readonly id: string; readonly name: string }
  | { readonly action: 'delete'; readonly id: string }
  | { readonly action: 'set-default'; readonly id: string; readonly confirmed: true }

export type * from './plugin-admin-contract.js'

export type * from './skill-admin-contract.js'

export type * from './mcp-admin-contract.js'

export type {
  CommunityContributionCounts,
  CommunityContributionGroupView,
  CommunityContributionInspection,
  CommunityContributionPluginView,
  CommunityContributionReview,
  CommunityContributionsView,
  CommunityLibraryMaintainerInput,
  CommunityPluginContributionInfo,
  ContributionPluginDraft,
} from './contribution-contract.js'

export type { CommunityRuntimeDependencyAction, CommunityRuntimeDependencyInput, CommunityRuntimeDependencyView } from './runtime-dependency-contract.js'

export type {
  CommunitySuiteCatalogEntryView,
  CommunitySuiteCatalogSourceView,
  CommunitySuiteCatalogView,
  CommunitySuiteInstallEntry,
  CommunitySuiteInstallInput,
  CommunitySuiteInstallPlanEntry,
  CommunitySuiteInstallPreview,
  CommunitySuiteInstallView,
  CommunitySuiteUninstallInput,
  CommunitySuiteUninstallPreview,
  CommunitySuiteUpdatePreview,
} from './suite-contract.js'

export interface CommunitySkillRuntimeDependenciesInput {
  readonly action: 'runtime-dependencies'
  readonly name: string
  readonly names: readonly string[]
  readonly revision: string
}

export interface CommunityDownloadSourcesView extends DownloadSourceSelection {
  readonly sources: DownloadSourceValues
  readonly presets: Readonly<Record<DownloadSourcePreset, DownloadSourceValues>>
}

export type CommunityModelUsage = import('./usage-record.js').UsageModelView
export type CommunityModelUsageQuery = import('./usage-record.js').UsageModelQuery

export type CommunityReportedUsage = import('./usage-record.js').UsageReportedView
export type CommunityReportedUsageQuery = import('./usage-record.js').UsageReportedQuery

export type { SignedInAccountStatus, SignedInAccountView } from './account-switching-contract.js'

/** Initialization suggestions never expose the deployer's key to a browser. */
export interface InitialModelView {
  readonly settings: CommunityModelSettings
  readonly defaultsStatus: 'absent' | 'invalid' | 'ready'
  readonly defaults: {
    readonly name?: string
    readonly baseUrl?: string
    readonly apiFormat?: CommunityProviderProtocol
    readonly model?: string
    readonly apiKey: { readonly configured: boolean }
  }
}
export interface InitialModelInput {
  readonly revision: number
  readonly name: string
  readonly baseUrl: string
  readonly apiFormat: CommunityProviderProtocol
  readonly model: string
  readonly apiKey: string
}

export interface CommunityMemberInstanceRequest {
  readonly action: 'start' | 'restart'
  readonly spaceId: string
  readonly confirmed: boolean
}
export interface CommunityMemberInstanceResult {
  readonly completed: true
}

export type CommunityInstalledServices = ReturnType<typeof import('./installed-services.js').installedServiceView> & { readonly revision: string }
export type CommunityInstalledServiceChange = import('./installed-services.js').InstalledServiceChange
