// Validation: T1; real credentials: none; controlled browser/process fixtures. CI selects its explicit public-entry subset.
import { manualSignal } from './support/manual-signal.js'
import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium, type Browser } from 'playwright'
import { afterEach, expect, it } from 'vitest'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import type { CommunityApplication } from '../src/ports/community-application.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { createCommunityApplication, testDatabaseConfigFile } from './support/community-application.js'
import { selectBuiltinDatabase } from './support/community-bootstrap-browser.js'

let app: CommunityApplication | undefined
let browser: Browser | undefined
let root: string | undefined
afterEach(async () => {
  await browser?.close()
  await app?.stop()
  if (root) await removeCommunityFixture(root)
})
it('shows bilingual database and key facts and shares an offline-backup confirmation after refresh', async () => {
  root = await mkdtemp(join(tmpdir(), 'system-update-browser-'))
  app = createCommunityApplication({
    listen: { host: '127.0.0.1', port: 0 },
    sessionSecret: 'system-update-browser-fixture-32-bytes',
    runtime: {
      command: '/unavailable-dsh',
      args: [],
      dataRoot: root,
      defaultModel: { provider: 'deepseek-official', model: 'deepseek-chat', upstream: { baseUrl: 'https://api.deepseek.com' } },
    },
  })
  const origin = await app.start()
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ locale: 'en' })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${origin}/bootstrap#credential=${readBootstrapCredential(root)!.credential}`)
  await selectBuiltinDatabase(page)
  await page.getByLabel('Username', { exact: true }).fill('admin')
  await page.getByLabel('Password', { exact: true }).fill('password')
  await page.getByRole('button', { name: 'Create administrator' }).click()
  await page.getByRole('button', { name: /^(Skip for now and finish installation|暂时跳过，完成安装)$/u }).click()
  await page.waitForURL(`${origin}/admin`)
  let sessionUnavailable = true
  await page.route('**/admin/api/session', async route => {
    if (!sessionUnavailable) {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'platform-database-unavailable',
        error: 'Platform database is temporarily unavailable. Check the database service and connection settings.',
      }),
    })
  })
  await page.getByRole('link', { name: 'System settings', exact: true }).click()
  await page.getByText('Platform database is temporarily unavailable. Check the database service and connection settings.', { exact: true }).waitFor()
  sessionUnavailable = false
  const panel = page.getByRole('region', { name: 'Platform database and master key', exact: true })
  await panel.getByText('Built-in PostgreSQL', { exact: true }).waitFor()
  await panel.getByText('Connected', { exact: true }).waitFor()
  const fingerprint = await panel.locator('code').textContent()
  expect(fingerprint).toMatch(/^sha256:[a-f0-9]{64}$/u)
  const cli = await promisify(execFile)(process.execPath, [
    '--import',
    'tsx',
    'src/composition/cli.ts',
    'master-key-fingerprint',
    '--config-file',
    testDatabaseConfigFile(root!),
    '--data-root',
    root!,
  ])
  expect(JSON.parse(cli.stdout).fingerprint).toBe(fingerprint)
  await panel.getByText('Offline backup not confirmed', { exact: true }).waitFor()
  await panel.getByRole('button', { name: 'I have backed up the master key offline', exact: true }).click()
  await panel.getByText('Confirmed by admin', { exact: true }).waitFor()
  await page.reload()
  await panel.getByText('Confirmed by admin', { exact: true }).waitFor()
  expect(await panel.locator('code').textContent()).toBe(fingerprint)
  await page.getByRole('tab', { name: 'DSH features' }).click()
  const search = page.getByRole('region', { name: 'Platform web search' })
  const toggle = search.getByRole('switch', { name: 'Enable platform web search' })
  const toggleLabel = search.getByText('Enable platform web search', { exact: true })
  const saveSearch = search.getByRole('button', { name: 'Save changes' })
  const clearSearch = search.getByRole('button', { name: 'Clear search key' })
  const key = search.getByLabel('DeepSeek Search API key')
  await search.getByText('Search off', { exact: true }).waitFor()
  await toggleLabel.click()
  expect(await toggle.isChecked()).toBe(true)
  await expect.poll(() => saveSearch.isDisabled()).toBe(true)
  await key.fill('browser-fixture-key')
  expect(await key.getAttribute('type')).toBe('password')
  await saveSearch.click()
  await search.getByText('Search configured', { exact: true }).waitFor()
  expect(await key.inputValue()).toBe('')
  await toggleLabel.click()
  await saveSearch.click()
  await search.getByText('Search off · key saved', { exact: true }).waitFor()
  await page.reload()
  await search.getByText('Search off · key saved', { exact: true }).waitFor()
  await toggleLabel.click()
  await saveSearch.click()
  await search.getByText('Search configured', { exact: true }).waitFor()
  await clearSearch.click()
  const confirmClear = page.getByRole('dialog', { name: 'Clear search key?' })
  await confirmClear.getByRole('button', { name: 'Cancel' }).click()
  await search.getByText('Search configured', { exact: true }).waitFor()
  await clearSearch.click()
  await confirmClear.getByRole('button', { name: 'Clear search key' }).click()
  await search.getByText('Search off', { exact: true }).waitFor()
  await toggleLabel.click()
  const captured = manualSignal(),
    releaseList = manualSignal(),
    delivered = manualSignal()
  await page.route(
    '**/admin/api/credentials',
    async route => {
      if (route.request().method() !== 'GET') return route.continue()
      const response = await route.fetch()
      captured.resolve()
      await releaseList.promise
      await route.fulfill({ response })
      delivered.resolve()
    },
    { times: 1 },
  )
  await search.getByRole('button', { name: /Credential source/u }).click()
  await page.getByRole('option', { name: 'Use platform credential' }).click()
  await captured.promise
  await search.getByRole('button', { name: 'New platform credential' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Credential name').fill('Search fixture')
  await dialog.getByLabel('Credential notes').fill('Retrieval team')
  await dialog.getByLabel('Credential value').fill('fixture-search-a123')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await dialog.waitFor({ state: 'hidden' })
  releaseList.resolve()
  await delivered.promise
  await search.getByLabel('Search by name or notes').fill('Retrieval')
  await search
    .getByRole('button', { name: /Platform credential/u })
    .filter({ hasText: 'Search fixture' })
    .waitFor()
  await saveSearch.click()
  await search.getByText('Search configured', { exact: true }).waitFor()
  await page.getByRole('link', { name: 'Platform credentials', exact: true }).click()
  await page.getByLabel('Search by name or notes').fill('Retrieval')
  const credentialRow = page.getByRole('listitem').filter({ hasText: 'Search fixture' })
  await credentialRow.getByRole('button', { name: 'References (1)' }).click()
  await dialog.getByText('Platform web search · apiKey').waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await credentialRow.getByRole('button', { name: 'Delete credential' }).click()
  expect(await dialog.getByRole('button', { name: 'Delete credential' }).isDisabled()).toBe(true)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await credentialRow.getByRole('button', { name: 'Edit platform credential' }).click()
  await dialog.getByLabel('Credential name').fill('Renamed search fixture')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  const renamed = page.getByRole('listitem').filter({ hasText: 'Renamed search fixture' })
  await renamed.getByRole('button', { name: 'Rotate credential' }).click()
  await dialog.getByLabel('Credential value').fill('fixture-search-b456')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await renamed.getByText('••••b456').waitFor()
  await page.getByRole('link', { name: 'System settings', exact: true }).click()
  await page.getByRole('tab', { name: 'DSH features' }).click()
  await clearSearch.click()
  await confirmClear.getByRole('button', { name: 'Clear search key' }).click()
  await search.getByText('Search off', { exact: true }).waitFor()
  await page.getByRole('link', { name: 'Platform credentials', exact: true }).click()
  await renamed.getByRole('button', { name: 'Delete credential' }).click()
  await dialog.getByRole('button', { name: 'Delete credential' }).click()
  await page.getByText('No matching credentials').waitFor()
  await page.getByRole('link', { name: 'System settings', exact: true }).click()
  await page.getByRole('tab', { name: 'DSH features' }).click()
  const voice = page.getByRole('region', { name: 'Platform voice input' })
  await voice.getByText('Voice input off', { exact: true }).waitFor()
  expect(await voice.getByRole('radio', { name: 'Standard (INT8, about 239 MB)' }).isChecked()).toBe(true)
  await voice.getByRole('radio', { name: 'High precision (FP32, about 938 MB)' }).check()
  await voice.getByText('High precision uses more memory in each member instance.', { exact: true }).waitFor()
  await voice.getByRole('button', { name: 'Save changes' }).click()
  await expect
    .poll(async () => {
      const response = await page.request.get(origin + '/admin/api/platform-voice')
      return (await response.json()).precision
    })
    .toBe('fp32')
  const browserState = { revision: 1, enabled: true, precision: 'fp32', activePrecision: 'int8', status: 'failed', failure: 'integrity' }
  await page.route('**/admin/api/platform-voice', async route => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ revision: 1, enabled: true, precision: 'fp32' })
      Object.assign(browserState, { revision: 2, status: 'preparing', progress: { received: 10, total: 20 }, failure: undefined })
    }
    await route.fulfill({ json: browserState })
  })
  await page.reload()
  await voice.getByText('Voice preparation failed', { exact: true }).waitFor()
  await voice.getByText('The active model stays available while the new model is prepared.', { exact: true }).waitFor()
  await voice.getByRole('button', { name: 'Retry preparation' }).click()
  await voice.getByRole('progressbar', { name: 'Preparing voice models' }).waitFor()
  Object.assign(browserState, { status: 'ready', activePrecision: 'fp32', progress: undefined })
  await voice.getByText('Voice input ready', { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Overview' }).click()
  await context.addCookies([{ name: 'dsh-phalanx.lang', value: 'zh-CN', url: origin }])
  await page.reload()
  const chinese = page.getByRole('region', { name: '平台数据库与主密钥', exact: true })
  await chinese.getByText('内置 PostgreSQL', { exact: true }).waitFor()
  await chinese.getByText('由 admin 确认', { exact: true }).waitFor()
  expect(await chinese.locator('time').getAttribute('dateTime')).toMatch(/^\d{4}-/u)
  expect(await chinese.getByRole('button').count()).toBe(0)
})

