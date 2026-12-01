import { emptySuiteFacts, memorySuiteStorage } from './memory-suite-storage.js'
import { asyncSkillFacts, asyncSkillPackFacts } from './async-skill-facts.js'
import { fixtureGallery } from './suite-gallery.js'
import { BusinessRuleError } from '../../src/domain/business-error.js'
import { expect } from 'vitest'
import { RuntimeDependencies } from '../../src/use-cases/runtime-dependencies.js'
import { SuiteCatalog } from '../../src/use-cases/suite-catalog.js'
import { SkillLibrary } from './skill-library.js'
import { SkillPacks } from '../../src/use-cases/skill-packs.js'
import { SkillMembership } from '../../src/use-cases/skill-membership.js'
import { MemberEffectiveSkills } from '../../src/use-cases/member-effective-skills.js'
import type { SuiteCatalogEntry } from '../../src/domain/suite-catalog.js'
import type { SuiteInstallState } from '../../src/domain/suite-install.js'
import type { SkillImportCandidates } from '../../src/domain/skill-import.js'
import type { SkillPack } from '../../src/domain/skill-pack.js'
import type { LibrarySkill } from '../../src/domain/skill-library.js'
import type { RuntimeDependency, RuntimeDependencyVersion } from '../../src/domain/runtime-dependency.js'
import type { ExecutionConfiguration } from '../../src/domain/platform-execution.js'
import { ExecutionAdministration } from '../../src/use-cases/execution-administration.js'
import { RuntimeDependencyConsumers } from '../../src/use-cases/runtime-dependency-consumers.js'

export const actor = { username: 'admin', spaceId: 'a', sessionEpoch: 0 }
export const text = { en: 'suite', 'zh-CN': '套件' }
export const commit = 'a'.repeat(40)

export function suitePreset(names: readonly string[] = ['one', 'two']): SuiteCatalogEntry {
  return {
    category: 'suite',
    id: 'fixture-suite',
    version: '1',
    title: text,
    description: text,
    source: text,
    identity: text,
    dependencies: [],
    items: [
      {
        kind: 'runtime-dependency',
        name: 'suite-cli',
        prepareCommands: { amd64: 'install-suite-cli' },
        pathDirectories: ['bin'],
        checkCommand: 'suite-cli --version',
        commands: ['suite-cli'],
      },
      {
        kind: 'skill',
        source: { type: 'git', url: 'https://git.example/repository', commit, path: 'skills' },
        names: [...names],
        runtimeDependency: 'suite-cli',
      },
      { kind: 'skill-pack', name: 'fixture-suite', description: 'Fixture suite pack', note: 'The platform provides suite-cli.', skills: [...names] },
    ],
  }
}

/** Shaped like the MiniMax suite: the CLI reaches members only through delegated execution. */
export function delegatedPreset(): SuiteCatalogEntry {
  const base = suitePreset(['one'])
  return {
    ...base,
    items: [
      base.items[0]!,
      { kind: 'skill', source: { type: 'git', url: 'https://git.example/repository', commit, path: 'skills' }, names: ['one'] },
      {
        kind: 'execution',
        skill: 'one',
        runtimeDependency: 'suite-cli',
        delegated: [{ command: 'suite-cli', blocked: ['auth', 'config'] }],
        variables: [{ name: 'SUITE_KEY', purpose: text }],
      },
      { kind: 'skill-pack', name: 'fixture-suite', description: 'Fixture suite pack', note: 'The platform provides suite-cli.', skills: ['one'] },
    ],
  }
}

