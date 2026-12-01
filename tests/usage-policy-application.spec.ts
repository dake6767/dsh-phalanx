import { manualSignal } from './support/manual-signal.js'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { declaredRuntimeRevision, pluginCompatibilityTarget } from '../src/adapters/runtime-revision.js'
import { PlatformProcessHost } from '../src/adapters/platform-process-host.js'
import { FileSkillDistribution } from '../src/adapters/skill-distribution.js'
import { FileSkillArtifacts } from '../src/adapters/skill-artifacts.js'
import type { UsageCapability, UsageMember, UsageResult } from '../src/domain/usage-record.js'
import { MODEL_GATEWAY_PATH } from '../src/dsh/model-protocol.js'
import { WEB_TOOLS_GATEWAY_PATHS } from '../src/dsh/web-tools.js'
import { cleanupOwned, removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { skillZip } from './fixtures/skills/archive.js'
import { createCommunityApplication, modelAccessToken, openTestAccounts } from './support/community-application.js'
import { withPluginFacts } from './support/plugin-facts.js'
import { memberSpacePath } from './support/real-dsh-runtime.js'

// This source-mode application executes the skill through the real host-process adapter.
beforeEach(() => {
  vi.spyOn(PlatformProcessHost.prototype, 'detect').mockResolvedValue()
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('admits member gateway calls and reports their observed results through the application', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gateway-policy-'))
  let observeClose!: () => void
  const upstreamClosed = new Promise<void>(resolve => {
    observeClose = resolve
  })
  let modelMode: 'reply' | 'stream' | 'wait' = 'reply'
  const beforeHeaders = manualSignal()
  const earlyClose = manualSignal()
  let pluginMode: 'reply' | 'drop' | 'wait' = 'reply'
  const dropStream = manualSignal()
  const pluginWaiting = manualSignal()
  let rejectUpstream = false
  let deadlineExpired = false
  let allowed = true
  const reports: { capability: UsageCapability; result: UsageResult }[] = []
  const members: UsageMember[] = []
  const calls: string[] = []
  const usage = {
    input_tokens: 7,
    output_tokens: 11,
    cache_read_input_tokens: 2,
    cache_creation_input_tokens: 3,
    output_tokens_details: { thinking_tokens: 4 },
  }
  const upstream = createServer(async (req, res) => {
    let data = ''
    for await (const bytes of req) data += bytes
    calls.push(req.url!)
    if (req.url?.endsWith('/messages') && modelMode === 'wait') {
      res.once('close', earlyClose.resolve)
      beforeHeaders.resolve()
      return
    }
    if (req.url === '/search' && pluginMode === 'drop') {
      res.writeHead(200)
      res.write('partial result')
      await dropStream.promise
      res.destroy()
      return
    }
    if (req.url === '/search' && pluginMode === 'wait') {
      pluginWaiting.resolve()
      return
    }
    if (rejectUpstream) {
      res.writeHead(503)
      res.end()
      return
    }
    if (req.url?.endsWith('/messages') && modelMode === 'stream') {
      res.once('close', observeClose)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 7 } } }) + '\n\n')
    } else {
      res.setHeader('content-type', 'application/json')
      const payload =
        req.url === '/mcp'
          ? { jsonrpc: '2.0', id: JSON.parse(data).id, result: { isError: false, content: [] } }
          : req.url?.endsWith('/messages')
            ? { type: 'message', usage }
            : { ok: true }
      res.end(JSON.stringify(payload))
    }
  })
  let app: ReturnType<typeof createCommunityApplication> | undefined
  try {
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') throw Error('Missing fixture address')
    const provider = 'http://127.0.0.1:' + address.port
    const accounts = await openTestAccounts(root)
    const account = await accounts.createFirstAdmin({ username: 'admin', password: 'password', email: '' }).finally(() => accounts.close())
    const token = await modelAccessToken(root, account.username, account.spaceId)
    const instance = {
      userId: account.username,
      spaceId: account.spaceId,
      resourceKey: 'fixture',
      origin: provider,
      launchUrl: provider,
      processId: 1,
      localPluginSnapshot: [],
    }
    const plugin = {
      packageName: 'fixture-plugin',
      version: '1.0.0',
      integrity: 'fixture',
      dependencies: {},
      bundlePatch: '[]',
      title: 'Fixture',
      description: '',
      artifact: 'artifacts/fixture',
      meta: {},
      runtimeRevision: declaredRuntimeRevision(),
    }
    await withPluginFacts(root, ({ library }) =>
      library.save({
        packageName: plugin.packageName,
        version: plugin.version,
        checkedFor: pluginCompatibilityTarget(),
        current: plugin,
        stage: 'available',
        published: true,
        source: { kind: 'npm' },
      }),
    )
    app = createCommunityApplication(
      {
        listen: { host: '127.0.0.1', port: 0 },
        sessionSecret: 'member-gateway-policy-fixture-session',
        modelGateway: { upstreamApiKey: 'fixture-key' },
        runtime: {
          command: '/unavailable-dsh',
          args: [],
          dataRoot: root,
          defaultModel: { provider: 'deepseek-official', model: 'fixture-model', upstream: { baseUrl: provider } },
        },
      },
      {
        runtime: {
          status: () => ({ state: 'ready', instance }),
          ensure: async () => instance,
          restart: async () => instance,
          recover: async () => instance,
          reconcileStartupContainers: async () => ({ adopted: [], swept: [] }),
          reclaim: async () => 'not-running',
          terminate: async () => {},
          stopAll: async () => {},
        },
        executionDeadlines: {
          start: () => ({ signal: deadlineExpired ? AbortSignal.abort() : new AbortController().signal, dispose() {} }),
        },
        testOnlyWebToolsUpstreamBaseUrl: provider,
        usageDecision: {
          async admit(member, capability) {
            members.push(member)
            if (!allowed) return { allowed: false }
            return {
              allowed: true,
              finish(result) {
                reports.push({ capability, result })
                if (capability.kind === 'web-tools' && rejectUpstream) throw Error('Report observer unavailable')
              },
            }
          },
        },
      },
    )
    const origin = await app.start()
    const login = await fetch(origin + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'admin', password: 'password' }),
    })
    const cookie = login.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ')
    const api = async (path: string, body?: object) => {
      const response = await fetch(origin + '/admin/api/' + path, {
        headers: { origin, cookie, 'content-type': 'application/json' },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      expect(response.ok, path + ' ' + (await response.clone().text())).toBe(true)
      return response.json()
    }
    await api('platform-search', { action: 'save', revision: (await api('platform-search')).revision, enabled: true, apiKey: 'fixture-search-key' })
    await api('plugins/upstreams?packageName=fixture-plugin', {
      action: 'save',
      upstream: { name: 'lookup', baseUrl: provider, credential: 'fixture-key', headers: [] },
    })
    await api('mcp', { action: 'save', service: { name: 'p-fixture', description: '', url: provider + '/mcp' } })
    await api('groups/admin/mcp', { names: ['p-fixture'] })
    const archive = skillZip([
      { path: 'SKILL.md', content: '---\nname: reports\ndescription: Report fixture\n---\nShow a report.' },
      { path: 'bin/show', content: '#!/bin/sh\nexit 0\n', mode: 0o755 },
    ])
    const upload = await fetch(origin + '/admin/api/skills/upload', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/zip' },
      body: new Uint8Array(archive),
    })
    expect(upload.status).toBe(200)
    const preview = await upload.json()
    await api('skills/change', { action: 'confirm', token: preview.token, revision: preview.revision })
    await api('groups/admin/skills', { action: 'save', names: ['reports'], revision: (await api('groups/admin/skills')).revision, confirmed: true })
    await api('skills/execution?name=reports', { enabled: true, commands: [{ command: 'show', blocked: [] }], variables: [] })
    await expect.poll(async () => (await api('skills/execution?name=reports')).preparation?.stage).toBe('ready')
    const cwd = join(await memberSpacePath(root, 'admin'), 'workspace')
    const post = (path: string, body: object) =>
      fetch(origin + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'x-api-key': token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const model = () => post(MODEL_GATEWAY_PATH, { model: 'fixture-model' })
    const pluginCall = () => post('/plugins/fixture-plugin/lookup/search', {})
    const mcp = () => post('/mcp/p-fixture', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read' } })
    const search = () => post(WEB_TOOLS_GATEWAY_PATHS.search, { query: 'fixture' })
    const execute = () => post('/execution', { owner: 'skill:reports', command: 'show', argv: [], stdin: '', cwd })
    expect(await (await model()).json()).toMatchObject({ type: 'message' })
    expect(await (await pluginCall()).json()).toEqual({ ok: true })
    expect(await (await mcp()).json()).toMatchObject({ result: { isError: false } })
    expect(await (await search()).json()).toEqual({ ok: true })
    expect(await (await execute()).text()).toContain('{"exit":0}')
    await expect.poll(() => reports.length).toBe(5)
    const completed = (kind: UsageCapability['kind']) => reports.filter(row => row.capability.kind === kind).map(row => row.result)
    expect(completed('model')).toEqual([
      { outcome: 'succeeded', httpStatus: 200, tokens: { input: 7, output: 11, cacheRead: 2, cacheWrite: 3, reasoning: 4 }, usageUnknown: false },
    ])
    expect(completed('plugin-upstream')).toEqual([{ outcome: 'succeeded', httpStatus: 200 }])
    expect(completed('mcp')).toEqual([{ outcome: 'succeeded', isError: false, httpStatus: 200 }])
    expect(completed('web-tools')).toEqual([{ outcome: 'succeeded', httpStatus: 200 }])
    expect(completed('execution')).toEqual([{ outcome: 'succeeded', exitCode: 0 }])
    modelMode = 'stream'
    const client = new AbortController()
    const stream = await fetch(origin + MODEL_GATEWAY_PATH, {
      method: 'POST',
      signal: client.signal,
      headers: { 'x-api-key': token, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'fixture-model', stream: true }),
    })
    expect((await stream.body!.getReader().read()).done).toBe(false)
    client.abort()
    await upstreamClosed
    await expect.poll(() => completed('model')).toHaveLength(2)
    expect(completed('model')[1]).toMatchObject({
      outcome: 'failed',
      reason: 'cancelled',
      httpStatus: 200,
      usageUnknown: true,
      tokens: { input: 7, output: null },
    })
    modelMode = 'wait'
    const earlyClient = new AbortController()
    const early = fetch(origin + MODEL_GATEWAY_PATH, {
      method: 'POST',
      signal: earlyClient.signal,
      headers: { 'x-api-key': token, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'fixture-model' }),
    }).catch(error => error)
    await beforeHeaders.promise
    earlyClient.abort()
    expect(await early).toMatchObject({ name: 'AbortError' })
    await earlyClose.promise
    await expect.poll(() => completed('model')).toHaveLength(3)
    expect(completed('model')[2]).toEqual({
      outcome: 'failed',
      reason: 'cancelled',
      usageUnknown: true,
      tokens: { input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null },
    })
    const totals = (await api('usage-models')).items[0]
    expect(totals).toMatchObject({ requests: 3, unknownRequests: 2 })
    pluginMode = 'drop'
    const dropped = await pluginCall()
    const reader = dropped.body!.getReader()
    expect((await reader.read()).done).toBe(false)
    dropStream.resolve()
    await expect(reader.read()).rejects.toThrow()
    await expect.poll(() => completed('plugin-upstream')).toHaveLength(2)
    expect(completed('plugin-upstream')[1]).toEqual({ outcome: 'failed', reason: 'transport', httpStatus: 200 })
    pluginMode = 'wait'
    const pluginClient = new AbortController()
    const cancelled = fetch(origin + '/plugins/fixture-plugin/lookup/search', {
      signal: pluginClient.signal,
      headers: { 'x-api-key': token, authorization: 'Bearer ' + token },
    }).catch(error => error)
    await pluginWaiting.promise
    pluginClient.abort()
    expect(await cancelled).toMatchObject({ name: 'AbortError' })
    await expect.poll(() => completed('plugin-upstream')).toHaveLength(3)
    expect(completed('plugin-upstream')[2]).toEqual({ outcome: 'failed', reason: 'cancelled' })
    pluginMode = 'reply'
    const warning = vi.spyOn(console, 'warn')
    rejectUpstream = true
    expect((await search()).status).toBe(502)
    await expect.poll(() => completed('web-tools')).toHaveLength(2)
    expect(completed('web-tools')[1]).toEqual({ outcome: 'failed', reason: 'transport', httpStatus: 502 })
    expect((await api('usage-records?outcome=failed')).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ capability: expect.objectContaining({ kind: 'web-tools' }), reason: 'transport', httpStatus: 502 })]),
    )
    await expect.poll(() => warning.mock.calls.map(call => call[0])).toContain('Usage completion callback failed')
    warning.mockRestore()
    rejectUpstream = false
    deadlineExpired = true
    const expired = await (await execute()).text()
    expect(expired).toContain('{"exit":125}')
    expect(Buffer.from(JSON.parse(expired.split('\n')[0]!).data, 'base64').toString()).toContain('timeout')
    expect(completed('execution')[1]).toEqual({ outcome: 'failed', reason: 'timeout', exitCode: 125 })
    expect((await api('usage-records?outcome=failed')).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ capability: expect.objectContaining({ kind: 'execution' }), reason: 'timeout', exitCode: 125 })]),
    )
    allowed = false
    const forwarded = calls.length
    expect((await model()).status).toBe(402)
    expect((await pluginCall()).status).toBe(403)
    expect(await (await mcp()).json()).toMatchObject({ result: { isError: true, code: 'usage-not-allowed' } })
    expect((await search()).status).toBe(403)
    const refusal = await (await execute()).text()
    expect(refusal).toContain('{"exit":125}')
    expect(Buffer.from(JSON.parse(refusal.split('\n')[0]!).data, 'base64').toString()).toContain('usage-not-allowed')
    expect((await api('usage-models')).items[0].deniedRequests).toBe(1)
    expect((await api('usage-records?outcome=denied')).items.map((row: { capability: UsageCapability }) => row.capability.kind).sort()).toEqual([
      'execution',
      'mcp',
      'plugin-upstream',
      'web-tools',
    ])
    expect(calls).toHaveLength(forwarded)
    expect(reports).toHaveLength(11)
    expect(members).toHaveLength(16)
    for (const member of members) expect(member).toEqual({ username: account.username, groupId: account.groupId })
  } finally {
    const artifacts = new FileSkillArtifacts(join(root, 'skills/artifacts'), [])
    await cleanupOwned(
      async () => {
        upstream.closeAllConnections()
        await new Promise<void>(resolve => upstream.close(() => resolve()))
      },
      async () => app?.stop(),
      () => new FileSkillDistribution(join(root, 'skills/members'), artifacts).synchronize([]),
      () => artifacts.collect([]),
      () => removeCommunityFixture(root),
    )
  }
}, 30000)
