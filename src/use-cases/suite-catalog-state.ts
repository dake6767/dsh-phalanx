import { legacyCatalogExecutionVariables } from '../domain/execution-service-environment.js'
import { assertGithubRepository } from '../domain/plugin-library.js'
import { compareSuiteVersions } from '../domain/suite-install.js'
import { deferredPluginUpstreams, usesDeferredPluginUpstream } from '../domain/suite-service-slots.js'
import type { SuiteUnavailableReason } from './suite-availability.js'
import type { CommunitySuiteInstallView, CommunitySuiteCatalogView } from '../domain/admin-contract.js'
import type { CommunityCatalogServiceDefinition } from '../domain/suite-contract.js'
import type { SuiteCatalogEntry, SuiteCatalogPluginItem, SuiteCatalogExecutionItem } from '../domain/suite-catalog.js'
import { suiteExecutionOwner, type SuiteInstallState, type SuiteInstallRecord } from '../domain/suite-install.js'
import type { ExecutionSuitePort } from './suite-entry-kinds.js'

/** Catalog projections load execution facts on demand; mutation queues and recovery remain with the catalog. */
export async function suiteInstallView(
  row: SuiteInstallRecord,
  entries: readonly SuiteCatalogEntry[],
  executionPort?: Pick<ExecutionSuitePort, 'suiteExecutionStatus'>,
): Promise<CommunitySuiteInstallView> {
  const executions =
    row.status === 'installed'
      ? await Promise.all(
          row.entries.flatMap(entry =>
            entry.kind === 'execution' && executionPort ? [executionPort.suiteExecutionStatus(suiteExecutionOwner(entry.name))] : [],
          ),
        )
      : []
  const missing = [...new Set(executions.flatMap(row => row.missingCredentials))]
  // Only show a saved choice when every participating owner of that variable uses the same reference.
  const credentialIds = Object.fromEntries(
    [...new Set(executions.flatMap(row => Object.keys(row.credentialIds ?? {})))].flatMap(name => {
      const ids = new Set(executions.filter(row => row.variables?.includes(name)).map(row => row.credentialIds?.[name]))
      const [id] = ids
      return ids.size === 1 && id ? [[name, id]] : []
    }),
  )
  const optionalVariables = [...new Set(executions.flatMap(row => row.optionalVariables ?? []))].filter(name =>
    executions.every(row => !row.variables?.includes(name) || row.optionalVariables?.includes(name)),
  )
  const execution = executions.length
    ? {
        ...(Object.keys(credentialIds).length ? { credentialIds } : {}),
        ...(optionalVariables.length ? { optionalVariables } : {}),
        enabled: executions.every(row => row.enabled),
        variables: [...new Set(executions.flatMap(row => row.variables ?? []))],
        configuredVariables: [...new Set(executions.flatMap(row => row.configuredVariables))],
      }
    : undefined
  // Keep actions pending until the configuration checkpoint allows them.
  return {
    id: row.id,
    category:
      row.category ??
      entries.find(entry => entry.id === row.id)?.category ??
      (row.entries.length && row.entries.every(entry => entry.kind === 'runtime-dependency') ? 'dependency' : 'suite'),
    version: row.version,
    ...(row.contentHash ? { contentHash: row.contentHash } : {}),
    status: row.status,
    entries: row.entries,
    updatedAt: row.updatedAt,
    log: row.log,
    ...(row.failureCode ? { failureCode: row.failureCode } : {}),
    ...(missing.length ? { missingCredentials: missing } : {}),
    ...(execution ? { execution } : {}),
    ...(row.dependencies?.length ? { dependencies: row.dependencies } : {}),
    ...(row.manualDependencies?.length ? { manualDependencies: row.manualDependencies } : {}),
    ...(row.replaced?.length ? { replaced: row.replaced } : {}),
  }
}

export function busySuiteDependents(installs: readonly SuiteInstallRecord[], id: string): readonly string[] {
  return installs.filter(row => row.id !== id && row.dependencies?.includes(id) && row.status !== 'installed' && row.status !== 'failed').map(row => row.id)
}

