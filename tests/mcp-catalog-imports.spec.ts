import type { McpCatalogSnapshot, McpPreset } from '../src/domain/mcp-catalog.js'
import { signedMcpEntries } from './fixtures/mcp-catalog-online.js'
import { compileMcpCatalogDeclaration } from '../src/domain/mcp-catalog-declaration.js'
import { withSuiteCatalogContentHash } from '../src/domain/suite-catalog-document.js'
import { checkUnsignedSuiteCatalog } from '../src/domain/suite-catalog-reader.js'
import { mcpPresets } from './fixtures/legacy-mcp-catalog.js'
import { asyncMcpFacts } from './fixtures/async-mcp-facts.js'
import { mcpWriteInput } from '../src/domain/mcp-service.js'
import { expect, it, vi } from 'vitest'
import { PlatformDatabaseError } from '../src/domain/platform-database.js'
import { McpConnectionTest } from '../src/use-cases/mcp-connection-test.js'
import { McpCatalogImports } from '../src/use-cases/mcp-catalog-imports.js'
import { McpSharedRuntime } from '../src/use-cases/mcp-shared-runtime.js'
import { ExecutionControl } from '../src/use-cases/execution-control.js'
import { DEFAULT_EXECUTION_LIMITS } from '../src/domain/execution-control.js'
import { McpServices } from '../src/use-cases/mcp-services.js'
import type { McpState } from '../src/domain/mcp-service.js'

