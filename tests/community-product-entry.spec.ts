import { memberSpacePath } from './support/real-dsh-runtime.js'
import { execFile } from 'node:child_process'
import { access, chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import { effectiveUserDataRoot } from '../src/domain/storage-layout.js'
import type { CommunityApplication } from '../src/ports/community-application.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { createCommunityApplication, openTestDatabase, testDatabaseConfigFile } from './support/community-application.js'
import { openCommunityHttpEntry } from './support/community-http-entry.js'
import { communityEntryUrl } from './support/community-space.js'

describe('community public product entry', () => {
  let application: CommunityApplication | undefined
  let root: string | undefined
  afterEach(async () => {
    await application?.stop()
    if (root !== undefined) await removeCommunityFixture(root)
    root = undefined
    application = undefined
  })
  const start = async (
    sessionSecret = 'community-fixture-session-secret-with-32-bytes',
    userDataRoot?: string,
    runtimeCommand = process.execPath,
  ): Promise<string> => {
    root ??= await mkdtemp(join(tmpdir(), 'community-entry-'))
    application = createCommunityApplication({
      listen: { host: '127.0.0.1', port: 0 },
      sessionSecret,
      runtime: {
        command: runtimeCommand,
        args: [fileURLToPath(new URL('./fixtures/runtime.mjs', import.meta.url))],
        dataRoot: root,
        ...(userDataRoot === undefined ? {} : { userDataRoot }),
        defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'http://127.0.0.1:1' } },
      },
    })
    return await application.start()
  }
  const signIn = async (origin: string, username: string, password: string, enter = false): Promise<string> => {
    const response = await fetch(`${origin}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username, password }),
    })
    expect(response.status).toBe(303)
    let cookie = response.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ')
    if (enter && response.headers.get('location') === '/admin') {
      const opened = await fetch(`${origin}/enter`, { headers: { cookie }, redirect: 'manual' })
      expect(opened.status).toBe(303)
      cookie +=
        '; ' +
        opened.headers
          .getSetCookie()
          .map(value => value.split(';')[0])
          .join('; ')
    }
    if (response.headers.get('location') !== '/admin' || enter) cookie = (await openCommunityHttpEntry(origin, cookie)).cookie
    return cookie
  }
  it('admits only top-level bootstrap GET navigation across sites and preserves initialization protection', async () => {
    const origin = await start()
    const status = (path: string, method: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const pending = request(origin + path, { method, headers }, response => {
          response.resume()
          resolve(response.statusCode!)
        })
        pending.on('error', reject)
        pending.end()
      })
    const navigation = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
    for (const site of ['cross-site', 'same-site']) {
      const headers = { ...navigation, 'sec-fetch-site': site, origin: 'https://other.example.test' }
      expect(await status('/bootstrap', 'GET', headers)).toBe(200)
      for (const [path, method, metadata] of [
        ['/bootstrap', 'POST', navigation],
        ['/bootstrap', 'GET', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
        ['/bootstrap', 'GET', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
        ['/bootstrap', 'GET', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }],
        ['/bootstrap', 'GET', {}],
        ['/admin/api/session', 'GET', navigation],
        ['/bootstrap/other', 'GET', navigation],
      ] as const) {
        expect(
          await status(path, method, { origin: headers.origin, 'sec-fetch-site': site, ...metadata }),
          `${site} ${method} ${path} ${JSON.stringify(metadata)}`,
        ).toBe(403)
      }
    }
    const submit = (credential: string) =>
      fetch(`${origin}/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ credential, username: 'admin', password: 'password' }),
      })
    expect((await submit('invalid')).status).toBe(403)
    expect((await submit(readBootstrapCredential(root!)!.credential)).status).toBe(303)
    expect(await status('/bootstrap', 'GET', { ...navigation, 'sec-fetch-site': 'cross-site' })).toBe(404)
    expect(await (await fetch(`${origin}/bootstrap`)).text()).toContain('Initialization unavailable')
  })
  it('creates the first administrator without email and immediately admits the issued login to management', async () => {
    const origin = await start(undefined, undefined, '/nonexistent-dsh-command')
    expect(await (await fetch(`${origin}/bootstrap`)).text()).not.toContain('name="email"')
    const credential = readBootstrapCredential(root!)!.credential
    const response = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential, username: 'admin', password: 'password' }),
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/admin/initial-model')
    const cookie = response.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ')
    const session = await fetch(`${origin}/admin/api/session`, { headers: { cookie } })
    expect(session.status).toBe(200)
    expect(await session.json()).toMatchObject({ username: 'admin', admin: true, modelState: 'unconfigured' })
    expect((await fetch(`${origin}/bootstrap`)).status).toBe(404)
    await expect(access(join(root!, 'community-accounts.db'))).rejects.toMatchObject({ code: 'ENOENT' })
    const returning = await signIn(origin, 'admin', 'password')
    expect((await fetch(`${origin}/admin/api/session`, { headers: { cookie: returning } })).status).toBe(200)
  })
  it('rejects a chunked plugin upload above 50 MB without retaining incoming bytes', async () => {
    const origin = await start()
    const bootstrap = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential: readBootstrapCredential(root!)!.credential, username: 'admin', password: 'password' }),
    })
    const cookie = bootstrap.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ')
    let chunks = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunks++ === 51) controller.close()
        else controller.enqueue(new Uint8Array(1048576))
      },
    })
    const response = await fetch(`${origin}/admin/api/plugins/upload`, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/gzip', 'x-plugin-filename': 'large.tgz' },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: 'plugin-upload-too-large' })
    expect(await readdir(join(root!, 'plugins/uploads/incoming'))).toEqual([])
    expect(await (await fetch(`${origin}/admin/api/plugins`, { headers: { cookie } })).json()).toEqual([])
  })
  it('keeps an outstanding initialization invitation valid across service restart', async () => {
    await start()
    const invitation = readBootstrapCredential(root!)!
    await application!.stop()
    const origin = await start()
    expect(readBootstrapCredential(root!)).toEqual(invitation)
    const response = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential: invitation.credential, username: 'admin', password: 'password' }),
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/admin/initial-model')
  })
  it('finds the installed operator database in the service home without service environment variables', async () => {
    const origin = await start(),
      home = await mkdtemp(join(tmpdir(), 'bootstrap-operator-home-'))
    try {
      await mkdir(join(home, 'keys'))
      await copyFile(testDatabaseConfigFile(root!), join(home, 'keys/database.json'))
      await chmod(join(home, 'keys/database.json'), 0o600)
      const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home }
      delete environment.DSH_PHALANX_DATABASE_CONFIG_FILE
      const command = [
        '--import',
        'tsx',
        fileURLToPath(new URL('../src/composition/cli.ts', import.meta.url)),
        'bootstrap-link',
        '--data-root',
        root!,
        '--origin',
        origin,
      ]
      const { stdout } = await promisify(execFile)(process.execPath, command, { env: environment })
      const link = new URL(stdout.trim())
      expect(link.pathname).toBe('/bootstrap')
      expect(new URLSearchParams(link.hash.slice(1)).get('credential')).toBe(readBootstrapCredential(root!)!.credential)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
  it('regenerates an initialization link through the operator command and invalidates the previous link', async () => {
    const origin = await start()
    const previous = readBootstrapCredential(root!)!.credential
    const command = [
      '--import',
      'tsx',
      fileURLToPath(new URL('../src/composition/cli.ts', import.meta.url)),
      'bootstrap-link',
      '--data-root',
      root!,
      '--origin',
      origin,
      '--renew',
    ]
    const environment = { ...process.env, DSH_PHALANX_DATABASE_CONFIG_FILE: testDatabaseConfigFile(root!) }
    const { stdout } = await promisify(execFile)(process.execPath, command, { env: environment })
    const link = new URL(stdout.trim())
    expect(link.origin).toBe(origin)
    expect(link.pathname).toBe('/bootstrap')
    expect(link.search).toBe('')
    const renewed = new URLSearchParams(link.hash.slice(1)).get('credential')!
    expect(renewed).not.toBe(previous)
    for (const [credential, status] of [
      [previous, 403],
      [renewed, 303],
    ] as const) {
      const response = await fetch(`${origin}/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ credential, username: 'admin', password: 'password' }),
      })
      expect(response.status).toBe(status)
    }
    expect((await promisify(execFile)(process.execPath, command, { env: environment })).stdout.trim()).toBe(`${origin}/admin`)
    expect(readBootstrapCredential(root!)).toBeUndefined()
    expect((await fetch(`${origin}/bootstrap`)).status).toBe(404)
  })
  it('bootstraps once, creates a non-admin member, rejects forged management and preserves access across restart', async () => {
    let origin = await start()
    const credential = readBootstrapCredential(root!)!.credential
    const page = await (await fetch(`${origin}/bootstrap`)).text()
    expect(page).not.toContain(credential)
    expect(page).not.toMatch(/group|preset/iu)
    const invalidBootstrap = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential: 'wrong-secret', username: 'intruder', email: 'intruder@example.test', password: 'private-password' }),
    })
    expect(invalidBootstrap.status).toBe(403)
    expect(await invalidBootstrap.text()).not.toMatch(/wrong-secret|private-password|intruder/iu)
    expect((await fetch(`${origin}/admin/api/accounts`)).status).toBe(401)
    const bootstrap = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential, username: 'admin', email: 'admin@example.test', password: 'admin-password' }),
    })
    expect(bootstrap.status).toBe(303)
    expect(readBootstrapCredential(root!)).toBeUndefined()
    const adminCookie = await signIn(origin, 'admin', 'admin-password')
    for (const path of [
      '/admin/presets',
      '/admin/external',
      '/admin/records',
      '/admin/api/keys',
      '/admin/api/records',
      '/account/records',
      '/account/connect/test',
      '/_dsh-phalanx/service/test',
      '/_dsh-phalanx/plugin/test',
    ]) {
      expect((await fetch(`${origin}${path}`, { headers: { cookie: adminCookie }, redirect: 'manual' })).status, path).toBe(404)
    }
    expect((await fetch(`${origin}/admin/api/groups`, { headers: { cookie: adminCookie } })).status).toBe(200)
    expect((await fetch(`${origin}/admin/api/credentials`, { headers: { cookie: adminCookie } })).status).toBe(200)
    expect((await fetch(`${origin}/admin/api/plugins`, { headers: { cookie: adminCookie } })).status).toBe(200)
    const credentialUrl = origin + '/admin/api/credentials'
    const sendCredential = (url: string, body: object) =>
      fetch(url, { method: 'POST', headers: { origin, cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const escaped = '\\'.repeat(8192)
    const accepted = await sendCredential(credentialUrl, { name: 'Escaped fixture', secret: escaped })
    expect(accepted.status).toBe(201)
    const item = (await accepted.json()) as { id: string; revision: number }
    const rotated = await sendCredential(credentialUrl + '/' + item.id, { action: 'rotate', revision: item.revision, secret: '"'.repeat(8192) })
    expect(rotated.status).toBe(200)
    expect((await sendCredential(credentialUrl + '/' + item.id, { action: 'rotate', revision: item.revision + 1, secret: escaped + 'x' })).status).toBe(400)
    const createRequest = (body: unknown, requestOrigin = origin) =>
      fetch(`${origin}/admin/api/accounts`, {
        method: 'POST',
        headers: { cookie: adminCookie, origin: requestOrigin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const input = { username: 'intruder', email: 'intruder@example.test', password: 'private-password' }
    expect((await createRequest({ ...input, admin: true })).status).toBe(400)
    expect((await createRequest({ ...input, group: 'default' })).status).toBe(400)
    expect((await createRequest(input, 'https://other.example.test')).status).toBe(403)
    expect((await createRequest({ ...input, password: 'x'.repeat(17 * 1024) })).status).toBe(413)
    expect((await fetch(`${origin}/healthz`)).status).toBe(200)
    const created = await fetch(`${origin}/admin/api/accounts`, {
      method: 'POST',
      headers: { cookie: adminCookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'member', email: 'member@example.test', password: 'member-password' }),
    })
    expect(created.status).toBe(201)
    const memberAccount = (await created.json()) as { username: string; admin: boolean; spaceId: string }
    expect(memberAccount).toMatchObject({ username: 'member', admin: false, spaceId: expect.any(String) })
    expect(memberAccount.spaceId).not.toBe('member')
    expect(memberAccount.spaceId.length).toBeGreaterThanOrEqual(24)
    const memberCookie = await signIn(origin, 'member', 'member-password')
    expect((await fetch(`${origin}/`, { headers: { cookie: memberCookie } })).status).toBe(200)
    expect((await fetch(`${origin}/admin/api/groups`, { headers: { cookie: memberCookie } })).status).toBe(403)
    expect((await fetch(`${origin}/admin/api/credentials`, { headers: { cookie: memberCookie } })).status).toBe(403)
    expect((await fetch(`${origin}/admin/api/plugins`, { headers: { cookie: memberCookie } })).status).toBe(403)
    expect(
      (
        await fetch(`${origin}/admin/api/plugins/upload`, {
          method: 'POST',
          headers: { cookie: memberCookie, origin, 'content-type': 'application/gzip', 'x-plugin-filename': 'private.tgz' },
          body: new Uint8Array([1]),
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await fetch(`${origin}/admin/api/plugins/previews`, {
          method: 'POST',
          headers: { cookie: memberCookie, origin, 'content-type': 'application/json' },
          body: JSON.stringify({ input: 'example-plugin@1.0.0' }),
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await fetch(`${origin}/admin/api/groups`, {
          method: 'POST',
          headers: { cookie: memberCookie, origin, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'create', name: 'forbidden' }),
        })
      ).status,
    ).toBe(403)
    expect((await fetch(`${origin}/admin/api/accounts`, { headers: { cookie: memberCookie } })).status).toBe(403)
    expect((await fetch(`${origin}/admin`, { headers: { cookie: memberCookie }, redirect: 'manual' })).status).toBe(403)
    expect((await fetch(`${origin}/admin/api/session`, { headers: { cookie: memberCookie } })).status).toBe(403)
    expect(
      (
        await fetch(`${origin}/admin/api/accounts`, {
          method: 'POST',
          headers: { cookie: memberCookie, origin, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403)
    expect((await fetch(`${origin}/register`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${origin}/signup`)).status).toBe(404)
    expect((await fetch(`${origin}/bootstrap`)).status).toBe(404)
    await application!.stop()
    origin = await start()
    expect(readBootstrapCredential(root!)).toBeUndefined()
    const restartedAdmin = await signIn(origin, 'admin', 'admin-password')
    const listing = (await (await fetch(`${origin}/admin/api/accounts`, { headers: { cookie: restartedAdmin } })).json()) as {
      items: { username: string; spaceId: string }[]
    }
    expect(listing.items.find(account => account.username === 'member')?.spaceId).toBe(memberAccount.spaceId)
    const restartedCookie = await signIn(origin, 'member', 'member-password')
    expect((await fetch(`${origin}/`, { headers: { cookie: restartedCookie } })).status).toBe(200)
    await application!.stop()
    expect((await readdir(root!)).sort()).toEqual([
      'managed-models',
      'mcp',
      'native-features',
      'platform-plugin',
      'platform.lock',
      'runtime-dependencies',
      'skills',
    ])
    expect(await readdir(effectiveUserDataRoot({ dataRoot: root! }))).toContain('_spaces')
    expect(await readdir(join(effectiveUserDataRoot({ dataRoot: root! }), '_spaces'))).toContain(memberAccount.spaceId)
  })

  it('persists both members’ home and workspace under the configured user data root', async () => {
    const userDataRoot = await mkdtemp(join(tmpdir(), 'community-user-disk-'))
    try {
      let origin = await start(undefined, userDataRoot)
      const credential = readBootstrapCredential(root!)!.credential
      await fetch(`${origin}/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ credential, username: 'admin', email: 'admin@example.test', password: 'password' }),
      })
      const admin = await signIn(origin, 'admin', 'password', true)
      const created = await fetch(`${origin}/admin/api/accounts`, {
        method: 'POST',
        headers: { cookie: admin, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'member', email: 'member@example.test', password: 'password' }),
      })
      expect(created.status).toBe(201)
      for (const username of ['admin', 'member']) {
        const cookie = await signIn(origin, username, 'password', true)
        for (const location of ['home', 'workspace']) {
          expect(
            (
              await fetch(`${communityEntryUrl(origin, cookie)}fixture/${location}-note`, {
                method: 'POST',
                headers: { cookie, origin },
                body: `${username}-${location}`,
              })
            ).status,
          ).toBe(200)
          expect(await readFile(join(await memberSpacePath(root!, username, userDataRoot), location, 'fixture-note.txt'), 'utf8')).toBe(
            `${username}-${location}`,
          )
        }
      }
      expect(await readdir(root!)).not.toContain('users')
      expect(await readdir(userDataRoot)).not.toContain('community-accounts.db')
      await chmod(userDataRoot, 0o500)
      try {
        expect((await fetch(`${communityEntryUrl(origin, admin)}fixture/home-note`, { headers: { cookie: admin }, redirect: 'manual' })).status).toBe(503)
      } finally {
        await chmod(userDataRoot, 0o700)
      }
      await application!.stop()
      origin = await start(undefined, userDataRoot)
      for (const username of ['admin', 'member']) {
        const cookie = await signIn(origin, username, 'password', true)
        for (const location of ['home', 'workspace'])
          expect(await (await fetch(`${communityEntryUrl(origin, cookie)}fixture/${location}-note`, { headers: { cookie } })).text()).toBe(
            `${username}-${location}`,
          )
      }
    } finally {
      await application?.stop()
      await rm(userDataRoot, { recursive: true, force: true })
    }
  })

  it('rebuilds files with retained SQL storage ownership and refuses the volume when that owner is lost', async () => {
    const userDataRoot = await mkdtemp(join(tmpdir(), 'community-retained-volume-'))
    try {
      const origin = await start(undefined, userDataRoot)
      const credential = readBootstrapCredential(root!)!.credential
      await fetch(`${origin}/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ credential, username: 'admin', email: 'admin@example.test', password: 'password' }),
      })
      const cookie = await signIn(origin, 'admin', 'password', true)
      const retainedHome = join(await memberSpacePath(root!, 'admin', userDataRoot), 'home')
      expect(
        (await fetch(`${communityEntryUrl(origin, cookie)}fixture/home-note`, { method: 'POST', headers: { cookie, origin }, body: 'original private file' }))
          .status,
      ).toBe(200)
      await application!.stop()
      await rm(root!, { recursive: true, force: true })
      const rebuilt = await start(undefined, userDataRoot)
      const retained = await signIn(rebuilt, 'admin', 'password', true)
      expect(await (await fetch(`${communityEntryUrl(rebuilt, retained)}fixture/home-note`, { headers: { cookie: retained } })).text()).toBe(
        'original private file',
      )
      await application!.stop()
      const database = await openTestDatabase(root!)
      try {
        await database.query('DELETE FROM dsh_phalanx.user_storage_identity')
      } finally {
        await database.close()
      }
      await rm(root!, { recursive: true, force: true })
      await expect(start(undefined, userDataRoot)).rejects.toThrow(/storage/iu)
      expect(await readFile(join(retainedHome, 'fixture-note.txt'), 'utf8')).toBe('original private file')
    } finally {
      await application?.stop()
      await rm(userDataRoot, { recursive: true, force: true })
    }
  })

  it('fails closed when configured user storage disappears instead of creating a blank replacement', async () => {
    const userDataRoot = await mkdtemp(join(tmpdir(), 'community-missing-disk-'))
    const detached = `${userDataRoot}-detached`
    try {
      await start(undefined, userDataRoot)
      await application!.stop()
      await rename(userDataRoot, detached)
      await expect(start(undefined, userDataRoot)).rejects.toThrow(/storage/iu)
      await expect(access(userDataRoot)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await application?.stop()
      await rm(userDataRoot, { recursive: true, force: true })
      await rm(detached, { recursive: true, force: true })
    }
  })

  it('rejects a user data root that would mount platform credentials inside a member home', async () => {
    const userDataRoot = await mkdtemp(join(tmpdir(), 'community-overlapping-storage-'))
    root = join(userDataRoot, 'member', 'home')
    try {
      await expect(start(undefined, userDataRoot)).rejects.toThrow(/storage/iu)
    } finally {
      await application?.stop()
      await rm(userDataRoot, { recursive: true, force: true })
    }
  })

  it('creates only the required account, usage, resource and access persistence in a fresh data root', async () => {
    const origin = await start()
    expect((await fetch(`${origin}/healthz`)).status).toBe(200)
    await application!.stop()
    expect((await readdir(root!)).sort()).toEqual(['bootstrap-credential', 'managed-models', 'mcp', 'platform.lock'])
  })

  it('releases startup ownership after rejecting an invalid protected signing key', async () => {
    await expect(start('short')).rejects.toThrow('Invalid platform session key')
    const database = await openTestDatabase(root!)
    try {
      await database.query('DELETE FROM dsh_phalanx.session_signing_key WHERE id=1')
    } finally {
      await database.close()
    }
    expect((await fetch(`${await start()}/healthz`)).status).toBe(200)
  })

  it('reserves a deleted username and isolates its old sessions and files from new accounts', async () => {
    let origin = await start()
    const credential = readBootstrapCredential(root!)!.credential
    const bootstrap = await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential, username: 'admin', email: 'admin@example.test', password: 'admin-password' }),
    })
    expect(bootstrap.status).toBe(303)
    const adminCookie = await signIn(origin, 'admin', 'admin-password')
    const action = (username: string, body: unknown, cookie = adminCookie, requestOrigin = origin) =>
      fetch(`${origin}/admin/api/accounts/${username}/actions`, {
        method: 'POST',
        headers: { cookie, origin: requestOrigin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    for (const input of [{ action: 'set-disabled', disabled: true }, { action: 'set-admin', admin: false, groupId: 'default' }, { action: 'delete' }]) {
      expect((await action('admin', input)).status).toBe(409)
    }
    for (const username of ['member', 'other']) {
      const created = await fetch(`${origin}/admin/api/accounts`, {
        method: 'POST',
        headers: { cookie: adminCookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ username, email: `${username}@example.test`, password: 'old-password' }),
      })
      expect(created.status).toBe(201)
    }
    const member = await signIn(origin, 'member', 'old-password')
    for (const note of ['home-note', 'workspace-note']) {
      expect(
        (
          await fetch(`${communityEntryUrl(origin, member)}fixture/${note}`, {
            method: 'POST',
            headers: { cookie: member, origin },
            body: 'retired account private file',
          })
        ).status,
      ).toBe(200)
    }
    const device = await signIn(origin, 'member', 'old-password')
    const other = await signIn(origin, 'other', 'old-password')
    const entry = (cookie: string) => fetch(communityEntryUrl(origin, cookie), { headers: { cookie }, redirect: 'manual' })
    const memberRuntime = await (await entry(member)).text()
    const otherRuntime = await (await entry(other)).text()
    expect((await action('other', { action: 'delete' }, member)).status).toBe(403)
    expect((await action('member', { action: 'reset-password', password: 'new-password', admin: true })).status).toBe(400)
    expect((await action('member', { action: 'set-admin', admin: 'true' })).status).toBe(400)
    expect((await action('member', { action: 'delete' }, adminCookie, 'https://other.example.test')).status).toBe(403)
    const reset = await action('member', { action: 'reset-password', password: 'new-password' })
    expect(reset.status).toBe(200)
    expect(await reset.text()).not.toContain('new-password')
    for (const cookie of [member, device]) expect((await entry(cookie)).status).toBe(303)
    const refreshed = await signIn(origin, 'member', 'new-password')
    expect(await (await entry(refreshed)).text()).toBe(memberRuntime)
    expect((await action('member', { action: 'set-disabled', disabled: true })).status).toBe(200)
    expect((await entry(refreshed)).status).toBe(303)
    expect(await (await entry(other)).text()).toBe(otherRuntime)
    expect((await action('member', { action: 'set-disabled', disabled: false })).status).toBe(200)
    expect((await entry(refreshed)).status).toBe(303)
    const enabled = await signIn(origin, 'member', 'new-password')
    expect(await (await entry(enabled)).text()).not.toBe(memberRuntime)
    expect((await action('member', { action: 'set-admin', admin: true })).status).toBe(200)
    expect((await fetch(`${origin}/admin/api/session`, { headers: { cookie: enabled } })).status).toBe(200)
    expect((await action('member', { action: 'set-admin', admin: false, groupId: 'default' })).status).toBe(200)
    expect((await fetch(`${origin}/admin/api/session`, { headers: { cookie: enabled } })).status).toBe(403)
    const beforeDelete = (await (await fetch(`${origin}/admin/api/accounts`, { headers: { cookie: adminCookie } })).json()) as {
      items: { username: string; spaceId: string }[]
    }
    const oldSpace = beforeDelete.items.find(account => account.username === 'member')!.spaceId
    const deleted = await action('member', { action: 'delete' })
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toEqual({ kind: 'deleted', username: 'member', userSpace: 'preserved' })
    expect((await entry(enabled)).status).toBe(303)
    await application!.stop()
    origin = await start()
    const restartedAdmin = await signIn(origin, 'admin', 'admin-password')
    const reserved = await fetch(`${origin}/admin/api/accounts`, {
      method: 'POST',
      headers: { cookie: restartedAdmin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'member', email: 'replacement@example.test', password: 'password' }),
    })
    expect(reserved.status).toBe(409)
    expect(await reserved.json()).toMatchObject({ code: 'username-in-use' })
    const fresh = await fetch(origin + '/admin/api/accounts', {
      method: 'POST',
      headers: { cookie: restartedAdmin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'successor', email: 'replacement@example.test', password: 'password' }),
    })
    expect(fresh.status).toBe(201)
    const recreated = (await fresh.json()) as { spaceId: string }
    expect(recreated.spaceId).not.toBe(oldSpace)
    const login = await fetch(`${origin}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie: member, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'successor', password: 'password' }),
    })
    expect(login.status).toBe(303)
    expect(login.headers.get('clear-site-data')).toBe('"storage"')
    for (const cookie of [member, device, enabled]) expect((await entry(cookie)).status).toBe(303)
    const replacementCookie = (
      await openCommunityHttpEntry(
        origin,
        login.headers
          .getSetCookie()
          .map(value => value.split(';')[0])
          .join('; '),
      )
    ).cookie
    expect((await entry(replacementCookie)).status).toBe(200)
    for (const note of ['home-note', 'workspace-note'])
      expect((await fetch(`${communityEntryUrl(origin, replacementCookie)}fixture/${note}`, { headers: { cookie: replacementCookie } })).status).toBe(404)
  })
  it('updates only a member email while preserving the space, login and private content', async () => {
    const origin = await start()
    await fetch(`${origin}/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ credential: readBootstrapCredential(root!)!.credential, username: 'admin', password: 'password' }),
    })
    const admin = await signIn(origin, 'admin', 'password')
    for (const username of ['member', 'other']) {
      expect(
        (
          await fetch(`${origin}/admin/api/accounts`, {
            method: 'POST',
            headers: { cookie: admin, origin, 'content-type': 'application/json' },
            body: JSON.stringify({ username, email: `${username}@example.test`, password: 'password' }),
          })
        ).status,
      ).toBe(201)
    }
    const member = await signIn(origin, 'member', 'password')
    const note = `${communityEntryUrl(origin, member)}fixture/workspace-note`
    await fetch(note, { method: 'POST', headers: { cookie: member, origin }, body: 'email-update-retained' })
    const listing = async () =>
      (await (await fetch(`${origin}/admin/api/accounts`, { headers: { cookie: admin } })).json()) as {
        items: { username: string; spaceId: string; email: string; admin: boolean; disabled: boolean }[]
      }
    const before = (await listing()).items.find(row => row.username === 'member')!
    const update = (email: string, cookie = admin, username = 'member') =>
      fetch(`${origin}/admin/api/accounts/${username}/actions`, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set-email', email }),
      })
    expect((await update('new@example.test')).status).toBe(200)
    expect((await listing()).items.find(row => row.username === 'member')).toMatchObject({ ...before, email: 'new@example.test' })
    expect(await (await fetch(note, { headers: { cookie: member } })).text()).toBe('email-update-retained')
    expect((await signIn(origin, 'member', 'password')).length).toBeGreaterThan(0)
    expect((await update('invalid')).status).toBe(400)
    expect((await update('OTHER@EXAMPLE.TEST')).status).toBe(409)
    expect((await update('another@example.test', member)).status).toBe(403)
    expect((await update('another@example.test', '')).status).toBe(401)
    expect((await update('another@example.test', admin, 'missing')).status).toBe(404)
    expect((await update('retry@example.test')).status).toBe(200)
    expect((await listing()).items.find(row => row.username === 'member')?.email).toBe('retry@example.test')
  })
})
