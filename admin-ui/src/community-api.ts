import type { SuiteCredentialUpdates } from '../../src/domain/suite-catalog'
import type { SignedInAccountView, CommunitySystemStatusView } from '../../src/domain/admin-contract'
import type {
  CommunityInstanceResourceAction,
  CommunityInstanceResourceApplication,
  CommunityInstanceResourceMember,
  CommunityInstanceResourceSettings,
} from '../../src/domain/admin-contract'
import type {
  CommunityUsageQuery,
  CommunityUsageRecords,
  CommunityUsageSettings,
  CommunityModelUsage,
  CommunityModelUsageQuery,
  CommunityReportedUsage,
  CommunityReportedUsageQuery,
} from '../../src/domain/admin-contract'
import type { CommunityDownloadSourcesView } from '../../src/domain/admin-contract'
import type { DownloadSourceSelection } from '../../src/domain/download-source'
import type { CommunityRuntimeDependencyAction, CommunityRuntimeDependencyView } from '../../src/domain/admin-contract'
import type { CommunityMcpAction, CommunityMcpSettings, CommunityMcpGroup } from '../../src/domain/admin-contract'
import type { CommunityExecutionInput, CommunityExecutionView } from '../../src/domain/admin-contract'
import type { CommunityPluginAccessInput, CommunityPluginAccessView } from '../../src/domain/admin-contract'
import type { CommunityPluginUpstreamAction, CommunityPluginUpstreamView, CommunityPluginUpstreamTestResult } from '../../src/domain/admin-contract'
import type { CommunityPluginPublishAction, CommunityPluginPublishResult } from '../../src/domain/admin-contract'
import type { CommunityManagedGroupView, CommunityPluginGrantAction } from '../../src/domain/admin-contract'
import type { CommunityPluginView, CommunityPluginImpact, CommunityPluginChangeAction, CommunityPluginChangeResult } from '../../src/domain/admin-contract'
import type { CommunityGroupView, CommunityGroupAction } from '../../src/domain/admin-contract'
import type {
  CommunitySystemUpdateAction,
  CommunitySystemUpdateCheckResult,
  CommunitySystemUpdateStatus,
  CommunitySystemUpdateSubmission,
} from '../../src/domain/admin-contract'
import type {
  CommunityAccountActionRequest,
  CommunityAccountActionResult,
  CommunityAccountView,
  CommunityAccountsPageData,
  CommunityCreateAccountRequest,
  CommunityManagementSession,
  CommunityApiErrorBody,
  CommunityErrorParams,
} from '../../src/domain/admin-contract'
import type { CommunityEnvironmentResetResult, CommunityEnvironmentResetFailure } from '../../src/domain/admin-contract'
import type { CommunityModelAction, CommunityModelSettings } from '../../src/domain/admin-contract'
import type {
  PlatformSearchSettingsChange,
  PlatformSearchSettingsView,
  PlatformVoiceSettingsChange,
  PlatformVoiceSettingsView,
} from '../../src/domain/admin-contract'

export class CommunityApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly params?: CommunityErrorParams,
    readonly failures?: CommunityApiErrorBody['failures'],
  ) {
    super(message)
  }
}

