import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manualSignal } from './support/manual-signal.js'
import { expect, it } from 'vitest'
import { communityLoginPage } from '../src/inbound/community-account-pages.js'
import type { CommunityInterfaceRegistration } from '../src/domain/community-interface.js'
import { createCommunityApplication, openTestAccounts } from './support/community-application.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'

it('serves localized entries, isolates unavailable menu providers and keeps the default sign-in and identity contracts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'interface-entry-'))
  const config = {
    listen: { host: '127.0.0.1', port: 0 },
    sessionSecret: 'interface-contract-fixture-at-least-32-bytes',
    adminUiRoot: fileURLToPath(new URL('../admin-ui/', import.meta.url)),
    runtime: {
      command: process.execPath,
      args: [],
      dataRoot: root,
      defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'http://127.0.0.1:1' } },
    },
  }
  const accounts = await openTestAccounts(root)
  try {
    await accounts.createFirstAdmin({ username: 'owner', email: '', password: 'fixture' })
  } finally {
    await accounts.close()
  }
  const label = { en: 'Service <notes>', 'zh-CN': '服务笔记' }
  const contribution: CommunityInterfaceRegistration = {
    login: [
      { key: 'form', label, method: 'POST', href: '/extensions/public/connect', hint: { en: 'Team entrance', 'zh-CN': '团队入口' } },
      { key: 'invalid', label, href: '//example.invalid/path' },
    ],
    administration: [
      { key: 'notes', label, path: '/admin/extensions/team', view: '/extensions/admin/team' },
      { key: 'other', label, path: '/admin/accounts', view: '/extensions/admin/other' },
    ],
    accountMenu: (account, locale) => [
      { key: 'bad', label: 'Invalid link', href: '//example.invalid/path' },
      { key: 'details', label: label[locale], detail: account.username, href: '/extensions/member/details', tone: 'warning' },
      { key: 'details', label: 'Duplicate', href: '/extensions/member/other' },
    ],
  }
  const authenticate = async (origin: string) => {
    const login = await fetch(origin + '/login', {
      method: 'POST',
      headers: { origin },
      redirect: 'manual',
      body: new URLSearchParams({ username: 'owner', password: 'fixture' }),
    })
    expect(login.status).toBe(303)
    return login.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ')
  }
  const timedOut = manualSignal(),
    firstRelease = manualSignal(),
    restarted = manualSignal(),
    hookRelease = manualSignal(),
    transactionStarted = manualSignal(),
    uncooperativeRelease = manualSignal()
  let backendAlive!: () => Promise<boolean>
  let slow = false,
    calls = 0
  let app = createCommunityApplication(config)
  try {
    let origin = await app.start()
    expect(await (await fetch(origin + '/login?other=1')).text()).toBe(communityLoginPage())
    let cookie = await authenticate(origin)
    const read = (url: string, locale = 'en', headers = {}) => fetch(origin + url, { headers: { cookie, 'accept-language': locale, ...headers } })
    expect(await (await read('/account/identity')).json()).toEqual({ username: 'owner', admin: true })
    expect(await (await read('/admin/api/session')).json()).not.toHaveProperty('navigation')
    expect((await read('/admin/extensions/team')).status).toBe(404)
    await app.stop()
    app = createCommunityApplication(config, {
      compose(ctx) {
        ctx.registerInterface({
          get login(): never {
            throw Error('unavailable login entry')
          },
          accountMenu() {
            throw Error('unavailable menu')
          },
        })
        const growing = [
          {
            key: 'seed',
            get label() {
              growing.push({ key: 'late', label: { en: 'Late entry', 'zh-CN': '迟到入口' }, href: '/late' })
              return label
            },
            href: '/seed',
          },
        ]
        Object.defineProperty(growing, 1, { enumerable: false, value: { key: 'hidden', label, href: '/present' } })
        ctx.registerInterface({
          login: new Proxy(growing, {
            getOwnPropertyDescriptor(target, index) {
              if (index === '0') throw Error('descriptor unavailable')
              return Reflect.getOwnPropertyDescriptor(target, index)
            },
          }),
        })
        const unavailable: never[] = new Proxy([], {
          get(target, field, receiver) {
            if (field === 'length') throw Error('unavailable collection')
            return Reflect.get(target, field, receiver)
          },
        })
        ctx.registerInterface({ login: unavailable, accountMenu: () => unavailable })
        ctx.registerInterface({
          accountMenu: async (_account, _locale, signal) => {
            if (slow) {
              calls++
              if (calls === 1) {
                signal.addEventListener('abort', timedOut.resolve, { once: true })
                await firstRelease.promise
              } else {
                restarted.resolve()
                await hookRelease.promise
              }
            }
            return []
          },
        })
        ctx.registerInterface({
          accountMenu: async () => {
            if (calls >= 2)
              await ctx.database.transaction(async sql => {
                const [row] = await sql.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
                backendAlive = async () => (await ctx.database.query('SELECT 1 FROM pg_stat_activity WHERE pid=$1', [row!.pid])).length > 0
                transactionStarted.resolve()
                await uncooperativeRelease.promise
                await sql.query('SELECT 1')
              })
            return []
          },
        })
        ctx.registerLifecycle({ stop: hookRelease.resolve })
        ctx.registerInterface(contribution)
      },
    })
    origin = await app.start()
    const zh = await (await fetch(origin + '/login?other=1', { headers: { 'accept-language': 'zh-CN' } })).text()
    expect(zh).toContain('团队入口')
    expect(zh).toContain('服务笔记')
    expect(zh).toContain('method="post" action="/extensions/public/connect"')
    expect(zh).toContain('name="password"')
    expect(zh).not.toContain('example.invalid')
    expect(zh).not.toContain('/late')
    expect(zh).toContain('/seed')
    expect(zh).toContain('/present')
    const error = await fetch(origin + '/login', { method: 'POST', headers: { origin }, body: new URLSearchParams({ username: 'owner', password: 'wrong' }) })
    expect(error.status).toBe(401)
    const failed = await error.text()
    expect(failed).toContain('Service &lt;notes&gt;')
    expect(failed).toContain('name="password"')
    cookie = await authenticate(origin)
    expect(await (await read('/account/identity', 'zh-CN')).json()).toEqual({
      username: 'owner',
      admin: true,
      menuItems: [{ key: 'details', label: '服务笔记', detail: 'owner', href: '/extensions/member/details', tone: 'warning' }],
    })
    expect((await (await read('/admin/api/session')).json()).navigation).toHaveLength(1)
    const shell = await read('/admin/extensions/team')
    expect(shell.headers.get('content-security-policy')).toBe("frame-src 'self'")
    expect(await shell.text()).toContain('<title>Service &lt;notes&gt; · dsh-phalanx</title>')
    expect(await (await read('/admin/extensions/team', 'zh-CN')).text()).toContain('<title>服务笔记 · dsh-phalanx</title>')
    slow = true
    expect(await (await read('/account/identity', 'en', { prefer: 'menu=defer' })).json()).toEqual({ username: 'owner', admin: true, menuAvailable: true })
    expect(calls).toBe(0)
    const slowMenu = read('/account/identity')
    await timedOut.promise
    expect(await (await slowMenu).json()).toMatchObject({ menuItems: [{ key: 'details' }] })
    expect(await (await read('/account/identity')).json()).toMatchObject({ menuItems: [{ key: 'details' }] })
    expect(calls).toBe(1)
    firstRelease.resolve()
    const next = read('/account/identity')
    await restarted.promise
    await transactionStarted.promise
    expect(await (await next).json()).toMatchObject({ menuItems: [{ key: 'details' }] })
    await expect.poll(backendAlive, { timeout: 2400 }).toBe(false)
    await app.stop()
    await hookRelease.promise
    expect(calls).toBe(2)
  } finally {
    firstRelease.resolve()
    hookRelease.resolve()
    uncooperativeRelease.resolve()
    try {
      await app.stop()
    } finally {
      await removeCommunityFixture(root)
    }
  }
}, 15_000)
