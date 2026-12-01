import { mcpDisplayText } from '../src/domain/mcp-display.js'
import { expect, it } from 'vitest'
import type { McpPreset } from '../src/domain/mcp-catalog.js'
import type { McpState } from '../src/domain/mcp-service.js'
import { mcpWriteInput } from '../src/domain/mcp-service.js'
import { PlatformDatabaseError } from '../src/domain/platform-database.js'
import { McpServices } from '../src/use-cases/mcp-services.js'
import { asyncMcpFacts } from './fixtures/async-mcp-facts.js'

function fixture(runtime?: import('../src/ports/mcp-services.js').McpRuntimePort, synchronize: () => Promise<void> = async () => {}) {
  let state: McpState = { services: [], grants: {} }
  const accounts = [
    {
      username: 'admin',
      spaceId: 'admin',
      admin: true,
      groupId: 'admins',
      disabled: false,
      sessionEpoch: 0,
      hasLocalPassword: true,
      email: '',
      createdAt: 0,
      updatedAt: 0,
    },
    {
      username: 'member',
      spaceId: 'member',
      admin: false,
      groupId: 'members',
      disabled: false,
      sessionEpoch: 0,
      hasLocalPassword: true,
      email: '',
      createdAt: 0,
      updatedAt: 0,
    },
  ]
  const presets: McpPreset[] = [
    {
      entry: {
        id: 'amap',
        version: '1',
        title: { en: 'Fixture', 'zh-CN': '夹具' },
        description: { en: 'Fixture', 'zh-CN': '夹具' },
        credentialLabel: { en: 'Key', 'zh-CN': 'Key' },
        location: 'remote',
        documentation: 'https://example.test',
        imported: 0,
      },
      configuration: { description: 'Fixture', url: 'https://old.example.test', run: null, query: [{ name: 'key', value: '{credential}' }] },
    },
  ]
  const create = () =>
    new McpServices(
      {
        get: async name => accounts.find(row => row.username === name),
        list: async () => accounts,
        listGroups: async () => [
          { id: 'admins', name: 'Admins', kind: 'admin', isDefault: false, memberCount: 1 },
          { id: 'members', name: 'Members', kind: 'ordinary', isDefault: true, memberCount: 1 },
        ],
      },
      asyncMcpFacts({
        read: () => structuredClone(state),
        write: async next => {
          state = structuredClone(next)
        },
      }),
      { synchronize },
      runtime,
      presets,
    )
  return {
    service: create(),
    create,
    presets,
    accounts,
    reset: () => {
      state = {
        ...state,
        revision: 3,
        services: state.services.map(row => ({
          ...row,
          generation: row.generation + 1,
          credential: '',
          query: row.query?.map(item => ({ ...item, value: '' })) ?? [],
          configurationRequired: true as const,
          testStatus: 'untested' as const,
        })),
      }
    },
    actor: { username: 'admin', spaceId: 'admin', sessionEpoch: 0 },
    member: { username: 'member', spaceId: 'member', sessionEpoch: 0 },
  }
}
const input = { presetId: 'amap', name: 'p-map', credential: 'fixture-key', requestId: 'import-update-fixture-01' }
const update = { name: 'p-map', version: '2', requestId: 'catalog-update-request-01' }
async function ready(f: ReturnType<typeof fixture>, importInput = input) {
  await f.service.importCatalog(f.actor, importInput)
  await f.service.recordTest(f.actor, input.name, (await f.service.diagnostic('admin', input.name)).generation, [{ name: 'weather', inputSchema: {} }])
  await f.service.grant(f.actor, 'members', [input.name])
  f.presets[0] = {
    ...f.presets[0]!,
    entry: { ...f.presets[0]!.entry, version: '2' },
    configuration: { ...f.presets[0]!.configuration, url: 'https://old.example.test/v2' },
  }
}
it('keeps optional credentials editable and preserves anonymous updates and grants', async () => {
  const f = fixture()
  f.presets[0] = { ...f.presets[0]!, entry: { ...f.presets[0]!.entry, credentialOptional: true } }
  await ready(f, { ...input, credential: '' })
  await f.service.publish(f.actor, input.name, true)
  expect(await f.service.catalogUpdatePreview(f.actor, input.name)).toMatchObject({ credentialRequired: false, credentialOptional: true })
  const anonymous = await f.service.beginCatalogUpdate(f.actor, update)
  expect(await f.service.diagnostic('admin', anonymous.name)).not.toHaveProperty('credential')
  await f.service.testCatalogUpdate(f.actor, anonymous.name)
  await f.service.finishCatalogUpdate(f.actor, anonymous.name, [])
  const save = async (change: { credential?: string; clearCredential?: true }) => {
    const [row] = await f.service.list(f.actor)
    await f.service.save(f.actor, { ...mcpWriteInput(row!), ...change })
    expect((await f.service.list(f.actor))[0]).toMatchObject({ published: true, testStatus: 'passed', catalog: { status: 'ready' } })
  }
  await save({ credential: 'optional-fixture-key' })
  expect((await f.service.effective('member'))[0]?.credential).toBe('optional-fixture-key')
  await save({ clearCredential: true })
  expect((await f.service.effective('member'))[0]).toMatchObject({ name: input.name, credential: '' })
  await save({ credential: 'optional-fixture-key' })
  f.presets[0] = {
    entry: { ...f.presets[0]!.entry, version: '3' },
    configuration: { description: 'Fixture', url: 'https://new.example.test', headers: [{ name: 'Authorization', value: 'Bearer {credential}' }] },
  }
  const changed = await f.service.catalogUpdatePreview(f.actor, input.name)
  expect(changed).toMatchObject({ credentialRequired: false, credentialOptional: true, credentialWillBeDropped: true })
  expect(JSON.stringify(changed)).not.toContain('optional-fixture-key')
  const keyed = await f.service.beginCatalogUpdate(f.actor, { ...update, version: '3', credential: 'new-fixture-key', requestId: 'optional-key-replacement' })
  expect((await f.service.diagnostic('admin', keyed.name)).credential).toBe('new-fixture-key')
  await f.service.failCatalogUpdate(keyed.name)
  const replacement = await f.service.beginCatalogUpdate(f.actor, { ...update, version: '3', requestId: 'optional-credential-change' })
  expect(await f.service.diagnostic('admin', replacement.name)).not.toHaveProperty('credential')
  await f.service.testCatalogUpdate(f.actor, replacement.name)
  await f.service.finishCatalogUpdate(f.actor, replacement.name, [])
  expect((await f.service.effective('member'))[0]).toMatchObject({ name: input.name, url: 'https://new.example.test', published: true })
  expect((await f.service.effective('member'))[0]).not.toHaveProperty('credential')
})
it('keeps the adopted remote service until candidate validation passes, then preserves current management state', async () => {
  const f = fixture()
  await ready(f)
  const preview = await f.service.catalogUpdatePreview(f.actor, input.name)
  expect(preview).toMatchObject({ version: '2', currentVersion: '1', credentialRequired: false })
  expect(JSON.stringify(preview)).not.toContain('fixture-key')
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  expect((await f.service.effective('member'))[0]?.url).toBe('https://old.example.test')
  expect(await f.service.beginCatalogUpdate(f.actor, update)).toEqual(candidate)
  expect((await f.service.diagnostic('admin', candidate.name)).url).toBe('https://old.example.test/v2')
  expect((await f.service.effective('member')).some(row => row.name === candidate.name)).toBe(false)
  await f.service.publish(f.actor, input.name, true)
  await f.service.toggle(f.member, input.name, false)
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  await f.service.finishCatalogUpdate(f.actor, candidate.name, [
    { name: 'weather', inputSchema: {} },
    { name: 'route', inputSchema: {} },
  ])
  expect((await f.service.list(f.actor))[0]).toMatchObject({
    name: 'p-map',
    catalog: { version: '2', status: 'ready' },
    published: true,
    catalogUpdate: { status: 'applied' },
  })
  expect(await f.service.effective('member')).toEqual([])
  await f.service.toggle(f.member, input.name, true)
  expect((await f.service.effective('member'))[0]).toMatchObject({ url: 'https://old.example.test/v2', credential: 'fixture-key' })
})
it.each(['failure', 'restart', 'rotation', 'deletion', 'revocation'] as const)('never applies an obsolete candidate after %s', async change => {
  const f = fixture()
  await ready(f)
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  if (change === 'restart') await f.create().interruptCatalogTests()
  if (change === 'rotation') await f.service.save(f.actor, { ...mcpWriteInput((await f.service.list(f.actor))[0]!), credential: 'rotated-key' })
  if (change === 'deletion') await f.service.remove(f.actor, input.name)
  if (change === 'revocation') f.accounts[0]!.admin = false
  await f.service.finishCatalogUpdate(f.actor, candidate.name, change === 'failure' ? undefined : [{ name: 'stale', inputSchema: {} }]).catch(() => {})
  f.accounts[0]!.admin = true
  const row = (await f.service.list(f.actor))[0]
  if (change === 'deletion') expect(row).toBeUndefined()
  else {
    expect(row?.url).toBe('https://old.example.test')
    expect(row?.catalog?.version).toBe('1')
  }
})