export async function request<T>(path: string, init?: RequestInit, recovery = false): Promise<T> {
  const response = await fetch(path, { ...init, credentials: 'same-origin' })
  if (response.status === 401) {
    ;(window.location.pathname === '/market' ? (window.top ?? window) : window).location.assign('/login')
    throw new Error('Sign in is required')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({ error: 'Request failed' }))) as CommunityApiErrorBody | CommunityEnvironmentResetFailure
    if (recovery && response.status === 503 && 'phase' in body) return body as T
    throw new CommunityApiRequestError(body.error, response.status, body.code, body.params, body.failures)
  }
  return (await response.json()) as T
}
export const communitySession = (signal?: AbortSignal) => request<CommunityManagementSession>('/admin/api/session', { signal })
export const communityAccounts = (signal?: AbortSignal) => request<CommunityAccountsPageData>('/admin/api/accounts', { signal })
export function createCommunityAccount(input: CommunityCreateAccountRequest): Promise<CommunityAccountView> {
  return request('/admin/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}
export function actOnCommunityAccount(username: string, input: CommunityAccountActionRequest): Promise<CommunityAccountActionResult> {
  return request(`/admin/api/accounts/${encodeURIComponent(username)}/actions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}
export function communityModels(signal?: AbortSignal): Promise<CommunityModelSettings> {
  return request('/admin/api/models', { signal })
}
export function updateCommunityModels(input: CommunityModelAction): Promise<CommunityModelSettings> {
  return request('/admin/api/models', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function resetCommunityEnvironment(username: string): Promise<CommunityEnvironmentResetResult | CommunityEnvironmentResetFailure> {
  return request(
    `/admin/api/accounts/${encodeURIComponent(username)}/reset-environment`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true }) },
    true,
  )
}

export function communitySystemUpdate(operation?: string, signal?: AbortSignal): Promise<CommunitySystemUpdateStatus> {
  return request(`/admin/api/system-update${operation ? `?operation=${encodeURIComponent(operation)}` : ''}`, { signal })
}
export function executeCommunitySystemUpdate(input: CommunitySystemUpdateAction): Promise<CommunitySystemUpdateCheckResult | CommunitySystemUpdateSubmission> {
  return request('/admin/api/system-update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityGroups(signal?: AbortSignal): Promise<readonly CommunityGroupView[]> {
  return request('/admin/api/groups', { signal })
}
export function updateCommunityGroups(input: CommunityGroupAction): Promise<readonly CommunityGroupView[]> {
  return request('/admin/api/groups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityPlugins(signal?: AbortSignal): Promise<readonly CommunityPluginView[]> {
  return request('/admin/api/plugins', { signal })
}
export function retryCommunityPlugin(input: string): Promise<CommunityPluginView> {
  return request('/admin/api/plugins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'retry', input }) })
}
export function uploadCommunityPlugin(file: File, replacing?: string): Promise<CommunityPluginView> {
  return request('/admin/api/plugins/upload', {
    method: 'POST',
    headers: {
      'content-type': 'application/gzip',
      'x-plugin-filename': encodeURIComponent(file.name),
      ...(replacing ? { 'x-plugin-replace-package': replacing } : {}),
    },
    body: file,
  })
}

export function communityGroupPlugins(groupId: string, signal?: AbortSignal): Promise<CommunityManagedGroupView> {
  return request(`/admin/api/groups/${encodeURIComponent(groupId)}/plugins`, { signal })
}
export function updateCommunityGroupPlugins(groupId: string, action: CommunityPluginGrantAction): Promise<CommunityManagedGroupView> {
  return request(`/admin/api/groups/${encodeURIComponent(groupId)}/plugins`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action),
  })
}

export function publishCommunityPlugin(input: CommunityPluginPublishAction): Promise<CommunityPluginPublishResult> {
  return request('/admin/api/plugins/publication', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityPluginImpact(packageName: string): Promise<CommunityPluginImpact> {
  return request(`/admin/api/plugins/impact?packageName=${encodeURIComponent(packageName)}`)
}
export function checkCommunityPluginUpdate(packageName: string): Promise<import('../../src/domain/admin-contract').CommunityPluginUpdateCheck> {
  return request(`/admin/api/plugins/updates?packageName=${encodeURIComponent(packageName)}`)
}
export function changeCommunityPlugin(input: CommunityPluginChangeAction): Promise<CommunityPluginChangeResult> {
  return request('/admin/api/plugins/change', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityPluginUpstreams(packageName: string, signal?: AbortSignal): Promise<readonly CommunityPluginUpstreamView[]> {
  return request(`/admin/api/plugins/upstreams?packageName=${encodeURIComponent(packageName)}`, { signal })
}
export function updateCommunityPluginUpstreams(packageName: string, input: CommunityPluginUpstreamAction): Promise<readonly CommunityPluginUpstreamView[]> {
  return request(`/admin/api/plugins/upstreams?packageName=${encodeURIComponent(packageName)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function testCommunityPluginUpstream(packageName: string, name: string): Promise<CommunityPluginUpstreamTestResult> {
  return request(`/admin/api/plugins/upstreams/test?packageName=${encodeURIComponent(packageName)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function communityPluginAccess(packageName: string, signal?: AbortSignal): Promise<CommunityPluginAccessView> {
  return request(`/admin/api/plugins/access?packageName=${encodeURIComponent(packageName)}`, { signal })
}
export function saveCommunityPluginAccess(packageName: string, input: CommunityPluginAccessInput): Promise<CommunityPluginAccessView> {
  return request(`/admin/api/plugins/access?packageName=${encodeURIComponent(packageName)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function communitySkills(signal?: AbortSignal): Promise<readonly import('../../src/domain/admin-contract').CommunitySkillView[]> {
  return request('/admin/api/skills', { signal })
}
export function communitySkillDetail(name: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySkillDetail> {
  return request(`/admin/api/skills/detail?name=${encodeURIComponent(name)}`, { signal })
}
export function uploadCommunitySkill(file: File): Promise<import('../../src/domain/admin-contract').CommunitySkillPreview> {
  return request('/admin/api/skills/upload', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file })
}
export function changeCommunitySkill(input: import('../../src/domain/admin-contract').CommunitySkillChangeAction): Promise<unknown> {
  return request('/admin/api/skills/change', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }).finally(
    skillSynchronizationChanged,
  )
}

export function communityGroupSkills(groupId: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySkillGroupView> {
  return request(`/admin/api/groups/${encodeURIComponent(groupId)}/skills`, { signal })
}
export function saveCommunityGroupSkills(
  groupId: string,
  names: readonly string[],
  revision: string,
  packs?: readonly string[],
): Promise<import('../../src/domain/admin-contract').CommunitySkillGroupView> {
  return request<import('../../src/domain/admin-contract').CommunitySkillGroupView>(`/admin/api/groups/${encodeURIComponent(groupId)}/skills`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', names, revision, confirmed: true, ...(packs ? { packs } : {}) }),
  }).finally(skillSynchronizationChanged)
}

export const skillSynchronizationEvent = 'community-skill-synchronization'
export function skillSynchronizationChanged() {
  window.dispatchEvent(new Event(skillSynchronizationEvent))
}
export function communitySkillSynchronization(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySkillSynchronization> {
  return request('/admin/api/skills/synchronization', { signal })
}
export function retrySkillSynchronization(): Promise<import('../../src/domain/admin-contract').CommunitySkillSynchronization> {
  return request<import('../../src/domain/admin-contract').CommunitySkillSynchronization>('/admin/api/skills/synchronization', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'retry' }),
  }).finally(skillSynchronizationChanged)
}

export function communitySkillExecution(name: string, signal?: AbortSignal): Promise<CommunityExecutionView> {
  return request('/admin/api/skills/execution?name=' + encodeURIComponent(name), { signal })
}
export function saveCommunitySkillExecution(name: string, input: CommunityExecutionInput): Promise<CommunityExecutionView> {
  return request('/admin/api/skills/execution?name=' + encodeURIComponent(name), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function reprepareCommunitySkillExecution(name: string): Promise<CommunityExecutionView> {
  return request('/admin/api/skills/execution/prepare?name=' + encodeURIComponent(name), { method: 'POST' })
}

export function executionSettings(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityExecutionSettings> {
  return request('/admin/api/execution/settings', { signal })
}
export function saveExecutionSettings(
  limits: import('../../src/domain/admin-contract').CommunityExecutionLimits,
): Promise<import('../../src/domain/admin-contract').CommunityExecutionSettings> {
  return request('/admin/api/execution/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(limits) })
}
export function tryExecution(owner: string, line: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityExecutionTrial> {
  return request('/admin/api/execution/trial', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ owner, line }),
    signal,
  })
}

export function communitySkillPacks(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySkillPackLibrary> {
  return request('/admin/api/skill-packs', { signal })
}
export function communitySkillPackDetail(name: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySkillPackDetail> {
  return request('/admin/api/skill-packs/detail?name=' + encodeURIComponent(name), { signal })
}
export function communitySkillPackCandidates(
  search: string,
  after: string,
  signal?: AbortSignal,
): Promise<import('../../src/domain/skill-admin-contract').CommunitySkillPackCandidates> {
  return request('/admin/api/skill-packs/candidates?' + new URLSearchParams({ q: search, after }), { signal })
}
export function previewSkillImport(file: File): Promise<import('../../src/domain/admin-contract').CommunitySkillImportPreview> {
  return request('/admin/api/skills/import?filename=' + encodeURIComponent(file.name), {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: file,
  })
}
export function confirmSkillImport(input: import('../../src/domain/admin-contract').CommunitySkillImportInput): Promise<unknown> {
  return request('/admin/api/skills/import/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }).finally(
    skillSynchronizationChanged,
  )
}

export function previewGitSkills(source: string, updateName?: string): Promise<import('../../src/domain/admin-contract').CommunitySkillImportPreview> {
  return request('/admin/api/skills/import/git', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source, ...(updateName ? { updateName } : {}) }),
  })
}

export function communityMcpRemovalImpact(name: string): Promise<import('../../src/domain/admin-contract').CommunityMcpRemovalImpact> {
  return request('/admin/api/mcp?impact=' + encodeURIComponent(name))
}
export function communityMcp(signal?: AbortSignal): Promise<readonly CommunityMcpSettings[]> {
  return request('/admin/api/mcp', { signal })
}
export function updateCommunityMcp(input: CommunityMcpAction): Promise<readonly CommunityMcpSettings[]> {
  return request('/admin/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}
export function communityGroupMcp(id: string, signal?: AbortSignal): Promise<CommunityMcpGroup> {
  return request(`/admin/api/groups/${encodeURIComponent(id)}/mcp`, { signal })
}
export function saveCommunityGroupMcp(id: string, names: readonly string[]): Promise<CommunityMcpGroup> {
  return request(`/admin/api/groups/${encodeURIComponent(id)}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ names }),
  })
}

export function testCommunityMcp(name: string): Promise<CommunityMcpSettings> {
  return request('/admin/api/mcp/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
}

export function communityMcpCatalog(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityMcpCatalogView> {
  return request('/admin/api/mcp/catalog', { signal })
}
export function importCommunityMcp(input: import('../../src/domain/admin-contract').CommunityMcpCatalogInput): Promise<readonly CommunityMcpSettings[]> {
  return request('/admin/api/mcp/catalog', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'import', input }),
  })
}
export function retryCommunityMcp(name: string): Promise<readonly CommunityMcpSettings[]> {
  return request('/admin/api/mcp/catalog', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'retry', name }) })
}

export function communityMcpUpdatePreview(
  name: string,
  signal?: AbortSignal,
): Promise<import('../../src/domain/admin-contract').CommunityMcpCatalogUpdatePreview> {
  return request('/admin/api/mcp/catalog/update?name=' + encodeURIComponent(name), { signal })
}
export function applyCommunityMcpUpdate(
  input: import('../../src/domain/admin-contract').CommunityMcpCatalogUpdateInput,
): Promise<readonly CommunityMcpSettings[]> {
  return request('/admin/api/mcp/catalog/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityContributions(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityContributionsView> {
  return request('/admin/api/contributions', { signal })
}
export function decideCommunityContribution(
  id: string,
  action: 'adopt' | 'decline',
  reason: string,
  revision: string,
  token?: string,
  setup?: import('../../src/domain/member-contribution').ContributionSetup,
): Promise<{ applied: boolean }> {
  return request('/admin/api/contributions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, action, reason, revision, token, setup }),
  })
}

export function communityContributionCounts(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityContributionCounts> {
  return request('/admin/api/contributions?summary=true', { signal })
}

export function reviewCommunityContribution(id: string, revision: string): Promise<import('../../src/domain/admin-contract').CommunityContributionReview> {
  return request('/admin/api/contributions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, revision, action: 'review' }),
  })
}

export function testCommunityContribution(
  id: string,
  revision: string,
  token: string,
  upstream: import('../../src/domain/admin-contract').CommunityPluginUpstreamInput,
): Promise<CommunityPluginUpstreamTestResult> {
  return request('/admin/api/contributions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, revision, token, upstream, action: 'test' }),
  })
}

export function inspectCommunityContribution(
  id: string,
  revision: string,
  signal: AbortSignal,
): Promise<import('../../src/domain/admin-contract').CommunityContributionInspection> {
  return request('/admin/api/contributions', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, revision, action: 'inspect' }),
  })
}
export function changeCommunityLibraryMaintainer(
  kind: 'skill' | 'plugin',
  name: string,
  input: import('../../src/domain/admin-contract').CommunityLibraryMaintainerInput,
): Promise<unknown> {
  return request('/admin/api/' + (kind === 'plugin' ? 'plugins/maintainer?packageName=' : 'skills/maintainer?name=') + encodeURIComponent(name), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function communityRuntimeDependencies(signal?: AbortSignal): Promise<readonly CommunityRuntimeDependencyView[]> {
  return request('/admin/api/runtime-dependencies', { signal })
}
export function changeRuntimeDependency(input: CommunityRuntimeDependencyAction): Promise<readonly CommunityRuntimeDependencyView[]> {
  return request('/admin/api/runtime-dependencies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communitySuites(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', { signal })
}
export function communitySuiteInstallPreview(
  id: string,
  signal?: AbortSignal,
): Promise<import('../../src/domain/admin-contract').CommunitySuiteInstallPreview> {
  return request('/admin/api/suites/preview?id=' + encodeURIComponent(id), { signal })
}
export function communitySuiteUninstallPreview(
  id: string,
  signal?: AbortSignal,
): Promise<import('../../src/domain/admin-contract').CommunitySuiteUninstallPreview> {
  return request('/admin/api/suites/uninstall-preview?id=' + encodeURIComponent(id), { signal })
}
export function communitySuiteUpdatePreview(id: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunitySuiteUpdatePreview> {
  return request('/admin/api/suites/update-preview?id=' + encodeURIComponent(id), { signal })
}
export function updateCommunitySuite(id: string): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'update', id }) })
}
export function installCommunitySuite(
  input: import('../../src/domain/admin-contract').CommunitySuiteInstallInput,
): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'install', input }) })
}
export function uninstallCommunitySuite(
  id: string,
  input: import('../../src/domain/admin-contract').CommunitySuiteUninstallInput = {},
): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'uninstall', id, input }),
  })
}
export function detachCommunitySuiteEntry(
  id: string,
  entry: import('../../src/domain/admin-contract').CommunitySuiteInstallEntry,
): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'detach', id, input: { kind: entry.kind, name: entry.name } }),
  })
}
export function saveCommunitySuiteCredentials(
  id: string,
  credentials: SuiteCredentialUpdates,
  expected: NonNullable<import('../../src/domain/suite-catalog').SuiteInstallRequest['preview']>,
): Promise<import('../../src/domain/admin-contract').CommunitySuiteCatalogView> {
  return request('/admin/api/suites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'credentials', id, credentials, expected }),
  })
}

export function saveSkillRuntimeDependencies(
  input: import('../../src/domain/admin-contract').CommunitySkillRuntimeDependenciesInput,
): Promise<import('../../src/domain/admin-contract').CommunitySkillView> {
  return request('/admin/api/skills/change', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityDownloadSources(signal?: AbortSignal): Promise<CommunityDownloadSourcesView> {
  return request('/admin/api/download-sources', { signal })
}
export function saveCommunityDownloadSources(input: DownloadSourceSelection): Promise<CommunityDownloadSourcesView> {
  return request('/admin/api/download-sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export const platformVoiceSettings = (signal?: AbortSignal) => request<PlatformVoiceSettingsView>('/admin/api/platform-voice', { signal })
export const savePlatformVoiceSettings = (input: PlatformVoiceSettingsChange) =>
  request<PlatformVoiceSettingsView>('/admin/api/platform-voice', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })

export function platformSearchSettings(signal?: AbortSignal): Promise<PlatformSearchSettingsView> {
  return request('/admin/api/platform-search', { signal })
}

export function savePlatformSearchSettings(input: PlatformSearchSettingsChange): Promise<PlatformSearchSettingsView> {
  return request('/admin/api/platform-search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communityExperts(signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityExpertLibrary> {
  return request('/admin/api/experts', { signal })
}
export function saveCommunityExpert(
  expert: import('../../src/domain/admin-contract').CommunityExpertInput,
  revision: string,
  id?: string,
): Promise<import('../../src/domain/admin-contract').CommunityExpertLibrary> {
  return request('/admin/api/experts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expert, revision, ...(id ? { id } : {}) }),
  })
}
export function communityGroupExperts(id: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityExpertGroup> {
  return request(`/admin/api/groups/${encodeURIComponent(id)}/experts`, { signal })
}
export function saveCommunityGroupExperts(
  id: string,
  names: readonly string[],
  revision: string,
): Promise<import('../../src/domain/admin-contract').CommunityExpertGroup> {
  return request(`/admin/api/groups/${encodeURIComponent(id)}/experts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ names, revision, confirmed: true }),
  })
}

export function publishCommunityExpert(
  id: string,
  published: boolean,
  revision: string,
): Promise<import('../../src/domain/admin-contract').CommunityExpertLibrary> {
  return request('/admin/api/experts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'publish', id, published, revision, confirmed: true }),
  })
}

export function communityExpertImpact(id: string, signal?: AbortSignal): Promise<import('../../src/domain/admin-contract').CommunityExpertImpact> {
  return request('/admin/api/experts?impact=' + encodeURIComponent(id), { signal })
}
export function removeCommunityExpert(id: string, revision: string): Promise<import('../../src/domain/admin-contract').CommunityExpertLibrary> {
  return request('/admin/api/experts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'remove', id, revision, confirmed: true }),
  })
}

export function usageRecords(query: CommunityUsageQuery, signal?: AbortSignal): Promise<CommunityUsageRecords> {
  const params = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([key, value]) => [key, String(value)]),
  )
  return request('/admin/api/usage-records?' + params, { signal })
}
export function usageSettings(signal?: AbortSignal): Promise<CommunityUsageSettings> {
  return request('/admin/api/usage-settings', { signal })
}
export function saveUsageRetention(retentionDays: number): Promise<CommunityUsageSettings> {
  return request('/admin/api/usage-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ retentionDays }) })
}

export function modelUsage(query: CommunityModelUsageQuery, signal?: AbortSignal): Promise<CommunityModelUsage> {
  return request(
    '/admin/api/usage-models?' +
      new URLSearchParams(
        Object.entries(query)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [key, String(value)]),
      ),
    { signal },
  )
}

export function reportedUsage(query: CommunityReportedUsageQuery, signal?: AbortSignal): Promise<CommunityReportedUsage> {
  return request(
    '/admin/api/usage-reported?' +
      new URLSearchParams(
        Object.entries(query)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [key, String(value)]),
      ),
    { signal },
  )
}

