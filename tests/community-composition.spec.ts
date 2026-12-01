import type { ServerResponse, IncomingMessage } from 'node:http'
import { manualSignal } from './support/manual-signal.js'
import { mkdtemp } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import { communitySchemaInventory } from '../src/adapters/community-schemas.js'
import { inspectUpgradeDatabase } from '../src/adapters/platform-upgrade-database.js'
import type { CommunityApplicationOptions, CommunityCompositionContext } from '../src/composition/community-application.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createCommunityApplication, testDatabaseConfigFile } from './support/community-application.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'

const schemas = [
  {
    name: 'composition_probe',
    migrations: [
      { version: 1, name: 'notes', sql: 'CREATE TABLE composition_probe.notes(value text)' },
      { version: 2, name: 'initial note', sql: "INSERT INTO composition_probe.notes VALUES ('ready')" },
    ],
  },
]
function create(root: string, options: CommunityApplicationOptions) {
  return createCommunityApplication(
    {
      listen: { host: '127.0.0.1', port: 0 },
      sessionSecret: 'composition-fixture-secret-at-least-32-bytes',
      runtime: {
        dataRoot: root,
        command: process.execPath,
        args: [fileURLToPath(new URL('./fixtures/runtime.mjs', import.meta.url))],
        defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'http://127.0.0.1:1' } },
      },
    },
    options,
  )
}

it('migrates the composed schema before starting extensions and stops their hooks in reverse order', async () => {
  const root = await mkdtemp(join(tmpdir(), 'community-composition-'))
  const order: string[] = []
  const app = create(root, {
    schemas,
    compose(context) {
      context.registerLifecycle({
        async start() {
          const rows = await context.database.query<{ value: string }>('SELECT value FROM composition_probe.notes')
          order.push(rows[0]!.value)
        },
        async stop() {
          const member = await context.provisionMember({ username: 'final-member' })
          order.push(member.username)
        },
      })
      context.registerLifecycle({
        start() {
          order.push('second started')
        },
        stop() {
          order.push('second stopped')
        },
      })
      class StatusRoute {
        readonly method = 'GET'
        #path = '/extensions/public/status'
        get path() {
          const declared = this.#path
          this.#path = '/extensions/public/other'
          return declared
        }
        readonly access = 'public'
        readonly #message = 'available'
        handle(_request: IncomingMessage, response: ServerResponse) {
          response.end(this.#message)
        }
      }
      context.registerRoute(new StatusRoute())
    },
  })
  try {
    const origin = await app.start()
    expect(order).toEqual(['ready', 'second started'])
    expect(await (await fetch(origin + '/extensions/public/status')).text()).toBe('available')
    await app.stop()
    const inventory = communitySchemaInventory(schemas)
    const facts = await inspectUpgradeDatabase(
      testDatabaseConfigFile(root),
      root,
      inventory.map(row => row.name),
    )
    expect(facts.schemas.map(({ name, version }) => ({ name, target: version }))).toEqual(inventory)
    expect(order).toEqual(['ready', 'second started', 'second stopped', 'final-member'])
  } finally {
    await app.stop()
    await removeCommunityFixture(root)
  }
})

function rawEntry(origin: string, path: string, method: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = httpRequest(new URL(path, origin), { method, headers }, res => {
      const chunks: Buffer[] = []
      res.on('data', data => chunks.push(data))
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString() }))
    })
    request.on('error', reject)
    request.end()
  })
}