export function fixture(
  preset: SuiteCatalogEntry = suitePreset(),
  extra: readonly SuiteCatalogEntry[] = [],
  plugin?: {
    readonly port: import('../../src/use-cases/suite-entry-kinds.js').PluginSuitePort &
      import('../../src/use-cases/suite-entry-kinds.js').PluginSuiteUpdatePort &
      Pick<import('../../src/use-cases/suite-plugins.js').SuitePlugins, 'prepareCatalogPlugin'>
    readonly store: import('../../src/ports/plugin-library.js').PluginLibraryStorePort
  },
) {
  const members = [
    { ...actor, admin: true, disabled: false, groupId: 'admins', hasLocalPassword: true, email: '', createdAt: 0, updatedAt: 0 },
    {
      ...actor,
      username: 'member',
      spaceId: 'm',
      admin: false,
      disabled: false,
      hasLocalPassword: true,
      email: '',
      createdAt: 0,
      updatedAt: 0,
      groupId: 'team',
    },
  ]
  const groups = [
    { id: 'admins', name: 'Administrators', kind: 'admin' as const, isDefault: false, memberCount: 1 },
    { id: 'team', name: 'Team', kind: 'ordinary' as const, isDefault: true, memberCount: 1 },
  ]
  const accounts = { get: async (name: string) => members.find(row => row.username === name), list: async () => members, listGroups: async () => groups }
  const assignments = () => {
    const rows = new Map<string, readonly string[]>()
    return {
      rows,
      distinctNames: () => [...new Set([...rows.values()].flat())],
      get: (id: string) => rows.get(id) ?? [],
      set: (id: string, names: readonly string[]) => {
        rows.set(id, names)
      },
      retain: (ids: readonly string[], keep: readonly string[]) => {
        for (const id of ids)
          rows.set(
            id,
            (rows.get(id) ?? []).filter(name => keep.includes(name)),
          )
      },
    }
  }
  const libraryRows = new Map<string, LibrarySkill>(),
    packRows = new Map<string, SkillPack>(),
    dependencyRows = new Map<string, RuntimeDependency>(),
    executionRows = new Map<string, ExecutionConfiguration>()
  const granted = assignments(),
    choices = assignments(),
    packGrants = assignments(),
    packSelections = assignments()
  const collections: string[][] = []
  let failRemoved: string | undefined
  let failGit = false,
    mismatch = false,
    collected = 0,
    failPack = false,
    failExecutionRemoval = false
  const skillStore = {
    list: () => structuredClone([...libraryRows.values()]),
    save: (row: LibrarySkill) => {
      libraryRows.set(row.name, structuredClone(row))
    },
    remove: (name: string) => {
      libraryRows.delete(name)
      granted.retain(
        groups.map(row => row.id),
        [...libraryRows.keys()],
      )
      choices.retain(
        members.map(row => row.spaceId),
        [...libraryRows.keys()],
      )
      for (const [key, pack] of packRows) packRows.set(key, { ...pack, skills: pack.skills.filter(skill => skill !== name) })
    },
  }
  const packState = {
    store: {
      list: () => structuredClone([...packRows.values()]),
      save: (row: SkillPack) => {
        packRows.set(row.name, structuredClone(row))
      },
      remove: (name: string) => {
        packRows.delete(name)
        packGrants.retain(
          groups.map(row => row.id),
          [...packRows.keys()],
        )
        packSelections.retain(
          members.map(row => row.spaceId),
          [...packRows.keys()],
        )
      },
    },
    grants: packGrants,
    selections: packSelections,
  }
  const artifacts = {
    createNote: async (name: string, description: string) => ({ name, description, markdown: 'note', files: ['SKILL.md'], hash: `note-${name}` }),
    accept: async () => {
      throw new Error('unused')
    },
    newToken: () => 'token',
    read: async () => ({ markdown: '', files: [] }),
    collect: async (keep: readonly string[]) => {
      collections.push([...keep])
    },
    acceptGit: async (source: { ref: string }) => {
      if (failGit) throw new Error('git clone failed')
      const listed = [...new Set(presets().flatMap(entry => entry.items.flatMap(item => (item.kind === 'skill' ? item.names : []))))]
      const available = mismatch ? ['other'] : listed
      // Another pinned commit yields different content, so an update re-imports changed skills.
      const hash = (name: string) => (source.ref === commit ? `hash-${name}` : `hash-${name}-${source.ref.slice(0, 4)}`)
      const candidates: SkillImportCandidates = {
        failures: [],
        candidates: available.map(name => ({
          name,
          description: `${name} skill`,
          markdown: `# ${name}`,
          files: ['SKILL.md'],
          hash: hash(name),
          path: `skills/${name}/SKILL.md`,
          internal: false,
          orchestration: false,
          warnings: [],
          source: {
            url: 'https://git.example/repository',
            subpath: 'skills',
            ref: source.ref,
            path: `skills/${name}/SKILL.md`,
            commit: source.ref,
            contentHash: hash(name),
          },
        })),
        packs: [],
      }
      return candidates
    },
  }
  const executionStore = {
    get: async (owner: string) => structuredClone(executionRows.get(owner)),
    save: async (owner: string, value: ExecutionConfiguration) => {
      executionRows.set(owner, structuredClone(value))
    },
    list: async () => [...executionRows].map(([owner, configuration]) => ({ owner, configuration: structuredClone(configuration) })),
    remove: async (owner: string) => {
      executionRows.delete(owner)
    },
  }
  const effective = new MemberEffectiveSkills(accounts, skillStore, granted, choices, packState)
  const membership = new SkillMembership(
    accounts,
    asyncSkillFacts(skillStore),
    asyncSkillFacts(granted),
    asyncSkillFacts(choices),
    effective,
    {
      synchronize: async () => {
        if (failRemoved && !libraryRows.has(failRemoved)) {
          failRemoved = undefined
          throw new Error('distribution failed')
        }
      },
    },
    undefined,
    asyncSkillPackFacts(packState),
  )
  const library = new SkillLibrary(
    accounts,
    asyncSkillFacts(skillStore),
    artifacts,
    { now: () => 1 },
    membership,
    undefined,
    ['bundled-skill'],
    asyncSkillPackFacts(packState),
    {
      run: operation =>
        operation({
          library: asyncSkillFacts(skillStore),
          packs: asyncSkillPackFacts(packState),
          grants: asyncSkillFacts(granted),
          selections: asyncSkillFacts(choices),
        }),
    },
  )
  const packs = new SkillPacks(
    accounts,
    asyncSkillFacts(skillStore),
    asyncSkillPackFacts(packState),
    asyncSkillFacts(granted),
    library,
    { createNote: async (name, description) => ({ name, description, markdown: 'note', files: ['SKILL.md'], hash: `note-${name}` }) },
    { now: () => 1 },
    ['bundled-skill'],
    asyncSkillFacts(choices),
  )
  const runtimeHooks: { collect?: (retained: readonly string[]) => Promise<void> } = {}
  const dependencies = new RuntimeDependencies(
    accounts,
    {
      view: { list: () => structuredClone([...dependencyRows.values()]), version: () => JSON.stringify(structuredClone([...dependencyRows.values()])) },
      list: async () => structuredClone([...dependencyRows.values()]),
      save: async (row: RuntimeDependency) => {
        dependencyRows.set(row.name, structuredClone(row))
      },
      remove: async (name: string) => {
        dependencyRows.delete(name)
      },
    },
    {
      isolated: true,
      recover: async () => {},
      identity: definition => definition.prepareCommand,
      collect: async retained => {
        await runtimeHooks.collect?.(retained)
        collected++
      },
      prepare: async definition =>
        ({
          id: `version-${definition.name}`,
          identity: definition.prepareCommand,
          directory: '/private',
          mountedPath: '/mounted',
          commands: [definition.name],
          commandPaths: {},
          pathDirectories: definition.pathDirectories,
          bytes: 1,
          isolated: true,
          checks: [],
          log: 'prepared',
        }) satisfies RuntimeDependencyVersion,
    },
    { now: () => 1 },
    new RuntimeDependencyConsumers(asyncSkillFacts(skillStore), executionStore, undefined, plugin?.store),
  )
  const execution = new ExecutionAdministration(
    accounts,
    { get: id => (libraryRows.has(id.replace(/^skill:/u, '')) ? { id, version: 'v1' } : undefined), owns: async () => true },
    executionStore,
    async () => {},
    undefined,
    undefined,
    dependencies,
  )
  const storage = memorySuiteStorage(
    accounts,
    {
      ...emptySuiteFacts(),
      skills: libraryRows,
      packs: packRows,
      runtime: dependencyRows,
      execution: executionRows,
      grants: granted.rows,
      choices: choices.rows,
      packGrants: packGrants.rows,
      packChoices: packSelections.rows,
    },
    {
      packSave: () => {
        if (failPack) throw new BusinessRuleError('invalid', 'pack write failed', 'skill-pack-invalid')
      },
      executionRemove: () => {
        if (failExecutionRemoval) throw Error('execution retirement unavailable')
      },
    },
  )
  const stateSnapshot = (): SuiteInstallState => ({
    installs: [...storage.facts.installs.values()].map(row => structuredClone(row.record)),
    requests: [...storage.facts.requests.keys()],
  })
  let catalog: readonly SuiteCatalogEntry[] = [preset, ...extra]
  const presets = () => catalog
  const build = () =>
    new SuiteCatalog(accounts, fixtureGallery(catalog), storage, dependencies, { now: () => 1 }, 'amd64', library, packs, execution, plugin?.port)
  let suites = build()
  return {
    get suites() {
      return suites
    },
    /** A platform upgrade: the same stores, a catalog with new entry versions. */
    upgrade(next: readonly SuiteCatalogEntry[]) {
      catalog = next
      suites = build()
    },
    storage,
    library,
    packs,
    dependencies,
    execution,
    libraryRows,
    packRows,
    dependencyRows,
    runtimeHooks,
    executionRows,
    packGrants,
    packSelections,
    granted,
    choices,
    get state() {
      return stateSnapshot()
    },
    set state(next: SuiteInstallState) {
      storage.facts.installs.clear()
      for (const record of next.installs) storage.facts.installs.set(record.id, { record: structuredClone(record), revision: `seed-${record.id}` })
      storage.facts.requests.clear()
      for (const requestId of next.requests ?? []) {
        const record = next.installs.find(row => row.requestId === requestId)
        storage.facts.requests.set(requestId, {
          requestId,
          revision: `seed-${requestId}`,
          result: { id: record?.id ?? 'removed', version: record?.version ?? '1', status: record?.status === 'installed' ? 'complete' : 'pending' },
        })
      }
    },
    failDistributionOnRemoval(name: string) {
      failRemoved = name
    },
    fail() {
      failGit = true
    },
    mismatch() {
      mismatch = true
    },
    failPack() {
      failPack = true
    },
    restorePack() {
      failPack = false
    },
    failExecutionRemoval(value: boolean) {
      failExecutionRemoval = value
    },
    get collected() {
      return collected
    },
    /** Skill artifact hashes each library collection kept. */
    collections,
    record: () => stateSnapshot().installs.find(row => row.id === 'fixture-suite'),
    async settled(status: 'installed' | 'failed') {
      await expect.poll(() => stateSnapshot().installs.find(row => row.id === 'fixture-suite')?.status).toBe(status)
    },
  }
}
