// Validation: T2; real credentials: none; actual Linux rootless DSH. Missing inputs must fail the T2 report gate.
import { showAppCenterForFixture } from './support/app-center-visibility.js'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { CommunityRuntimeDriver } from '../src/adapters/community-runtime-driver.js'
import type { CommunityMarketPluginView, CommunityNativePluginJob } from '../src/domain/admin-contract.js'
import { openCommunitySidebar, openNativeSettings, signInCommunity } from './fixtures/community-native-browser.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { candidateApplication } from './support/candidate-application.js'
import { openTestAccounts } from './support/community-application.js'
import { platformPluginClient } from './support/platform-client.js'
import { runtimeSettings } from './support/real-dsh-kit.js'
import { communityEntryUrl } from './support/community-space.js'
import { cookieHeader, createRealDshRpc, rpcBody } from './support/real-dsh-rpc.js'
import { assertPinnedDshRevision, CONTAINER_HOME, memberSpacePath, runtimeSection } from './support/real-dsh-runtime.js'

it('renders the platform market with native DSH controls, theme and locale while retaining install feedback', async () => {
  assertPinnedDshRevision(runtimeSettings)
  const root = await mkdtemp(join(tmpdir(), 'native-market-'))
  const runtime = runtimeSection(root, 'https://example.test', runtimeSettings)
  const app = candidateApplication({ listen: { host: '127.0.0.1', port: 0 }, sessionSecret: 'native-market-fixture-secret-32-bytes', runtime })
  const store = await openTestAccounts(root)
  await store.createFirstAdmin({ username: 'admin', email: 'admin@example.test', password: 'password' })
  await store.create({ username: 'member', email: 'member@example.test', password: 'password' })
  await store.close()
  const browser = await chromium.launch({ headless: true })
  try {
    const origin = await app.start()
    await showAppCenterForFixture(origin, 'admin', 'password')
    const page = await browser.newPage({ locale: 'en', colorScheme: 'light' })
    page.setDefaultTimeout(30_000)
    if (process.env.DSH_PHALANX_E2E_CPU_THROTTLE) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
    let status: CommunityMarketPluginView['status'] = 'install'
    let job: CommunityNativePluginJob | undefined
    let restartPending = false
    let posts = 0
    let fail = false
    let empty = false
    let block = false
    let showPluginPresentation = false
    const sidebarIcon =
      'data:image/svg+xml;base64,' +
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#4d6bfe"/></svg>').toString('base64')
    let entered!: () => void
    const pendingPost = new Promise<void>(resolve => {
      entered = resolve
    })
    await page.route('**/market/api/plugins', async route => {
      if (route.request().method() === 'POST') {
        posts++
        const input = route.request().postDataJSON()
        expect(input).toMatchObject({ packageName: 'example-sidebar', action: status === 'installed' ? 'uninstall' : 'install', requestId: expect.any(String) })
        job = { requestId: input.requestId, action: input.action, status: 'running', phase: 'installing' }
        if (block) {
          await route.fulfill({ status: 202, json: { job } })
          entered()
          return
        }
        if (fail) {
          job = undefined
          await route.fulfill({ status: 409, json: { code: 'plugin-not-published', error: 'Plugin is no longer published.' } })
          return
        }
        const application = 'restart-required'
        status = status === 'installed' ? 'install' : 'installed'
        restartPending = true
        job = { ...job, status: 'succeeded', phase: 'complete', application }
        await route.fulfill({ status: 202, json: { job } })
        return
      }
      await route.fulfill({
        json: {
          pending: restartPending,
          plugins: empty
            ? []
            : [
                {
                  packageName: 'example-sidebar',
                  title: 'Useful sidebar',
                  description: 'Read files in a sidebar.',
                  version: '1.0.0',
                  status,
                  job,
                  localizedTitles: { en: 'Useful sidebar', 'zh-CN': '实用侧栏' },
                  localizedDescriptions: { en: 'Read files in a sidebar.', 'zh-CN': '在侧栏读取文件。' },
                  icon: sidebarIcon,
                },
                ...(showPluginPresentation
                  ? [
                      {
                        packageName: 'example-other',
                        title: 'Useful  sidebar',
                        localizedTitles: { en: 'Useful  sidebar', 'zh-CN': '另一款侧栏' },
                        description: '',
                        version: '1.0.0',
                        status: 'native',
                        icon: 'data:image/png;base64,YmFk',
                      },
                      { packageName: 'example-unnamed', title: 'example-unnamed', description: '', version: '1.0.0', status: 'native' },
                    ]
                  : []),
              ],
          ...(showPluginPresentation
            ? {
                unlistedUpdates: [
                  {
                    packageName: 'old-example',
                    title: 'Retired app',
                    localizedTitles: { en: 'Retired app', 'zh-CN': '退役应用' },
                    job: { requestId: 'retired-update', action: 'update', status: 'succeeded', phase: 'complete' },
                  },
                ],
                nativeServices: [{ packageName: 'native-example', title: 'Platform setup', bindings: [{ slot: 'chat', status: 'failed' }] }],
                preinstallFailures: [{ packageName: 'preinstall-example', title: 'Preinstalled app', restartRequired: false }],
              }
            : {}),
        },
      })
    })
    await page.route('**/market/api/plugins/setup', route => route.fulfill({ json: {} }))
    await page.route('**/market/api/mcp', route =>
      route.fulfill({
        json: [
          {
            name: 'p-localized',
            description: '',
            display: { defaults: { name: { en: 'Docs', 'zh-CN': '文档' }, description: { en: 'Read documents', 'zh-CN': '读取文档' } } },
            granted: false,
            enabled: false,
            required: false,
            tools: [{ name: 'read' }],
          },
          {
            name: 'p-override',
            description: 'Legacy text',
            display: { name: 'Docs', description: '' },
            granted: true,
            enabled: true,
            required: false,
            tools: [],
          },
        ],
      }),
    )
    await signInCommunity(page, origin, 'member', 'password')
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      await page.getByRole('button', { name: /^Platform account:/u }).waitFor()
      expect(await page.getByRole('button', { name: 'Service preview', exact: true }).count()).toBe(0)
    }
    const rpc = createRealDshRpc(),
      memberCookie = await cookieHeader(page.context(), origin)
    const customMarkets = '@deepseek-ai/dsh-experimental-plugin-market-bundle'
    const bundles = await rpc.remoteRpc<{ name: string; enabled: boolean }[]>(origin, memberCookie, 'pluginManager/listBundles', {})
    expect(bundles.some(row => row.name === customMarkets)).toBe(false)
    expect(bundles.some(row => row.name === '@deepseek-ai/dsh-experimental-terminal-bundle')).toBe(true)
    expect((await rpc.remoteRpcResult(origin, memberCookie, 'pluginManager/setBundleEnabled', { name: customMarkets, enabled: true })).ok).toBe(false)
    const terminal = bundles.find(row => row.name === '@deepseek-ai/dsh-experimental-terminal-bundle')!
    const unchanged = await rpc.remoteRpc<{ application: string }>(origin, memberCookie, 'pluginManager/setBundleEnabled', {
      name: terminal.name,
      enabled: terminal.enabled,
    })
    expect(unchanged.application).toBe('applied')
    const chatImportName = '@deepseek-ai/dsh-deepseek-chat-import'
    expect(bundles).toContainEqual(expect.objectContaining({ name: chatImportName, enabled: false }))
    const change = await rpc.remoteRpc<{ application: string }>(origin, memberCookie, 'pluginManager/setBundleEnabled', {
      name: chatImportName,
      enabled: true,
    })
    expect(['applied', 'restart-required']).toContain(change.application)
    const updated = await rpc.remoteRpc<{ name: string; enabled: boolean }[]>(origin, memberCookie, 'pluginManager/listBundles', {})
    expect(updated).toContainEqual(expect.objectContaining({ name: chatImportName, enabled: true }))
    if (change.application === 'restart-required') {
      const restart = await page.request.post(origin + '/recovery/restart', { headers: { origin }, data: { confirmed: true }, timeout: 300_000 })
      expect(restart.ok(), await restart.text()).toBe(true)
      await page.reload()
    }
    const activeCookie = await cookieHeader(page.context(), origin)
    expect(await rpc.remoteRpc(origin, activeCookie, 'deepseekChatImport/limits', {})).toEqual({ maxUploadBytes: 512 * 1024 * 1024 })
    const workspacePath = 'Documents/deepseek-harness/default-workspace'
    const memberHome = join(await memberSpacePath(root, 'member'), 'home')
    await mkdir(join(memberHome, workspacePath), { recursive: true, mode: 0o700 })
    const directory = CONTAINER_HOME + '/' + workspacePath
    const adopted = await rpc.remoteRpc<{ workspace: { workspaceId: string } }>(origin, activeCookie, 'workspace/create', { request: { path: directory } })
    const archive = new URL('api/deepseek-chat-import/archive', communityEntryUrl(origin, activeCookie))
    archive.searchParams.set('workspaceId', adopted.workspace.workspaceId)
    const upload = await page.request.post(archive.href, { headers: { 'content-type': 'application/octet-stream' }, data: Buffer.from('invalid zip') })
    expect(upload.ok(), await upload.text()).toBe(true)
    const outcome = (await upload.text())
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
      .at(-1)
    expect(outcome).toMatchObject({ type: 'outcome', outcome: { ok: false } })
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByText('Experimental plugins', { exact: true }).waitFor()
    await page.locator('[data-plugin-group="extensions"]').getByRole('button', { name: 'More', exact: true }).click()
    expect(await page.getByText('Custom plugin markets', { exact: true }).count()).toBe(0)
    expect(await page.getByRole('tab', { name: 'Discover', exact: true }).count()).toBe(0)
    const adminContext = await browser.newContext({ locale: 'en' })
    const managementPage = await adminContext.newPage()
    await signInCommunity(managementPage, origin, 'admin', 'password', true)
    // Open DSH opens a new tab so the management page stays where it was.
    const [adminPage] = await Promise.all([
      adminContext.waitForEvent('page'),
      managementPage.getByRole('link', { name: 'Open admin’s DSH', exact: true }).click(),
    ])
    await adminPage.waitForURL(url => url.origin === origin && /^\/app\/[^/]+\/$/u.test(url.pathname))
    await adminPage.getByRole('button', { name: /^Platform account:/u }).waitFor()
    const liveshare = '@deepseek-ai/dsh-experimental-liveshare'
    const memberSession = () =>
      rpc.remoteRpc<{ sessionId: string }>(origin, activeCookie, 'session/create', {
        request: { workspaceId: adopted.workspace.workspaceId },
      })
    const sources = [(await memberSession()).sessionId, (await memberSession()).sessionId]
    // Restore one offline source so the public addSessions path can be tested
    // without publishing a share to an external Relay.
    const ownerState = join(memberHome, '.dsh', 'liveshare')
    await mkdir(ownerState, { recursive: true, mode: 0o700 })
    await writeFile(
      join(ownerState, 'owner-shares.json'),
      JSON.stringify({
        instanceId: 'fixture-owner',
        shares: [
          {
            shareId: 'fixture-multi-source',
            sessionIds: [sources[0]],
            sessionTitle: 'Multi-source fixture',
            accessMode: 'open',
            relay: 'http://127.0.0.1:1',
            gatewayToken: 'fixture-relay-token',
            allowedSubjectIds: [],
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      { mode: 0o600 },
    )
    const enableLiveshare = async (context: typeof adminContext) => {
      const cookie = await cookieHeader(context, origin)
      const enabled = await rpc.remoteRpc<{ application: string }>(origin, cookie, 'pluginManager/setBundleEnabled', { name: liveshare, enabled: true })
      expect(['applied', 'restart-required']).toContain(enabled.application)
      if (enabled.application === 'restart-required') {
        const restart = await context.request.post(origin + '/recovery/restart', { headers: { origin }, data: { confirmed: true }, timeout: 300_000 })
        expect(restart.ok(), await restart.text()).toBe(true)
      }
      return await cookieHeader(context, origin)
    }
    const memberOwner = await enableLiveshare(page.context())
    const otherOwner = await enableLiveshare(adminContext)
    const shareRequest = { request: { shareId: 'fixture-multi-source', sessionIds: [sources[1]] } }
    expect(await rpc.remoteRpc(origin, memberOwner, 'liveshareShares/addSessions', shareRequest)).toEqual({
      shareId: 'fixture-multi-source',
      sessionIds: sources,
    })
    expect(await rpc.remoteRpcResult(origin, otherOwner, 'liveshareShares/addSessions', shareRequest)).toMatchObject({
      ok: false,
      error: { code: 'liveshareShares/share-not-found' },
    })
    expect(await rpc.remoteRpc(origin, memberOwner, 'liveshareShares/list', {})).toMatchObject({
      shares: [expect.objectContaining({ shareId: 'fixture-multi-source', sessionIds: sources })],
    })
    expect(await rpc.remoteRpc(origin, otherOwner, 'liveshareShares/list', {})).toEqual({ shares: [] })
    for (const method of ['liveshareShares/list', 'session/list']) {
      const refused = await adminContext.request.post(new URL('api/' + method, communityEntryUrl(origin, memberOwner)).href, {
        data: rpcBody(method, method === 'session/list' ? { _request: {} } : {}),
        maxRedirects: 0,
      })
      expect(refused.status()).toBe(403)
    }
    const peerSessions = await rpc.remoteRpc<{ items: { sessionId: string }[] }>(origin, otherOwner, 'session/list', { _request: {} })
    expect(peerSessions.items.map(row => row.sessionId)).not.toContain(sources[0])
    expect(peerSessions.items.map(row => row.sessionId)).not.toContain(sources[1])
    for (const reload of [false, true]) {
      if (reload) await adminPage.reload()
      // Closing the admin console can return focus to a different tab.
      await adminPage.bringToFront()
      // The blank session claims focus when its editor initializes, including after reload.
      await adminPage.locator('[data-composer-input][contenteditable="true"]:focus').waitFor()
      const accountTrigger = adminPage.getByRole('button', { name: /^Platform account:/u })
      await accountTrigger.waitFor()
      expect(await adminPage.getByRole('button', { name: 'Service preview', exact: true }).count()).toBe(0)
      await accountTrigger.press('Enter')
      const adminConsoleItem = adminPage.getByRole('menuitem', { name: 'Go to admin console', exact: true })
      const accountMenu = adminPage.getByRole('menu').filter({ has: adminConsoleItem })
      await expect.poll(() => accountMenu.getByRole('menuitem').first().textContent()).toBe('Go to admin console')
      await accountMenu.getByRole('menuitem', { name: 'Restart instance', exact: true }).waitFor()
      await accountMenu.getByRole('menuitem', { name: 'Log out', exact: true }).waitFor()
      await expect.poll(() => accountMenu.evaluate(menu => menu.contains(menu.ownerDocument.activeElement))).toBe(true)
      await adminPage.keyboard.press('Home')
      const originalUrl = adminPage.url()
      await expect.poll(() => adminConsoleItem.evaluate(element => element.matches(':focus'))).toBe(true)
      // The destination is a separate tab without a window opener.
      const [consolePage] = await Promise.all([adminContext.waitForEvent('page'), adminPage.keyboard.press('Enter')])
      await consolePage.waitForURL(origin + '/admin')
      await consolePage.locator('#admin-sidebar').waitFor()
      expect(await consolePage.evaluate(() => window.opener === null)).toBe(true)
      expect(adminPage.url()).toBe(originalUrl)
      await consolePage.close()
    }
    await adminContext.close()
    await page.getByRole('button', { name: 'Platform App Center', exact: true }).click()
    const market = page.getByRole('region', { name: 'Platform App Center', exact: true })
    await market.getByRole('tab', { name: 'Plugins', exact: true }).waitFor()
    expect(await market.getByRole('tab').allTextContents()).toEqual(['Plugins', 'Skills', 'MCP services'])
    await market.getByRole('tab', { name: 'Plugins', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => market.getByRole('tab', { name: 'Skills', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => market.getByRole('tab', { name: 'MCP services', exact: true }).getAttribute('aria-selected')).toBe('true')
    await expect.poll(() => market.getByRole('heading', { name: 'Docs', exact: true }).count()).toBe(2)
    for (const name of ['p-localized', 'p-override']) await market.getByText(name, { exact: true }).waitFor()
    expect(await market.getByText('Legacy text', { exact: true }).count()).toBe(0)
    await market.getByRole('button', { name: 'View MCP tools for p-localized', exact: true }).click()
    await page.getByRole('dialog', { name: 'Docs', exact: true }).getByText('Service identifier: p-localized', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Close MCP tools', exact: true }).click()
    await market.getByRole('tab', { name: 'MCP services', exact: true }).focus()
    await page.keyboard.press('Home')
    await expect.poll(() => market.getByRole('tab', { name: 'Plugins', exact: true }).getAttribute('aria-selected')).toBe('true')
    await market.getByRole('heading', { name: 'Useful sidebar', exact: true }).waitFor()
    const sidebar = market.getByRole('listitem').filter({ has: page.getByText('Read files in a sidebar.', { exact: true }) })
    await sidebar.waitFor()
    expect(await sidebar.getByText('example-sidebar', { exact: true }).count()).toBe(0)
    const image = sidebar.locator('.phalanx-market-icon img')
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth), { timeout: 5000 }).toBeGreaterThan(0)
    expect(await image.getAttribute('width')).toBe('36')
    expect(await market.locator('iframe').count()).toBe(0)
    const button = market.getByRole('button', { name: 'Install', exact: true })
    expect(await button.getAttribute('class')).toMatch(/outline/)
    await button.click()
    await market.getByRole('status').getByText('Changes take effect after restarting your instance.', { exact: true }).waitFor()
    expect(posts).toBe(1)
    await market.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()
    status = 'installed'
    fail = true
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('button', { name: 'Uninstall', exact: true }).click()
    await market.getByRole('alert').waitFor()
    fail = false
    await market.getByRole('button', { name: 'Uninstall', exact: true }).click()
    await market.getByRole('link', { name: 'Restart DSH instance', exact: true }).waitFor()
    block = true
    status = 'install'
    job = undefined
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('button', { name: 'Install', exact: true }).click()
    await pendingPost
    await market.getByRole('button', { name: 'Installing…', exact: true }).waitFor()
    await market.getByRole('progressbar', { name: 'Installing plugin…', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    status = 'installed'
    job = { ...job!, status: 'succeeded', phase: 'complete', application: 'applied' }
    restartPending = false
    await page.getByRole('button', { name: 'Platform App Center', exact: true }).click()
    await market.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()
    expect(await market.getByText('Uninstall on the native plugin page before selecting this platform app.', { exact: true }).count()).toBe(0)
    status = 'install'
    job = { ...job, status: 'failed', failure: { code: 'plugin-install-failed', error: 'Build scripts are blocked.', params: { reason: 'build-blocked' } } }
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('alert').filter({ hasText: 'build scripts' }).waitFor()
    block = false
    await market.getByRole('button', { name: 'Retry installation', exact: true }).click()
    await market.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()
    job = { ...job!, action: 'install', status: 'failed' }
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()
    expect(await market.getByRole('button', { name: 'Retry uninstall', exact: true }).count()).toBe(0)
    status = 'install'
    job = { ...job, action: 'uninstall', status: 'failed' }
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('button', { name: 'Install', exact: true }).waitFor()
    expect(await market.getByRole('button', { name: 'Retry installation', exact: true }).count()).toBe(0)
    status = 'installed'
    job = undefined
    restartPending = false
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await market.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()
    showPluginPresentation = true
    await market.getByRole('button', { name: 'Reload plugins', exact: true }).click()
    await expect.poll(() => market.getByRole('heading', { name: 'Useful sidebar', exact: true }).count()).toBe(2)
    await sidebar.getByText('example-sidebar', { exact: true }).waitFor()
    const other = market.getByRole('listitem').filter({ has: page.getByText('example-other', { exact: true }) })
    await other.locator('.phalanx-market-icon svg').waitFor()
    expect(await other.locator('img').count()).toBe(0)
    const unnamed = market.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'example-unnamed', exact: true }) })
    await unnamed.locator('.phalanx-market-icon svg').waitFor()
    expect(await unnamed.getByText('example-unnamed', { exact: true }).count()).toBe(1)
    for (const name of ['Retired app', 'Platform setup', 'Preinstalled app']) await market.getByRole('heading', { name, exact: true }).waitFor()
    for (const [label, action, packageName] of [
      ['Retry service setup', 'retry-settings', 'native-example'],
      ['Retry installation', 'retry-preinstall', 'preinstall-example'],
    ] as const) {
      const request = page.waitForRequest(row => new URL(row.url()).pathname === '/market/api/plugins/setup' && row.method() === 'POST')
      await market.getByRole('button', { name: label, exact: true }).click()
      expect((await request).postDataJSON()).toEqual({ packageName, action })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    const light = await market.evaluate(element => getComputedStyle(element).color)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => market.evaluate(element => getComputedStyle(element).color)).not.toBe(light)
    await openNativeSettings(page)
    await page.getByRole('button', { name: 'English', exact: true }).click()
    await page.getByRole('menuitem', { name: '中文', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: '平台应用中心', exact: true }).waitFor()
    expect(await page.getByRole('region', { name: '平台应用中心', exact: true }).getByRole('tab').allTextContents()).toEqual(['插件', '技能', 'MCP 服务'])
    const chineseMarket = page.getByRole('region', { name: '平台应用中心', exact: true })
    await chineseMarket.getByRole('tab', { name: 'MCP 服务', exact: true }).click()
    await chineseMarket.getByRole('heading', { name: '文档', exact: true }).waitFor()
    await chineseMarket.getByText('读取文档', { exact: true }).waitFor()
    await chineseMarket.getByRole('heading', { name: 'Docs', exact: true }).waitFor()
    if (process.env.DSH_PHALANX_E2E_EVIDENCE_DIR)
      await page.screenshot({ path: join(process.env.DSH_PHALANX_E2E_EVIDENCE_DIR, 'mcp-display-native-zh.png'), fullPage: true, animations: 'disabled' })
    await chineseMarket.getByRole('tab', { name: '插件', exact: true }).click()
    await chineseMarket.getByRole('heading', { name: '实用侧栏', exact: true }).waitFor()
    await chineseMarket.getByRole('heading', { name: '另一款侧栏', exact: true }).waitFor()
    await chineseMarket.getByText('在侧栏读取文件。', { exact: true }).waitFor()
    await chineseMarket.getByRole('heading', { name: '退役应用', exact: true }).waitFor()
    for (const name of ['example-sidebar', 'example-other']) expect(await chineseMarket.getByText(name, { exact: true }).count()).toBe(0)
    const evidence = process.env.DSH_PHALANX_E2E_EVIDENCE_DIR
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await page.screenshot({ path: join(evidence, 'native-market-dark.png'), fullPage: true })
    }
    await page.emulateMedia({ colorScheme: 'light' })
    if (evidence) await page.screenshot({ path: join(evidence, 'native-market-light.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await openCommunitySidebar(page)
    await page.locator('[data-sidebar-toggle]').click()
    await expect.poll(() => page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').count()).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await chineseMarket.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    if (evidence) await page.screenshot({ path: join(evidence, 'native-market-mobile.png'), fullPage: true, animations: 'disabled' })
    empty = true
    showPluginPresentation = false
    await page.getByRole('button', { name: '重新加载插件', exact: true }).click()
    await page.getByText('暂无已发布的插件', { exact: true }).waitFor()
    await openNativeSettings(page, 'zh')
    await page.getByRole('button', { name: '中文', exact: true }).click()
    await page.getByRole('menuitem', { name: 'English', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: 'Platform App Center', exact: true }).waitFor()
    // Fault only the application-center module through the delivered browser artifact.
    for (const phase of ['initialization', 'render', 'request']) {
      const context = await browser.newContext({ locale: 'en' })
      const degraded = await context.newPage()
      degraded.setDefaultTimeout(15_000)
      let injected = 0
      if (phase === 'request')
        await context.route('**/market/api/plugins', route => route.fulfill({ status: 503, json: { error: 'Fixture application center unavailable' } }))
      else
        await context.route('**/plugins/**', async route => {
          if (new URL(route.request().url()).pathname.endsWith('/events')) {
            await route.continue()
            return
          }
          const response = await route.fetch()
          const body = await response.text()
          if (!body.includes(platformPluginClient)) {
            await route.fulfill({ response })
            return
          }
          const failed = platformPluginClient.replace(
            phase === 'initialization' ? 'const marketCopy=' : 'function MarketPanel(){',
            phase === 'initialization'
              ? "throw new Error('Fixture module initialization');const marketCopy="
              : "function MarketPanel(){throw new Error('Fixture module render');",
          )
          injected++
          await route.fulfill({ response, body: body.replace(platformPluginClient, () => failed) })
        })
      try {
        await signInCommunity(degraded, origin, 'member', 'password')
        const account = degraded.getByRole('button', { name: 'Platform account: member', exact: true })
        await account.waitFor()
        await degraded.getByRole('button', { name: 'Platform App Center', exact: true }).click()
        await degraded.getByRole('alert').waitFor()
        await account.click()
        await degraded.getByRole('menuitem', { name: 'Restart instance', exact: true }).waitFor()
        await degraded.keyboard.press('Escape')
        await openNativeSettings(degraded)
        await degraded.getByRole('dialog', { name: 'Settings', exact: true }).waitFor()
        await degraded.keyboard.press('Escape')
        await account.click()
        await degraded.getByRole('menuitem', { name: 'Log out', exact: true }).click()
        await degraded.waitForURL(origin + '/login')
        if (phase !== 'request') expect(injected).toBeGreaterThan(0)
      } finally {
        await context.close()
      }
    }
    for (const tab of [
      { label: 'Plugins', signature: /function PluginsPanel\([^\n)]*\)\s*\{/u, path: '/market/api/plugins' },
      { label: 'Skills', signature: /function SkillsPanel\(\)\s*\{/u, path: '/market/api/skills' },
      { label: 'MCP services', signature: /function McpPanel\(\)\s*\{/u, path: '/market/api/mcp' },
    ]) {
      expect(platformPluginClient).toMatch(tab.signature)
      for (const phase of ['initialization', 'render', 'request']) {
        const context = await browser.newContext({ locale: 'en' })
        const isolatedPage = await context.newPage()
        isolatedPage.setDefaultTimeout(15000)
        if (process.env.DSH_PHALANX_E2E_CPU_THROTTLE) await (await context.newCDPSession(isolatedPage)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
        let injected = 0
        if (phase === 'request') await context.route('**' + tab.path, route => route.fulfill({ status: 503, json: { error: 'Fixture tab unavailable' } }))
        else
          await context.route('**/plugins/**', async route => {
            if (new URL(route.request().url()).pathname.endsWith('/events')) {
              await route.continue()
              return
            }
            const response = await route.fetch()
            const body = await response.text()
            if (!body.includes(platformPluginClient)) {
              await route.fulfill({ response })
              return
            }
            const failed = platformPluginClient.replace(tab.signature, declaration =>
              phase === 'initialization'
                ? "throw new Error('Fixture tab initialization');" + declaration
                : declaration + "throw new Error('Fixture tab render');",
            )
            injected++
            await route.fulfill({ response, body: body.replace(platformPluginClient, () => failed) })
          })
        try {
          await signInCommunity(isolatedPage, origin, 'member', 'password')
          await isolatedPage.getByRole('button', { name: 'Platform App Center', exact: true }).click()
          const center = isolatedPage.getByRole('region', { name: 'Platform App Center', exact: true })
          await center.getByRole('tab', { name: tab.label, exact: true }).click()
          await center.getByRole('alert').waitFor()
          for (const other of ['Plugins', 'Skills', 'MCP services'].filter(label => label !== tab.label)) {
            await center.getByRole('tab', { name: other, exact: true }).click()
            if (other === 'MCP services') {
              for (const group of ['Granted MCP services', 'Available MCP services'])
                await center.getByRole('region', { name: group, exact: true }).getByText('No MCP services yet', { exact: true }).waitFor()
            } else
              await center
                .getByText(other === 'Plugins' ? 'No published plugins' : 'No published skills', {
                  exact: true,
                })
                .waitFor()
            expect(await center.getByRole('alert').count()).toBe(0)
          }
          await isolatedPage.getByRole('button', { name: 'Platform account: member', exact: true }).click()
          await isolatedPage.getByRole('menuitem', { name: 'Restart instance', exact: true }).waitFor()
          await isolatedPage.keyboard.press('Escape')
          await openNativeSettings(isolatedPage)
          await isolatedPage.getByRole('dialog', { name: 'Settings', exact: true }).waitFor()
          if (phase !== 'request') expect(injected).toBeGreaterThan(0)
        } finally {
          await context.close()
        }
      }
    }
  } finally {
    await browser.close()
    await app.stop()
    await new CommunityRuntimeDriver(runtime).rebuild()
    await removeCommunityFixture(root)
  }
}, 300000)
