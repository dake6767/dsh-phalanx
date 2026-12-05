import { expect, it } from 'vitest'
import { pluginCompatibilityPredecessors } from '../src/adapters/runtime-revision.js'
import { PluginCompatibility } from '../src/use-cases/plugin-compatibility.js'
import { PluginLibrary } from '../src/use-cases/plugin-library.js'
import { PluginPreparationError, type LibraryPlugin, type PreparedPlugin } from '../src/domain/plugin-library.js'

const revision = '9c2670d3bce5275e0d1610272958121af87787bb'
const target = `0.1.48/${revision}`

it.each([
  ['0.1.47', false],
  ['0.1.46', false],
  ['0.1.45', false],
  ['0.1.44', false],
  ['0.1.39', true],
] as const)('carries forward a verified %s preparation with equivalent checks', async (version, failedCandidate) => {
  const current: PreparedPlugin = {
    packageName: 'plugin',
    version: '1.0.0',
    artifact: 'artifacts/existing',
    integrity: 'existing-integrity',
    runtimeRevision: revision,
    title: 'Plugin',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  let row: LibraryPlugin = {
    packageName: current.packageName,
    version: current.version,
    source: { kind: 'npm' },
    checkedFor: `${version}/${revision}`,
    stage: 'available',
    current,
    published: true,
    ...(failedCandidate ? { replacement: { packageName: current.packageName, version: '2.0.0', stage: 'failed' as const, prepared: null } } : {}),
  }
  const compatibility = new PluginCompatibility(
    {
      list: async () => [row],
      save: async next => {
        row = next
      },
      remove: async () => {},
    },
    {
      prepare: async () => {
        throw new Error('The verified artifact must be reused')
      },
    },
    target,
    pluginCompatibilityPredecessors(target),
  )
  await compatibility.recover()
  expect(row).toMatchObject({ current, checkedFor: target, stage: 'available', published: true })
  if (failedCandidate) expect(row.replacement).toMatchObject({ stage: 'failed', prepared: null })
})

it('limits verified preparations to their reviewed platform and runtime pairs', () => {
  expect(pluginCompatibilityPredecessors(`0.1.44/${revision}`)).toContain(`0.1.43/${revision}`)
  expect(pluginCompatibilityPredecessors(`0.1.44/${revision}`)).not.toContain(`0.1.44/${revision}`)
  expect(pluginCompatibilityPredecessors(`0.1.45/${revision}`)).toContain(`0.1.44/${revision}`)
  expect(pluginCompatibilityPredecessors(target)).not.toContain(target)
  expect(pluginCompatibilityPredecessors(`0.1.49/${revision}`)).toEqual([])
  expect(pluginCompatibilityPredecessors('0.1.48/' + '0'.repeat(40))).toEqual([])
  expect(pluginCompatibilityPredecessors(target + '/extra')).toEqual([])
})

it('rechecks retained bytes once per platform/runtime upgrade, isolates failures, and restores publication on compatible replacement', async () => {
  const prepared: PreparedPlugin = {
    packageName: 'compatible',
    version: '1.0.0',
    integrity: 'sha512-original',
    artifact: 'artifacts/original',
    runtimeRevision: 'old',
    title: 'Plugin',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  const catalogArchiveUrl = 'https://github.com/fixture/plugin/releases/download/v1.0.0/plugin.tgz'
  const rows = new Map(
    ['compatible', 'incompatible'].map(packageName => [
      packageName,
      {
        source: { kind: packageName === 'compatible' ? 'upload' : 'npm' },
        packageName,
        version: '1.0.0',
        current: { ...prepared, packageName, ...(packageName === 'compatible' ? { catalogArchiveUrl } : {}) },
        stage: 'available',
        published: true,
      } as LibraryPlugin,
    ]),
  )
  const store = {
    list: async () => [...rows.values()],
    save: async (row: LibraryPlugin) => {
      rows.set(row.packageName, row)
    },
    remove: async (name: string) => {
      rows.delete(name)
    },
  }
  const calls: string[] = []
  const preparer = {
    prepare: async (input: import('../src/domain/plugin-library.js').PluginCandidate) => {
      calls.push(input.packageName)
      if (input.version === '1.0.0') expect(input.retainedIntegrity).toBe('sha512-original')
      if (input.packageName === 'incompatible' && input.version === '1.0.0') throw new PluginPreparationError('plugin-precheck-failed')
      return { ...prepared, ...input, integrity: input.version === '1.0.0' ? prepared.integrity : 'sha512-new', runtimeRevision: 'new' }
    },
  }
  const compatibility = new PluginCompatibility(store, preparer, 'release/new')
  await compatibility.recover()
  expect(rows.get('compatible')).toMatchObject({
    source: { kind: 'upload' },
    stage: 'available',
    published: true,
    current: { runtimeRevision: 'new', catalogArchiveUrl },
    checkedFor: 'release/new',
  })
  expect(rows.get('incompatible')).toMatchObject({
    source: { kind: 'npm' as const },
    stage: 'failed',
    incompatible: true,
    published: false,
    restorePublication: true,
    current: { integrity: 'sha512-original' },
  })
  await compatibility.recover()
  expect(calls).toHaveLength(2)
  const actor = { username: 'admin', spaceId: 'space', sessionEpoch: 0 }
  const library = new PluginLibrary(
    { get: async () => ({ ...actor, admin: true, groupId: 'admin', hasLocalPassword: true, email: '', disabled: false, createdAt: 0, updatedAt: 0 }) },
    store,
    preparer,
    undefined,
    { impact: async () => ({ groups: 2, members: 3 }), revoke: async () => {} },
    'release/new',
  )
  await library.replace(actor, { packageName: 'incompatible', version: '2.0.0' })
  await library.drain()
  await library.select(actor, 'incompatible', (await library.impact(actor, 'incompatible')).revision)
  expect(rows.get('incompatible')).toMatchObject({
    source: { kind: 'npm' as const },
    stage: 'available',
    published: true,
    checkedFor: 'release/new',
    current: { version: '2.0.0' },
  })
  expect(rows.get('incompatible')?.incompatible).toBeUndefined()
})

it('resumes interrupted checks, checks candidates too, and rejects changed archive identities', async () => {
  const current = {
    packageName: 'plugin',
    version: '1.0.0',
    integrity: 'pinned',
    artifact: 'artifacts/pinned',
    runtimeRevision: 'old',
    title: '',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  let row: LibraryPlugin = {
    source: { kind: 'npm' },
    packageName: 'plugin',
    version: '1.0.0',
    stage: 'prechecking',
    current,
    published: false,
    restorePublication: true,
    replacement: { packageName: 'plugin', version: '2.0.0', stage: 'available', prepared: { ...current, version: '2.0.0' } },
  }
  const store = {
    list: async () => [row],
    save: async (value: LibraryPlugin) => {
      row = value
    },
    remove: async () => {},
  }
  await new PluginCompatibility(
    store,
    { prepare: async input => ({ ...current, ...input, integrity: 'changed', runtimeRevision: 'new' }) },
    'release/new',
  ).recover()
  expect(row).toMatchObject({
    stage: 'failed',
    incompatible: true,
    published: false,
    restorePublication: true,
    replacement: { stage: 'failed', prepared: null },
  })
  expect(row.current?.integrity).toBe('pinned')
})

it('does not bypass historical identities when a failed candidate is checked after upgrading', async () => {
  const prepared = {
    packageName: 'plugin',
    version: '1.0.0',
    integrity: 'original',
    artifact: 'artifacts/original',
    runtimeRevision: 'old',
    title: '',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  let row: LibraryPlugin = {
    source: { kind: 'npm' as const },
    packageName: 'plugin',
    version: '1.0.0',
    current: prepared,
    stage: 'available',
    published: false,
    identities: { '2.0.0': 'known-candidate' },
    replacement: { packageName: 'plugin', version: '2.0.0', stage: 'failed', prepared: null },
  }
  await new PluginCompatibility(
    {
      list: async () => [row],
      save: async value => {
        row = value
      },
      remove: async () => {},
    },
    { prepare: async input => ({ ...prepared, ...input, integrity: input.version === '2.0.0' ? 'changed' : 'original' }) },
    'new',
  ).recover()
  expect(row.replacement).toMatchObject({ stage: 'failed', prepared: null })
  expect(row.identities?.['2.0.0']).toBe('known-candidate')
})

it('propagates cleanup failures and waits for a cancelled precheck before shutdown', async () => {
  let row: LibraryPlugin = { source: { kind: 'npm' as const }, packageName: 'plugin', version: '1.0.0', current: null, stage: 'failed', published: false }
  const store = {
    list: async () => [row],
    save: async (value: LibraryPlugin) => {
      row = value
    },
    remove: async () => {},
  }
  const broken = new PluginCompatibility(
    store,
    {
      prepare: async () => {
        throw new PluginPreparationError('plugin-cleanup-failed')
      },
    },
    'new',
  )
  await expect(broken.recover()).rejects.toMatchObject({ code: 'plugin-cleanup-failed' })
  expect(row.checkedFor).toBeUndefined()
  let started!: () => void
  const begin = new Promise<void>(resolve => {
    started = resolve
  })
  let cleaned = false
  const running = new PluginCompatibility(
    store,
    {
      prepare: async (_input, _progress, signal) => {
        started()
        await new Promise<void>(resolve =>
          signal.addEventListener(
            'abort',
            () => {
              cleaned = true
              resolve()
            },
            { once: true },
          ),
        )
        signal.throwIfAborted()
        throw Error('unreachable')
      },
    },
    'new',
  )
  const result = running.recover().catch(error => error)
  await begin
  await running.stop()
  expect(cleaned).toBe(true)
  expect((await result).name).toBe('AbortError')
  expect(row.checkedFor).toBeUndefined()
})

it('preserves cancellation of automatic publication during retry progress and completion', async () => {
  const prepared = {
    packageName: 'plugin',
    version: '1.0.0',
    integrity: 'original',
    artifact: 'artifacts/original',
    runtimeRevision: 'old',
    title: '',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  let row: LibraryPlugin = {
    source: { kind: 'npm' as const },
    packageName: 'plugin',
    version: '1.0.0',
    current: prepared,
    stage: 'failed',
    published: false,
    incompatible: true,
    restorePublication: true,
  }
  let finish!: () => void
  const ready = new Promise<void>(resolve => {
    finish = resolve
  })
  const actor = { username: 'admin', spaceId: 'space', sessionEpoch: 0 }
  const library = new PluginLibrary(
    { get: async () => ({ ...actor, admin: true, groupId: 'admin', hasLocalPassword: true, email: '', disabled: false, createdAt: 0, updatedAt: 0 }) },
    {
      list: async () => [row],
      save: async value => {
        row = value
      },
      remove: async () => {},
    },
    {
      prepare: async (_input, progress) => {
        await ready
        await progress('prechecking')
        return prepared
      },
    },
  )
  await library.add(actor, { packageName: 'plugin', version: '1.0.0' }, true)
  row = { ...row, restorePublication: false }
  finish()
  await library.drain()
  expect(row).toMatchObject({ published: false, restorePublication: false, stage: 'available' })
})

it('reports persistence failures through shutdown instead of treating them as cancellation', async () => {
  const failure = new Error('disk unavailable')
  const compatibility = new PluginCompatibility(
    {
      list: async () => [{ source: { kind: 'npm' as const }, packageName: 'plugin', version: '1.0.0', stage: 'failed', current: null, published: false }],
      save: async () => {
        throw failure
      },
      remove: async () => {},
    },
    {
      prepare: async () => {
        throw Error('not reached')
      },
    },
    'new',
  )
  await expect(compatibility.recover()).rejects.toBe(failure)
  await expect(compatibility.stop()).rejects.toBe(failure)
})

it('completes a persisted administrator first-add source record after preparation was interrupted by restart', async () => {
  const actor = { username: 'administrator', spaceId: 'original-account', sessionEpoch: 0 }
  let row: LibraryPlugin = {
    source: { kind: 'npm' as const },
    packageName: 'new-package',
    version: '1.0.0',
    stage: 'failed',
    current: null,
    published: false,
    pendingAdministrator: { actor, submittedAt: 123 },
  }
  const store = {
    list: async () => [row],
    save: async (value: LibraryPlugin) => {
      row = structuredClone(value)
    },
    remove: async () => {},
  }
  const prepared: PreparedPlugin = {
    packageName: row.packageName,
    version: row.version,
    integrity: 'pinned',
    artifact: 'artifact',
    runtimeRevision: 'runtime',
    title: '',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  await new PluginCompatibility(store, { prepare: async () => prepared }, 'platform/runtime').recover()
  expect(row).toMatchObject({
    stage: 'available',
    provenance: {
      maintainer: null,
      versions: [{ source: 'administrator', contributor: { username: 'administrator', spaceId: 'original-account' }, submittedAt: 123, version: '1.0.0' }],
    },
  })
  expect(row.pendingAdministrator).toBeUndefined()
  await new PluginCompatibility(store, { prepare: async () => prepared }, 'next/runtime').recover()
  expect(row.provenance?.versions).toHaveLength(1)
})

it('rechecks the selected and staged GitHub archives independently when their package versions match', async () => {
  const current: PreparedPlugin = {
    packageName: 'plugin',
    version: '1.0.0',
    integrity: 'old-checked',
    artifact: 'artifacts/old',
    sourceCommit: 'a'.repeat(40),
    runtimeRevision: 'old-runtime',
    title: '',
    description: '',
    bundlePatch: '[]',
    dependencies: {},
  }
  const staged = { ...current, integrity: 'new-checked', artifact: 'artifacts/new', sourceCommit: 'b'.repeat(40) }
  let row: LibraryPlugin = {
    source: { kind: 'github', repository: 'example/plugin' },
    packageName: current.packageName,
    version: current.version,
    current,
    stage: 'available',
    published: true,
    replacement: { packageName: staged.packageName, version: staged.version, stage: 'available', prepared: staged },
  }
  await new PluginCompatibility(
    {
      list: async () => [row],
      save: async value => {
        row = value
      },
      remove: async () => {},
    },
    {
      prepare: async input => ({
        ...(input.retainedIntegrity === current.integrity ? current : staged),
        runtimeRevision: 'new-runtime',
      }),
    },
    'new',
  ).recover()
  expect(row).toMatchObject({
    stage: 'available',
    published: true,
    current: { ...current, runtimeRevision: 'new-runtime' },
    replacement: { stage: 'available', prepared: { ...staged, runtimeRevision: 'new-runtime' } },
  })
})
