import type { CommunityModelUsage } from '../../src/domain/admin-contract.js'
import type { acceptanceProgress } from './acceptance-progress.js'
import type { APIResponse, Page } from 'playwright'
import { expect } from 'vitest'
import { expertFixturePackage } from '../fixtures/expert-plugin.js'
import { skillZip } from '../fixtures/skills/archive.js'
import { installedSchemaVersions } from './installed-storage-layout.js'
import { withAdministratorSkill } from './installed-upgrade-trial.js'

interface FixtureApi {
  admin: Page
  origin: string
  get: (path: string) => ReturnType<APIResponse['json']>
  post: (path: string, data: object, timeout?: number) => Promise<APIResponse>
}
const plugin = '?packageName=' + encodeURIComponent(expertFixturePackage)
const skill = 'retained-credential-check'
const searchKey = 'fictional-upgrade-search-key'
const boundKey = 'fictional-upgrade-linked-key'

export async function seedRetainedCredentials(api: FixtureApi, upstream: string) {
  const search = await api.get('platform-search')
  expect((await api.post('platform-search', { action: 'save', revision: search.revision, enabled: true, apiKey: searchKey })).status()).toBe(200)
  await expect
    .poll(async () => (await api.get('plugins')).find((row: { packageName: string }) => row.packageName === expertFixturePackage)?.stage, { timeout: 660000 })
    .toBe('available')
  expect(
    (
      await api.post('plugins/upstreams' + plugin, {
        action: 'save',
        upstream: {
          name: 'upgrade-probe',
          baseUrl: upstream + '/retained-plugin',
          credential: 'fictional-upgrade-plugin-key',
          headers: [{ name: 'Authorization', value: 'Bearer {credential}' }],
          testRequest: { method: 'GET', path: '/check' },
        },
      })
    ).status(),
  ).toBe(200)
  if (!(await api.get('skills')).some((row: { name: string }) => row.name === skill)) {
    const upload = await api.admin.request.post(api.origin + '/admin/api/skills/upload', {
      headers: { origin: api.origin, 'content-type': 'application/zip' },
      data: skillZip([{ path: 'SKILL.md', content: '---\nname: ' + skill + '\ndescription: Upgrade credential fixture\n---\nCheck the fixture.' }]),
    })
    expect(upload.status()).toBe(200)
    const { token, revision } = await upload.json()
    expect((await api.post('skills/change', { action: 'confirm', token, revision })).status()).toBe(200)
  }
  const detail = await api.get('skills/detail?name=' + skill)
  expect(
    (await api.post('skills/change', { action: 'runtime-dependencies', name: skill, names: ['retained-tools'], revision: detail.revision })).status(),
  ).toBe(200)
  expect(
    (
      await api.post('skills/execution?name=' + skill, {
        enabled: true,
        commands: [{ command: 'retained-credential-check', blocked: [] }],
        variables: [{ name: 'RETAINED_TEST_KEY', secret: true, value: 'fictional-upgrade-skill-key' }],
        runtimeDependencies: ['retained-tools'],
      })
    ).status(),
  ).toBe(200)
  await expect.poll(async () => (await api.get('skills/execution?name=' + skill)).preparation?.stage, { timeout: 300000 }).toBe('ready')
}

// Use the installed search consumer on this disposable fixture. Its production endpoint is fixed.
// Only a boolean for one of the two known test values leaves the service account.
async function assertSearchFixture(remote: (command: string) => Promise<string>, linked: boolean) {
  const script = `
import {FilePlatformDatabaseConfig} from '/opt/dsh-phalanx/current/dist/adapters/platform-database-config.js';
import {FilePlatformSecrets} from '/opt/dsh-phalanx/current/dist/adapters/platform-secrets.js';
import {platformDatabasePool} from '/opt/dsh-phalanx/current/dist/adapters/platform-database-inspection.js';
import {PostgresPlatformSearchSettings} from '/opt/dsh-phalanx/current/dist/adapters/postgres-platform-search-settings.js';
const saved = FilePlatformDatabaseConfig.open('/var/lib/dsh-phalanx/keys/database.json','/var/lib/dsh-phalanx/data');
const pool = platformDatabasePool(saved.connection);
const cipher = FilePlatformSecrets.open(saved.security.masterKeyPath,saved.security.registry);
try {
  const store = new PostgresPlatformSearchSettings({query: async statement => (await pool.query(statement)).rows, cipher: () => cipher});
  console.log(await store.credential() === ${JSON.stringify(linked ? boundKey : searchKey)});
} finally { cipher.close(); await pool.end(); }
`
  expect(
    (
      await remote(
        "sudo -u dsh-phalanx /opt/dsh-phalanx/current/node/bin/node --input-type=module <<'PHALANX_SEARCH_FIXTURE'\n" + script + 'PHALANX_SEARCH_FIXTURE',
      )
    ).trim(),
  ).toBe('true')
}

export async function assertRetainedCredentials(api: FixtureApi, remote: (command: string) => Promise<string>, schema: 28 | 29) {
  expect(await installedSchemaVersions(remote)).toContainEqual({ name: 'dsh_phalanx', version: schema })
  const search = await api.get('platform-search')
  expect(search).toMatchObject({ enabled: true, hasKey: true })
  expect(search.credentialId).toBeUndefined()
  await assertSearchFixture(remote, false)
  expect(await (await api.post('plugins/upstreams/test' + plugin, { name: 'upgrade-probe' })).json()).toMatchObject({ passed: true })
  await withAdministratorSkill(api, skill, async () => {
    const trial = await api.post('execution/trial', { owner: 'skill:' + skill, line: 'retained-credential-check' }, 300000)
    expect(trial.status()).toBe(200)
    expect(await trial.json()).toMatchObject({ exitCode: 0, stdout: 'retained\n' })
  })
  // The retained member conversation separately verifies the model and MCP upstream headers.
  return { schema, inlineSearch: true, inlinePlugin: true, inlineSkill: true }
}

export async function assertRestoredCredentials(
  api: FixtureApi,
  remote: (command: string) => Promise<string>,
  progress: Awaited<ReturnType<typeof acceptanceProgress>>,
  call: (marker: string) => Promise<string>,
  beforeModels: CommunityModelUsage,
) {
  await progress.step('credential-rollback', async () => {
    expect(await api.get('usage-models')).toEqual(beforeModels)
    return assertRetainedCredentials(api, remote, 28)
  })
  const result = await progress.step('credential-rollback-conversation', async () => {
    await call('RESTORED_OS_UPGRADE')
    return { inlineModel: true, inlineMcp: true, models: (await api.get('usage-models')) as CommunityModelUsage }
  })
  return result.models
}

export async function bindUpgradedSearch(api: FixtureApi, remote: (command: string) => Promise<string>) {
  const name = 'Upgrade search fixture'
  const credentials = await api.get('credentials')
  let row = credentials.find((item: { name: string }) => item.name === name)
  if (!row) {
    const created = await api.post('credentials', { name, secret: boundKey })
    expect(created.status()).toBe(201)
    row = await created.json()
  }
  const search = await api.get('platform-search')
  expect((await api.post('platform-search', { action: 'save', enabled: true, revision: search.revision, credentialId: row.id })).status()).toBe(200)
  expect(await api.get('credentials/' + row.id)).toMatchObject({
    referenceCount: 1,
    references: [{ ownerKind: 'platform-search', ownerKey: 'platform', slotKey: 'apiKey' }],
  })
  await assertSearchFixture(remote, true)
  return { createdAndBound: true }
}