function fixture(synchronize: () => Promise<void> = async () => {}, runtime?: import('../src/ports/mcp-services.js').McpRuntimePort) {
  let state: McpState = { services: [], grants: {} }
  const accounts = ['admin', 'member'].map(username => ({
    username,
    spaceId: username,
    admin: username === 'admin',
    groupId: username === 'admin' ? 'admins' : 'members',
    disabled: false,
    sessionEpoch: 0,
    hasLocalPassword: true,
    email: '',
    createdAt: 0,
    updatedAt: 0,
  }))
  const groups = [
    { id: 'admins', name: 'Admins', kind: 'admin' as const, isDefault: false, memberCount: 1 },
    { id: 'members', name: 'Members', kind: 'ordinary' as const, isDefault: true, memberCount: 1 },
  ]
  const store = {
    read: () => structuredClone(state),
    write: async (next: McpState) => {
      state = structuredClone(next)
    },
  }
  const create = (presets: readonly McpPreset[] | (() => Promise<McpCatalogSnapshot>) = mcpPresets) =>
    new McpServices(
      { get: async name => accounts.find(row => row.username === name), list: async () => accounts, listGroups: async () => groups },
      asyncMcpFacts(store),
      { synchronize },
      runtime,
      presets,
    )
  return { service: create(), create, actor: { username: 'admin', spaceId: 'admin', sessionEpoch: 0 }, accounts, stored: store.read }
}
const input = { presetId: 'amap', name: 'p-map', credential: 'fixture-map-key', requestId: 'test-import-request-0001' }
it('admits only the declared optional MCP credential and requires its platform floor', async () => {
  const [base] = signedMcpEntries()
  if (base?.kind !== 'mcp') throw new Error('Invalid fixture')
  const binding = { label: { en: 'API key', 'zh-CN': '密钥' }, in: 'headers', name: 'Authorization', template: 'Bearer {credential}' }
  const read = (fields: Record<string, unknown>, platform = '>=0.1.44', version = '0.1.44') => {
    const entry = withSuiteCatalogContentHash({
      ...base,
      engines: { platform },
      adapters: [{ name: 'mcp-remote-http', params: { url: 'https://docs.example.test/mcp', credential: { ...binding, ...fields } } }],
    })
    const result = checkUnsignedSuiteCatalog({ format: 1, publishedAt: '2026-11-25T00:00:00Z', entries: [entry] }, version)
    if (result.status !== 'ok') throw new Error('Invalid catalog fixture')
    return result
  }
  const optional = read({ optional: true })
  expect(optional.mcp?.[0]?.entry).toMatchObject({ credentialOptional: true, credentialLabel: binding.label })
  expect(read({}).mcp?.[0]?.entry).not.toHaveProperty('credentialOptional')
  for (const fields of [{ optional: false }, { optional: 'true' }, { optional: true, extra: true }]) {
    expect(read(fields).rejected).toMatchObject([{ reason: 'invalid-adapter-params' }])
  }
  expect(read({ optional: true }, '>=0.1.37').rejected).toMatchObject([{ reason: 'invalid-entry' }])
  expect(read({ optional: true }, '>=0.1.44', '0.1.43').rejected).toMatchObject([{ reason: 'needs-platform-upgrade' }])
  const { create, actor, stored } = fixture()
  const service = create(optional.mcp!)
  const preset = optional.mcp![0]!.entry
  await service.importCatalog(actor, { ...input, version: preset.version, contentHash: preset.contentHash, credential: '' })
  expect(stored().services[0]).not.toHaveProperty('credential')
  expect((await service.list(actor))[0]).toMatchObject({ credentialConfigured: false, catalogCredentialSlot: true, catalog: { credentialOptional: true } })
})
it('imports a private preset once across refresh and restart, allows explicit copies and keeps deleted requests retired', async () => {
  const { service, create, actor } = fixture()
  await service.importCatalog(actor, input)
  const restarted = create()
  await restarted.importCatalog(actor, input)
  expect(await restarted.list(actor)).toHaveLength(1)
  expect((await restarted.list(actor))[0]).toMatchObject({
    name: 'p-map',
    url: 'https://mcp.amap.com/mcp',
    catalog: { id: 'amap', version: '1', status: 'testing' },
    query: [{ name: 'key', configured: true, last4: 'ial}' }],
    credentialConfigured: true,
    published: false,
  })
  expect(JSON.stringify(await restarted.list(actor))).not.toContain('fixture-map-key')
  expect(await restarted.effective('admin')).toEqual([])
  expect(await restarted.effective('member')).toEqual([])
  await expect(restarted.publish(actor, 'p-map', true)).rejects.toThrow()
  await restarted.importCatalog(actor, { ...input, name: 'p-map-copy', requestId: 'test-import-request-0002' })
  expect((await restarted.catalog(actor)).entries[0]).toMatchObject({ id: 'amap', imported: 2 })
  await restarted.remove(actor, 'p-map')
  await expect(restarted.importCatalog(actor, input)).rejects.toThrow()
  expect((await restarted.list(actor)).map(row => row.name)).toEqual(['p-map-copy'])
})
it('locks preset configuration at the service boundary without binding manually named services', async () => {
  const { service, actor } = fixture()
  await service.importCatalog(actor, input)
  const saved = (await service.list(actor))[0]!
  for (const changed of [
    { url: 'https://other.example.test' },
    { run: { location: 'shared' as const, command: 'node', args: [], env: [], prepareCommand: '' } },
    { query: [{ name: 'key', value: 'real-key' }] },
    { headers: [{ name: 'Authorization', value: 'Bearer {credential}' }] },
    { description: 'Changed' },
    { credentials: { extra: 'secret' } },
  ]) {
    await expect(service.save(actor, { ...mcpWriteInput(saved), ...changed })).rejects.toThrow()
  }
  await service.grant(actor, 'members', ['p-map'])
  expect(await service.effective('member')).toEqual([])
  await service.recordTest(actor, 'p-map', (await service.diagnostic('admin', 'p-map')).generation, [{ name: 'maps_weather', inputSchema: {} }])
  expect(await service.effective('member')).toHaveLength(1)
  await service.save(
    actor,
    { ...mcpWriteInput((await service.list(actor))[0]!), name: 'p-renamed', credential: 'rotated-key', disabledTools: ['maps_weather'] },
    false,
    'p-map',
  )
  expect((await service.list(actor))[0]).toMatchObject({
    name: 'p-renamed',
    catalog: { id: 'amap', status: 'failed' },
    testStatus: 'untested',
    disabledTools: ['maps_weather'],
  })
  expect(await service.effective('member')).toEqual([])
  await service.importCatalog(actor, input)
  expect(await service.list(actor)).toHaveLength(1)
  await service.save(actor, { name: 'p-amap', description: 'Manual', url: 'https://custom.example.test' })
  await service.save(actor, { name: 'p-amap', description: 'Manual', url: 'https://changed.example.test' })
  expect((await service.list(actor)).find(row => row.name === 'p-amap')?.catalog).toBeUndefined()
})

