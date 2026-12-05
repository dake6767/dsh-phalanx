import type { CatalogExecutionServiceSlot, CatalogPluginServiceSlot } from './suite-service-slots.js'
import type { CatalogResourceBinding } from './suite-resource-bindings.js'
import type { RuntimeDependencyDefinition } from './runtime-dependency.js'
import { BusinessRuleError } from './business-error.js'
import { runtimeDependencyInput } from './runtime-dependency.js'
import { imageUpstreamReady, upstreamInput } from './plugin-upstream.js'

/** Preparation commands are keyed by deployment architecture; a missing key means unavailable. */
export type SuiteCatalogArchitecture = 'amd64' | 'arm64'
export type SuiteCatalogItemKind = 'runtime-dependency' | 'skill' | 'skill-pack' | 'execution' | 'plugin'

export interface SuiteCatalogRepositoryPin {
  readonly repository: string
  readonly commit: string
  readonly href: string
}

/** One installable unit. Every kind implements the same plan/prepare/commit/rollback/uninstall operations. */
export interface SuiteCatalogRuntimeDependencyItem {
  readonly kind: 'runtime-dependency'
  readonly type?: 'python-library' | 'resource'
  readonly sourceRepositories?: readonly SuiteCatalogRepositoryPin[]
  readonly packages?: readonly string[]
  readonly name: string
  readonly prepareCommands: Readonly<Partial<Record<SuiteCatalogArchitecture, string>>>
  readonly pathDirectories: readonly string[]
  readonly checkCommand?: string
  readonly resourceChecks?: Readonly<Partial<Record<SuiteCatalogArchitecture, string>>>
  readonly resourceFiles?: readonly { readonly path: string; readonly executable?: true }[]
  readonly commands: readonly string[]
}
export interface SuiteCatalogSkillSource {
  readonly type: 'git'
  readonly url: string
  readonly commit: string
  readonly path: string
}
export interface SuiteCatalogSkillItem {
  readonly kind: 'skill'
  readonly source: SuiteCatalogSkillSource
  readonly names: readonly string[]
  /** Suite runtime-dependency item that puts these skills' commands on the member PATH; omitted when only delegated execution provides them. */
  readonly runtimeDependency?: string
  /** Shared catalog dependency ids (from the suite's `dependencies`) these skills also need on PATH. */
  readonly catalogDependencies?: readonly string[]
}
export interface SuiteCatalogSkillPackItem {
  readonly kind: 'skill-pack'
  readonly name: string
  readonly description: string
  readonly note: string
  readonly skills: readonly string[]
}
/** Delegated execution template: names and purposes only; administrators supply variable values. */
export interface SuiteCatalogExecutionItem {
  readonly kind: 'execution'
  /** Suite skill that owns the configuration. */
  readonly skill: string
  readonly runtimeDependency: string
  readonly delegated: readonly {
    readonly command: string
    readonly source?: string
    readonly memberPath?: string
    readonly blockedOptions?: readonly string[]
    readonly shortOptionsWithValue?: readonly string[]
    readonly blocked: readonly string[]
  }[]
  readonly variables: readonly { readonly name: string; readonly optional?: boolean; readonly purpose: Readonly<Record<'en' | 'zh-CN', string>> }[]
  readonly serviceSlots?: readonly CatalogExecutionServiceSlot[]
}
export interface SuiteCatalogPluginArchive {
  /** Exact GitHub Release asset. The plugin item's integrity pins the archive bytes. */
  readonly url: string
}
export interface SuiteCatalogPluginItem {
  readonly kind: 'plugin'
  readonly packageName: string
  readonly version: string
  readonly integrity: string
  readonly archive?: SuiteCatalogPluginArchive
  readonly replaces?: import('./plugin-library.js').PluginArchiveIdentity
  readonly installDefaults?: import('./native-install-defaults.js').NativeInstallDefaults
  readonly serviceSlots?: readonly CatalogPluginServiceSlot[]
  readonly resourceBindings?: readonly CatalogResourceBinding[]
  readonly runtimeDependencies: readonly string[]
  readonly catalogDependencies: readonly string[]
  readonly access: import('./admin-contract.js').CommunityPluginAccessInput
}
export type SuiteCatalogItem =
  SuiteCatalogPluginItem | SuiteCatalogRuntimeDependencyItem | SuiteCatalogSkillItem | SuiteCatalogSkillPackItem | SuiteCatalogExecutionItem

/** Why a signed catalog entry cannot be installed on this platform or deployment. */
export type SuiteCatalogEntryUnavailable =
  'needs-platform-upgrade' | 'unknown-adapter' | 'invalid-adapter-params' | 'content-hash-mismatch' | 'content-tampered' | 'invalid-entry'