it('automatically restores a fresh administration page after an actual database outage', async () => {
  root = await mkdtemp(join(tmpdir(), 'system-database-browser-'))
  const { withTestDatabase } = await import('./support/community-application.js')
  const { createSupervisedCommunityApplication } = await import('../src/composition/community-supervised-application.js')
  const { FilePlatformDatabaseConfig } = await import('../src/adapters/platform-database-config.js')
  const { Pool } = await import('pg')
  const config = withTestDatabase({
    listen: { host: '127.0.0.1', port: 0 },
    runtime: {
      command: '/unused-runtime',
      args: [],
      dataRoot: root,
      defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'http://127.0.0.1:1' } },
    },
  })
  const { postgresConnection } = await import('./support/postgres.js')
  const connection = postgresConnection()
  FilePlatformDatabaseConfig.select(config.platformDatabaseConfigFile!, root, connection, 'external')
  const control = new Pool({ ...connection, database: 'postgres', user: connection.username })
  let retry: (() => Promise<void>) | undefined
  app = createSupervisedCommunityApplication(
    config,
    {},
    {
      schedule: task => {
        retry = async () => {
          retry = undefined
          await task()
        }
        return () => {
          retry = undefined
        }
      },
    },
  )
  try {
    const origin = await app.start()
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ locale: 'en' }),
      page = await context.newPage()
    page.setDefaultTimeout(15_000)
    await page.goto(`${origin}/bootstrap#credential=${readBootstrapCredential(root)!.credential}`)
    await selectBuiltinDatabase(page)
    await page.getByLabel('Username', { exact: true }).fill('admin')
    await page.getByLabel('Password', { exact: true }).fill('password')
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.getByRole('button', { name: /^(Skip for now and finish installation|暂时跳过，完成安装)$/u }).click()
    await page.waitForURL(`${origin}/admin`)
    await page.goto(origin + '/admin/settings')
    await page.getByText('Connected', { exact: true }).waitFor()
    await page.getByText('External PostgreSQL', { exact: true }).waitFor()
    await control.query(`ALTER DATABASE "${connection.database}" ALLOW_CONNECTIONS false`)
    await control.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1', [connection.database])
    await expect.poll(async () => (await context.request.get(origin + '/login', { maxRedirects: 0 })).status()).toBe(503)
    await page.goto(origin + '/admin/settings')
    await page.getByRole('heading', { name: 'Platform database is temporarily unavailable', exact: true }).waitFor()
    await context.addCookies([{ name: 'dsh-phalanx.lang', value: 'zh-CN', url: origin }])
    await page.goto(origin + '/login')
    await page.getByRole('heading', { name: '平台数据库暂时不可用', exact: true }).waitFor()
    await page.goto(origin + '/admin/settings')
    await expect.poll(() => typeof retry).toBe('function')
    await control.query(`ALTER DATABASE "${connection.database}" ALLOW_CONNECTIONS true`)
    await retry!()
    // The diagnostic document refreshes itself; there is no explicit navigation after recovery.
    await page.getByRole('region', { name: '平台数据库与主密钥', exact: true }).getByText('已连接', { exact: true }).waitFor()
  } finally {
    await control.query(`ALTER DATABASE "${connection.database}" ALLOW_CONNECTIONS true`)
    await control.end()
  }
})