it('automatically tests imports, exposes durable progress and retries a failure without another service', async () => {
  const { service, create, actor } = fixture()
  let release!: () => void,
    entered!: () => void,
    failing = true
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    started = new Promise<void>(resolve => {
      entered = resolve
    })
  const imports = new McpCatalogImports(
    service,
    new McpConnectionTest(service, {
      probe: async () => {
        entered()
        await gate
        if (failing) throw Error('secret upstream detail')
        return [{ name: 'maps_weather', inputSchema: {} }]
      },
    }),
  )
  await imports.import(actor, input)
  await started
  expect((await create().list(actor))[0]?.catalog?.status).toBe('testing')
  release()
  await imports.drain()
  expect((await service.list(actor))[0]).toMatchObject({ catalog: { status: 'failed' }, testStatus: 'failed' })
  await expect(service.publish(actor, input.name, true)).rejects.toThrow()
  failing = false
  await imports.retry(actor, input.name)
  await imports.drain()
  expect(await service.list(actor)).toHaveLength(1)
  expect((await service.list(actor))[0]).toMatchObject({ catalog: { status: 'ready' }, testStatus: 'passed' })
  expect(await service.effective('admin')).toEqual([])
})
it('invalidates in-flight results after rotation, deletion and administrator revocation and recovers interruption', async () => {
  const { service, create, actor, accounts } = fixture()
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    started = new Promise<void>(resolve => {
      entered = resolve
    })
  const imports = new McpCatalogImports(
    service,
    new McpConnectionTest(service, {
      probe: async () => {
        entered()
        await gate
        return [{ name: 'stale', inputSchema: {} }]
      },
    }),
  )
  await imports.import(actor, input)
  await started
  await service.save(actor, { ...mcpWriteInput((await service.list(actor))[0]!), credential: 'new-key' })
  release()
  await imports.drain()
  expect((await service.list(actor))[0]).toMatchObject({ catalog: { status: 'failed' }, testStatus: 'untested', tools: [] })
  await service.beginCatalogTest(actor, input.name)
  const restarted = create()
  await restarted.interruptCatalogTests()
  expect((await restarted.list(actor))[0]?.catalog?.status).toBe('failed')
  await service.remove(actor, input.name)
  await imports.retry(actor, input.name).catch(() => undefined)
  expect(await service.list(actor)).toEqual([])
  await service.importCatalog(actor, { ...input, requestId: 'another-import-request' })
  accounts[0]!.admin = false
  await expect(imports.retry(actor, input.name)).rejects.toThrow()
  accounts[0]!.admin = true
  expect((await service.list(actor))[0]?.catalog?.status).toBe('testing')
})

it('makes a persisted import retryable when projection fails before its probe can start', async () => {
  let failing = true
  const { service, actor } = fixture(async () => {
    if (failing) throw Error('projection unavailable')
  })
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'weather', inputSchema: {} }] }))
  await expect(imports.import(actor, input)).rejects.toThrow()
  expect((await service.list(actor))[0]?.catalog?.status).toBe('failed')
  failing = false
  await imports.retry(actor, input.name)
  await imports.drain()
  expect((await service.list(actor))[0]?.catalog?.status).toBe('ready')
})
it('makes a persisted import retryable when its administrator is revoked during projection', async () => {
  let revoke = () => {}
  const { service, actor, accounts } = fixture(async () => {
    revoke()
  })
  revoke = () => {
    accounts[0]!.admin = false
  }
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'weather', inputSchema: {} }] }))
  await imports.import(actor, input)
  await imports.drain()
  accounts[0]!.admin = true
  expect((await service.list(actor))[0]?.catalog?.status).toBe('failed')
})