it('admits declared browser navigation and dispatches member and administrator routes with the current account', async () => {
  const root = await mkdtemp(join(tmpdir(), 'community-composed-entry-'))
  let services!: CommunityCompositionContext
  const app = create(root, {
    compose(ctx) {
      services = ctx
      const probe = { method: 'GET' as const, access: 'public' as const, handle() {} }
      for (const path of ['/login', '/admin', '/admin/api/accounts', '/register', '/extensions/member/profile'])
        expect(() => ctx.registerRoute({ ...probe, path })).toThrow('allowed scope')
      expect(() => ctx.registerRoute({ ...probe, method: 'POST', path: '/extensions/public/notes', allowExternalNavigation: true })).toThrow('allowed scope')

      ctx.registerRoute({
        method: 'GET',
        access: 'public',
        path: '/register',
        takeover: true,
        allowExternalNavigation: true,
        handle(_req, res, { locale }) {
          res.end(locale)
        },
      })
      ctx.registerRoute({
        method: 'POST',
        access: 'public',
        path: '/register',
        takeover: true,
        handle(_req, res) {
          res.end('saved')
        },
      })
      ctx.registerRoute({
        method: 'GET',
        access: 'public',
        path: '/extensions/public/local',
        handle(_req, res) {
          res.end('local')
        },
      })
      ctx.registerRoute({
        method: 'GET',
        access: 'member',
        path: '/extensions/member/profile',
        handle(_req, res, { account }) {
          res.end(account.username)
        },
      })
      ctx.registerRoute({
        method: 'GET',
        access: 'admin',
        path: '/extensions/admin/settings',
        handle(_req, res, { account }) {
          res.end(account.username)
        },
      })
    },
  })
  try {
    const origin = await app.start()
    expect(services.origin).toBe(origin)
    const nav = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'accept-language': 'en' }
    expect(await rawEntry(origin, '/register', 'GET', nav)).toEqual({ status: 200, body: 'en' })
    expect((await rawEntry(origin, '/signup', 'GET', nav)).status).toBe(404)
    expect((await rawEntry(origin, '/register', 'POST', nav)).status).toBe(403)
    expect((await rawEntry(origin, '/register', 'GET', { ...nav, 'sec-fetch-mode': 'cors' })).status).toBe(403)
    expect((await rawEntry(origin, '/extensions/public/local', 'GET', nav)).status).toBe(403)
    expect((await rawEntry(origin, '/extensions/member/profile', 'GET')).status).toBe(401)
    const form = (path: string, values: Record<string, string>) =>
      fetch(origin + path, { method: 'POST', headers: { origin }, body: new URLSearchParams(values), redirect: 'manual' })
    const bootstrap = await form('/bootstrap', { credential: readBootstrapCredential(root)!.credential, username: 'owner', password: 'fixture' })
    expect(bootstrap.status).toBe(303)
    const admin = await services.getAccount('owner')
    expect(admin?.admin).toBe(true)
    await services.provisionMember({ username: 'member', password: 'fixture' })
    const login = await form('/login', { username: 'member', password: 'fixture' })
    const session = {
      cookie: login.headers
        .getSetCookie()
        .map(value => value.split(';')[0])
        .join('; '),
    }
    expect(await rawEntry(origin, '/extensions/member/profile', 'GET', session)).toEqual({ status: 200, body: 'member' })
    const settings = () => rawEntry(origin, '/extensions/admin/settings', 'GET', session)
    expect((await settings()).status).toBe(403)
    await services.manageAccount(admin!, 'member', { action: 'set-admin', admin: true })
    expect(await settings()).toEqual({ status: 200, body: 'member' })
    await services.manageAccount(admin!, 'member', { action: 'set-admin', admin: false, groupId: 'default' })
    expect((await settings()).status).toBe(403)
    await services.manageAccount(admin!, 'member', { action: 'set-disabled', disabled: true })
    expect((await rawEntry(origin, '/extensions/member/profile', 'GET', session)).status).toBe(401)
    expect((await services.listGroups()).map(group => group.id)).toContain('default')
    expect(await services.catalog.plugins(admin!)).toEqual([])
    const position = { table: 'composition_probe', recordId: 'one', field: 'value' }
    const envelope = services.secrets.encrypt(position, 'fixture')
    expect(services.secrets.decrypt(position, envelope)).toBe('fixture')
    expect(services.database).not.toHaveProperty('close')
    expect(() => services.registerRoute({ method: 'GET', access: 'public', path: '/extensions/public/late', handle() {} })).toThrow('registration has closed')
  } finally {
    await app.stop()
    await removeCommunityFixture(root)
  }
})

it('unwinds started hooks when an asynchronous startup fails and releases the application for restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'community-hook-failure-'))
  const order: string[] = []
  const app = create(root, {
    async compose(ctx) {
      await ctx.database.query('SELECT 1')
      ctx.registerLifecycle({
        start() {
          order.push('start first')
        },
        stop() {
          order.push('stop first')
        },
      })
      ctx.registerLifecycle({
        async start() {
          order.push('start second')
          await ctx.database.query('SELECT 1')
          throw Error('start failed')
        },
        stop() {
          order.push('stop second')
        },
      })
      ctx.registerLifecycle({
        start() {
          order.push('unexpected')
        },
      })
    },
  })
  try {
    await expect(app.start()).rejects.toThrow('start failed')
    expect(order).toEqual(['start first', 'start second', 'stop second', 'stop first'])
    const fresh = create(root, {})
    try {
      const origin = await fresh.start()
      expect((await fetch(origin + '/register', { redirect: 'manual' })).status).toBe(404)
    } finally {
      await fresh.stop()
    }
  } finally {
    await app.stop()
    await removeCommunityFixture(root)
  }
})

it('drains active route handlers while their database and lifecycle resources are still available', async () => {
  const root = await mkdtemp(join(tmpdir(), 'community-route-stop-'))
  const order: string[] = []
  let entered!: () => void
  const handling = new Promise<void>(resolve => {
    entered = resolve
  })
  const app = create(root, {
    compose(ctx) {
      ctx.registerLifecycle({
        stop() {
          order.push('hook stopped')
        },
      })
      ctx.registerRoute({
        access: 'public',
        method: 'GET',
        path: '/extensions/public/observe',
        async handle(_req, _res, { signal }) {
          const disconnected = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
          entered()
          await disconnected
          await ctx.database.query('SELECT 1')
          order.push('handler completed')
        },
      })
    },
  })
  try {
    const origin = await app.start()
    const response = fetch(origin + '/extensions/public/observe').catch(() => undefined)
    await handling
    await app.stop()
    await response
    expect(order).toEqual(['handler completed', 'hook stopped'])
  } finally {
    await app.stop()
    await removeCommunityFixture(root)
  }
})

it.each(['compose', 'start'] as const)('cancels pending %s work before releasing its database', async phase => {
  const root = await mkdtemp(join(tmpdir(), 'community-startup-stop-'))
  const entered = manualSignal()
  const order: string[] = []
  const app = create(root, {
    async compose(ctx) {
      const pending = async (signal: AbortSignal) => {
        entered.resolve()
        if (!signal) throw Error('Missing application shutdown signal')
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        await ctx.database.query('SELECT 1')
        order.push('cancelled')
      }
      if (phase === 'compose') return pending(ctx.signal)
      ctx.registerLifecycle({
        start: pending,
        async stop() {
          await ctx.database.query('SELECT 1')
          order.push('stopped')
        },
      })
    },
  })
  try {
    const starting = app.start().then(
      () => 'started',
      () => 'interrupted',
    )
    await entered.promise
    await app.stop()
    expect(await starting).toBe('interrupted')
    expect(order).toEqual(phase === 'compose' ? ['cancelled'] : ['cancelled', 'stopped'])
  } finally {
    await app.stop()
    await removeCommunityFixture(root)
  }
})
