import { seedExecutionOwners } from './fixtures/execution-owners.js'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PostgresPlatformSearchSettings } from '../src/adapters/postgres-platform-search-settings.js'
import type { CommunityAccountRecord } from '../src/domain/community-account.js'
import { PlatformSearchSettings } from '../src/use-cases/platform-search-settings.js'
import { openTestDatabase } from './support/community-application.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'

it('checks current administrator access and validates changes before calling the store', async () => {
  const actor = { username: 'admin', spaceId: 'space', sessionEpoch: 3 }
  let account: CommunityAccountRecord = {
    ...actor,
    admin: false,
    disabled: false,
    hasLocalPassword: true,
    email: '',
    groupId: 'members',
    createdAt: 0,
    updatedAt: 0,
  }
  const view = vi.fn(async () => ({ revision: 1, enabled: false, hasKey: false }))
  const save = vi.fn(view)
  const settings = new PlatformSearchSettings({ get: async () => account }, { view, save, credential: vi.fn() })
  const valid = { action: 'save', revision: 1, enabled: false }
  await expect(settings.view(actor)).rejects.toMatchObject({ code: 'admin-required' })
  await expect(settings.save(actor, valid)).rejects.toMatchObject({ code: 'admin-required' })
  account = { ...account, admin: true, sessionEpoch: 4 }
  await expect(settings.save(actor, valid)).rejects.toMatchObject({ code: 'sign-in-required' })
  expect(view).not.toHaveBeenCalled()
  const current = { ...actor, sessionEpoch: 4 }
  for (const input of [
    { ...valid, revision: -1 },
    { ...valid, apiKey: 'bad\nkey' },
    { action: 'clear', revision: 1, enabled: true },
  ]) {
    await expect(settings.save(current, input)).rejects.toMatchObject({ code: 'platform-search-settings-invalid' })
  }
  expect(save).not.toHaveBeenCalled()
  await expect(settings.view(current)).resolves.toEqual({ revision: 1, enabled: false, hasKey: false })
  await settings.save(current, valid)
  expect(save).toHaveBeenCalledWith(valid)
})

it('keeps the search key encrypted and applies rotation, disabling and clearing atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'platform-search-test-'))
  const database = await openTestDatabase(root)
  try {
    const store = new PostgresPlatformSearchSettings(database)
    expect(await store.view()).toEqual({ revision: 0, enabled: false, hasKey: false })
    await expect(store.save({ action: 'save', revision: 0, enabled: true })).rejects.toMatchObject({ code: 'platform-search-key-required' })
    const first = 'search-fixture-secret'
    expect(await store.save({ action: 'save', revision: 0, enabled: true, apiKey: first })).toEqual({ revision: 1, enabled: true, hasKey: true })
    const stored = await database.query('SELECT api_key FROM dsh_phalanx.platform_search_settings')
    expect(stored[0]?.api_key).toMatchObject({ ciphertext: expect.any(String) })
    expect(JSON.stringify(stored)).not.toContain(first)
    const reader = new PostgresPlatformSearchSettings(database)
    expect(await reader.credential()).toBe(first)
    const concurrent = await Promise.allSettled([
      store.save({ action: 'save', revision: 1, enabled: true, apiKey: 'rotated-search-key' }),
      store.save({ action: 'save', revision: 1, enabled: true, apiKey: 'other-search-key' }),
    ])
    expect(concurrent.map(item => item.status).sort()).toEqual(['fulfilled', 'rejected'])
    const fresh = await reader.credential()
    expect(['rotated-search-key', 'other-search-key']).toContain(fresh)
    expect(await store.save({ action: 'save', revision: 2, enabled: false })).toMatchObject({ enabled: false, hasKey: true })
    expect(await reader.credential()).toBeUndefined()
    await store.save({ action: 'save', revision: 3, enabled: true })
    expect(await reader.credential()).toBe(fresh)
    expect(await store.save({ action: 'clear', revision: 4 })).toMatchObject({ enabled: false, hasKey: false })
    expect(await reader.credential()).toBeUndefined()
  } finally {
    await database.close()
    await removeCommunityFixture(root)
  }
})

