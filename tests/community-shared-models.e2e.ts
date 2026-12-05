// Validation: T2; real credentials: none; actual Linux rootless DSH. Missing inputs must fail the T2 report gate.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { afterEach, expect, it } from 'vitest'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import { CommunityRuntimeDriver } from '../src/adapters/community-runtime-driver.js'
import type { CommunityModelSettings } from '../src/domain/admin-contract.js'
import type { CommunityRuntimeConfig } from '../src/domain/community-config.js'
import { sharedModelProviderKey } from '../src/dsh/shared-models.js'
import type { CommunityApplication } from '../src/ports/community-application.js'
import { startCommunityModel } from './fixtures/community-model.js'
import { openNativeSettings, runCommunityTerminal, selectCommunityWorkspace, signInCommunity } from './fixtures/community-native-browser.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { candidateApplication } from './support/candidate-application.js'
import { selectBuiltinDatabase } from './support/community-bootstrap-browser.js'
import { latestHumanText } from './support/real-dsh-model.js'
import { runtimeSettings } from './support/real-dsh-kit.js'
import { cookieHeader, createRealDshRpc } from './support/real-dsh-rpc.js'
import { assertPinnedDshRevision, defaultWorkspacePath, instanceWorkspacePath, runtimeSection } from './support/real-dsh-runtime.js'

let app: CommunityApplication | undefined
let browser: Browser | undefined
let root: string | undefined
let model: Awaited<ReturnType<typeof startCommunityModel>> | undefined
let runtime: CommunityRuntimeConfig | undefined
let secondModel: Awaited<ReturnType<typeof startCommunityModel>> | undefined
afterEach(async () => {
  model?.release()
  secondModel?.release()
  await browser?.close()
  await app?.stop()
  if (runtime) await new CommunityRuntimeDriver(runtime).rebuild()
  await model?.close()
  await secondModel?.close()
  secondModel = undefined
  if (root) await removeCommunityFixture(root)
  root = undefined
  app = undefined
  browser = undefined
  model = undefined
  runtime = undefined
})

