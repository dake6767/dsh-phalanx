// Validation: T1; real credentials: none; controlled browser/process fixtures. CI selects its explicit public-entry subset.
import { prepareAndConfirmNpmPluginInBrowser } from './support/plugin-intake.js'
import { mkdir, mkdtemp, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import { declaredRuntimeRevision } from '../src/adapters/runtime-revision.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { createCommunityApplication } from './support/community-application.js'
import { selectBuiltinDatabase } from './support/community-bootstrap-browser.js'

it('configures write-only upstream credentials using HeroUI and retains Chinese and mobile layouts', async () => {
  let upstreamStatus = 200
  const requests: { path: string; authorization: string; body: string }[] = []
  const upstream = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ path: req.url!, authorization: req.headers.authorization!, body })
    res.statusCode = upstreamStatus
    res.end(`echo ${req.headers.authorization}`)
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw Error('missing address')
  const upstreamUrl = `http://127.0.0.1:${address.port}`
  const root = await mkdtemp(join(tmpdir(), 'plugin-upstream-ui-'))
  const app = createCommunityApplication(
    {
      listen: { host: '127.0.0.1', port: 0 },
      sessionSecret: 'plugin-upstream-ui-fixture-secret-value',
      runtime: {
        command: '/unavailable',
        args: [],
        dataRoot: root,
        defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'https://example.test' } },
      },
    },
    {
      pluginPreparer: {
        prepare: async input => ({
          ...input,
          title: 'Shared plugin',
          description: '',
          artifact: 'artifacts/fixture',
          integrity: 'sha512-fixture',
          runtimeRevision: declaredRuntimeRevision(),
          bundlePatch: '- insert:\n  - id: main\n    name: plugin\n',
          dependencies: {},
        }),
      },
    },
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const origin = await app.start()
    const page = await browser.newPage({ locale: 'en' })
    page.setDefaultTimeout(15000)
    const evidence = process.env.DSH_PHALANX_E2E_EVIDENCE_DIR
    if (evidence) await mkdir(evidence, { recursive: true })
    const screenshot = async (name: string) => {
      if (evidence) await page.screenshot({ path: join(evidence, name), fullPage: true, animations: 'disabled' })
    }
    const cdp = await page.context().newCDPSession(page)
    if (process.env.DSH_PHALANX_E2E_CPU_THROTTLE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/bootstrap#credential=${readBootstrapCredential(root)!.credential}`)
    await selectBuiltinDatabase(page)
    await page.getByLabel('Username', { exact: true }).fill('admin')
    await page.getByLabel('Password', { exact: true }).fill('password')
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.getByRole('button', { name: /^(Skip for now and finish installation|暂时跳过，完成安装)$/u }).click()
    await page.waitForURL(origin + '/admin')
    await prepareAndConfirmNpmPluginInBrowser(page.request, origin, 'plugin@1.0.0')
    await page.getByRole('link', { name: 'Plugin library', exact: true }).click()
    await page.getByRole('button', { name: 'View plugin plugin', exact: true }).click()
    expect(await page.getByRole('dialog', { name: 'Shared plugin', exact: true }).evaluate(element => element.clientWidth)).toBe(800)
    expect(await page.getByRole('tablist', { name: 'Plugin details', exact: true }).getByRole('tab').allTextContents()).toEqual([
      'Basic settings',
      'Runtime dependencies',
      'Access settings',
    ])
    // Details open on basic settings; access settings is one tab away.
    expect(await page.getByRole('tab', { name: 'Basic settings', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.getByRole('tab', { name: 'Access settings', exact: true }).click()
    await page.getByRole('button', { name: 'Add upstream', exact: true }).click()
    expect(await page.getByRole('dialog', { name: 'Add upstream', exact: true }).evaluate(element => element.clientWidth)).toBe(720)
    await page.getByLabel('Platform credential', { exact: true }).fill('fictional-write-only-key')
    await page.getByRole('tab', { name: 'Request headers', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('dialog', { name: 'Unsaved changes', exact: true }).getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(() => page.getByRole('tab', { name: 'Basic information', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.getByRole('alert').waitFor()
    await page.getByLabel('Upstream name', { exact: true }).fill('search')
    await page.getByLabel('Upstream address', { exact: true }).fill(upstreamUrl + '/api')
    await page.getByLabel('Platform credential', { exact: true }).fill('fictional-write-only-key')
    await page.getByRole('tab', { name: 'Request headers', exact: true }).click()
    await page.getByLabel('Header name', { exact: true }).fill('')
    await page.getByRole('tab', { name: 'Basic information', exact: true }).click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(() => page.getByRole('tab', { name: 'Request headers', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.getByRole('alert').waitFor()
    await page.getByLabel('Header name', { exact: true }).fill('Authorization')
    await page.getByRole('tab', { name: 'Test request', exact: true }).click()
    await page.getByLabel('Test path', { exact: true }).fill('/check')
    await page.getByLabel('Test JSON body (optional)', { exact: true }).fill('{invalid')
    await page.getByRole('tab', { name: 'Basic information', exact: true }).click()
    expect(await page.getByLabel('Platform credential', { exact: true }).inputValue()).toBe('fictional-write-only-key')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(() => page.getByRole('tab', { name: 'Test request', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.getByText('Enter a valid JSON test body.', { exact: true }).waitFor()
    await page.getByLabel('Test JSON body (optional)', { exact: true }).fill('{"query":"sample"}')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Credential configured', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Test saved request', exact: true }).click()
    await page.getByText('Saved request test passed', { exact: true }).waitFor()
    await page.getByText('echo ●●●●', { exact: true }).waitFor()
    await screenshot('upstream-result-success-en.png')
    const result = (await page.getByText('Saved request test passed', { exact: true }).boundingBox())!
    for (const name of ['Edit upstream', 'Test saved request']) {
      const button = (await page.getByRole('button', { name, exact: true }).boundingBox())!
      expect(result.y).toBeGreaterThan(button.y + button.height)
    }
    upstreamStatus = 503
    await page.getByRole('button', { name: 'Test saved request', exact: true }).click()
    await page.getByText('Saved request test failed', { exact: true }).waitFor()
    await page.getByText(/HTTP 503/u).waitFor()
    await screenshot('upstream-result-failure-en.png')
    upstreamStatus = 200
    expect(requests[0]).toEqual({ path: '/api/check', authorization: 'Bearer fictional-write-only-key', body: '{"query":"sample"}' })
    expect(await page.locator('body').innerText()).not.toContain('fictional-write-only-key')
    const api = origin + '/admin/api/plugins/upstreams?packageName=plugin'
    const saved = await (await page.request.get(api)).text()
    expect(saved).not.toContain('fictional-write-only-key')
    expect(JSON.parse(saved)[0].credential.configured).toBe(true)
    expect(saved).not.toContain('/check')
    expect(saved).not.toContain('sample')
    await expect(stat(join(root, 'plugin-upstreams.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    await page.getByRole('button', { name: 'Edit upstream', exact: true }).click()
    expect(await page.getByLabel('Platform credential', { exact: true }).inputValue()).toBe('')
    expect(await page.getByLabel('Platform credential', { exact: true }).getAttribute('placeholder')).toBe('••••-key')
    expect(await page.getByLabel('Header value', { exact: true }).getAttribute('placeholder')).toBe('••••ial}')
    expect(await page.getByLabel('Test path', { exact: true }).inputValue()).toBe('')
    expect(await page.getByLabel('Test JSON body (optional)', { exact: true }).inputValue()).toBe('')
    await page.getByLabel('Upstream address', { exact: true }).fill(upstreamUrl + '/v2')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Test saved request', exact: true }).click()
    await page.getByText('Saved request test passed', { exact: true }).waitFor()
    expect(requests.at(-1)).toMatchObject({ path: '/v2/check', authorization: 'Bearer fictional-write-only-key' })
    await page.getByRole('button', { name: 'Edit upstream', exact: true }).click()
    await page.getByRole('button', { name: /Credential source/u }).click()
    await page.getByRole('option', { name: 'Use platform credential' }).click()
    await page.getByRole('button', { name: 'New platform credential' }).click()
    const create = page.getByRole('dialog', { name: 'New platform credential' })
    await create.getByLabel('Credential name').fill('Plugin browser key')
    await create.getByLabel('Credential value').fill('replacement-fictional-key')
    await create.getByRole('button', { name: 'Save changes' }).click()
    await create.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Test saved request', exact: true }).click()
    await page.getByText('Saved request test passed', { exact: true }).waitFor()
    expect(requests.at(-1)).toMatchObject({ path: '/v2/check', authorization: 'Bearer replacement-fictional-key' })
    expect(await page.locator('body').innerText()).not.toContain('replacement-fictional-key')
    await page.getByRole('tab', { name: 'Basic settings', exact: true }).click()
    await page.getByRole('button', { name: 'Publish to Platform App Center', exact: true }).click()
    await page.getByRole('dialog', { name: 'Confirm publication', exact: true }).waitFor()
    await page.getByText('All members can use the platform credentials through this resource.', { exact: true }).waitFor()
    await page.getByRole('dialog', { name: 'Confirm publication' }).getByText('Plugin browser key · ••••-key', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByRole('tab', { name: 'Access settings', exact: true }).click()
    const linked = (await (await page.request.get(api)).json())[0].credentialId
    const keyUrl = origin + '/admin/api/credentials/' + linked
    const key = await (await page.request.get(keyUrl)).json()
    expect(key).toMatchObject({ name: 'Plugin browser key', referenceCount: 1 })
    expect(
      (await page.request.post(keyUrl, { headers: { origin }, data: { action: 'rotate', revision: key.revision, secret: 'rotated-browser-fixture' } })).ok(),
    ).toBe(true)
    await page.getByRole('button', { name: 'Test saved request', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.authorization).toBe('Bearer rotated-browser-fixture')
    await page.getByText('echo ●●●●', { exact: true }).waitFor()
    expect(await page.locator('body').innerText()).not.toContain('rotated-browser-fixture')
    const accessPanel = page.getByRole('region', { name: 'Access templates', exact: true })
    await accessPanel.getByRole('button', { name: 'Add variable', exact: true }).click()
    await page.getByLabel('Environment name', { exact: true }).fill('HOME')
    await page.getByLabel('Environment value', { exact: true }).fill('{access-token}')
    await page.getByRole('tab', { name: 'Basic settings', exact: true }).click()
    expect(await page.getByLabel('Environment name', { exact: true }).isVisible()).toBe(false)
    await page.getByRole('tab', { name: 'Access settings', exact: true }).click()
    expect(await page.getByLabel('Environment name', { exact: true }).inputValue()).toBe('HOME')
    await page.getByRole('tab', { name: 'Basic settings', exact: true }).click()
    await page.getByRole('button', { name: 'Close plugin details', exact: true }).click()
    await page.getByRole('dialog', { name: 'Unsaved changes', exact: true }).waitFor()
    await page.getByRole('dialog', { name: 'Unsaved changes', exact: true }).getByRole('button', { name: 'Continue editing', exact: true }).click()
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click()
    await page.getByRole('dialog', { name: 'Unsaved changes', exact: true }).getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(() => page.getByRole('tab', { name: 'Access settings', exact: true }).getAttribute('aria-selected')).toBe('true')
    await accessPanel.getByRole('alert').waitFor()
    await page.getByLabel('Environment name', { exact: true }).fill('ANYSEARCH_API_KEY')
    await page.getByLabel('Entry configuration YAML', { exact: true }).fill('main:\n  baseURL: "{upstream:search}"\n')
    await page.getByRole('button', { name: 'Save access settings', exact: true }).click()
    await page.getByText('Access saved. Affected members must restart their instances.', { exact: true }).waitFor()
    expect((await page.request.post(api, { headers: { origin }, data: { action: 'delete', name: 'search' } })).status()).toBe(409)
    await page.getByRole('button', { name: 'Edit upstream', exact: true }).click()
    await page.getByRole('button', { name: 'Clear saved credential', exact: true }).click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Credential not configured', { exact: true }).waitFor()
    expect((await (await page.request.get(api)).json())[0]).toMatchObject({
      name: 'search',
      baseUrl: upstreamUrl + '/v2',
      credential: { configured: false, last4: '' },
    })
    expect((await page.request.post(api, { headers: { origin }, data: { action: 'delete', name: 'search' } })).status()).toBe(409)
    await page.getByRole('button', { name: 'Edit upstream', exact: true }).click()
    await page.getByLabel('Platform credential', { exact: true }).fill('replacement-fictional-key')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Credential configured', { exact: true }).waitFor()
    expect(await page.getByLabel('Environment value', { exact: true }).inputValue()).toBe('')
    expect(await page.getByLabel('Entry configuration YAML', { exact: true }).inputValue()).toBe('')
    const accessView = await (await page.request.get(origin + '/admin/api/plugins/access?packageName=example-sidebar')).json()
    expect(JSON.stringify(accessView)).not.toContain('{access-token}')
    await page.getByRole('button', { name: 'Remove variable', exact: true }).click()
    await page.getByRole('button', { name: 'Clear saved entry configuration', exact: true }).click()
    await page.getByRole('button', { name: 'Save access settings', exact: true }).click()
    await accessPanel.getByText('Access not configured', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Edit upstream', exact: true }).click()
    await page.getByLabel('Platform credential', { exact: true }).fill('')
    await page.getByRole('tab', { name: 'Test request', exact: true }).click()
    await page.getByRole('button', { name: 'Clear saved test request', exact: true }).click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Credential configured', { exact: true }).waitFor()
    expect((await (await page.request.get(api)).json())[0].credential).toEqual({ configured: true, last4: '-key' })
    expect((await (await page.request.get(api)).json())[0].testRequest).toBeUndefined()
    await expect.poll(() => page.getByRole('button', { name: 'Test saved request', exact: true }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Close plugin details', exact: true }).click()
    await page.getByRole('button', { name: /Platform language/ }).click()
    await page.getByRole('menuitemradio', { name: '简体中文', exact: true }).click()
    await page.getByRole('menuitemradio', { name: '简体中文', exact: true }).waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '查看插件 plugin', exact: true }).click()
    await page.getByRole('button', { name: '下架', exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileDrawer = page.getByRole('dialog', { name: 'Shared plugin', exact: true })
    expect(await mobileDrawer.evaluate(element => element.clientWidth)).toBe(390)
    expect(await mobileDrawer.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.getByRole('tab', { name: '基础设置', exact: true }).click()
    await page.getByRole('button', { name: '下架', exact: true }).waitFor()
    await page.getByRole('tab', { name: '基础设置', exact: true }).click()
    await page.getByRole('button', { name: '更换 npm 版本', exact: true }).waitFor()
    await page.getByRole('tab', { name: '接入配置', exact: true }).click()
    await page.getByRole('button', { name: '编辑上游', exact: true }).click()
    await page.getByLabel('平台凭据', { exact: true }).waitFor()
    const mobileEditor = page.getByRole('dialog', { name: '编辑上游', exact: true })
    expect(await mobileEditor.evaluate(element => element.scrollWidth <= element.clientWidth && element.clientWidth <= innerWidth)).toBe(true)
    for (const name of ['请求头', '测试请求', '基本信息']) {
      await page.getByRole('tab', { name, exact: true }).click()
      expect(await mobileEditor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await page.screenshot({ path: join(evidence, 'upstream-editor-zh.png'), fullPage: true, animations: 'disabled' })
    }
    await page.getByRole('button', { name: '删除上游', exact: true }).click()
    const deleted = page.waitForResponse(response => response.url() === api && response.request().method() === 'POST')
    await page.getByRole('button', { name: '确认', exact: true }).click()
    expect((await deleted).status()).toBe(200)
    expect(await (await page.request.get(api)).json()).toEqual([])
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    expect(errors).toEqual([])
  } finally {
    await browser.close()
    await app.stop()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
    await removeCommunityFixture(root)
  }
})
