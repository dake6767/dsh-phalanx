// Validation: T3; real credentials: none; pinned DSH checkout, PostgreSQL and browser.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { manualSignal } from './support/manual-signal.js'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { createCommunityApplication, openTestAccounts } from './support/community-application.js'
import { newValidationContext } from './fixtures/browser-evidence.js'
import { openCommunityAccountMenu, openCommunitySidebar, selectCommunityWorkspace, signInCommunity } from './fixtures/community-native-browser.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { runtimeSettings } from './support/real-dsh-kit.js'
import { assertPinnedDshRevision, defaultWorkspacePath, runtimeSection } from './support/real-dsh-runtime.js'

it('opens composed sign-in, administration and account links through the real platform and DSH menus', async () => {
  assertPinnedDshRevision(runtimeSettings)
  const root = await mkdtemp(join(tmpdir(), 'community-interface-slots-'))
  const pendingMenu = manualSignal(),
    releaseMenu = manualSignal()
  let profileUpdated = false
  const externalEntrance = 'https://identity.example.invalid/entrance'
  const app = createCommunityApplication(
    {
      listen: { host: '127.0.0.1', port: 0 },
      sessionSecret: 'interface-browser-fixture-at-least-32-bytes',
      runtime: runtimeSection(root, 'http://127.0.0.1:1', runtimeSettings),
    },
    {
      compose(ctx) {
        ctx.registerInterface({
          login: [
            { key: 'alternate', label: { en: 'Another entrance', 'zh-CN': '其他入口' }, href: '/extensions/public/entrance' },
            { key: 'external', label: { en: 'External sign-in', 'zh-CN': '外部登录' }, href: externalEntrance },
          ],
          administration: [
            {
              key: 'notes',
              label: { en: 'Service notes', 'zh-CN': '服务笔记' },
              icon: 'package',
              path: '/admin/extensions/notes',
              view: '/extensions/admin/notes',
            },
          ],
          accountMenu: account => [
            {
              key: 'profile',
              label: 'My details',
              detail: profileUpdated ? 'Updated profile' : account.username,
              href: '/extensions/member/details',
              tone: profileUpdated ? 'danger' : 'warning',
            },
          ],
        })
        ctx.registerRoute({
          access: 'public',
          method: 'GET',
          path: '/extensions/public/entrance',
          handle(_req, res) {
            res.end('Welcome page')
          },
        })
        ctx.registerRoute({
          access: 'admin',
          method: 'GET',
          path: '/extensions/admin/notes',
          handle(_req, res, { account }) {
            res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Notes for ' + account.username + '</h1>')
          },
        })
        ctx.registerRoute({
          access: 'member',
          method: 'GET',
          path: '/extensions/member/details',
          handle(_req, res, { account }) {
            res.end('Account ' + account.username)
          },
        })
      },
    },
  )
  const accounts = await openTestAccounts(root)
  try {
    await accounts.createFirstAdmin({ username: 'owner', email: '', password: 'fixture' })
    await accounts.create({ username: 'member', email: '', password: 'fixture' })
  } finally {
    await accounts.close()
  }
  const browser = await chromium.launch({ headless: true })
  try {
    const origin = await app.start()
    const admin = await newValidationContext(browser, { locale: 'en' }),
      page = await admin.newPage()
    await page.goto(origin + '/login')
    await page.getByLabel('Password', { exact: true }).waitFor()
    await page.route(externalEntrance, route => route.fulfill({ contentType: 'text/html', body: '<h1>External entrance</h1>' }))
    await page.getByRole('link', { name: 'External sign-in' }).click()
    await page.getByRole('heading', { name: 'External entrance' }).waitFor()
    expect(page.url()).toBe(externalEntrance)
    await page.goBack()
    await page.getByRole('link', { name: 'Another entrance' }).click()
    await page.getByText('Welcome page', { exact: true }).waitFor()
    await signInCommunity(page, origin, 'owner', 'fixture', true)
    await page.getByRole('link', { name: 'Service notes' }).click()
    await page.waitForURL(origin + '/admin/extensions/notes')
    await expect.poll(() => page.title()).toBe('Service notes · dsh-phalanx')
    await page.frameLocator('iframe').getByRole('heading', { name: 'Notes for owner' }).waitFor()
    await page.reload()
    await page.frameLocator('iframe').getByRole('heading', { name: 'Notes for owner' }).waitFor()
    await page.getByRole('button', { name: /Platform language/ }).click()
    await page.getByRole('menuitemradio', { name: '简体中文', exact: true }).click()
    await expect.poll(() => page.title()).toBe('服务笔记 · dsh-phalanx')
    await page.getByRole('link', { name: '服务笔记' }).waitFor()
    const owner = await newValidationContext(browser, { locale: 'en' }),
      native = await owner.newPage()
    await signInCommunity(native, origin, 'owner', 'fixture', true)
    const me = await owner.request.get(origin + '/admin/api/accounts')
    const ownerId = (await me.json()).items.find((row: { username: string }) => row.username === 'owner').spaceId
    await owner.route(
      '**/account/identity?menu=items',
      async route => {
        const response = await route.fetch()
        const identity = await response.json()
        pendingMenu.resolve()
        await releaseMenu.promise
        await route.fulfill({ response, json: { ...identity, menuItems: [{ ...identity.menuItems[0], label: 'Earlier profile' }] } })
      },
      { times: 1 },
    )
    await owner.route('**/account/identity', route => route.fulfill({ status: 503 }))
    await native.goto(origin + '/app/' + ownerId + '/')
    await selectCommunityWorkspace(owner, native, origin, await defaultWorkspacePath(root, 'owner'))
    await openCommunitySidebar(native)
    const unnamedAccount = native.getByRole('button', { name: 'Platform account', exact: true })
    await unnamedAccount.click()
    await native.getByRole('menuitem', { name: 'Switch accounts', exact: true }).waitFor()
    await native.keyboard.press('Escape')
    await owner.unroute('**/account/identity')
    const staleRequest = native.waitForRequest(request => request.url().endsWith('/account/identity?menu=items'))
    await native.getByRole('button', { name: /^Platform account/u }).click()
    await native.getByRole('menuitem', { name: 'Go to admin console' }).waitFor({ timeout: 5000 })
    await pendingMenu.promise
    const adminAction = native.getByRole('menuitem', { name: 'Go to admin console' })
    expect(await native.getByRole('menuitem').first().textContent()).toBe('Go to admin console')
    const firstRequest = await staleRequest
    const cancelled = native.waitForEvent('requestfailed', request => request === firstRequest)
    const adminTab = owner.waitForEvent('page')
    await adminAction.click()
    await (await adminTab).waitForURL(origin + '/admin')
    await openCommunityAccountMenu(native)
    await native.getByRole('menuitem', { name: /My details/ }).waitFor()
    releaseMenu.resolve()
    await cancelled
    expect(await native.getByRole('menuitem', { name: /Earlier profile/ }).count()).toBe(0)
    expect(await native.getByRole('menuitem').first().textContent()).toBe('Go to admin console')
    const member = await newValidationContext(browser, { locale: 'en' }),
      space = await member.newPage()
    await signInCommunity(space, origin, 'member', 'fixture')
    await selectCommunityWorkspace(member, space, origin, await defaultWorkspacePath(root, 'member'))
    await openCommunityAccountMenu(space)
    const item = space.getByRole('menuitem', { name: /My details/ })
    expect(await item.textContent()).toContain('member')
    const opened = member.waitForEvent('page')
    await item.click()
    const details = await opened
    await details.getByText('Account member', { exact: true }).waitFor()
    profileUpdated = true
    await openCommunityAccountMenu(space)
    await item.getByText('Updated profile', { exact: true }).waitFor({ timeout: 5000 })
    expect(await item.locator('[data-tone]').getAttribute('data-tone')).toBe('danger')
    await space.keyboard.press('Escape')
    await member.route('**/account/identity?menu=items', async route => {
      const response = await route.fetch()
      const identity = await response.json()
      await route.fulfill({
        response,
        json: { ...identity, menuItems: [null, { key: 'broken', label: 'Unavailable item', href: '//example.invalid' }, ...identity.menuItems] },
      })
    })
    await openCommunityAccountMenu(space)
    await space.getByRole('menuitem', { name: 'Switch accounts', exact: true }).waitFor()
    await space.getByRole('menuitem', { name: /My details/ }).waitFor()
    expect(await space.getByRole('menuitem', { name: 'Unavailable item' }).count()).toBe(0)
    await space.keyboard.press('Escape')
    await member.route('**/account/identity?menu=items', route => route.fulfill({ status: 503 }), { times: 1 })
    const failed = space.waitForResponse(response => response.url().endsWith('/account/identity?menu=items') && response.status() === 503)
    await openCommunityAccountMenu(space)
    await failed
    expect(await item.count()).toBe(0)
    await space.getByRole('menuitem', { name: 'Switch accounts', exact: true }).waitFor()
    await space.keyboard.press('Escape')
    await openCommunityAccountMenu(space)
    await item.getByText('Updated profile', { exact: true }).waitFor()
  } finally {
    releaseMenu.resolve()
    await browser.close()
    try {
      await app.stop()
    } finally {
      await removeCommunityFixture(root)
    }
  }
}, 150_000)
