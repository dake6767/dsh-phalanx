import { expect, it } from 'vitest'
import { PlatformDatabaseError } from '../src/domain/platform-database.js'
import { McpSharedRuntime } from '../src/use-cases/mcp-shared-runtime.js'
import { ExecutionControl } from '../src/use-cases/execution-control.js'
import { DEFAULT_EXECUTION_LIMITS } from '../src/domain/execution-control.js'
import type { McpService } from '../src/domain/mcp-service.js'
import type { McpSharedActivity, McpSharedProcessPort } from '../src/ports/mcp-shared-runtime.js'

it('keeps one process per member and service, shares skill concurrency and stops revoked, rotated or idle processes', async () => {
  let now = 0,
    sweep = () => {},
    permitted = true,
    unreadable = false
  let service: McpService = {
    name: 'p-search',
    url: '',
    description: '',
    generation: 1,
    credentialId: 'fixture-key',
    prepared: { directory: '/private/prepared' },
    run: { location: 'shared', command: 'search', args: [], env: [], prepareCommand: '' },
  }
  const live = new Set<number>(),
    activity = new Map<number, (event: McpSharedActivity) => void>()
  let next = 0
  const process: McpSharedProcessPort = {
    isolated: true,
    recover: async () => {},
    start: async (_service, active, signal) => {
      const id = ++next
      live.add(id)
      activity.set(id, active)
      const closed = new Promise<number>(resolve => {
        signal.addEventListener(
          'abort',
          () => {
            live.delete(id)
            resolve(0)
          },
          { once: true },
        )
      })
      return { target: { name: service.name, baseUrl: `http://127.0.0.1:${4000 + id}/mcp`, credential: '', headers: [] }, closed }
    },
  }
  const control = new ExecutionControl(
    { get: async () => ({ ...DEFAULT_EXECUTION_LIMITS, memberConcurrency: 1, platformConcurrency: 2 }), async save() {} },
    { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
  )
  const runtime = new McpSharedRuntime(
    process,
    control,
    { now: () => now },
    {
      start: callback => {
        sweep = callback
        return () => {}
      },
    },
    async () => {
      if (unreadable) throw Error('fixture read unavailable')
      return permitted ? service : undefined
    },
    10,
  )
  runtime.start()
  try {
    const first = await runtime.connect('alice', service, false)
    expect(await runtime.connect('alice', service, false)).toEqual(first)
    expect((await runtime.connect('bob', service, false)).baseUrl).not.toBe(first.baseUrl)
    const request = { username: 'carol', owner: 'skill:search', command: 'search', argv: [], cwd: '', stdin: new Uint8Array() }
    await expect(control.run(request, new AbortController().signal, async () => 0)).rejects.toMatchObject({ code: 'concurrency' })
    unreadable = true
    await runtime.retireCredential('fixture-key', [{ name: service.name, generation: service.generation }])
    expect(live.size).toBe(0)
    unreadable = false
    service = { ...service, generation: 2 }
    await runtime.connect('alice', service, true)
    await runtime.retireCredential('fixture-key', [{ name: service.name, generation: 1 }])
    expect(live.size).toBe(1)
    permitted = false
    await runtime.reconcile()
    expect(live.size).toBe(0)
    permitted = true
    await runtime.connect('alice', service, false)
    service = { ...service, generation: 3 }
    await runtime.connect('alice', service, false)
    expect(live.size).toBe(1)
    now = 9_000
    activity.get(next)!({ type: 'activity' })
    now = 15_000
    sweep()
    expect(live.size).toBe(1)
    now = 20_000
    sweep()
    await runtime.reconcile()
    expect(live.size).toBe(0)
    expect(await control.run(request, new AbortController().signal, async () => 0)).toBe(0)
  } finally {
    await runtime.stop()
  }
})

it('keeps global admission until a cancelled startup carrier has actually closed', async () => {
  let release!: () => void, closed!: () => void, draining!: () => void
  const startup = new Promise<void>(resolve => {
      release = resolve
    }),
    cleanup = new Promise<number>(resolve => {
      closed = () => resolve(0)
    }),
    drain = new Promise<void>(resolve => {
      draining = resolve
    })
  const service: McpService = {
    name: 'p-search',
    description: '',
    url: '',
    generation: 1,
    prepared: { directory: '/private/deps' },
    run: { location: 'shared', command: 'search', args: [], env: [], prepareCommand: '' },
  }
  const control = new ExecutionControl(
    { get: async () => ({ ...DEFAULT_EXECUTION_LIMITS, platformConcurrency: 1 }), async save() {} },
    { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
  )
  const runtime = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async () => {
        await startup
        return {
          target: { name: 'p-search', baseUrl: 'http://127.0.0.1', credential: '', headers: [] },
          get closed() {
            draining()
            return cleanup
          },
        }
      },
    },
    control,
    { now: () => 0 },
    { start: () => () => {} },
    async () => service,
  )
  const connecting = runtime.connect('alice', service, false).catch(() => {})
  const stopping = runtime.stop()
  release()
  try {
    await drain
    await expect(
      control.run(
        { username: 'bob', owner: 'skill:search', command: 'search', argv: [], cwd: '', stdin: new Uint8Array() },
        new AbortController().signal,
        async () => 0,
      ),
    ).rejects.toMatchObject({ code: 'concurrency' })
  } finally {
    closed()
    await stopping
    await connecting
  }
})

