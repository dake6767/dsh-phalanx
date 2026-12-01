import { describe, expect, it } from 'vitest'
import { CommunityEntry } from '../src/use-cases/community-entry.js'
import type { CommunityAccountRecord } from '../src/domain/community-account.js'
import { CommunityRuntimeUnavailableError, type CommunityRuntimePort } from '../src/ports/community-runtime.js'

const account: CommunityAccountRecord = {
  username: 'member',
  hasLocalPassword: true,
  email: 'member@example.test',
  admin: false,
  groupId: 'default',
  spaceId: 'fixture-space',
  disabled: false,
  sessionEpoch: 0,
  createdAt: 0,
  updatedAt: 0,
}
const instance = { userId: 'member', origin: 'http://127.0.0.1:4000', launchUrl: 'http://127.0.0.1:4000/?token=fixture', processId: 4000 }
const runtime: CommunityRuntimePort = {
  ensure: async () => instance,
  status: () => ({ state: 'ready', instance }),
  recover: async () => {
    throw new Error('Unexpected recovery')
  },
  restart: async () => {
    throw new Error('Not used')
  },
  reclaim: async () => 'not-running',
  terminate: async () => {},
  stopAll: async () => {},
  reconcileStartupContainers: async () => ({ adopted: [], swept: [] }),
}

describe('community entry identity', () => {
  it('uses the fresh durable space and passes the complete browser origin to startup', async () => {
    let current = account
    let authority: string | undefined
    const entry = new CommunityEntry(
      { getState: async () => current, authenticate: async () => current },
      {
        ...runtime,
        ensure: async (_user, origin) => {
          authority = origin
          return instance
        },
      },
      { exchangeLaunchToken: async () => [] },
    )
    expect(await entry.spacePath('member')).toBe('/app/fixture-space/')
    await entry.ensure('member', new URL('https://example.test:18443'))
    expect(authority).toBe('https://example.test:18443/')
    current = { ...account, spaceId: 'replacement-space' }
    expect(await entry.spacePath('member')).toBe('/app/replacement-space/')
    current = { ...current, disabled: true }
    await expect(entry.spacePath('member')).rejects.toThrow('Account is no longer active')
  })
  it('admits administrators to management without starting DSH', async () => {
    const admin = { ...account, admin: true }
    const entry = new CommunityEntry(
      { getState: async () => admin, authenticate: async () => admin },
      {
        ...runtime,
        ensure: async () => {
          throw new Error('DSH unavailable')
        },
      },
      {
        exchangeLaunchToken: async () => {
          throw new Error('DSH unavailable')
        },
      },
    )
    expect(await entry.signIn('member', 'password')).toEqual({ account: admin, cookies: [] })
    await expect(entry.openSpace(admin, new URL('http://localhost'))).rejects.toMatchObject({ reason: 'startup-unavailable' })
  })
  it('refuses launch cookies after the account epoch changes during DSH startup', async () => {
    let current = account
    let entered!: () => void
    let release!: () => void
    const started = new Promise<void>(resolve => {
      entered = resolve
    })
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const entry = new CommunityEntry({ getState: async () => current, authenticate: async () => current }, runtime, {
      exchangeLaunchToken: async () => {
        entered()
        await gate
        return ['fixture_cookie=accepted']
      },
    })
    const signIn = entry.openSpace(account, new URL('http://127.0.0.1:3080'))
    const refused = expect(signIn).rejects.toMatchObject({ reason: 'authorization-unavailable' })
    await started
    current = { ...current, sessionEpoch: 1 }
    release()
    await refused
  })
})

it('authenticates independently of DSH availability while preserving authentication revocation', async () => {
  let current = account
  const entry = new CommunityEntry(
    { getState: async () => current, authenticate: async () => account },
    {
      ...runtime,
      ensure: async () => {
        throw new CommunityRuntimeUnavailableError('profile-unavailable', 'Bad fixture profile')
      },
    },
    { exchangeLaunchToken: async () => [] },
  )
  expect(await entry.signIn('member', 'password')).toEqual({ account, cookies: [] })
  current = { ...account, sessionEpoch: 1 }
  await expect(entry.signIn('member', 'password')).rejects.toMatchObject({ reason: 'authorization-unavailable' })
})