it('automatically resolves the latest referenced secret and protects its identity across concurrent changes', async () => {
  const { PostgresPlatformCredentials } = await import('../src/adapters/postgres-platform-credentials.js')
  const { PlatformCredentials } = await import('../src/use-cases/platform-credentials.js')
  const root = await mkdtemp(join(tmpdir(), 'search-credential-binding-'))
  const db = await openTestDatabase(root)
  try {
    const actor = { username: 'admin', spaceId: 'fixture', sessionEpoch: 1 }
    const account = { ...actor, admin: true, disabled: false, hasLocalPassword: true, email: '', groupId: 'members', createdAt: 0, updatedAt: 0 }
    const { PlatformCredentialRules } = await import('../src/domain/platform-credential.js')
    const rules = new PlatformCredentialRules([
      ...['platform-search', 'skill-execution'].map(ownerKind => ({
        ownerKind,
        accepts: (value: string) => !value.startsWith('blocked-'),
        requirement: { en: 'Fixture prefix rule', 'zh-CN': '夹具前缀规则' },
      })),
    ])
    const credentials = new PlatformCredentials({ get: async () => account }, new PostgresPlatformCredentials(db), rules)
    const search = new PostgresPlatformSearchSettings(db, rules)
    const first = await credentials.create(actor, { name: ' Search ', notes: 'retrieval', secret: 'fictional-first-key' })
    expect(first).toMatchObject({ name: 'Search', notes: 'retrieval', revision: 1, referenceCount: 0, suffix: '-key' })
    expect(JSON.stringify(first)).not.toContain('fictional-first-key')
    await expect(credentials.create(actor, { name: 'seARCH', secret: 'example' })).rejects.toMatchObject({ code: 'platform-credential-duplicate' })
    const refused = await credentials.create(actor, { name: 'Blocked prefix', secret: 'blocked-fixture' })
    await expect(search.save({ action: 'save', revision: 0, enabled: true, credentialId: refused.id })).rejects.toMatchObject({
      code: 'platform-credential-format',
      params: { requirements: 'Fixture prefix rule' },
    })
    const { createRuntimeStorage } = await import('../src/composition/runtime-storage.js')
    await seedExecutionOwners(db, ['skill:fixture'])
    const runtime = createRuntimeStorage(db, rules)
    const executionRow = (id: string) => ({ enabled: false, commands: [], variables: [{ name: 'KEY', secret: true, value: '', credentialId: id }] })
    await expect(runtime.work.run(rows => rows.execution.save('skill:fixture', executionRow(refused.id)))).rejects.toMatchObject({
      code: 'platform-credential-format',
    })
    await runtime.execution.save('skill:fixture', executionRow(first.id))
    await expect(credentials.change(actor, first.id, { action: 'rotate', revision: 1, secret: 'blocked-skill' })).rejects.toMatchObject({
      code: 'platform-credential-format',
    })
    await runtime.execution.remove('skill:fixture')
    await runtime.close()
    const protectedRows = await db.query('SELECT secret FROM dsh_phalanx.platform_credentials')
    expect(protectedRows[0]?.secret).toMatchObject({ ciphertext: expect.any(String) })
    expect(JSON.stringify(protectedRows)).not.toContain('fictional-first-key')
    await search.save({ action: 'save', revision: 0, enabled: true, apiKey: 'legacy-inline' })
    await search.save({ action: 'save', revision: 1, enabled: true, credentialId: first.id })
    expect(await db.query('SELECT api_key,credential_id FROM dsh_phalanx.platform_search_settings')).toEqual([{ api_key: null, credential_id: first.id }])
    expect(await search.credential()).toBe('fictional-first-key')
    const incompatible = await credentials.create(actor, { name: 'Other', secret: 'example key' })
    await expect(search.save({ action: 'save', revision: 2, enabled: true, credentialId: incompatible.id })).rejects.toMatchObject({
      code: 'platform-credential-format',
    })
    await expect(credentials.change(actor, first.id, { action: 'rotate', revision: 1, secret: 'blocked-new' })).rejects.toMatchObject({
      code: 'platform-credential-format',
      params: { requirements: 'Fixture prefix rule' },
    })
    await expect(credentials.change(actor, first.id, { action: 'rotate', revision: 1, secret: 'example key' })).rejects.toMatchObject({
      code: 'platform-credential-format',
    })
    await expect(credentials.change(actor, first.id, { action: 'delete', revision: 1 })).rejects.toMatchObject({ kind: 'conflict' })
    expect(await credentials.get(actor, first.id)).toMatchObject({ referenceCount: 1, references: [{ ownerKind: 'platform-search', slotKey: 'apiKey' }] })
    expect(await search.credential()).toBe('fictional-first-key')
    const changes = await Promise.allSettled(
      ['second-key', 'third-key'].map(secret => credentials.change(actor, first.id, { action: 'rotate', revision: 1, secret })),
    )
    expect(changes.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(['second-key', 'third-key']).toContain(await search.credential())
    await search.save({ action: 'save', revision: 2, enabled: true, apiKey: 'inline-again' })
    expect(await search.credential()).toBe('inline-again')
    expect(await credentials.get(actor, first.id)).toMatchObject({ referenceCount: 0 })
    await search.save({ action: 'save', revision: 3, enabled: true, credentialId: first.id })
    await search.save({ action: 'clear', revision: 4 })
    expect(await search.credential()).toBeUndefined()
    expect(await credentials.get(actor, first.id)).toMatchObject({ referenceCount: 0 })
    const concurrent = await Promise.allSettled([
      credentials.change(actor, first.id, { action: 'delete', revision: 2 }),
      search.save({ action: 'save', revision: 5, enabled: true, credentialId: first.id }),
    ])
    expect(concurrent.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    if (concurrent[1]?.status === 'fulfilled') {
      await search.save({ action: 'clear', revision: 6 })
      await credentials.change(actor, first.id, { action: 'delete', revision: 2 })
    }
    await expect(credentials.get(actor, first.id)).rejects.toMatchObject({ kind: 'missing' })
  } finally {
    await db.close()
    await removeCommunityFixture(root)
  }
})