it('automatically probes an update once, records failure for retry, and keeps the original grant', async () => {
  const { McpCatalogImports } = await import('../src/use-cases/mcp-catalog-imports.js')
  const { McpConnectionTest } = await import('../src/use-cases/mcp-connection-test.js')
  const f = fixture()
  await ready(f)
  let fail = true,
    calls = 0
  const probe = {
    probe: async () => {
      calls++
      if (fail) throw Error('secret failure')
      return [{ name: 'weather', inputSchema: {} }]
    },
  }
  const jobs = new McpCatalogImports(f.service, new McpConnectionTest(f.service, probe), probe)
  await jobs.update(f.actor, update)
  await jobs.drain()
  expect((await f.service.list(f.actor))[0]).toMatchObject({ url: 'https://old.example.test', catalogUpdate: { status: 'failed' } })
  await jobs.update(f.actor, update)
  await jobs.drain()
  expect(calls).toBe(1)
  fail = false
  await jobs.update(f.actor, { ...update, requestId: 'catalog-update-retry-02' })
  await jobs.drain()
  expect((await f.service.effective('member'))[0]?.url).toBe('https://old.example.test/v2')
  expect(calls).toBe(2)
  await jobs.stop()
})

it('reserves a candidate identity from manual saves and rejects missing newly required credentials', async () => {
  const f = fixture()
  await ready(f)
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  await expect(f.service.save(f.actor, { name: candidate.name, description: 'manual', url: 'https://manual.example.test' }, true)).rejects.toThrow()
  await expect(f.service.importCatalog(f.actor, { ...input, name: candidate.name, requestId: 'conflicting-import-request' })).rejects.toThrow()
  await f.service.failCatalogUpdate(candidate.name)
  await f.service.save(f.actor, { ...mcpWriteInput((await f.service.list(f.actor))[0]!), clearCredential: true })
  await f.service.recordTest(f.actor, input.name, (await f.service.list(f.actor))[0] ? (await f.service.diagnostic('admin', input.name)).generation : 0, [])
  expect((await f.service.catalogUpdatePreview(f.actor, input.name)).credentialRequired).toBe(true)
  await expect(f.service.beginCatalogUpdate(f.actor, { ...update, requestId: 'missing-credential-request' })).rejects.toThrow()
})