it('authenticates a member without starting DSH or exchanging launch cookies', async () => {
  let starts = 0,
    exchanges = 0
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    {
      ...runtime,
      ensure: async () => {
        starts++
        throw new Error('Fixture startup must not run during login')
      },
    },
    {
      exchangeLaunchToken: async () => {
        exchanges++
        return ['fixture_cookie=accepted']
      },
    },
  )
  expect(await entry.signIn('member', 'password')).toEqual({ account, cookies: [] })
  expect(starts).toBe(0)
  expect(exchanges).toBe(0)
})

it('shares a background start and exposes only its current product stage or safe failure code', async () => {
  let release!: () => void,
    entered!: () => void,
    starts = 0
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const began = new Promise<void>(resolve => {
    entered = resolve
  })
  let phase: 'stopped' | 'starting' | 'ready' = 'stopped'
  let stage: 'preparing' | 'starting' | 'connecting' = 'preparing'
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    {
      ...runtime,
      status: () => (phase === 'ready' ? { state: 'ready', instance } : phase === 'starting' ? { state: 'starting', stage } : { state: 'stopped' }),
      ensure: async () => {
        starts++
        phase = 'starting'
        entered()
        await gate
        phase = 'ready'
        return instance
      },
    },
    { exchangeLaunchToken: async () => [] },
  )
  const first = entry.start('member', new URL('http://localhost'))
  const second = entry.start('member', new URL('http://localhost'))
  await began
  expect(starts).toBe(1)
  expect(await entry.startup('member')).toEqual({ state: 'preparing' })
  stage = 'starting'
  expect(await entry.startup('member')).toEqual({ state: 'starting' })
  stage = 'connecting'
  expect(await entry.startup('member')).toEqual({ state: 'connecting' })
  release()
  await Promise.all([first, second])
  expect(await entry.startup('member')).toEqual({ state: 'ready' })
  phase = 'stopped'
  const failed = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    {
      ...runtime,
      status: () => ({ state: 'stopped' }),
      ensure: async () => {
        throw new Error('/private/fixture secret=must-not-leak')
      },
    },
    { exchangeLaunchToken: async () => [] },
  )
  await failed.start('member', new URL('http://localhost'))
  expect(await failed.startup('member')).toEqual({ state: 'failed', code: 'runtime-startup-unavailable' })
})

it('reports a safe failed stage when private storage cannot be reached', async () => {
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    runtime,
    { exchangeLaunchToken: async () => [] },
    {
      assertAvailable: () => {
        throw new CommunityRuntimeUnavailableError('storage-unavailable', 'PRIVATE_HOST_PATH')
      },
    },
  )
  expect(await entry.startup('member')).toEqual({ state: 'failed', code: 'runtime-storage-unavailable' })
})

it('keeps exchanged cookies paired with the exact carrier when replacement wins the continuation boundary', async () => {
  const replacement = { ...instance, processId: 5000, origin: 'http://127.0.0.1:5000' }
  let current = instance
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    {
      ...runtime,
      status: () => {
        const snapshot = current
        queueMicrotask(() => {
          current = replacement
        })
        return { state: 'ready', instance: snapshot }
      },
    },
    { exchangeLaunchToken: async () => ['fixture_session=carrier-4000'] },
  )
  const admitted = await entry.navigate('member', new URL('http://localhost'), undefined)
  expect(admitted).toEqual({ instance, cookies: ['fixture_session=carrier-4000'] })
})

