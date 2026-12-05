import { credentialLabel } from '../domain/platform-credential-contract.js'
import type { CatalogPluginDistributionIdentity } from '../domain/plugin-group-contract.js'
import { suiteInstallOrigin } from '../domain/suite-install.js'
import type { CommunityMarketPageData, CommunityPluginContributionInfo } from '../domain/admin-contract.js'
import { matchesPendingInstallDefaults } from '../domain/native-install-defaults.js'
import { nativeUpdateChoice, nativeUpdatePrevious } from '../domain/member-plugin-update.js'
import type { NativePluginArchiveFacts } from '../domain/plugin-preinstall.js'
import type { InstalledMarketPlugin } from '../ports/plugin-market.js'
import { resolvePluginDisplay } from '../domain/plugin-display.js'
import { pluginDisplayFields, pluginNameFields, type LibraryPlugin, type PreparedPlugin } from '../domain/plugin-library.js'
import { BusinessRuleError } from '../domain/business-error.js'
import type { CommunityAccountActor } from '../domain/community-account.js'
import { CommunityAuthenticationError } from '../domain/community-account.js'
import { redactContributionContent } from '../domain/contribution-checks.js'
import { sameContributionReceipt, type ContributionReceipt } from '../domain/contribution-receipt.js'
import { libraryContributionCredit, sameMaintainer } from '../domain/library-contribution.js'
import { samePluginAccessSnapshot } from '../domain/plugin-access.js'
import { usesSharedPluginCredential } from '../domain/plugin-upstream.js'
import type { CommunityAccountStorePort } from '../ports/community-accounts.js'
import type { CommunityRuntimePort, CommunityUserInstance } from '../ports/community-runtime.js'
import type { MemberPluginAccessPort } from '../ports/plugin-access.js'
import type { PluginAuthorizationViewPort, PluginLibraryStorePort } from '../ports/plugin-library.js'
import type { MemberPluginManagerPort } from '../ports/plugin-market.js'
import type { PluginSelectionsPort } from '../ports/plugin-selections.js'
import type { PluginUpstreamsPort } from '../ports/plugin-upstreams.js'
import type { MemberManagedPlugins } from './member-managed-plugins.js'
import type { MemberNativeServiceSettings } from './member-native-service-settings.js'
import type { MemberPluginPreinstalls } from './member-plugin-preinstalls.js'
import type { MemberNativePluginJobs } from './member-native-plugin-jobs.js'
import type { PluginLocalCopies } from './plugin-local-copies.js'
import { KeyedOperations } from './support/keyed-operations.js'

/** Market eligibility, readonly choices and actual native inventory share one member view. */
export class PluginMarket {
  private readonly operations = new KeyedOperations()