it('keeps adopted preparation owners disjoint from later manual service names', async () => {
  const f = fixture({
    ready: row => ({ directory: '/prepared/' + (row.preparationName ?? row.name) }),
    view: () => ({ stage: 'ready', updatedAt: 0, log: '' }),
    changed: async () => {},
    restart() {},
  })
  const { credentialLabel, ...entry } = f.presets[0]!.entry
  void credentialLabel
  f.presets[0] = {
    entry: { ...entry, location: 'shared' },
    configuration: { description: 'Fixture', url: '', run: { location: 'shared', command: 'node', args: [], env: [], prepareCommand: 'fixture' } },
  }
  await ready(f, { ...input, credential: '' })
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  await f.service.finishCatalogUpdate(f.actor, candidate.name, [])
  const adopted = await f.service.diagnostic('admin', input.name)
  await f.service.save(f.actor, { name: candidate.name, description: 'Manual', url: '', run: adopted.run ?? null }, true)
  const manual = await f.service.diagnostic('admin', candidate.name)
  expect(adopted.preparationName ?? `${adopted.name}:${adopted.generation}`).not.toBe(manual.preparationName ?? `${manual.name}:${manual.generation}`)
})

it('removes obsolete credential mappings exactly as the validated candidate did', async () => {
  const f = fixture()
  await ready(f)
  f.presets[0] = {
    ...f.presets[0]!,
    configuration: { description: 'Header service', url: 'https://old.example.test/v2', headers: [{ name: 'Authorization', value: 'Bearer {credential}' }] },
  }
  expect((await f.service.catalogUpdatePreview(f.actor, input.name)).credentialRequired).toBe(true)
  await expect(f.service.beginCatalogUpdate(f.actor, update)).rejects.toMatchObject({ code: 'mcp-service-invalid' })
  const candidate = await f.service.beginCatalogUpdate(f.actor, { ...update, credential: 'replacement-key' })
  expect((await f.service.diagnostic('admin', candidate.name)).query ?? []).toEqual([])
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  await f.service.finishCatalogUpdate(f.actor, candidate.name, [])
  expect(await f.service.diagnostic('admin', input.name)).toMatchObject({
    query: [],
    headers: [{ name: 'Authorization', value: 'Bearer {credential}' }],
    credential: 'replacement-key',
  })
})

