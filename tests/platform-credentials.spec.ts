import { BusinessRuleError } from '../src/domain/business-error.js'
import { expect, it, vi } from 'vitest'
import type { CommunityAccountRecord } from '../src/domain/community-account.js'
import type { PlatformCredentialStore } from '../src/ports/platform-credentials.js'
import { PlatformCredentials } from '../src/use-cases/platform-credentials.js'

const actor = { username: 'fixture', spaceId: 'member-space', sessionEpoch: 1 }
const account: CommunityAccountRecord = {
  ...actor,
  admin: true,
  disabled: false,
  hasLocalPassword: true,
  email: '',
  groupId: 'members',
  createdAt: 0,
  updatedAt: 0,
}
const row = {
  id: 'example',
  name: 'Search',
  notes: '',
  revision: 1,
  configured: true as const,
  suffix: '1234',
  createdAt: '',
  updatedAt: '',
  referenceCount: 0,
  references: [],
}
const store = () =>
  ({
    list: vi.fn(async () => [row]),
    get: vi.fn(async () => row),
    create: vi.fn(async () => row),
    change: vi.fn(async () => row),
  }) satisfies PlatformCredentialStore

it('authorizes the current administrator and accepts only named, single-line credential values', async () => {
  let current = account
  const storage = store()
  const service = new PlatformCredentials({ get: async () => current }, storage)
  for (const secret of ['', 'a\nb', 'a\u0085b', 'a\u2028b', 'a'.repeat(8193)]) {
    await expect(service.create(actor, { name: 'Search', secret })).rejects.toMatchObject({ code: 'platform-credential-invalid' })
  }
  expect(storage.create).not.toHaveBeenCalled()
  await service.create(actor, { name: '  Search  ', secret: 'fictional-key' })
  expect(storage.create).toHaveBeenCalledWith({ name: 'Search', notes: '', secret: 'fictional-key' })
  storage.create.mockRejectedValueOnce(new BusinessRuleError('conflict', 'A platform credential already uses this name.', 'platform-credential-duplicate'))
  await expect(service.create(actor, { name: ' search ', secret: 'another-key' })).rejects.toMatchObject({ code: 'platform-credential-duplicate' })
  current = { ...account, admin: false }
  await expect(service.list(actor)).rejects.toMatchObject({ code: 'admin-required' })
  current = { ...account, sessionEpoch: 2 }
  await expect(service.list(actor)).rejects.toMatchObject({ code: 'sign-in-required' })
})

it('checks the locked revision and current users before publishing a rotation', async () => {
  const current = { ...row, referenceCount: 1, references: [{ ownerKind: 'platform-search', ownerKey: 'platform', slotKey: 'apiKey' }] }
  const changed = vi.fn(async (_id: string, _change: Parameters<PlatformCredentialStore['change']>[1], validate: (value: typeof current) => void) => {
    validate(current)
    return current
  })
  const published = vi.fn(async () => {})
  const credentials = new PlatformCredentials({ get: async () => account }, { ...store(), change: changed }, undefined, published)
  await expect(credentials.change(actor, current.id, { action: 'rotate', revision: 2, secret: 'next' })).rejects.toMatchObject({
    code: 'platform-configuration-conflict',
  })
  await expect(credentials.change(actor, current.id, { action: 'delete', revision: 1 })).rejects.toMatchObject({ code: 'platform-credential-referenced' })
  await expect(credentials.change(actor, current.id, { action: 'rotate', revision: 1, secret: 'two words' })).rejects.toMatchObject({
    code: 'platform-credential-format',
  })
  expect(published).not.toHaveBeenCalled()
  await credentials.change(actor, current.id, { action: 'rotate', revision: 1, secret: 'next-fixture-key' })
  expect(published).toHaveBeenCalledWith(current.id, current.references)
})