it('imports 12306 without a key and waits for prepared dependencies before automatic discovery', async () => {
  let stage: 'preparing' | 'ready' | 'failed' = 'preparing',
    probed = false
  const runtime = {
    ready: () => (stage === 'ready' ? { directory: '/prepared' } : undefined),
    view: () => ({ stage, updatedAt: 1, log: '' }),
    changed: async () => {},
    restart: () => {},
  }
  const { service, actor } = fixture(undefined, runtime)
  const imports = new McpCatalogImports(
    service,
    new McpConnectionTest(service, {
      probe: async () => {
        probed = true
        return [{ name: 'get-tickets', inputSchema: {} }]
      },
    }),
  )
  await imports.import(actor, { presetId: '12306', name: 'p-trains', credential: '', requestId: 'train-import-request-01' })
  expect((await service.list(actor))[0]).toMatchObject({
    catalog: { id: '12306', status: 'preparing' },
    credentialConfigured: false,
    run: { location: 'shared', command: 'node' },
  })
  expect(probed).toBe(false)
  stage = 'ready'
  await service.recover()
  await imports.drain()
  expect((await service.list(actor))[0]).toMatchObject({ catalog: { status: 'ready' }, testStatus: 'passed' })
  expect(probed).toBe(true)
  await imports.stop()
})
it('retains preparation failures for retry and settles waiting imports on removal and shutdown', async () => {
  let stage: 'preparing' | 'ready' | 'failed' = 'preparing'
  const runtime = {
    ready: () => (stage === 'ready' ? { directory: '/prepared' } : undefined),
    view: () => ({ stage, updatedAt: 1, log: '' }),
    changed: async () => {},
    restart: () => {
      stage = 'preparing'
    },
  }
  const { service, actor } = fixture(undefined, runtime)
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'get-tickets', inputSchema: {} }] }))
  const train = { presetId: '12306', name: 'p-trains', credential: '', requestId: 'train-import-request-02' }
  await imports.import(actor, train)
  stage = 'failed'
  await service.recover()
  await imports.drain()
  expect((await service.list(actor))[0]?.catalog?.status).toBe('failed')
  await expect(service.publish(actor, train.name, true)).rejects.toThrow()
  await imports.retry(actor, train.name)
  expect((await service.list(actor))[0]?.catalog?.status).toBe('preparing')
  stage = 'ready'
  await service.recover()
  await imports.drain()
  expect((await service.list(actor))[0]?.catalog?.status).toBe('ready')
  stage = 'preparing'
  await imports.import(actor, { ...train, name: 'p-other', requestId: 'train-import-request-03' })
  await service.remove(actor, 'p-other')
  await imports.drain()
  expect(await service.list(actor)).toHaveLength(1)
  await imports.import(actor, { ...train, name: 'p-stop', requestId: 'train-import-request-04' })
  await imports.stop()
  expect((await service.list(actor)).find(row => row.name === 'p-stop')?.catalog?.status).toBe('failed')
})
it('does not strand a preparation waiter when its completion projection fails', async () => {
  let ready = false,
    broken = false
  const runtime = {
    ready: () => (ready ? { directory: '/prepared' } : undefined),
    view: () => ({ stage: ready ? ('ready' as const) : ('preparing' as const), updatedAt: 1, log: '' }),
    changed: async () => {},
    restart: () => {},
  }
  const { service, actor } = fixture(async () => {
    if (broken) throw Error('projection failed')
  }, runtime)
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'get-tickets', inputSchema: {} }] }))
  try {
    await imports.import(actor, { presetId: '12306', name: 'p-trains', credential: '', requestId: 'train-import-request-05' })
    ready = true
    broken = true
    await expect(service.recover()).rejects.toThrow()
    await expect.poll(async () => (await service.list(actor))[0]?.catalog?.status, { timeout: 500 }).toBe('failed')
  } finally {
    broken = false
    await imports.stop()
  }
})