it('keeps bookmarked navigation preparing through reclamation and starts one replacement after the fence', async () => {
  const { CommunityInstanceLifecycle } = await import('../src/use-cases/community-instance-lifecycle.js')
  let starts = 0,
    release!: () => void,
    entered!: () => void
  const fence = new Promise<void>(resolve => {
      release = resolve
    }),
    draining = new Promise<void>(resolve => {
      entered = resolve
    })
  const lifecycle = new CommunityInstanceLifecycle(
    {
      rebuild: async () => [],
      alive: async () => true,
      stop: async () => {},
      detach: async () => {},
      start: async userId => ({ ...instance, userId, processId: ++starts }),
    },
    async () => ({ url: 'http://localhost/model', token: 'fixture' }),
  )
  const entry = new CommunityEntry({ getState: async () => account, authenticate: async () => account }, lifecycle, { exchangeLaunchToken: async () => [] })
  await entry.ensure('member', new URL('http://localhost'))
  const reclaim = lifecycle.reclaim('member', async () => {
    entered()
    await fence
    return true
  })
  await draining
  const navigation = entry.start('member', new URL('http://localhost'))
  expect(await entry.startup('member')).toEqual({ state: 'preparing' })
  expect(starts).toBe(1)
  release()
  await Promise.all([reclaim, navigation])
  expect(starts).toBe(2)
  expect(await entry.startup('member')).toEqual({ state: 'ready' })
  await lifecycle.stopAll()
})

it('rechecks the captured account after the reclamation fence before starting a bookmarked space', async () => {
  const { CommunityInstanceLifecycle } = await import('../src/use-cases/community-instance-lifecycle.js')
  let current = account,
    starts = 0,
    release!: () => void,
    entered!: () => void
  const fence = new Promise<void>(resolve => {
      release = resolve
    }),
    draining = new Promise<void>(resolve => {
      entered = resolve
    })
  const lifecycle = new CommunityInstanceLifecycle(
    {
      rebuild: async () => [],
      alive: async () => true,
      stop: async () => {},
      detach: async () => {},
      start: async userId => ({ ...instance, userId, processId: ++starts }),
    },
    async () => ({ url: 'http://localhost/model', token: 'fixture' }),
  )
  const entry = new CommunityEntry({ getState: async () => current, authenticate: async () => current }, lifecycle, { exchangeLaunchToken: async () => [] })
  await entry.ensure('member', new URL('http://localhost'))
  const reclaim = lifecycle.reclaim('member', async () => {
    entered()
    await fence
    return true
  })
  await draining
  const navigation = entry.start('member', new URL('http://localhost'))
  current = { ...account, sessionEpoch: 1 }
  release()
  await Promise.all([reclaim, navigation])
  expect(starts).toBe(1)
  expect(await entry.startup('member')).toEqual({ state: 'preparing' })
  await lifecycle.stopAll()
})

it.each([false, true])('finishes complete entry identity checks without another account wait (existing cookie %s)', async existing => {
  let current = account,
    tail = false,
    reads = 0,
    release!: () => void,
    entered!: () => void
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    began = new Promise<void>(resolve => {
      entered = resolve
    })
  const entry = new CommunityEntry(
    {
      authenticate: async () => current,
      getState: async () => {
        if (tail && ++reads === 2) {
          entered()
          await gate
        }
        return current
      },
    },
    runtime,
    {
      hasSession: () => {
        tail = true
        return true
      },
      exchangeLaunchToken: async () => {
        tail = true
        return ['fixture_session=accepted']
      },
    },
  )
  const admission = entry.navigate('member', new URL('http://localhost'), existing ? 'fixture_session=accepted' : undefined)
  const result = await Promise.race([admission.then(value => ({ value })), began.then(() => ({ waiting: true as const }))])
  if ('waiting' in result) {
    current = { ...account, sessionEpoch: 1 }
    release()
    await expect(admission).rejects.toMatchObject({ reason: 'authorization-unavailable' })
  } else expect(result.value.cookies).toEqual(existing ? [] : ['fixture_session=accepted'])
})

