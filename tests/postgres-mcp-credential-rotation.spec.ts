import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PostgresPlatformCredentials } from '../src/adapters/postgres-platform-credentials.js'
import { createMcpStorage } from '../src/composition/mcp-storage.js'
import { PlatformCredentialRules } from '../src/domain/platform-credential.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { openTestDatabase } from './support/community-application.js'

it('preserves the active MCP generation and retires committed candidate carriers even when fact publication fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-candidate-rotation-'))
  const db = await openTestDatabase(root)
  const rules = new PlatformCredentialRules([
    { ownerKind: 'mcp-service', accepts: value => value.startsWith('allowed-'), requirement: { en: 'prefix', 'zh-CN': '前缀' } },
  ])
  const mcp = createMcpStorage(db, rules)
  const retireCredential = vi.fn(async () => {})
  const credentials = new PostgresPlatformCredentials(db, { retireCredential })
  try {
    await mcp.initialize()
    const create = (name: string, secret: string) => credentials.create({ name, secret, notes: '' })
    const key = await create('Candidate', 'allowed-candidate')
    const blocked = await create('Invalid', 'wrong-value')
    const candidate = { name: 'p-update-2', generation: 2, description: '', url: 'https://candidate.example.test', credentialId: key.id }
    const service = {
      name: 'p-active',
      generation: 1,
      description: '',
      url: 'https://active.example.test',
      catalogUpdate: {
        name: candidate.name,
        version: '2',
        status: 'testing' as const,
        baseGeneration: 1,
        requestId: 'fixture-candidate-rotation',
        actor: { username: 'admin', spaceId: 'test', sessionEpoch: 1 },
        candidate,
      },
    }
    await expect(mcp.update(await mcp.read(), { services: [{ ...service, credentialId: blocked.id }], grants: {} })).rejects.toMatchObject({
      code: 'platform-credential-format',
    })
    await mcp.update(await mcp.read(), { services: [service], grants: {} })
    const before = mcp.view.read()
    const unsubscribe = db.subscribeCommittedWrites(['dsh_phalanx.mcp_services'], async () => {
      throw Error('fixture publication unavailable')
    })
    try {
      await expect(credentials.change(key.id, { action: 'rotate', revision: 1, secret: 'allowed-replaced' }, () => {})).rejects.toThrow(
        'fixture publication unavailable',
      )
    } finally {
      unsubscribe()
    }
    expect(retireCredential).toHaveBeenCalledWith(key.id, [{ name: candidate.name, generation: 2 }])
    const active = (await mcp.read()).services[0]!
    expect(active.generation).toBe(1)
    expect(active.rotationMasks).toBeUndefined()
    expect(active.catalogUpdate?.candidate).toMatchObject({ credential: 'allowed-replaced', rotationMasks: ['allowed-candidate'] })
    expect(mcp.view.read().protectedRevision).not.toBe(before.protectedRevision)
    expect((await credentials.get(key.id)).revision).toBe(2)
  } finally {
    await mcp.close()
    await db.close()
    await removeCommunityFixture(root)
  }
})