it('rejects a candidate result when its prepared identity changes after testing starts', async () => {
  let directory = '/candidate-v1'
  const f = fixture({ ready: () => ({ directory }), view: () => ({ stage: 'ready', updatedAt: 0, log: '' }), changed: async () => {}, restart() {} })
  await ready(f)
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  directory = '/candidate-v2'
  await expect(f.service.finishCatalogUpdate(f.actor, candidate.name, [])).rejects.toMatchObject({ code: 'mcp-test-stale' })
  expect((await f.service.effective('member'))[0]?.url).toBe('https://old.example.test')
})

it('reconfigures a reset catalog from its trusted current preset without changing its name or grants', async () => {
  const f = fixture()
  await f.service.importCatalog(f.actor, input)
  const generation = (await f.service.diagnostic('admin', input.name)).generation
  await f.service.recordTest(f.actor, input.name, generation, [{ name: 'weather', inputSchema: {} }])
  await f.service.grant(f.actor, 'members', [input.name])
  f.reset()
  await f.service.recover()
  expect((await f.service.list(f.actor))[0]?.availableCatalogVersion).toBe('1')
  expect(await f.service.effective('member')).toEqual([])
  await expect(f.service.recordTest(f.actor, input.name, generation, [])).rejects.toMatchObject({ code: 'mcp-test-stale' })
  const request = { name: input.name, version: '1', requestId: 'reset-catalog-request-01' }
  await expect(f.service.beginCatalogUpdate(f.actor, request)).rejects.toMatchObject({ code: 'mcp-service-invalid' })
  await expect(
    f.service.beginCatalogUpdate(f.actor, { ...request, credential: 'new-fixture-key', url: 'https://untrusted.example.test' } as typeof request),
  ).rejects.toMatchObject({ code: 'mcp-service-invalid' })
  const failed = await f.service.beginCatalogUpdate(f.actor, { ...request, credential: 'new-fixture-key' })
  await f.service.finishCatalogUpdate(f.actor, failed.name, undefined)
  expect(await f.service.effective('member')).toEqual([])
  const candidate = await f.service.beginCatalogUpdate(f.actor, { ...request, requestId: 'reset-catalog-request-02', credential: 'new-fixture-key' })
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  await f.service.finishCatalogUpdate(f.actor, candidate.name, [{ name: 'weather', inputSchema: {} }])
  expect((await f.service.effective('member'))[0]).toMatchObject({
    name: input.name,
    url: 'https://old.example.test',
    credential: 'new-fixture-key',
    query: [{ name: 'key', value: '{credential}' }],
  })
  expect((await f.service.list(f.actor))[0]?.availableCatalogVersion).toBeUndefined()
})