it('keeps two adopted train services independently authorized and in distinct sessions for one member', async () => {
  const { service, actor } = fixture(undefined, {
    ready: row => ({ directory: '/prepared/' + row.name }),
    view: () => ({ stage: 'ready', updatedAt: 1, log: '' }),
    changed: async () => {},
    restart() {},
  })
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'get-tickets', inputSchema: {} }] }))
  const live = new Set<string>()
  let count = 0
  const control = new ExecutionControl(
    { get: async () => DEFAULT_EXECUTION_LIMITS, async save() {} },
    { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
  )
  const shared = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async (row, _active, signal) => {
        live.add(row.name)
        return {
          target: { name: row.name, baseUrl: `http://127.0.0.1:${4000 + ++count}/mcp`, credential: '', headers: [] },
          closed: new Promise<number>(resolve =>
            signal.addEventListener(
              'abort',
              () => {
                live.delete(row.name)
                resolve(0)
              },
              { once: true },
            ),
          ),
        }
      },
    },
    control,
    { now: () => 0 },
    { start: () => () => {} },
    async (username, name, diagnostic) => await service.runtimeService(username, name, diagnostic),
  )
  try {
    for (const name of ['p-train-one', 'p-train-two'])
      await imports.import(actor, { presetId: '12306', name, credential: '', requestId: 'independent-import-' + name })
    await imports.drain()
    await service.grant(actor, 'members', ['p-train-one'])
    const one = await service.diagnostic('admin', 'p-train-one'),
      two = await service.diagnostic('admin', 'p-train-two')
    const first = await shared.connect('member', one, false)
    await expect(shared.connect('member', two, false)).rejects.toMatchObject({ code: 'not-ready' })
    expect(live).toEqual(new Set(['p-train-one']))
    await service.grant(actor, 'members', ['p-train-one', 'p-train-two'])
    const second = await shared.connect('member', two, false)
    expect(second.baseUrl).not.toBe(first.baseUrl)
    expect(await shared.connect('member', one, false)).toEqual(first)
    await service.grant(actor, 'members', ['p-train-two'])
    await shared.reconcile()
    expect(live).toEqual(new Set(['p-train-two']))
    expect(await shared.connect('member', two, false)).toEqual(second)
    await service.remove(actor, 'p-train-one')
    await shared.reconcile()
    expect(await shared.connect('member', two, false)).toEqual(second)
  } finally {
    await imports.stop()
    await shared.stop()
  }
})

it('keeps a catalog job pending through unavailable committed readiness and rechecks without an observer event', async () => {
  vi.useFakeTimers()
  const { service, actor } = fixture()
  const preparation = vi.spyOn(service, 'catalogPreparation').mockRejectedValueOnce(new PlatformDatabaseError('unavailable', 'View is refreshing'))
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'weather', inputSchema: {} }] }))
  try {
    await imports.import(actor, input)
    await vi.advanceTimersByTimeAsync(0)
    expect((await service.list(actor))[0]?.catalog?.status).toBe('testing')
    await vi.advanceTimersByTimeAsync(250)
    await imports.drain()
    expect(preparation).toHaveBeenCalledTimes(2)
    expect((await service.list(actor))[0]?.catalog?.status).toBe('ready')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await imports.stop()
    preparation.mockRestore()
    vi.useRealTimers()
  }
})

it('cancels its pending readiness recheck when catalog work stops', async () => {
  vi.useFakeTimers()
  const { service, actor } = fixture()
  const preparation = vi.spyOn(service, 'catalogPreparation').mockRejectedValue(new PlatformDatabaseError('unavailable', 'View is refreshing'))
  const imports = new McpCatalogImports(
    service,
    new McpConnectionTest(service, {
      probe: async () => {
        throw Error('Must not probe uncertain readiness')
      },
    }),
  )
  try {
    await imports.import(actor, input)
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(1)
    await imports.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(preparation).toHaveBeenCalledTimes(1)
  } finally {
    await imports.stop()
    preparation.mockRestore()
    vi.useRealTimers()
  }
})