  constructor(
    private readonly accounts: Pick<CommunityAccountStorePort, 'get' | 'list'>,
    private readonly library: PluginLibraryStorePort & Partial<PluginAuthorizationViewPort>,
    private readonly manager: MemberPluginManagerPort,
    private readonly runtime: Pick<CommunityRuntimePort, 'ensure'> & Partial<Pick<CommunityRuntimePort, 'status'>>,
    private readonly selections: PluginSelectionsPort,
    private readonly managed: Pick<MemberManagedPlugins, 'effective' | 'granted'>,
    private readonly runtimeRevision: string,
    private readonly pluginAccess?: Pick<MemberPluginAccessPort, 'snapshot'>,
    private readonly upstreams?: Pick<PluginUpstreamsPort, 'list' | 'authorizationRevision' | 'linkedCredentials'>,
    private readonly localCopies?: Pick<PluginLocalCopies, 'view' | 'set'> & Partial<Pick<PluginLocalCopies, 'revision'>>,
    private readonly native?: MemberNativePluginJobs,
    private readonly libraryOperations = new KeyedOperations(),
    private readonly serviceSettings?: Pick<MemberNativeServiceSettings, 'list' | 'apply'>,
    private readonly preinstalls?: Pick<MemberPluginPreinstalls, 'listFailures' | 'retry'>,
  ) {}
  async selectedCount(packageName: string): Promise<number> {
    const selected = new Set(await this.selections.members(packageName))
    return (await this.accounts.list()).filter(account => selected.has(account.spaceId)).length
  }
  async publish(
    actor: CommunityAccountActor,
    packageName: string,
    published: boolean,
    confirmation?: { readonly confirmed?: true; readonly selectedMembers?: number; readonly expected?: CatalogPluginDistributionIdentity },
  ): Promise<void> {
    return await this.libraryOperations.run(packageName, async () => {
      const account = await this.current(actor)
      if (!account.admin) throw new BusinessRuleError('forbidden', 'Administrator access is required', 'admin-required')
      await this.commitPublication(packageName, published, confirmation)
    })
  }
  /** Publish only a contribution whose confirmation already authorized credential sharing. */
  async publishContribution(packageName: string, confirmed: boolean, receipt: ContributionReceipt): Promise<readonly string[]> {
    return await this.libraryOperations.run(packageName, async () => {
      const row = (await this.library.list()).find(row => row.packageName === packageName)
      if (sameContributionReceipt(row?.contributionPublicationReceipt, receipt)) return row?.contributionPublicationReceipt?.warnings ?? []
      try {
        await this.commitPublication(packageName, true, confirmed ? { confirmed: true } : undefined, receipt)
      } catch (error) {
        if (!(error instanceof BusinessRuleError) || error.code !== 'plugin-publication-credential-confirmation' || !row) throw error
        const warnings = ['Platform credentials changed during adoption. Confirm credential sharing before publishing this plugin.']
        await this.library.save({ ...row, contributionPublicationReceipt: { ...receipt, warnings } })
        return warnings
      }
      return []
    })
  }
  private async commitPublication(
    packageName: string,
    published: boolean,
    confirmation?: { readonly confirmed?: true; readonly selectedMembers?: number; readonly expected?: CatalogPluginDistributionIdentity },
    receipt?: ContributionReceipt,
  ): Promise<void> {
    const row = (await this.library.list()).find(row => row.packageName === packageName)
    if (!row || row.removing || (published && (row.incompatible || row.stage !== 'available' || row.current?.runtimeRevision !== this.runtimeRevision)))
      throw this.unavailable()
    const expected = confirmation?.expected
    if (
      expected &&
      (expected.packageName !== packageName || expected.integrity !== row.current?.integrity || suiteInstallOrigin(expected.entryId) !== row.suiteOrigin)
    )
      throw new BusinessRuleError('conflict', 'Review the changed plugin impact.', 'plugin-impact-changed')
    if (expected && published && row.published) return
    if (published && confirmation?.confirmed !== true) {
      const names = (await this.upstreams?.linkedCredentials?.(packageName)) ?? []
      if (names.length || (await this.shared(packageName)))
        throw new BusinessRuleError(
          'conflict',
          'Confirm platform credential sharing',
          'plugin-publication-credential-confirmation',
          names.length ? { linkedCredentials: names.map(credentialLabel).join(', ') } : undefined,
        )
    }
    if (!published && (confirmation?.confirmed !== true || confirmation.selectedMembers !== (await this.selectedCount(packageName))))
      throw new BusinessRuleError('conflict', 'Review the affected selections before unpublishing.', 'plugin-impact-changed')
    // An interrupted unpublish must finish clearing choices before publication can resume.
    if (published && !row.published && !row.restorePublication) await this.selections.removePackage(packageName)
    await this.library.save({ ...row, published, restorePublication: false, ...(receipt ? { contributionPublicationReceipt: receipt } : {}) })
    if (!published) await this.selections.removePackage(packageName)
  }
  async list(actor: CommunityAccountActor, origin: URL, signal: AbortSignal): Promise<CommunityMarketPageData> {
    await this.current(actor)
    const instance = await this.runtime.ensure(actor.username, origin.href)
    const installed = await this.manager.list(instance, origin, signal)
    const account = await this.current(actor)
    const selected = new Set(await this.selections.get(account.spaceId)),
      granted = new Set(await this.managed.granted(actor.username))
    const library = new Map((await this.library.list()).map(row => [row.packageName, row]))
    const plugins = await Promise.all(
      this.availableRows([...library.values()], granted).map(async row => {
        const plugin = row.current
        const actual = installed.find(row => row.packageName === plugin.packageName),
          shared = await this.sharedChoice(plugin.packageName, selected.has(plugin.packageName))
        const resumable = actual?.installDefaultsPending !== undefined && matchesPendingInstallDefaults(plugin, actual)
        const status = granted.has(plugin.packageName)
          ? ('managed' as const)
          : shared && selected.has(plugin.packageName)
            ? ('selected' as const)
            : actual && !resumable
              ? !actual.version
                ? ('unknown' as const)
                : actual.retainedArchive
                  ? ('installed' as const)
                  : ('native' as const)
              : ('install' as const)
        const contribution = libraryContributionCredit(row.provenance)
        const candidate = await this.native?.get(actor, plugin.packageName, instance, actual)
        const retryReceipt = status === 'installed' && actual && !actual.installDefaultsPending && this.native?.canRetryReceipt(actor, instance, plugin, actual)
        const choice = status === 'installed' && actual && !actual.installDefaultsPending ? await this.updateChoice(actor, actual, plugin) : undefined
        const update = choice && actual && (await this.verifyArchive(instance, actual, signal)) ? choice : undefined
        const job =
          candidate?.status === 'running' ||
          status === 'installed' ||
          (status === 'install' && !shared) ||
          (candidate?.action === 'update' && candidate.status === 'failed')
            ? candidate
            : undefined
        const display = pluginDisplayFields(row)
        const en = resolvePluginDisplay(display, 'en'),
          zh = resolvePluginDisplay(display, 'zh-CN')
        return {
          packageName: plugin.packageName,
          ...en,
          ...(en.title === zh.title ? {} : { localizedTitles: { en: en.title, 'zh-CN': zh.title } }),
          ...(en.description === zh.description ? {} : { localizedDescriptions: { en: en.description, 'zh-CN': zh.description } }),
          version: plugin.version,
          status,
          ...(status === 'installed' && actual?.installDefaultsPending ? { incompleteInstallation: true as const } : {}),
          ...(actual?.version && (status === 'installed' || status === 'native') ? { installedVersion: actual.version } : {}),
          ...(update ? { update } : {}),
          ...(contribution ? { contribution } : {}),
          ...(shared && status !== 'native' && status !== 'installed' ? { sharedCredential: true as const } : {}),
          ...(retryReceipt ? { retryReceipt: true as const } : {}),
          ...(job ? { job } : {}),
        }
      }),
    )
    const unlistedUpdates = await this.native?.unlistedUpdates(actor, new Set(plugins.map(plugin => plugin.packageName)), instance, installed)
    const { nativeServices, preinstallFailures } = await this.setupState(actor, instance, library)
    return {
      ...(nativeServices ? { nativeServices } : {}),
      ...(preinstallFailures ? { preinstallFailures } : {}),
      ...(unlistedUpdates?.length ? { unlistedUpdates: unlistedUpdates.map(row => ({ ...row, ...this.noticeName(row.packageName, library) })) } : {}),
      pending:
        (await this.pending(
          actor.username,
          instance,
          installed.map(row => row.packageName),
          Object.fromEntries(
            installed.flatMap(row =>
              row.version && row.archiveIntegrity ? [[row.packageName, { version: row.version, integrity: row.archiveIntegrity }]] : [],
            ),
          ),
        )) || plugins.some(row => row.job?.status === 'succeeded' && row.job.application === 'restart-required'),
      plugins,
    }
  }
  async nativeSetup(actor: CommunityAccountActor) {
    await this.current(actor)
    const status = this.runtime.status?.(actor.username)
    return status?.state === 'ready' ? await this.setupState(actor, status.instance) : {}
  }
  private noticeName(packageName: string, library: ReadonlyMap<string, LibraryPlugin>) {
    const row = library.get(packageName)
    return row ? pluginNameFields(row) : { packageName, title: packageName }
  }
  private async setupState(actor: CommunityAccountActor, instance: CommunityUserInstance, library?: ReadonlyMap<string, LibraryPlugin>) {
    const [nativeServices, preinstallFailures] = await Promise.all([
      this.serviceSettings?.list(actor, instance),
      this.preinstalls?.listFailures(actor, instance),
    ])
    if (!nativeServices?.length && !preinstallFailures?.length) return {}
    const rows = library ?? new Map((await this.library.list()).map(row => [row.packageName, row]))
    return {
      ...(nativeServices?.length ? { nativeServices: nativeServices.map(row => ({ ...row, ...this.noticeName(row.packageName, rows) })) } : {}),
      ...(preinstallFailures?.length ? { preinstallFailures: preinstallFailures.map(row => ({ ...row, ...this.noticeName(row.packageName, rows) })) } : {}),
    }
  }
  async retryNativeSetup(actor: CommunityAccountActor, packageName: string, origin: URL, action: 'retry-settings' | 'retry-preinstall') {
    await this.current(actor)
    const status = this.runtime.status?.(actor.username)
    if (status?.state !== 'ready') throw this.unavailable()
    if (action === 'retry-preinstall') await this.preinstalls?.retry(actor, status.instance, packageName, origin)
    else if (await this.native?.delivery(actor, packageName)) await this.serviceSettings?.apply(actor, status.instance, packageName, origin)
  }
  async install(actor: CommunityAccountActor, packageName: string, origin: URL, signal: AbortSignal, requestId?: string, retryReceipt = false) {
    return await this.operations.run(actor.spaceId, async () => {
      await this.current(actor)
      const previous = await this.native?.get(actor, packageName)
      if (requestId && previous?.requestId === requestId) return { job: await this.native!.install(actor, packageName, origin, requestId) }
      const instance = await this.runtime.ensure(actor.username, origin.href)
      const installed = await this.manager.list(instance, origin, signal)
      signal.throwIfAborted()
      const account = await this.current(actor)
      const plugin = (await this.available(actor.username)).find(row => row.packageName === packageName)
      if (!plugin || (await this.managed.granted(actor.username)).includes(packageName)) throw this.unavailable()
      const actual = installed.find(row => row.packageName === packageName)
      if (retryReceipt) {
        if (!actual || !this.native?.canRetryReceipt(actor, instance, plugin, actual)) throw this.unavailable()
        const current = async () => {
          const status = this.runtime.status?.(actor.username)
          if (status && (status.state !== 'ready' || status.instance !== instance)) return false
          const latest = (await this.available(actor.username)).find(row => row.packageName === packageName)
          return (
            latest?.version === plugin.version &&
            latest.integrity === plugin.integrity &&
            latest.artifact === plugin.artifact &&
            latest.preparationId === plugin.preparationId &&
            !(await this.managed.granted(actor.username)).includes(packageName)
          )
        }
        return { job: await this.native.install(actor, packageName, origin, requestId ?? '', { instance, plugin, current }) }
      }
      const selected = await this.selections.get(account.spaceId),
        shared = await this.sharedChoice(packageName, selected.includes(packageName))
      if (actual && !(shared && selected.includes(packageName)) && !matchesPendingInstallDefaults(plugin, actual)) throw this.unavailable()
      if (!shared) {
        if (!this.native) throw this.unavailable()
        return { job: await this.native.install(actor, packageName, origin, requestId ?? '') }
      }
      await this.selections.set(account.spaceId, [...selected, packageName])
      return { application: (await this.pending(actor.username, instance)) ? ('restart-required' as const) : ('applied' as const) }
    })
  }
  async update(actor: CommunityAccountActor, packageName: string, origin: URL, signal: AbortSignal, requestId: string, target: string) {
    return await this.operations.run(actor.spaceId, async () => {
      const jobs = this.native
      if (!jobs) throw this.updateChanged()
      const previous = await jobs.previousUpdate(actor, packageName, requestId, target)
      if (previous) return { job: previous }
      const instance = await this.runtime.ensure(actor.username, origin.href)
      const instanceCurrent = () => {
        const status = this.runtime.status?.(actor.username)
        return !status || (status.state === 'ready' && status.instance === instance)
      }
      const policyRevision = () =>
        JSON.stringify([this.library.authorizationRevision?.(), this.localCopies?.revision?.(), this.upstreams?.authorizationRevision?.(packageName)])
      const resolve = async (checkSignal: AbortSignal, verify: boolean) => {
        const revision = policyRevision()
        const current = () => instanceCurrent() && policyRevision() === revision
        await this.current(actor)
        if (!current()) throw this.updateChanged()
        const installed = await this.manager.list(instance, origin, checkSignal)
        const actual = installed.find(row => row.packageName === packageName)
        const previous = actual && nativeUpdatePrevious(actual)
        if (!actual || !previous || actual.installDefaultsPending !== undefined || (verify && !(await this.verifyArchive(instance, actual, checkSignal))))
          throw this.updateChanged()
        const plugin = (await this.available(actor.username)).find(entry => entry.packageName === packageName)
        const delivery = await jobs.delivery(actor, packageName)
        if (
          !plugin ||
          !delivery ||
          (await this.managed.granted(actor.username)).includes(packageName) ||
          ((await this.shared(packageName)) && (await this.selections.get(actor.spaceId)).includes(packageName)) ||
          (await this.updateChoice(actor, actual, plugin))?.target !== target
        )
          throw this.updateChanged()
        checkSignal.throwIfAborted()
        if (!current()) throw this.updateChanged()
        return {
          current,
          source: delivery.source,
          replacement: {
            packageName,
            previous,
            next: { version: plugin.version, integrity: plugin.integrity },
          },
        }
      }
      const admitted = await resolve(signal, true)
      if (!admitted.current()) throw this.updateChanged()
      return {
        job: await jobs.update(actor, packageName, origin, requestId, {
          source: admitted.source,
          replacement: admitted.replacement,
          instance,
          target,
          assertCurrent: async () => {
            const fresh = await resolve(AbortSignal.timeout(15000), false)
            if (fresh.source !== admitted.source || fresh.replacement.previous.enabled !== admitted.replacement.previous.enabled) throw this.updateChanged()
            return fresh.current
          },
        }),
      }
    })
  }
  async uninstall(actor: CommunityAccountActor, packageName: string, origin: URL, signal: AbortSignal, requestId?: string) {
    return await this.operations.run(actor.spaceId, async () => {
      await this.current(actor)
      const previous = await this.native?.get(actor, packageName)
      if (requestId && previous?.requestId === requestId) return { job: await this.native!.remove(actor, packageName, origin, requestId) }
      const instance = await this.runtime.ensure(actor.username, origin.href)
      const installed = await this.manager.list(instance, origin, signal)
      signal.throwIfAborted()
      const account = await this.current(actor)
      if ((await this.managed.granted(actor.username)).includes(packageName)) throw this.unavailable()
      if ((await this.shared(packageName)) && (await this.selections.get(account.spaceId)).includes(packageName)) {
        await this.selections.set(
          account.spaceId,
          (await this.selections.get(account.spaceId)).filter(name => name !== packageName),
        )
        return { application: (await this.pending(actor.username, instance)) ? ('restart-required' as const) : ('applied' as const) }
      }
      const actual = installed.find(row => row.packageName === packageName)
      if (actual?.retainedArchive) {
        if (!this.native) throw this.unavailable()
        return { job: await this.native.remove(actor, packageName, origin, requestId ?? '') }
      }
      throw this.unavailable()
    })
  }
  async contributionDetails(actor: CommunityAccountActor, packageName: string): Promise<CommunityPluginContributionInfo> {
    await this.current(actor)
    const row = (await this.library.list()).find(row => row.packageName === packageName && !row.removing)
    const canMaintain = !!row?.provenance?.maintainer && sameMaintainer(row.provenance.maintainer, actor)
    if (!row || (!canMaintain && !(await this.available(actor.username)).some(plugin => plugin.packageName === packageName))) return { canMaintain: false }
    const contribution = libraryContributionCredit(row.provenance)
    const localCopy = await this.localCopies?.view(actor, packageName)
    return { canMaintain, ...(contribution ? { contribution } : {}), ...(localCopy ? { localCopy } : {}) }
  }
  async contributionDetailsFor(actor: CommunityAccountActor, packageName: string, origin: URL): Promise<CommunityPluginContributionInfo> {
    const info = await this.contributionDetails(actor, packageName)
    if (!info.localCopy) return info
    const instance = await this.runtime.ensure(actor.username, origin.href),
      fresh = await this.contributionDetails(actor, packageName)
    return {
      ...fresh,
      ...(fresh.localCopy
        ? { localCopy: { ...fresh.localCopy, application: (await this.pending(actor.username, instance)) ? 'restart-required' : 'applied' } }
        : {}),
    }
  }
  async useLocalCopy(actor: CommunityAccountActor, packageName: string, enabled: boolean, origin: URL) {
    await this.current(actor)
    if (!this.localCopies) throw this.unavailable()
    const instance = await this.runtime.ensure(actor.username, origin.href)
    await this.localCopies.set(actor, packageName, enabled)
    return { application: (await this.pending(actor.username, instance)) ? ('restart-required' as const) : ('applied' as const) }
  }
  private async pending(
    username: string,
    instance: CommunityUserInstance,
    installed: readonly string[] = instance.nativePluginSnapshot ?? [],
    archives: NativePluginArchiveFacts | undefined = instance.nativeArchiveSnapshot,
  ): Promise<boolean> {
    const expected = (await this.managed.effective(username, instance.nativePluginSnapshot))
      .map(plugin => `${plugin.packageName}@${plugin.version}:${plugin.integrity}`)
      .sort()
    return (
      !samePluginAccessSnapshot((await this.pluginAccess?.snapshot(username, installed, archives)) ?? [], instance.pluginAccessSnapshot) ||
      JSON.stringify(expected) !== JSON.stringify([...(instance.managedSnapshot ?? [])].sort())
    )
  }
  private async available(username: string) {
    const granted = new Set(await this.managed.granted(username))
    return this.availableRows(await this.library.list(), granted).map(row =>
      row.contributionReceipt
        ? { ...row.current, title: redactContributionContent(row.current.title), description: redactContributionContent(row.current.description) }
        : row.current,
    )
  }
  private availableRows(rows: readonly LibraryPlugin[], granted: ReadonlySet<string>) {
    return rows.filter(
      (row): row is LibraryPlugin & { readonly current: PreparedPlugin } =>
        !row.removing &&
        !row.incompatible &&
        (row.published || granted.has(row.packageName)) &&
        row.stage === 'available' &&
        row.current?.runtimeRevision === this.runtimeRevision,
    )
  }
  private async verifyArchive(instance: CommunityUserInstance, actual: InstalledMarketPlugin, signal: AbortSignal) {
    const previous = nativeUpdatePrevious(actual)
    return previous && (await this.manager.verifyArchive?.(instance, actual.packageName, previous.integrity, signal))
  }
  private async updateChoice(actor: CommunityAccountActor, actual: InstalledMarketPlugin, plugin: PreparedPlugin) {
    const row = (await this.library.list()).find(row => row.packageName === actual.packageName)
    const delivery = await this.native?.delivery(actor, actual.packageName)
    return row &&
      !row.removing &&
      !row.incompatible &&
      row.stage === 'available' &&
      row.current?.runtimeRevision === this.runtimeRevision &&
      row.current.version === plugin.version &&
      row.current.integrity === plugin.integrity &&
      row.current.artifact === plugin.artifact &&
      row.current.preparationId === plugin.preparationId &&
      row.current.sourceCommit === plugin.sourceCommit
      ? nativeUpdateChoice(actual, plugin, row, delivery)
      : undefined
  }
  private async sharedChoice(packageName: string, existing: boolean) {
    return (existing || !(await this.native?.adapted(packageName))) && (await this.shared(packageName))
  }
  private async shared(packageName: string) {
    return usesSharedPluginCredential((await this.upstreams?.list(packageName)) ?? [])
  }
  private updateChanged() {
    return new BusinessRuleError('conflict', 'The installed copy or available update changed.', 'plugin-update-changed')
  }
  private unavailable() {
    return new BusinessRuleError('conflict', 'This plugin is not available in the marketplace.', 'plugin-market-unavailable')
  }
  private async current(actor: CommunityAccountActor) {
    const account = await this.accounts.get(actor.username)
    if (!account || account.disabled || account.spaceId !== actor.spaceId || account.sessionEpoch !== actor.sessionEpoch)
      throw new CommunityAuthenticationError('Sign in is required', 'sign-in-required')
    return account
  }
}