it('keeps an already committed update candidate when its initial projection cannot read current facts', async () => {
  let unavailable = false
  const f = fixture(undefined, async () => {
    if (unavailable) throw new PlatformDatabaseError('unavailable', 'View is refreshing')
  })
  await ready(f)
  unavailable = true
  const starting = f.service.beginCatalogUpdate(f.actor, update)
  await expect.soft(starting).resolves.toMatchObject({ pending: true })
  const operation = await starting.catch(() => undefined)
  unavailable = false
  expect.soft((await f.service.list(f.actor))[0]?.catalogUpdate?.status).toBe('testing')
  if (operation) {
    await f.service.testCatalogUpdate(f.actor, operation.name)
    await f.service.finishCatalogUpdate(f.actor, operation.name, [{ name: 'weather', inputSchema: {} }])
    expect((await f.service.list(f.actor))[0]?.catalogUpdate?.status).toBe('applied')
  }
})

it('freezes bilingual catalog display defaults and preserves current field overrides through an in-flight service update', async () => {
  const f = fixture()
  await ready(f)
  const before = (await f.service.list(f.actor))[0]!
  expect(mcpDisplayText(before, 'en')).toEqual({ name: 'Fixture', description: 'Fixture' })
  expect(mcpDisplayText(before, 'zh-CN')).toEqual({ name: '夹具', description: '夹具' })
  f.presets[0] = {
    ...f.presets[0]!,
    entry: { ...f.presets[0]!.entry, title: { en: 'Updated fixture', 'zh-CN': '新版夹具' }, description: { en: 'New functions', 'zh-CN': '新版功能' } },
  }
  expect(mcpDisplayText((await f.service.list(f.actor))[0]!, 'zh-CN').name).toBe('夹具')
  const candidate = await f.service.beginCatalogUpdate(f.actor, update)
  await f.service.testCatalogUpdate(f.actor, candidate.name)
  await f.service.save(f.actor, { ...mcpWriteInput(before), display: { name: '我的工具' } })
  const editing = (await f.service.list(f.actor))[0]!
  expect(editing).toMatchObject({ generation: before.generation, testStatus: 'passed', catalogUpdate: { status: 'testing' } })
  await f.service.finishCatalogUpdate(f.actor, candidate.name, [{ name: 'new_tool', inputSchema: {} }])
  const updated = (await f.service.list(f.actor))[0]!
  expect(mcpDisplayText(updated, 'zh-CN')).toEqual({ name: '我的工具', description: '新版功能' })
  expect(mcpDisplayText(updated, 'en')).toEqual({ name: '我的工具', description: 'New functions' })
  expect(updated.display).not.toHaveProperty('description')
  await f.service.save(f.actor, { ...mcpWriteInput(updated), display: { description: '' } })
  expect(mcpDisplayText((await f.service.list(f.actor))[0]!, 'en')).toEqual({ name: '我的工具', description: '' })
})

it('never reuses the old key when a catalog update points at another HTTPS origin', async () => {
  const f = fixture()
  await ready(f)
  f.presets[0] = { ...f.presets[0]!, configuration: { ...f.presets[0]!.configuration, url: 'https://another.example.test/mcp' } }
  expect((await f.service.catalogUpdatePreview(f.actor, input.name)).credentialRequired).toBe(true)
  await expect(f.service.beginCatalogUpdate(f.actor, update)).rejects.toMatchObject({ code: 'mcp-service-invalid' })
  expect((await f.service.list(f.actor))[0]?.catalogUpdate).toBeUndefined()
  const operation = await f.service.beginCatalogUpdate(f.actor, { ...update, credential: 'new-receiver-key' })
  expect(await f.service.diagnostic('admin', operation.name)).toMatchObject({ url: 'https://another.example.test/mcp', credential: 'new-receiver-key' })
  expect(await f.service.diagnostic('admin', input.name)).toMatchObject({ url: 'https://old.example.test', credential: 'fixture-key' })
})