it('protects silent active requests beyond idle and old process limits while keeping call deadlines and admission', async () => {
  let now = 0,
    activity!: (event: McpSharedActivity) => void,
    live = false
  const timers: { due: number; abort: AbortController; disposed: boolean }[] = []
  let stoppedReason: unknown
  const service: McpService = {
    name: 'p-search',
    description: '',
    url: '',
    generation: 1,
    prepared: { directory: '/private/deps' },
    run: { location: 'shared', command: 'search', args: [], env: [], prepareCommand: '' },
  }
  const control = new ExecutionControl(
    { get: async () => ({ ...DEFAULT_EXECUTION_LIMITS, platformConcurrency: 1 }), async save() {} },
    {
      start: milliseconds => {
        const row = { due: now + milliseconds, abort: new AbortController(), disposed: false }
        timers.push(row)
        return {
          signal: row.abort.signal,
          dispose: () => {
            row.disposed = true
          },
        }
      },
    },
    { now: () => now },
  )
  const runtime = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async (_service, active, signal) => {
        activity = active
        live = true
        return {
          target: { name: service.name, baseUrl: 'http://127.0.0.1:4001/mcp', credential: '', headers: [] },
          closed: new Promise<number>(resolve =>
            signal.addEventListener(
              'abort',
              () => {
                live = false
                stoppedReason = signal.reason
                resolve(0)
              },
              { once: true },
            ),
          ),
        }
      },
    },
    control,
    { now: () => now },
    { start: () => () => {} },
    async () => service,
    60,
  )
  const advance = async (time: number) => {
    now = time
    for (const row of timers) if (!row.disposed && row.due <= now) row.abort.abort()
    await runtime.reconcile()
  }
  try {
    await runtime.connect('alice', service, false)
    now = 59_000
    activity({ type: 'started', id: 1 })
    await advance(121_000)
    expect(live).toBe(true)
    const request = { username: 'bob', owner: 'skill:search', command: 'search', argv: [], cwd: '', stdin: new Uint8Array() }
    await expect(control.run(request, new AbortController().signal, async () => 0)).rejects.toMatchObject({ code: 'concurrency' })
    activity({ type: 'completed', id: 1, failed: true })
    expect(live).toBe(true)
    expect(timers.filter(row => !row.disposed)).toHaveLength(0)
    now = 150_000
    activity({ type: 'started', id: 2 })
    await advance(269_999)
    expect(live).toBe(true)
    await advance(270_000)
    expect(live).toBe(false)
    expect(stoppedReason).toMatchObject({ code: 'timeout' })
    await runtime.connect('alice', service, false)
    await advance(330_000)
    expect(live).toBe(false)
    expect(stoppedReason).toMatchObject({ code: 'idle-reclaimed' })
    expect(await control.run(request, new AbortController().signal, async () => 0)).toBe(0)
  } finally {
    await runtime.stop()
  }
})