it.each([false, true].flatMap(existing => ['password', 'disable-enable', 'space'].map(change => ({ existing, change }))))(
  'refuses $change during final account lookup (existing cookie $existing)',
  async ({ existing, change }) => {
    let current = account,
      tail = false,
      release!: () => void,
      entered!: () => void
    const gate = new Promise<void>(resolve => {
        release = resolve
      }),
      began = new Promise<void>(resolve => {
        entered = resolve
      })
    const entry = new CommunityEntry(
      {
        authenticate: async () => current,
        getState: async () => {
          if (tail) {
            entered()
            await gate
          }
          return current
        },
      },
      runtime,
      {
        hasSession: () => {
          tail = true
          return true
        },
        exchangeLaunchToken: async () => {
          tail = true
          return ['fixture_session=accepted']
        },
      },
    )
    const admission = entry.navigate('member', new URL('http://localhost'), existing ? 'fixture_session=accepted' : undefined)
    const refused = expect(admission).rejects.toMatchObject({ reason: 'authorization-unavailable' })
    await began
    if (change === 'disable-enable') current = { ...current, disabled: true, sessionEpoch: 1 }
    current = { ...current, disabled: false, sessionEpoch: change === 'space' ? 0 : 1, spaceId: change === 'space' ? 'replaced-space' : account.spaceId }
    release()
    await refused
  },
)

describe('community entry language sync', () => {
  it('records the entering browser language for the account space on start and navigation', async () => {
    const entered: Array<[string, string]> = []
    const models = {
      enter: (spaceId: string, locale: 'en' | 'zh-CN') => {
        entered.push([spaceId, locale])
      },
    }
    const session = {
      exchangeLaunchToken: async () => [] as string[],
      hasSession: () => true,
      forgetSession: () => {},
    }
    const entry = new CommunityEntry({ getState: async () => account, authenticate: async () => account }, runtime, session, undefined, undefined, models)
    await entry.start('member', new URL('http://127.0.0.1:4000/'), 'zh-CN')
    await entry.navigate('member', new URL('http://127.0.0.1:4000/'), undefined, 'en')
    expect(entered).toEqual([
      ['fixture-space', 'zh-CN'],
      ['fixture-space', 'en'],
    ])
  })
})

it('keeps ready containers off the public entry until launch settings complete', async () => {
  let markStarted!: () => void
  let markWritten!: () => void
  const started = new Promise<void>(resolve => {
    markStarted = resolve
  })
  const written = new Promise<void>(resolve => {
    markWritten = resolve
  })
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    runtime,
    { exchangeLaunchToken: async () => [] },
    undefined,
    undefined,
    undefined,
    undefined,
    {
      ensureLaunch: async () => {
        markStarted()
        await written
      },
    },
  )
  const start = entry.start(account.username, new URL('https://example.test'))
  await started
  expect(await entry.status(account.username)).toEqual({ state: 'starting', stage: 'preparing' })
  expect(entry.currentInstance(account.username, instance)).toBe(false)
  markWritten()
  await start
  expect(await entry.status(account.username)).toEqual({ state: 'ready', instance })
  expect(entry.currentInstance(account.username, instance)).toBe(true)
})

it.each([true, false])('retries a failed launch exchange only if checking confirms the old carrier is gone (%s)', async gone => {
  const replacement = { ...instance, processId: 5000, origin: 'http://127.0.0.1:5000' }
  let active = instance
  const exchanges: number[] = []
  const entry = new CommunityEntry(
    { getState: async () => account, authenticate: async () => account },
    {
      ...runtime,
      ensure: async () => active,
      status: () => ({ state: 'ready', instance: active }),
      check: async carrier => {
        expect(carrier).toBe(instance)
        if (gone) active = replacement
      },
    },
    {
      exchangeLaunchToken: async carrier => {
        exchanges.push(carrier.processId)
        if (carrier === instance) throw new Error('Fixture failed launch exchange')
        return ['fixture_session=replacement']
      },
    },
  )
  const origin = new URL('http://127.0.0.1:3080')
  if (gone) {
    await expect(entry.openSpace(account, origin)).resolves.toEqual(['fixture_session=replacement'])
    expect(exchanges).toEqual([instance.processId, replacement.processId])
  } else {
    await expect(entry.openSpace(account, origin)).rejects.toMatchObject({ reason: 'startup-unavailable' })
    expect(exchanges).toEqual([instance.processId])
  }
})