interface SuiteCatalogEntryCommon {
  /** Immutable content identity of an online entry. */
  readonly contentHash?: string
  /** Signed entries this platform refuses keep their card but cannot be installed. */
  readonly unavailableReason?: SuiteCatalogEntryUnavailable
  /** Diagnostic from the catalog checks; display-only. */
  readonly unavailableDetail?: string
}
export interface SuiteCatalogDependencyEntry extends SuiteCatalogEntryCommon {
  readonly category: 'dependency'
  readonly locked?: true
  readonly id: string
  readonly version: string
  readonly title: Readonly<Record<'en' | 'zh-CN', string>>
  readonly description: Readonly<Record<'en' | 'zh-CN', string>>
  readonly source: Readonly<Record<'en' | 'zh-CN', string>>
  readonly items: readonly SuiteCatalogItem[]
}
export interface SuiteCatalogSuiteEntry extends SuiteCatalogEntryCommon {
  readonly category: 'suite' | 'plugin'
  readonly id: string
  readonly version: string
  readonly title: Readonly<Record<'en' | 'zh-CN', string>>
  readonly description: Readonly<Record<'en' | 'zh-CN', string>>
  readonly source: Readonly<Record<'en' | 'zh-CN', string>>
  readonly identity: Readonly<Record<'en' | 'zh-CN', string>>
  readonly dependencies: readonly string[]
  /** Runtime service addresses the administrator can audit for egress requirements. */
  readonly serviceAddresses?: readonly string[]
  readonly items: readonly SuiteCatalogItem[]
}
export type SuiteCatalogEntry = SuiteCatalogDependencyEntry | SuiteCatalogSuiteEntry

/** A manual entry an install takes over in place. */
export interface SuiteReplacedEntry {
  readonly kind: 'runtime-dependency' | 'skill' | 'plugin'
  readonly name: string
  readonly revision?: string
}
export type SuiteCredentialValue = string | { readonly credentialId: string }
export type SuiteCredentials = Readonly<Record<string, SuiteCredentialValue>>
/** A stored variable can be explicitly cleared. Blank strings still preserve its saved value. */
export type SuiteCredentialUpdates = Readonly<Record<string, SuiteCredentialValue | null>>
export type SuiteCredentialBatch = readonly { owner: string; credentials: SuiteCredentialUpdates }[]
export interface SuiteInstallRequest {
  readonly id: string
  readonly requestId: string
  readonly preview?: { readonly version: string; readonly contentHash?: string }
  readonly groups?: readonly string[]
  readonly publish?: boolean
  /** Delegated execution variable values; held in memory for the task only, never in the install record. */
  readonly credentials?: SuiteCredentials
  /** Image credentials stay in the task until the installation transaction commits. */
  readonly imageSettings?: readonly SuiteInstallImageSettings[]
  /** Service values stay in the task until the installation transaction commits. */
  readonly serviceSettings?: readonly SuiteInstallServiceSettings[]
  /** The manual entries the confirmed preview listed for replacement; the install is refused if the plan differs. */
  readonly replace?: readonly SuiteReplacedEntry[]
}

export interface SuiteInstallImageSettings {
  readonly name: string
  readonly baseUrl: string
  readonly model: string
  readonly credential: string
  readonly credentialId?: string
}

export interface SuiteInstallServiceSettings {
  readonly slot: string
  readonly backend: string
  readonly values: SuiteCredentials
}

function suiteInstallServiceSettings(value: unknown): readonly SuiteInstallServiceSettings[] {
  if (!Array.isArray(value) || value.length > 64) throw invalidRequest()
  const names = new Set<string>()
  return value.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['slot', 'backend', 'values'].includes(key)))
      throw invalidRequest()
    const { slot, backend, values } = row as SuiteInstallServiceSettings
    if (
      [slot, backend].some(id => typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(id)) ||
      !values ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.keys(values).length > 64
    )
      throw invalidRequest()
    const entries = Object.entries(values)
    if (
      entries.some(
        ([name, field]) =>
          !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(name) || (typeof field === 'string' ? field.length > 65536 : !validCredentialReference(field)),
      )
    )
      throw invalidRequest()
    const identity = JSON.stringify([slot, backend])
    if (names.has(identity)) throw invalidRequest()
    names.add(identity)
    return { slot, backend, values: Object.fromEntries(entries.filter(([, field]) => typeof field !== 'string' || field.trim() !== '')) }
  })
}