export function instanceResourceSettings(signal?: AbortSignal): Promise<CommunityInstanceResourceSettings> {
  return request('/admin/api/instance-resources', { signal })
}
export function instanceResourceMember(username: string, signal?: AbortSignal): Promise<CommunityInstanceResourceMember> {
  return request('/admin/api/instance-resources?username=' + encodeURIComponent(username), { signal })
}
export function saveInstanceResourceDefaults(
  input: Extract<CommunityInstanceResourceAction, { action: 'save-defaults' }>,
): Promise<CommunityInstanceResourceSettings> {
  return request('/admin/api/instance-resources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}
export function saveInstanceResourceMember(
  input: Extract<CommunityInstanceResourceAction, { action: 'save-member' }>,
): Promise<CommunityInstanceResourceMember> {
  return request('/admin/api/instance-resources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}
export function applyInstanceResources(input: Extract<CommunityInstanceResourceAction, { action: 'apply' }>): Promise<CommunityInstanceResourceApplication> {
  return request('/admin/api/instance-resources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

export function communitySystemStatus(signal?: AbortSignal): Promise<CommunitySystemStatusView> {
  return request('/admin/api/system-status', { signal })
}
export function confirmCommunityMasterKeyBackup(fingerprint: string): Promise<CommunitySystemStatusView> {
  return request('/admin/api/system-status', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'confirm-backup', fingerprint }),
  })
}

/** Display-only remembered accounts; bearer tokens remain in HttpOnly cookies. */
export function communitySignedInAccounts(signal?: AbortSignal): Promise<{ accounts: readonly SignedInAccountView[] }> {
  return request('/account/signed-in', { signal })
}
export async function removeCommunitySignedInAccount(marker: string, signal?: AbortSignal): Promise<{ accounts: readonly SignedInAccountView[] }> {
  const response = await fetch('/account/signed-in/remove', { method: 'POST', credentials: 'same-origin', body: new URLSearchParams({ marker }), signal })
  if (!response.ok) throw new CommunityApiRequestError('Request failed', response.status)
  return communitySignedInAccounts(signal)
}