it('does not schedule a readiness recheck when an in-flight inspection fails after stop', async () => {
  vi.useFakeTimers()
  const { service, actor } = fixture()
  let fail!: (error: Error) => void
  const inspection = new Promise<'ready' | 'waiting'>((_resolve, reject) => {
    fail = reject
  })
  const preparation = vi.spyOn(service, 'catalogPreparation').mockReturnValue(inspection)
  const imports = new McpCatalogImports(
    service,
    new McpConnectionTest(service, {
      probe: async () => {
        throw Error('Must not probe after stop')
      },
    }),
  )
  try {
    await imports.import(actor, input)
    const stopping = imports.stop()
    fail(new PlatformDatabaseError('unavailable', 'View is refreshing'))
    await stopping
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    fail(new Error('Stopped'))
    await imports.stop()
    preparation.mockRestore()
    vi.useRealTimers()
  }
})

it.each(['import', 'update'] as const)('does not begin a %s connection test when readiness completes after catalog shutdown', async mode => {
  vi.useFakeTimers()
  const { service, actor } = fixture()
  let ready!: (state: 'ready') => void
  const inspection = new Promise<'ready'>(resolve => {
    ready = resolve
  })
  const preparation =
    mode === 'import'
      ? vi.spyOn(service, 'catalogPreparation').mockReturnValue(inspection)
      : vi.spyOn(service, 'catalogUpdatePreparation').mockReturnValue(inspection)
  const begin = mode === 'import' ? vi.spyOn(service, 'beginCatalogTest') : vi.spyOn(service, 'testCatalogUpdate')
  const update = vi.spyOn(service, 'beginCatalogUpdate').mockResolvedValue({ name: 'p-update-operation', pending: true })
  const probe = vi.fn(async () => [{ name: 'weather', inputSchema: {} }])
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe }), { probe })
  try {
    if (mode === 'import') await imports.import(actor, input)
    else await imports.update(actor, { name: input.name, version: '2', requestId: 'update-shutdown-request' })
    const stopping = imports.stop()
    ready('ready')
    await stopping
    await vi.advanceTimersByTimeAsync(0)
    expect(begin).not.toHaveBeenCalled()
    expect(probe).not.toHaveBeenCalled()
    if (mode === 'import') expect((await service.list(actor))[0]?.catalog?.status).toBe('failed')
  } finally {
    ready('ready')
    await imports.stop()
    preparation.mockRestore()
    begin.mockRestore()
    update.mockRestore()
    vi.useRealTimers()
  }
})

it('continues an already committed import when its initial projection cannot read current facts', async () => {
  let first = true
  const { service, actor } = fixture(async () => {
    if (first) {
      first = false
      throw new PlatformDatabaseError('unavailable', 'View is refreshing')
    }
  })
  const imports = new McpCatalogImports(service, new McpConnectionTest(service, { probe: async () => [{ name: 'weather', inputSchema: {} }] }))
  try {
    await imports.import(actor, input)
    await imports.drain()
    expect((await service.list(actor))[0]?.catalog?.status).toBe('ready')
  } finally {
    await imports.stop()
  }
})

