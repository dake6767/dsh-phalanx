/** Management wire types owned by this domain; exported through admin-contract. */
export interface CommunityMcpRun {
  readonly location: 'shared' | 'member'
  readonly command: string
  readonly args: readonly string[]
  readonly env: readonly CommunityMcpTemplate[]
  /** Legacy persisted input, consumed by migration. */
  readonly prepareCommand?: string
  readonly runtimeDependencies?: readonly string[]
}
export interface CommunityMcpDisplay {
  readonly name?: string
  readonly description?: string
  /** Frozen on catalog import or an explicit service update. */
  readonly defaults?: {
    readonly name: Readonly<Record<'en' | 'zh-CN', string>>
    readonly description: Readonly<Record<'en' | 'zh-CN', string>>
  }
}
export interface CommunityMcpService {
  readonly display?: CommunityMcpDisplay
  readonly run?: CommunityMcpRun | null
  readonly name: string
  readonly description: string
  readonly url: string
}
export interface CommunityMcpGroup {
  readonly groupId: string
  readonly services: readonly (CommunityMcpSettings & { readonly granted: boolean })[]
}

export type CommunityMcpAction =
  | { readonly action: 'prepare'; readonly name: string }
  | { readonly action: 'save'; readonly service: CommunityMcpInput; readonly create?: boolean; readonly originalName?: string }
  | { readonly action: 'remove'; readonly name: string; readonly revision?: string }
  | { readonly action: 'publish'; readonly name: string; readonly published: boolean; readonly revision: string }

export interface CommunityMcpTemplate {
  readonly name: string
  readonly value: string
}
export interface CommunityMcpTool {
  readonly name: string
  readonly description?: string
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly isNew?: boolean
}
export interface CommunityMcpCatalogSource {
  readonly id: string
  readonly version: string
  readonly contentHash?: string
  readonly credentialOptional?: true
  readonly status: 'preparing' | 'testing' | 'ready' | 'failed'
}
export interface CommunityMcpCatalogEntry {
  readonly id: string
  readonly contentHash?: string
  readonly version: string
  readonly title: Readonly<Record<'en' | 'zh-CN', string>>
  readonly description: Readonly<Record<'en' | 'zh-CN', string>>
  readonly location: 'remote' | 'shared' | 'member'
  readonly credentialLabel?: Readonly<Record<'en' | 'zh-CN', string>>
  readonly credentialOptional?: true
  readonly documentation: string
  readonly imported: number
}
export interface CommunityMcpCatalogView {
  readonly entries: readonly CommunityMcpCatalogEntry[]
  readonly source: import('./admin-contract.js').CommunitySuiteCatalogSourceView
  readonly galleryTags?: import('./suite-catalog-tags.js').CatalogGalleryTags
}
export interface CommunityMcpCatalogInput {
  readonly credentialId?: string
  readonly version?: string
  readonly contentHash?: string
  readonly display?: Pick<CommunityMcpDisplay, 'name' | 'description'>
  readonly presetId: string
  readonly name: string
  readonly credential: string
  readonly requestId: string
}
export interface CommunityMcpCatalogUpdateInput {
  readonly credentialId?: string
  readonly contentHash?: string
  readonly name: string
  readonly version: string
  readonly requestId: string
  readonly credential?: string
}
export interface CommunityMcpCatalogUpdatePreview {
  readonly contentHash?: string
  readonly currentVersion: string
  readonly version: string
  readonly credentialRequired: boolean
  readonly credentialOptional?: true
  readonly credentialWillBeDropped?: true
  readonly changes: readonly { readonly field: string; readonly before: string; readonly after: string }[]
}
export interface CommunityMcpSecretStatus {
  readonly credentialId?: string
  readonly configured: boolean
  readonly last4: string
}
export interface CommunityMcpSettings extends Omit<CommunityMcpService, 'run'> {
  readonly run: (Omit<CommunityMcpRun, 'env'> & { readonly env: readonly (CommunityMcpSecretStatus & { readonly name: string })[] }) | null
  /** Protected free-text fields are blank in the view and replaced only by new input. */
  readonly protectedFields: Readonly<Record<string, CommunityMcpSecretStatus>>
  readonly generation: number
  readonly credential: CommunityMcpSecretStatus
  readonly credentials: Readonly<Record<string, CommunityMcpSecretStatus>>
  readonly availableCatalogVersion?: string
  readonly catalogTargetUnavailable?: true
  readonly catalogUpdate?: { readonly version: string; readonly status: 'preparing' | 'testing' | 'failed' | 'applied' }

  readonly catalog?: CommunityMcpCatalogSource
  readonly catalogCredentialSlot?: true
  readonly preparation?: {
    readonly isolated?: boolean
    readonly stage: 'preparing' | 'ready' | 'failed'
    readonly updatedAt: number
    readonly log: string
  }
  readonly published: boolean
  readonly required: boolean
  readonly credentialConfigured: boolean
  readonly credentialNames: readonly string[]
  readonly headers: readonly (CommunityMcpSecretStatus & { readonly name: string })[]
  readonly query: readonly (CommunityMcpSecretStatus & { readonly name: string })[]
  readonly disabledTools: readonly string[]
  readonly tools: readonly CommunityMcpTool[]
  readonly testStatus: 'untested' | 'passed' | 'failed'
}
export interface CommunityMcpInput extends CommunityMcpService {
  readonly credentialId?: string
  readonly display?: Pick<CommunityMcpDisplay, 'name' | 'description'>
  readonly clearCredential?: boolean
  readonly credentialIds?: Readonly<Record<string, string>>
  readonly removeCredentials?: readonly string[]
  /** Retain a protected argument from this service's current generation, independently of its new position. */
  readonly retainedArguments?: readonly { readonly index: number; readonly sourceIndex: number; readonly generation: number }[]
  readonly credentials?: Readonly<Record<string, string>>
  readonly required?: boolean
  readonly credential?: string
  readonly headers?: readonly CommunityMcpTemplate[]
  readonly query?: readonly CommunityMcpTemplate[]
  readonly disabledTools?: readonly string[]
}

export interface CommunityMarketMcp {
  readonly display?: CommunityMcpDisplay
  readonly name: string
  readonly description: string
  readonly granted: boolean
  readonly enabled: boolean
  readonly required: boolean
  readonly tools: readonly Pick<CommunityMcpTool, 'name' | 'description'>[]
}
export interface CommunityMarketMcpAction {
  readonly name: string
  readonly action: 'enable' | 'disable'
}

export interface CommunityMcpPublicationImpact {
  readonly name: string
  readonly published: boolean
  readonly selectedMembers: number
  readonly hasPlatformCredential: boolean
  readonly revision: string
}