function githubSourceLink(url: string) {
  const match = /^https:\/\/github\.com\/([^/?#]+\/[^/?#]+)(?:\/|$)/u.exec(url)
  if (!match) return
  const repository = match[1]!.replace(/\.git$/u, '')
  try {
    assertGithubRepository(repository)
    return { label: repository, href: `https://github.com/${repository}` }
  } catch {
    return
  }
}

function catalogSourceLinks(entry: SuiteCatalogEntry) {
  const links = new Map<string, { label: string; href: string }>()
  for (const item of entry.items) {
    if (item.kind === 'plugin') {
      const link = item.archive ? githubSourceLink(item.archive.url) : { label: item.packageName, href: `https://www.npmjs.com/package/${item.packageName}` }
      if (link) links.set(link.href, link)
    }
    if (item.kind === 'skill') {
      const link = githubSourceLink(item.source.url)
      if (link) links.set(link.href, link)
    }
  }
  return [...links.values()]
}

export async function suiteCatalogView(
  entries: readonly SuiteCatalogEntry[],
  state: SuiteInstallState,
  source: CommunitySuiteCatalogView['source'],
  executionPort: Pick<ExecutionSuitePort, 'suiteExecutionStatus'> | undefined,
  unavailableReason: (entry: SuiteCatalogEntry) => Promise<SuiteUnavailableReason>,
): Promise<CommunitySuiteCatalogView> {
  const executionItems = (entry: SuiteCatalogEntry) => entry.items.filter((item): item is SuiteCatalogExecutionItem => item.kind === 'execution')
  return {
    entries: await Promise.all(
      entries.map(async entry => {
        const reason = await unavailableReason(entry)
        const record = state.installs.find(row => row.id === entry.id)
        const suite = entry.category !== 'dependency' ? entry : undefined
        const packName = suite?.items.find(item => item.kind === 'skill-pack')?.name
        const plugin = suite?.items.find((item): item is SuiteCatalogPluginItem => item.kind === 'plugin')
        // Rejected entries may be projected before their archive extensions have been read.
        const sourceLinks = entry.unavailableReason ? [] : catalogSourceLinks(entry)
        const dependencySources = entry.unavailableReason
          ? []
          : entry.items.flatMap(item => (item.kind === 'runtime-dependency' ? (item.sourceRepositories ?? []).map(pin => ({ name: item.name, ...pin })) : []))
        const services: CommunityCatalogServiceDefinition[] = entry.items.flatMap(item => {
          if (item.kind !== 'execution' && item.kind !== 'plugin') return []
          const slots = item.serviceSlots?.filter(slot => !usesDeferredPluginUpstream(slot))
          if (!slots?.length) return []
          return [
            {
              kind: item.kind,
              name: item.kind === 'execution' ? item.skill : item.packageName,
              slots: slots.map(({ id, label, backends }) => ({
                id,
                label,
                backends: backends.map(({ id, label, fields }) => ({ id, label, fields })),
              })),
            },
          ]
        })
        const deferredUpstreams = deferredPluginUpstreams(plugin?.serviceSlots)
        return {
          id: entry.id,
          category: entry.category,
          title: entry.title,
          description: entry.description,
          source: entry.source,
          ...(sourceLinks.length ? { sourceLinks } : {}),
          ...(dependencySources.length ? { dependencySources } : {}),
          version: entry.version,
          commands: [...new Set(entry.items.flatMap(item => (item.kind === 'runtime-dependency' ? item.commands : [])))],
          available: Object.keys(reason).length === 0,
          ...reason,
          ...(entry.unavailableDetail ? { unavailableDetail: entry.unavailableDetail } : {}),
          ...(suite ? { identity: suite.identity, skills: suite.items.flatMap(item => (item.kind === 'skill' ? item.names : [])) } : {}),
          ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
          ...(services.length ? { services } : {}),
          ...(packName !== undefined ? { packName } : {}),
          ...(plugin
            ? {
                plugin: {
                  packageName: plugin.packageName,
                  version: plugin.version,
                  integrity: plugin.integrity,
                  ...(deferredUpstreams.length ? { deferredUpstreams } : {}),
                },
              }
            : {}),
          ...(suite?.dependencies.length ? { dependencies: suite.dependencies } : {}),
          ...(suite?.serviceAddresses?.length ? { serviceAddresses: suite.serviceAddresses } : {}),
          ...(executionItems(entry).length
            ? {
                execution: {
                  commands: executionItems(entry).flatMap(item => item.delegated),
                  variables: executionItems(entry).flatMap(legacyCatalogExecutionVariables),
                },
              }
            : {}),
          ...(record
            ? {
                installedVersion: record.version,
                ...(record.status === 'installed' &&
                !record.locked &&
                !(entry.category === 'dependency' && entry.locked) &&
                compareSuiteVersions(entry.version, record.version) > 0
                  ? { updateAvailable: true }
                  : {}),
              }
            : {}),
        }
      }),
    ),
    installations: await Promise.all(state.installs.map(row => suiteInstallView(row, entries, executionPort))),
    source: source,
  }
}