it('keeps a saved v0.1.36 service independent of the signed catalog and pins new confirmation to its bytes', async () => {
  const { service, create, actor, stored } = fixture()
  await service.importCatalog(actor, input)
  await service.recordTest(actor, input.name, (await service.diagnostic(actor.username, input.name)).generation, [{ name: 'maps_weather', inputSchema: {} }])
  await service.grant(actor, 'members', [input.name])
  const before = stored()
  const [declared] = signedMcpEntries()
  if (declared?.kind !== 'mcp') throw new Error('Invalid fixture')
  const preset = compileMcpCatalogDeclaration(declared, { ...declared })!
  const upgraded = create([preset])
  const [same] = await upgraded.list(actor)
  expect(same).toMatchObject({ catalog: { id: 'amap', version: '1', status: 'ready' }, credentialConfigured: true })
  expect(same?.availableCatalogVersion).toBeUndefined()
  expect(stored()).toEqual(before)
  const pinned = { ...input, name: 'p-copy', version: preset.entry.version, requestId: 'signed-mcp-catalog-copy' }
  await expect(upgraded.importCatalog(actor, { ...pinned, contentHash: 'c'.repeat(64) })).rejects.toMatchObject({ code: 'mcp-test-stale' })
  expect(stored()).toEqual(before)
  await upgraded.importCatalog(actor, { ...pinned, contentHash: preset.entry.contentHash })
  expect((await upgraded.list(actor))[1]?.catalog).toMatchObject({ contentHash: preset.entry.contentHash, version: '1.0.0' })
  const offline = create([])
  expect((await offline.list(actor))[0]).toMatchObject({ catalogTargetUnavailable: true })
  expect(await offline.effective('member')).toMatchObject([{ name: input.name, credential: input.credential }])
  await expect(offline.importCatalog(actor, { ...pinned, requestId: 'signed-mcp-offline-copy' })).rejects.toMatchObject({ code: 'mcp-catalog-unavailable' })
})

it('rejects same-version drift for both a new import and updates from an older installed copy', async () => {
  const { service, actor, create } = fixture()
  await service.importCatalog(actor, input)
  await service.recordTest(actor, input.name, (await service.diagnostic(actor.username, input.name)).generation, [])
  const legacy = mcpPresets.find(row => row.entry.id === input.presetId)!
  const version = '2.0.0',
    hash = 'a'.repeat(64),
    drift = 'b'.repeat(64)
  const presets = [{ ...legacy, entry: { ...legacy.entry, version, contentHash: hash } }]
  const upgraded = create(presets)
  const copy = { ...input, name: 'p-version-two', version, requestId: 'catalog-version-two-copy', contentHash: hash }
  await upgraded.importCatalog(actor, copy)
  await upgraded.recordTest(actor, copy.name, (await upgraded.diagnostic(actor.username, copy.name)).generation, [])
  presets[0] = { ...presets[0]!, entry: { ...presets[0]!.entry, contentHash: drift } }
  expect((await upgraded.catalog(actor)).entries).toEqual([])
  expect((await upgraded.list(actor)).map(row => row.catalogTargetUnavailable)).toEqual([true, true])
  await expect(upgraded.catalogUpdatePreview(actor, input.name)).rejects.toMatchObject({ code: 'mcp-catalog-unavailable' })
  await expect(
    upgraded.beginCatalogUpdate(actor, { name: input.name, version, contentHash: drift, requestId: 'catalog-version-drift-update' }),
  ).rejects.toMatchObject({ code: 'mcp-catalog-unavailable' })
  await expect(
    upgraded.importCatalog(actor, { ...copy, name: 'p-drift', contentHash: drift, requestId: 'catalog-version-drift-import' }),
  ).rejects.toMatchObject({ code: 'mcp-catalog-unavailable' })
})

it('leaves local management free during a catalog request and rechecks the actor at write admission', async () => {
  const { service, actor, create, accounts, stored } = fixture()
  await service.importCatalog(actor, input)
  let entered!: () => void, release!: () => void
  const downloadStarted = new Promise<void>(resolve => {
    entered = resolve
  })
  const resume = new Promise<void>(resolve => {
    release = resolve
  })
  const paused = create(async () => {
    entered()
    await resume
    return { presets: mcpPresets, source: { status: 'ok', address: 'https://example.test/catalog' } }
  })
  const pending = paused.importCatalog(actor, { ...input, name: 'p-late', requestId: 'mcp-catalog-late-request' })
  await downloadStarted
  try {
    expect(await paused.list(actor, false)).toMatchObject([{ name: input.name }])
    await paused.remove(actor, input.name)
    accounts[0]!.sessionEpoch++
  } finally {
    release()
  }
  await expect(pending).rejects.toThrow()
  expect(stored().services).toEqual([])
})