it('drains an admitted old-version call while new connections use the promoted catalog version', async () => {
  let service: McpService = {
    name: 'p-search',
    url: '',
    description: '',
    generation: 1,
    credential: 'secret',
    catalog: { id: 'search', version: '1', status: 'ready' },
    prepared: { directory: '/old' },
    run: { location: 'shared', command: 'search', args: [], env: [] },
  }
  let permitted = true,
    serial = 0
  const live = new Set<number>(),
    activity = new Map<number, (event: McpSharedActivity) => void>()
  const control = new ExecutionControl(
    { get: async () => ({ ...DEFAULT_EXECUTION_LIMITS, memberConcurrency: 3 }), async save() {} },
    { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
  )
  const runtime = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async (_service, active, signal) => {
        const id = ++serial
        live.add(id)
        activity.set(id, active)
        return {
          target: { name: service.name, baseUrl: `http://127.0.0.1:${4000 + id}`, credential: '', headers: [] },
          closed: new Promise<number>(resolve =>
            signal.addEventListener(
              'abort',
              () => {
                live.delete(id)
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
    async () => (permitted ? service : undefined),
  )
  try {
    const old = await runtime.connect('alice', service, false)
    activity.get(1)!({ type: 'started', id: 1 })
    service = { ...service, generation: 2, catalog: { ...service.catalog!, version: '2' }, prepared: { directory: '/new' } }
    await runtime.reconcile()
    expect([...live]).toEqual([1])
    expect((await runtime.connect('alice', service, false)).baseUrl).not.toBe(old.baseUrl)
    expect([...live]).toEqual([1, 2])
    activity.get(1)!({ type: 'completed', id: 1, failed: false })
    await runtime.reconcile()
    expect([...live]).toEqual([2])
    activity.get(2)!({ type: 'started', id: 2 })
    service = { ...service, generation: 3, credential: 'rotated' }
    await runtime.reconcile()
    expect(live.size).toBe(0)
    await runtime.connect('alice', service, false)
    permitted = false
    await runtime.reconcile()
    expect(live.size).toBe(0)
  } finally {
    await runtime.stop()
  }
})

it('keeps the default shared carrier for five idle minutes and starts a replacement after reclamation', async () => {
  let now = 0,
    starts = 0,
    live = 0
  const service: McpService = {
    name: 'p-search',
    description: '',
    url: '',
    generation: 1,
    prepared: { directory: '/private/deps' },
    run: { location: 'shared', command: 'search', args: [], env: [], prepareCommand: '' },
  }
  const control = new ExecutionControl(
    { get: async () => DEFAULT_EXECUTION_LIMITS, async save() {} },
    { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
  )
  const runtime = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async (_service, _active, signal) => {
        starts++
        live++
        return {
          target: { name: service.name, baseUrl: `http://127.0.0.1:${4000 + starts}`, credential: '', headers: [] },
          closed: new Promise<number>(resolve => {
            signal.addEventListener(
              'abort',
              () => {
                live--
                resolve(0)
              },
              { once: true },
            )
          }),
        }
      },
    },
    control,
    { now: () => now },
    { start: () => () => {} },
    async () => service,
  )
  try {
    const first = await runtime.connect('alice', service, false)
    now = 61000
    await runtime.reconcile()
    expect(live).toBe(1)
    now = 299999
    await runtime.reconcile()
    expect(live).toBe(1)
    now = 300000
    await runtime.reconcile()
    expect(live).toBe(0)
    const replacement = await runtime.connect('alice', service, false)
    expect(replacement.baseUrl).not.toBe(first.baseUrl)
    expect(starts).toBe(2)
  } finally {
    await runtime.stop()
  }
})

it.each([false, true])('rechecks activity after an awaited current-service query (unavailable=%s)', async unavailable => {
  const service: McpService = {
    name: 'p-live',
    generation: 1,
    description: '',
    url: '',
    prepared: { directory: '/prepared' },
    run: { location: 'shared', command: 'node', args: [], env: [] },
  }
  let now = 0,
    paused = false,
    permitted = true,
    live = false
  let activity!: (event: McpSharedActivity) => void, release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const reading = new Promise<void>(resolve => {
    entered = resolve
  })
  const runtime = new McpSharedRuntime(
    {
      isolated: true,
      recover: async () => {},
      start: async (_service, active, signal) => {
        live = true
        activity = active
        return {
          target: { name: service.name, baseUrl: 'http://127.0.0.1:4000', credential: '', headers: [] },
          closed: new Promise<number>(resolve =>
            signal.addEventListener(
              'abort',
              () => {
                live = false
                resolve(0)
              },
              { once: true },
            ),
          ),
        }
      },
    },
    new ExecutionControl(
      { get: async () => DEFAULT_EXECUTION_LIMITS, save: async () => {} },
      { start: () => ({ signal: new AbortController().signal, dispose() {} }) },
    ),
    { now: () => now },
    { start: () => () => {} },
    async () => {
      if (paused) {
        entered()
        await gate
        if (unavailable) throw new PlatformDatabaseError('unavailable', 'Current facts are refreshing')
      }
      return permitted ? service : undefined
    },
  )
  try {
    await runtime.connect('member', service, false)
    now = 300_000
    paused = true
    const reconciliation = runtime.reconcile()
    await reading
    activity({ type: 'started', id: 1 })
    release()
    if (unavailable) await expect(reconciliation).rejects.toMatchObject({ code: 'unavailable' })
    else await reconciliation
    expect(live).toBe(true)
    paused = false
    permitted = false
    await runtime.reconcile()
    expect(live).toBe(false)
  } finally {
    release()
    await runtime.stop()
  }
})