function suiteInstallImageSettings(value: unknown): readonly SuiteInstallImageSettings[] {
  if (!Array.isArray(value) || value.length > 32) throw invalidRequest()
  const names = new Set<string>()
  return value.map(row => {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).some(key => !['name', 'baseUrl', 'model', 'credential', 'credentialId'].includes(key))
    )
      throw invalidRequest()
    const { name, baseUrl, model, credential = '', credentialId } = row as SuiteInstallImageSettings
    if (typeof credential !== 'string' || credential.length > 65536 || typeof baseUrl !== 'string' || baseUrl.length > 4096) throw invalidRequest()
    const settings = { name, baseUrl, model, credential, ...(credentialId === undefined ? {} : { credentialId }) }
    const input = { ...settings, headers: [] }
    upstreamInput(input)
    if (!imageUpstreamReady(input) || names.has(name)) throw invalidRequest()
    names.add(name)
    return settings
  })
}

export const invalidRequest = () => new BusinessRuleError('invalid', 'Invalid suite catalog request.', 'suite-catalog-invalid')

function validCredentialReference(input: unknown): input is { credentialId: string } {
  return (
    !!input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Object.keys(input).length === 1 &&
    'credentialId' in input &&
    typeof input.credentialId === 'string' &&
    !!input.credentialId.trim()
  )
}

/** Blank values are skipped so a wizard may leave credentials for later. */
export function suiteCredentialsInput(value: unknown): SuiteCredentials
export function suiteCredentialsInput(value: unknown, allowClear: true): SuiteCredentialUpdates
export function suiteCredentialsInput(value: unknown, allowClear = false): SuiteCredentialUpdates {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 64) throw invalidRequest()
  const entries: [string, SuiteCredentialValue | null][] = []
  for (const [name, secret] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/u.test(name)) throw invalidRequest()
    if (secret === null && allowClear) entries.push([name, null])
    else if (typeof secret === 'string') {
      if (secret.length > 65536 || secret.includes('\0')) throw invalidRequest()
      if (secret.trim()) entries.push([name, secret])
    } else if (validCredentialReference(secret)) {
      entries.push([name, { credentialId: secret.credentialId }])
    } else throw invalidRequest()
  }
  return Object.fromEntries(entries)
}

export interface SuiteUninstallRequest {
  readonly expertRevision?: string
  /** Shared catalog dependencies to remove with the suite; only unreferenced ones are accepted. */
  readonly removeDependencies?: readonly string[]
}

export function suiteUninstallInput(value: unknown): SuiteUninstallRequest {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['removeDependencies', 'expertRevision'].includes(key)))
    throw invalidRequest()
  const expertRevision = (value as { expertRevision?: unknown }).expertRevision
  if (expertRevision !== undefined && (typeof expertRevision !== 'string' || !expertRevision || expertRevision.length > 128)) throw invalidRequest()
  const remove = (value as { removeDependencies?: unknown }).removeDependencies
  if (remove !== undefined && (!Array.isArray(remove) || remove.length > 64 || remove.some(id => typeof id !== 'string'))) throw invalidRequest()
  return {
    ...(expertRevision !== undefined ? { expertRevision } : {}),
    ...(remove === undefined ? {} : { removeDependencies: [...new Set(remove as string[])] }),
  }
}

export function suitePreviewIdentity(value: unknown): NonNullable<SuiteInstallRequest['preview']> {
  const preview = value as SuiteInstallRequest['preview']
  if (
    !preview ||
    typeof preview !== 'object' ||
    Array.isArray(preview) ||
    Object.keys(preview).some(key => key !== 'version' && key !== 'contentHash') ||
    typeof preview.version !== 'string' ||
    (preview.contentHash !== undefined && (typeof preview.contentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(preview.contentHash)))
  )
    throw invalidRequest()
  return preview
}