it('administers shared providers and a replacement default through the management browser', async () => {
  root = await mkdtemp(join(tmpdir(), 'shared-model-browser-'))
  app = candidateApplication({
    listen: { host: '127.0.0.1', port: 0 },
    sessionSecret: 'shared-model-browser-fixture-32-bytes',
    runtime: {
      command: '/unavailable-dsh',
      args: [],
      dataRoot: root,
      defaultModel: {
        provider: 'deepseek-official',
        model: 'deepseek-chat',
        upstream: { baseUrl: 'https://api.deepseek.com' },
      },
    },
  })
  const origin = await app.start()
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ locale: 'en' })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(`${origin}/bootstrap#credential=${readBootstrapCredential(root)!.credential}`)
  await selectBuiltinDatabase(page)
  await page.getByLabel('Username', { exact: true }).fill('admin')
  await page.getByLabel('Password', { exact: true }).fill('password')
  await page.getByRole('button', { name: 'Create administrator' }).click()
  await page.getByRole('button', { name: /^(Skip for now and finish installation|暂时跳过，完成安装)$/u }).click()
  await page.waitForURL(`${origin}/admin`)
  await page.getByRole('link', { name: 'Model management', exact: true }).click()
  await page.getByRole('button', { name: 'Add provider', exact: true }).click()
  await page.getByLabel('Provider name', { exact: true }).fill('Custom Messages')
  await page.getByLabel('Messages Base URL', { exact: true }).fill('https://models.example.test/custom')
  await page.getByLabel('API key', { exact: true }).fill('private-browser-fixture-key')
  await page.getByLabel('Model identifier 1', { exact: true }).fill('chat-one')
  const firstImageSwitch = page.getByRole('switch', { name: 'Model 1 supports images', exact: true })
  expect(await firstImageSwitch.count()).toBe(1)
  expect(await firstImageSwitch.isChecked()).toBe(false)
  await page.locator('.model-draft-row').first().getByText('Supports images', { exact: true }).click()
  expect(await firstImageSwitch.isChecked()).toBe(true)
  await page.getByRole('button', { name: 'Add model', exact: true }).click()
  await page.getByLabel('Model identifier 2', { exact: true }).fill('deepseek-flash')
  expect(await page.getByRole('switch', { name: 'Model 2 supports images', exact: true }).isChecked()).toBe(true)
  await page.getByLabel('Model identifier 2', { exact: true }).fill('chat-two')
  expect(await page.getByRole('switch', { name: 'Model 2 supports images', exact: true }).isChecked()).toBe(false)
  await page.getByRole('button', { name: 'Save provider', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Provider saved' }).waitFor()
  const savedProviders = (await (await context.request.get(`${origin}/admin/api/models`)).json()) as CommunityModelSettings
  expect(savedProviders.providers[0]!.models.map(model => [model.name, model.input])).toEqual([
    ['chat-one', 'text+image'],
    ['chat-two', 'text'],
  ])
  expect(await page.content()).not.toContain('private-browser-fixture-key')
  await page.getByRole('button', { name: /Default shared model/ }).click()
  await page.getByRole('option', { name: 'Custom Messages / chat-two', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Default model saved' }).waitFor()
  await page.reload()
  await expect.poll(() => page.getByRole('button', { name: /Default shared model/ }).textContent()).toContain('Custom Messages / chat-two')
  await page.getByRole('button', { name: 'Select provider Custom Messages', exact: true }).click()
  expect(await page.getByLabel('API key', { exact: true }).inputValue()).toBe('')
  await page.getByText('Key configured (ending in -key). Leave blank to keep it.', { exact: true }).waitFor()
  const providerSwitch = page.getByRole('switch', { name: 'Provider enabled', exact: true })
  await page.getByText('Provider enabled', { exact: true }).click()
  expect(await providerSwitch.isChecked()).toBe(false)
  await page.getByText('Unsaved changes', { exact: true }).waitFor()
  await page.getByText('Provider enabled', { exact: true }).click()
  expect(await providerSwitch.isChecked()).toBe(true)
  await providerSwitch.focus()
  await page.keyboard.press('Space')
  expect(await providerSwitch.isChecked()).toBe(false)
  await page.getByText('Provider enabled', { exact: true }).click()
  expect(await providerSwitch.isChecked()).toBe(true)
  const modelSwitch = page.getByRole('switch', { name: 'Model 1 enabled', exact: true })
  await page.locator('.model-draft-row').first().getByText('Enabled', { exact: true }).click()
  expect(await modelSwitch.isChecked()).toBe(false)
  await modelSwitch.focus()
  await page.keyboard.press('Space')
  expect(await modelSwitch.isChecked()).toBe(true)
  await page.getByRole('button', { name: 'Remove model 2', exact: true }).click()
  await page.getByRole('button', { name: 'Save provider', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'replacement default' }).waitFor()
  const read = async () => (await (await context.request.get(`${origin}/admin/api/models`)).json()) as CommunityModelSettings
  const guard = page.getByRole('dialog', { name: 'Unsaved changes', exact: true })
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await guard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('button', { name: 'Select provider Custom Messages', exact: true }).click()
  await page.getByLabel('Model identifier 2', { exact: true }).waitFor()
  const before = await read()
  const original = before.providers[0]!
  await page.getByLabel('Model identifier 1', { exact: true }).fill('chat-renamed')
  await page.locator('.model-draft-row').first().locator('.switch__control').first().click()
  expect(await page.getByRole('switch', { name: 'Model 1 enabled', exact: true }).isChecked()).toBe(false)
  expect((await read()).revision).toBe(before.revision)
  await page.getByRole('button', { name: 'Add provider', exact: true }).click()
  await guard.getByRole('button', { name: 'Continue editing', exact: true }).click()
  expect(await page.getByLabel('Model identifier 1', { exact: true }).inputValue()).toBe('chat-renamed')
  await page.getByRole('button', { name: 'Add provider', exact: true }).click()
  await guard.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect.poll(() => page.getByLabel('Provider name', { exact: true }).evaluate(element => element === document.activeElement)).toBe(true)
  await page.getByLabel('Provider name', { exact: true }).fill('Second provider')
  const renamed = (await read()).providers.find(row => row.id === original.id)!
  expect(renamed.models[0]).toMatchObject({ id: original.models[0]!.id, name: 'chat-renamed', enabled: false, input: 'text+image' })
  expect(renamed.apiKey).toEqual({ configured: true, last4: '-key' })
  await page.getByLabel('Messages Base URL', { exact: true }).fill('https://second.example.test/anthropic')
  await page.getByLabel('API key', { exact: true }).fill('second-fixture-key')
  await page.getByLabel('Model identifier 1', { exact: true }).fill('second-chat')
  await page.getByRole('button', { name: 'Save provider', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Provider saved' }).waitFor()
  await page.getByRole('button', { name: 'Select provider Custom Messages', exact: true }).click()
  await page.getByLabel('Provider name', { exact: true }).fill('Draft kept on conflict')
  const concurrent = await read()
  expect(
    (
      await context.request.post(`${origin}/admin/api/models`, {
        headers: { origin },
        data: { revision: concurrent.revision, action: 'save-provider', provider: { ...renamed, apiKey: '', name: 'Concurrent administrator edit' } },
      })
    ).status(),
  ).toBe(200)
  await page.getByRole('button', { name: 'Save provider', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'changed' }).waitFor()
  expect(await page.getByLabel('Provider name', { exact: true }).inputValue()).toBe('Draft kept on conflict')
  await page.getByRole('button', { name: 'Reload settings', exact: true }).click()
  await guard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect.poll(() => page.getByLabel('Provider name', { exact: true }).inputValue()).toBe('Concurrent administrator edit')
  await page.getByRole('button', { name: 'Delete provider', exact: true }).click()
  const deletion = page.getByRole('dialog', { name: 'Delete provider: Concurrent administrator edit', exact: true })
  await deletion.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await deletion.waitFor({ state: 'detached' })
  await page.getByRole('alert').filter({ hasText: 'replacement default' }).waitFor()
  await page.getByLabel('Provider name', { exact: true }).fill('Unsaved navigation')
  await page.getByRole('link', { name: 'Account management', exact: true }).click()
  await guard.getByRole('button', { name: 'Continue editing', exact: true }).click()
  expect(new URL(page.url()).pathname).toBe('/admin/models')
  await page.getByRole('button', { name: 'Select provider Second provider', exact: true }).click()
  await guard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('button', { name: /Default shared model/ }).click()
  await page.getByRole('option', { name: 'Second provider / second-chat', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Default model saved' }).waitFor()
  await page.getByRole('button', { name: 'Select provider Concurrent administrator edit', exact: true }).click()
  await page.getByRole('button', { name: 'Delete provider', exact: true }).click()
  await deletion.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect((await read()).providers).toHaveLength(2)
  await page.getByRole('button', { name: 'Delete provider', exact: true }).click()
  const newer = await read()
  expect(
    (
      await context.request.post(`${origin}/admin/api/models`, {
        headers: { origin },
        data: { revision: newer.revision, action: 'set-default', defaultModelId: newer.defaultModelId },
      })
    ).status(),
  ).toBe(200)
  await deletion.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await deletion.waitFor({ state: 'detached' })
  await page.getByRole('alert').filter({ hasText: 'changed' }).waitFor()
  await page.getByRole('button', { name: 'Reload settings', exact: true }).click()
  await expect.poll(() => page.getByLabel('Provider name', { exact: true }).inputValue()).toBe('Concurrent administrator edit')
  await page.getByRole('button', { name: 'Delete provider', exact: true }).click()
  await deletion.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await deletion.waitFor({ state: 'detached' })
  expect((await read()).providers).toHaveLength(1)
  await page.getByRole('button', { name: /Credential source/u }).click()
  await page.getByRole('option', { name: 'Use platform credential' }).click()
  await page.getByRole('button', { name: 'New platform credential' }).click()
  const credentialDialog = page.getByRole('dialog', { name: 'New platform credential' })
  await credentialDialog.getByLabel('Credential name').fill('Model browser')
  await credentialDialog.getByLabel('Credential value').fill('model-browser-fixture')
  await credentialDialog.getByRole('button', { name: 'Save changes' }).click()
  await credentialDialog.waitFor({ state: 'hidden' })
  await page.getByLabel('Provider name', { exact: true }).fill('P'.repeat(128))
  await page.getByLabel('Model identifier 1', { exact: true }).fill('M'.repeat(256))
  await page.getByRole('button', { name: 'Save provider', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Provider saved' }).waitFor()
  for (const width of [390, 800, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('main *')]
        .filter(element => element.getBoundingClientRect().right > innerWidth + 1)
        .slice(0, 8)
        .map(element => ({
          tag: element.tagName,
          cls: element.className,
          width: element.getBoundingClientRect().width,
          css: getComputedStyle(element).minWidth,
        })),
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify({ width, overflow })).toBe(true)
  }
  for (const width of [1280, 800, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page
      .getByRole('button', { name: /^Select provider / })
      .first()
      .click()
    const add = page.getByRole('button', { name: 'Add provider', exact: true })
    const name = page.getByLabel('Provider name', { exact: true })
    await add.click()
    await expect.poll(() => name.evaluate(element => element === document.activeElement)).toBe(true)
    expect(
      await name.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        return bounds.top >= 0 && bounds.bottom <= innerHeight
      }),
    ).toBe(true)
    expect(await add.getAttribute('aria-pressed')).toBe('true')
    await name.fill('Retained new draft')
    await add.click()
    expect(await guard.count()).toBe(0)
    expect(await name.inputValue()).toBe('Retained new draft')
    await expect.poll(() => name.evaluate(element => element === document.activeElement)).toBe(true)
    await page
      .getByRole('button', { name: /^Select provider / })
      .first()
      .click()
    await guard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: join(process.env.DSH_PHALANX_E2E_EVIDENCE_DIR ?? root!, 'models-mobile.png'), fullPage: true })
})

it('updates two open DSH catalogs without interrupting a turn and rejects normal personal model configuration', async () => {
  assertPinnedDshRevision(runtimeSettings)
  root = await mkdtemp(join(tmpdir(), 'shared-model-native-'))
  model = await startCommunityModel()
  runtime = runtimeSection(root, model.origin, runtimeSettings)
  app = candidateApplication({ listen: { host: '127.0.0.1', port: 0 }, sessionSecret: 'shared-model-native-fixture-32-bytes', runtime })
  const origin = await app.start()
  browser = await chromium.launch({ headless: true })
  const admin = await browser.newContext({ locale: 'en' })
  const bootstrap = await admin.request.post(`${origin}/bootstrap`, {
    form: {
      credential: readBootstrapCredential(root)!.credential,
      username: 'admin',
      password: 'password',
    },
    headers: { origin },
    maxRedirects: 0,
  })
  expect(bootstrap.status()).toBe(303)
  const provider = {
    name: 'First',
    baseUrl: `${model.origin}/anthropic`,
    apiFormat: 'anthropic-messages',
    apiKey: 'community-provider-fixture-key',
    enabled: true,
    models: [{ name: 'deepseek-chat', enabled: true, input: 'text' }],
  }
  const save = async (body: object) => {
    const response = await admin.request.post(`${origin}/admin/api/models`, { headers: { origin }, data: body })
    expect(response.status(), await response.text()).toBe(200)
    return (await response.json()) as CommunityModelSettings
  }
  let settings = await save({ revision: 0, action: 'save-provider', provider })
  for (const username of ['alice', 'bob']) {
    const created = await admin.request.post(`${origin}/admin/api/accounts`, {
      headers: { origin },
      data: { username, email: `${username}@example.test`, password: 'password' },
    })
    expect(created.status()).toBe(201)
  }
  const enter = async (username: string) => {
    const context = await browser!.newContext({ locale: 'en' })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    await signInCommunity(page, origin, username, 'password')
    await selectCommunityWorkspace(
      context,
      page,
      origin,
      instanceWorkspacePath(await defaultWorkspacePath(root!, username), runtime!.container !== undefined),
      runtime!.container !== undefined,
    )
    return { context, page, cookie: await cookieHeader(context, origin) }
  }
  const alice = await enter('alice')
  const bob = await enter('bob')
  const rpc = createRealDshRpc()
  for (const world of [alice, bob]) {
    const result = await rpc.remoteRpcResult(origin, world.cookie, 'settings/update', { ns: 'phalanx-shared-models', patch: { providers: {} } })
    expect(result.ok).toBe(false)
    expect(
      (
        await rpc.remoteRpcResult(origin, world.cookie, 'settings/update', {
          ns: 'llm-pi-ai',
          patch: { providers: { personal: { api: 'anthropic-messages' } } },
        })
      ).ok,
    ).toBe(false)
    const retryEdit = await rpc.remoteRpcResult(origin, world.cookie, 'settings/update', {
      ns: 'phalanx-shared-models',
      patch: { providers: { [sharedModelProviderKey(settings.providers[0]!.id)]: { retryPolicy: { mode: 'normal', maxRetries: 0 } } } },
    })
    expect(retryEdit.ok).toBe(false)
    await openNativeSettings(world.page)
    expect(await world.page.getByRole('button', { name: 'Models', exact: true }).count()).toBe(0)
    expect(await world.page.getByText('Reasoning levels', { exact: true }).count()).toBe(0)
    await world.page.keyboard.press('Escape')
    expect((await world.context.request.get(`${origin}/admin/api/models`)).status()).toBe(403)
  }
  const composer = alice.page.locator('[data-composer-input]')
  await composer.fill('STREAM_MODEL_TASK')
  await composer.press('Enter')
  await alice.page.getByText('COMMUNITY_', { exact: true }).waitFor()
  secondModel = await startCommunityModel()
  const credResponse = await admin.request.post(origin + '/admin/api/credentials', {
    headers: { origin },
    data: { name: 'Secondary model', secret: provider.apiKey },
  })
  expect(credResponse.status()).toBe(201)
  const cred = await credResponse.json()
  settings = await save({
    revision: settings.revision,
    action: 'save-provider',
    provider: {
      ...provider,
      name: 'Second',
      apiKey: '',
      credentialId: cred.id,
      baseUrl: secondModel.origin + '/anthropic',
      models: [...provider.models, { name: 'other-chat', enabled: true, input: 'text' }],
    },
  })
  const secondId = settings.providers.find(row => row.name === 'Second')!.models[0]!.id
  for (const world of [alice, bob]) {
    await expect
      .poll(async () => JSON.stringify(await rpc.remoteRpc(origin, world.cookie, 'session/modelCatalog', {})), { timeout: 20_000 })
      .toContain(secondId)
  }
  await bob.page.getByRole('button', { name: /current deepseek-chat$/u }).click()
  await bob.page.getByRole('menuitem', { name: /^Model/u }).click()
  // The same model name can exist under several suppliers; the group title names the supplier.
  await bob.page.getByRole('group', { name: 'Second' }).getByRole('menuitemradio', { name: 'deepseek-chat', exact: true }).click()
  model.release()
  await alice.page.locator('p').filter({ hasText: 'COMMUNITY_MODEL_READY' }).last().waitFor()
  await bob.page.locator('[data-composer-input]').fill('STREAM_MODEL_TASK')
  await bob.page.locator('[data-composer-input]').press('Enter')
  await bob.page.getByText('COMMUNITY_', { exact: true }).waitFor()
  secondModel.release()
  await bob.page.locator('p').filter({ hasText: 'COMMUNITY_MODEL_READY' }).last().waitFor()
  secondModel.setExpectedKey('rotated-model-fixture')
  expect(
    (
      await admin.request.post(origin + '/admin/api/credentials/' + cred.id, {
        headers: { origin },
        data: { action: 'rotate', revision: cred.revision, secret: 'rotated-model-fixture' },
      })
    ).status(),
  ).toBe(200)
  await bob.page.locator('[data-composer-input]').fill('IMAGE_TASK after model key rotation')
  await bob.page.locator('[data-composer-input]').press('Enter')
  await bob.page.locator('p').filter({ hasText: 'IMAGE_SEEN' }).last().waitFor()
  for (const upstream of [model, secondModel]) {
    const requests = upstream.requests.filter(body => latestHumanText(body) === 'STREAM_MODEL_TASK')
    expect(requests.length).toBeGreaterThan(0)
    for (const request of requests) {
      expect(request.model).toBe('deepseek-chat')
      expect(JSON.stringify(request.system)).toContain('You are a coding agent powered by the deepseek-chat model.')
    }
  }
  await bob.page.getByRole('button', { name: /current deepseek-chat$/u }).click()
  await bob.page.getByRole('menuitem', { name: /^Model/u }).click()
  await bob.page.getByRole('group', { name: 'Second' }).getByRole('menuitemradio', { name: 'other-chat', exact: true }).click()
  await bob.page.locator('[data-composer-input]').fill('STREAM_MODEL_TASK')
  await bob.page.locator('[data-composer-input]').press('Enter')
  await bob.page.getByText('COMMUNITY_', { exact: true }).waitFor()
  secondModel.release()
  await bob.page.locator('p').filter({ hasText: 'COMMUNITY_MODEL_READY' }).nth(1).waitFor()
  const switched = secondModel.requests.filter(body => latestHumanText(body) === 'STREAM_MODEL_TASK').at(-1)!
  expect(switched.model).toBe('other-chat')
  expect(JSON.stringify(switched.system)).toContain('You are a coding agent powered by the other-chat model.')
  settings = await save({ revision: settings.revision, action: 'set-default', defaultModelId: secondId })
  const catalog = await rpc.remoteRpc<{ default: { model: string } }>(origin, alice.cookie, 'session/modelCatalog', {})
  expect(catalog.default.model).toBe(secondId)
  const firstProvider = settings.providers.find(row => row.name === 'First')!
  settings = await save({ revision: settings.revision, action: 'delete-provider', providerId: firstProvider.id })
  await expect
    .poll(async () => JSON.stringify(await rpc.remoteRpc(origin, alice.cookie, 'session/modelCatalog', {})), { timeout: 20_000 })
    .not.toContain(firstProvider.models[0]!.id)
  await composer.fill('Use the previously selected model again')
  await composer.press('Enter')
  await alice.page.getByText('Select an enabled shared model', { exact: false }).last().waitFor()
  await runCommunityTerminal(alice.page, "printf 'SHARED_TERMINAL_%s' OK", 'SHARED_TERMINAL_OK')
  if (runtime.container)
    await runCommunityTerminal(
      bob.page,
      "test -r /dsh-phalanx/managed-models/watch.mjs && if printf 'changed' >> /dsh-phalanx/managed-models/watch.mjs 2>/dev/null; then printf 'READONLY_%s' FAILED; else printf 'READONLY_%s' OK; fi",
      'READONLY_OK',
    )
})

it('keeps the empty-catalog explanation in the language each browser last entered with', async () => {
  assertPinnedDshRevision(runtimeSettings)
  root = await mkdtemp(join(tmpdir(), 'shared-model-language-'))
  model = await startCommunityModel()
  runtime = runtimeSection(root, model.origin, runtimeSettings)
  app = candidateApplication({ listen: { host: '127.0.0.1', port: 0 }, sessionSecret: 'shared-model-language-fixture-32', runtime })
  const origin = await app.start()
  browser = await chromium.launch({ headless: true })
  const admin = await browser.newContext({ locale: 'en' })
  const bootstrap = await admin.request.post(`${origin}/bootstrap`, {
    form: { credential: readBootstrapCredential(root)!.credential, username: 'admin', password: 'password' },
    headers: { origin },
    maxRedirects: 0,
  })
  expect(bootstrap.status()).toBe(303)
  const created = await admin.request.post(`${origin}/admin/api/accounts`, {
    headers: { origin },
    data: { username: 'mei', email: 'mei@example.test', password: 'password' },
  })
  expect(created.status()).toBe(201)
  const enter = async (language?: string) => {
    const context = await browser!.newContext({ locale: 'en' })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    await signInCommunity(page, origin, 'mei', 'password')
    await selectCommunityWorkspace(
      context,
      page,
      origin,
      instanceWorkspacePath(await defaultWorkspacePath(root!, 'mei'), runtime!.container !== undefined),
      runtime!.container !== undefined,
    )
    if (language !== undefined) {
      // Re-entering with the browser's platform language rederives the projection.
      await context.addCookies([{ name: 'dsh-phalanx.lang', value: language, url: origin }])
      await page.goto(page.url())
      await page.locator('#root').waitFor({ state: 'attached', timeout: 300_000 })
    }
    return { context, page }
  }
  // No shared model is configured; the entering Chinese browser selects the localized explanation route.
  const chinese = await enter('zh-CN')
  await chinese.page.getByRole('button', { name: /current 共享模型未配置$/u }).click()
  await chinese.page.getByRole('menuitem', { name: /^Model/u }).click()
  const group = chinese.page.getByRole('group', { name: '共享模型' })
  await group.getByRole('menuitemradio', { name: '共享模型未配置', exact: true }).waitFor()
  const evidence = process.env.DSH_PHALANX_E2E_EVIDENCE_DIR
  if (evidence) await chinese.page.screenshot({ path: join(evidence, 'model-menu-zh.png'), animations: 'disabled' })
  await chinese.context.close()
  // The same account entering with an English browser rederives the explanation in English.
  const english = await enter()
  await english.page
    .getByRole('button', { name: /current 共享模型未配置$/u })
    .waitFor({ timeout: 20_000 })
    .catch(() => {})
  await english.page.getByRole('button', { name: /Select model/u }).click()
  await english.page.getByRole('menuitem', { name: /^Model/u }).click()
  await english.page.getByRole('group', { name: 'Shared models' }).getByRole('menuitemradio', { name: 'Shared models not configured', exact: true }).waitFor()
  if (evidence) await english.page.screenshot({ path: join(evidence, 'model-menu-en.png'), animations: 'disabled' })
})