export function suiteInstallInput(value: unknown): SuiteInstallRequest {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).some(
      key => !['id', 'requestId', 'preview', 'groups', 'publish', 'credentials', 'imageSettings', 'serviceSettings', 'replace'].includes(key),
    ) ||
    typeof (value as { id?: unknown }).id !== 'string' ||
    typeof (value as { requestId?: unknown }).requestId !== 'string' ||
    !/^[A-Za-z0-9_-]{16,128}$/u.test((value as { requestId: string }).requestId)
  )
    throw invalidRequest()
  const request = value as {
    id: string
    requestId: string
    preview?: unknown
    groups?: unknown
    publish?: unknown
    credentials?: unknown
    imageSettings?: unknown
    serviceSettings?: unknown
    replace?: unknown
  }
  if (
    request.replace !== undefined &&
    (!Array.isArray(request.replace) ||
      request.replace.length > 256 ||
      request.replace.some(
        row =>
          !row ||
          typeof row !== 'object' ||
          Array.isArray(row) ||
          Object.keys(row).some(key => key !== 'kind' && key !== 'name' && key !== 'revision') ||
          (row.kind !== 'runtime-dependency' && row.kind !== 'skill' && row.kind !== 'plugin') ||
          typeof row.name !== 'string' ||
          (row.revision !== undefined && typeof row.revision !== 'string'),
      ))
  )
    throw invalidRequest()
  if (
    (request.groups !== undefined &&
      (!Array.isArray(request.groups) || request.groups.length > 64 || request.groups.some(group => typeof group !== 'string'))) ||
    (request.publish !== undefined && typeof request.publish !== 'boolean')
  )
    throw invalidRequest()
  const preview = request.preview === undefined ? undefined : suitePreviewIdentity(request.preview)
  const credentials = request.credentials === undefined ? undefined : suiteCredentialsInput(request.credentials)
  const imageSettings = request.imageSettings === undefined ? [] : suiteInstallImageSettings(request.imageSettings)
  const serviceSettings = request.serviceSettings === undefined ? [] : suiteInstallServiceSettings(request.serviceSettings)
  if ((imageSettings.length || serviceSettings.length) && !preview) throw invalidRequest()
  return {
    id: request.id,
    requestId: request.requestId,
    ...(preview ? { preview } : {}),
    ...(request.groups !== undefined ? { groups: request.groups as readonly string[] } : {}),
    ...(request.publish !== undefined ? { publish: request.publish } : {}),
    ...(credentials && Object.keys(credentials).length ? { credentials } : {}),
    ...(imageSettings.length ? { imageSettings } : {}),
    ...(serviceSettings.length ? { serviceSettings } : {}),
    ...(Array.isArray(request.replace) && request.replace.length
      ? {
          replace: (request.replace as readonly SuiteReplacedEntry[]).map(row => ({
            kind: row.kind,
            name: row.name,
            ...(row.revision !== undefined ? { revision: row.revision } : {}),
          })),
        }
      : {}),
  }
}

/** Resolves the per-architecture definition of a runtime dependency item. */
export function suiteRuntimeDependencyDefinition(
  item: SuiteCatalogRuntimeDependencyItem,
  architecture: SuiteCatalogArchitecture,
): RuntimeDependencyDefinition | undefined {
  const prepareCommand = item.prepareCommands[architecture]
  if (!prepareCommand) return undefined
  const checkCommand = item.resourceChecks?.[architecture] ?? item.checkCommand
  if (item.type === 'python-library') return runtimeDependencyInput({ name: item.name, type: item.type, packages: item.packages ?? [] })
  return {
    name: item.name,
    ...(item.type === 'resource' ? { type: item.type } : {}),
    prepareCommand,
    pathDirectories: [...item.pathDirectories],
    ...(checkCommand ? { checkCommand } : {}),
  }
}

/** Typed refusal for a signed entry this platform will not install; the view already shows the reason. */
export function suiteCatalogRefusal(reason: SuiteCatalogEntryUnavailable): BusinessRuleError {
  if (reason === 'needs-platform-upgrade')
    return new BusinessRuleError('invalid', 'This catalog entry requires a newer platform version.', 'suite-platform-upgrade-required')
  if (reason === 'content-tampered')
    return new BusinessRuleError('conflict', 'The catalog content for this version changed after it was installed.', 'suite-catalog-content-tampered')
  if (reason === 'unknown-adapter')
    return new BusinessRuleError('invalid', 'This catalog entry needs a platform adapter that is not available.', 'suite-adapter-unavailable')
  if (reason === 'invalid-entry')
    return new BusinessRuleError('invalid', 'The catalog entry failed the platform download checks.', 'suite-catalog-entry-rejected')
  if (reason === 'invalid-adapter-params')
    return new BusinessRuleError('invalid', 'The catalog entry has invalid adapter parameters.', 'suite-adapter-params-invalid')
  return new BusinessRuleError('invalid', 'The catalog entry content does not match its declared hash.', 'suite-catalog-integrity-failed')
}

/** Friendly name from the current online view, with an id fallback while the catalog is unreachable. */
export function suiteOriginName(origin: string, locale: 'en' | 'zh-CN' = 'en', entries: readonly Pick<SuiteCatalogSuiteEntry, 'id' | 'title'>[] = []): string {
  const entry = entries.find(row => `suite:${row.id}` === origin)
  return entry ? entry.title[locale] : origin.replace(/^suite:/u, '')
}
