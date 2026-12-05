// Validation: T1; real credentials: none; controlled browser/process fixtures. CI selects its explicit public-entry subset.
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { readBootstrapCredential } from '../src/adapters/bootstrap-credential.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'
import { createCommunityApplication, openTestDatabase } from './support/community-application.js'
import { selectBuiltinDatabase } from './support/community-bootstrap-browser.js'

it('previews MCP JSON, protects credentials and confirms each service without overwriting existing names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-import-'))
  const app = createCommunityApplication({
    listen: { host: '127.0.0.1', port: 0 },
    sessionSecret: 'mcp-import-fixture-session-secret',
    runtime: {
      command: '/unavailable',
      args: [],
      dataRoot: root,
      defaultModel: { provider: 'deepseek-official', model: 'fixture', upstream: { baseUrl: 'https://example.test' } },
    },
  })
  const received: string[] = []
  let toolDescription = 'Import fixture'
  const upstream = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(204)
      res.end()
      return
    }
    received.push(String(req.headers['x-api-key']))
    let data = ''
    for await (const chunk of req) data += chunk
    const message = JSON.parse(data)
    if (message.id === undefined) {
      res.writeHead(202)
      res.end()
      return
    }
    const result =
      message.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
        : { tools: [{ name: 'read', description: toolDescription, inputSchema: { type: 'object' } }] }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const mcpUrl = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/mcp`
  const browser = await chromium.launch({ headless: true })
  try {
    const origin = await app.start(),
      page = await browser.newPage({ locale: 'en', viewport: { width: 1440, height: 1000 } })
    if (process.env.DSH_PHALANX_E2E_CPU_THROTTLE) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
    page.setDefaultTimeout(15000)
    await page.goto(`${origin}/bootstrap#credential=${readBootstrapCredential(root)!.credential}`)
    await selectBuiltinDatabase(page)
    await page.getByLabel('Username', { exact: true }).fill('admin')
    await page.getByLabel('Password', { exact: true }).fill('password')
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.getByRole('button', { name: /^(Skip for now and finish installation|暂时跳过，完成安装)$/u }).click()
    await page.waitForURL(origin + '/admin')
    await page.getByRole('link', { name: 'MCP library', exact: true }).click()
    const services = async () => (await page.request.get(origin + '/admin/api/mcp')).json()
    const importJson = async (text: string) => {
      await page.getByRole('button', { name: 'Import MCP JSON', exact: true }).click()
      await page.getByLabel('mcpServers JSON', { exact: true }).fill(text)
      await page.getByRole('button', { name: 'Review imported services', exact: true }).click()
    }
    await importJson('{bad')
    await page.getByText('Invalid MCP JSON.', { exact: true }).waitFor()
    await page.getByLabel('mcpServers JSON', { exact: true }).fill('{"mcpServers":{"x":{"url":"https://example.test","unknown":"fictional-secret"}}}')
    await page.getByRole('button', { name: 'Review imported services', exact: true }).click()
    await page.getByText('Unknown MCP field: mcpServers.x.unknown', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await importJson(
      JSON.stringify({
        mcpServers: {
          docs: { url: mcpUrl, headers: { Authorization: 'Bearer fictional-first', 'X-Api-Key': 'fictional-second' } },
          bocha: { command: 'uv', args: ['run', 'bocha-search-mcp'], env: { BOCHA_API_KEY: 'fictional-bocha' } },
          playwright: { command: 'node', args: ['cli.js'] },
        },
      }),
    )
    expect(await services()).toEqual([])
    await page.getByText('Review service 1 of 3', { exact: true }).waitFor()
    await page.getByLabel('Display name', { exact: true }).fill('导入文档')
    await page.getByLabel('Function description', { exact: true }).fill('逐项确认说明')
    await page.getByRole('tab', { name: 'Access settings', exact: true }).click()
    expect(await page.getByLabel('Platform credential', { exact: true }).inputValue()).toBe('fictional-first')
    expect(await page.getByLabel('Platform credential imported1', { exact: true }).inputValue()).toBe('fictional-second')
    expect(await page.getByLabel('Header value', { exact: true }).first().inputValue()).toBe('Bearer {credential}')
    const key = await (
      await page.request.post(origin + '/admin/api/credentials', {
        headers: { origin },
        data: { name: 'Imported fixture', secret: 'imported-platform-key' },
      })
    ).json()
    await page
      .getByRole('button', { name: /Credential source/u })
      .nth(1)
      .click()
    await page.getByRole('option', { name: 'Use platform credential', exact: true }).click()
    await page
      .getByRole('button', { name: /Platform credential/u })
      .and(page.locator('[aria-haspopup="listbox"]'))
      .last()
      .click()
    await page.getByRole('option').filter({ hasText: key.name }).click()
    await page.getByRole('tab', { name: 'MCP tools', exact: true }).click()
    await page.getByRole('button', { name: 'Test connection', exact: true }).click()
    await page.getByText('MCP connection passed.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByText('Review service 2 of 3', { exact: true }).waitFor()
    expect((await services()).map((row: { name: string }) => row.name)).toEqual(['p-docs'])
    expect((await services())[0]).toMatchObject({ display: { name: '导入文档', description: '逐项确认说明' } })
    expect(JSON.stringify(await services())).not.toContain('fictional-')
    expect((await services())[0].credentials.imported1.credentialId).toBe(key.id)
    expect(received).toContain('imported-platform-key')
    const db = await openTestDatabase(root)
    try {
      const fields = async () =>
        (await db.query<{ field: string }>("SELECT field FROM dsh_phalanx.mcp_secrets WHERE service='p-docs' ORDER BY field")).map(row => row.field)
      const before = await fields()
      expect(before).toContain('credential')
      expect(before).not.toContain('credentials/imported1')
      const rotated = await page.request.post(origin + '/admin/api/credentials/' + key.id, {
        headers: { origin },
        data: { action: 'rotate', revision: key.revision, secret: 'rotated-import-key' },
      })
      expect(rotated.ok()).toBe(true)
      expect(await fields()).toEqual([...before, 'rotationMasks/0'].sort())
      const stored =
        JSON.stringify(await db.query("SELECT configuration,protected_fields FROM dsh_phalanx.mcp_services WHERE name='p-docs'")) +
        JSON.stringify(await db.query("SELECT value FROM dsh_phalanx.mcp_secrets WHERE service='p-docs'"))
      for (const secret of ['imported-platform-key', 'rotated-import-key']) expect(stored).not.toContain(secret)
    } finally {
      await db.close()
    }
    toolDescription = 'imported-platform-key then rotated-import-key'
    expect((await page.request.post(origin + '/admin/api/mcp/test', { headers: { origin }, data: { name: 'p-docs' } })).ok()).toBe(true)
    expect(received.at(-1)).toBe('rotated-import-key')
    expect((await services())[0].tools[0].description).toBe('[redacted] then [redacted]')
    expect(await page.getByLabel('MCP command', { exact: true }).inputValue()).toBe('uv')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Review service 3 of 3', { exact: true }).waitFor()
    await page.getByRole('button', { name: /Run location/ }).click()
    expect(await page.getByRole('option', { name: 'Independent member run (unavailable)', exact: true }).getAttribute('aria-disabled')).toBe('true')
    await page.getByRole('option', { name: 'Member container run', exact: true }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    const saved = await services()
    expect(saved.find((row: { name: string }) => row.name === 'p-bocha')).toMatchObject({ run: { location: 'shared' }, credentialConfigured: true })
    expect(saved.find((row: { name: string }) => row.name === 'p-playwright')).toMatchObject({ run: { location: 'member' } })
    await importJson('{"mcpServers":{"docs":{"url":"https://changed.example.test/mcp"}}}')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('alert').waitFor()
    expect((await services()).find((row: { name: string }) => row.name === 'p-docs').url).toBe(mcpUrl)
    await page.getByLabel('MCP service name', { exact: true }).fill('p-docs-copy')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await importJson(JSON.stringify({ mcpServers: { tested: { url: mcpUrl } } }))
    await page.getByRole('tab', { name: 'MCP tools', exact: true }).click()
    await page.getByRole('button', { name: 'Test connection', exact: true }).click()
    await page.getByText('MCP connection passed.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page
      .locator('.mcp-service-card')
      .filter({ has: page.getByText('p-tested', { exact: true }) })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    await page.getByRole('tab', { name: 'MCP tools', exact: true }).click()
    await expect.poll(() => page.getByRole('checkbox', { name: 'read', exact: true }).isEnabled()).toBe(true)
    await page.getByRole('tab', { name: 'Basic information', exact: true }).click()
    expect(await page.getByRole('button', { name: 'Publish MCP service', exact: true }).isEnabled()).toBe(true)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    const evidence = process.env.DSH_PHALANX_E2E_EVIDENCE_DIR
    if (evidence) await page.screenshot({ path: join(evidence, 'mcp-import-complete.png'), fullPage: true })
    expect(await services()).toHaveLength(5)
    const access = { headers: { origin } }
    const replacement = await (
      await page.request.post(origin + '/admin/api/credentials', { ...access, data: { name: 'Repair MCP', secret: 'repair-platform-key' } })
    ).json()
    const openDocsAccess = async () => {
      await page.reload()
      await page
        .locator('.mcp-service-card')
        .filter({ has: page.getByText('p-docs', { exact: true }) })
        .getByRole('button', { name: 'Edit', exact: true })
        .click()
      await page.getByRole('tab', { name: 'Access settings', exact: true }).click()
    }
    const saveEditor = async () => {
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    }
    await openDocsAccess()
    await page
      .getByRole('button', { name: /Credential source/u })
      .nth(1)
      .click()
    await page.getByRole('option', { name: 'No credential', exact: true }).click()
    await page.getByRole('button', { name: 'Keep saved credential', exact: true }).click()
    await saveEditor()
    expect((await (await page.request.get(origin + '/admin/api/credentials/' + key.id)).json()).referenceCount).toBe(1)
    const repairDb = await openTestDatabase(root)
    try {
      await repairDb.query('UPDATE dsh_phalanx.platform_credentials SET secret=(SELECT secret FROM dsh_phalanx.platform_credentials WHERE id=$2) WHERE id=$1', [
        key.id,
        replacement.id,
      ])
      expect((await page.request.get(origin + '/admin/api/mcp')).status()).toBe(200)
      const test = (name: string) => page.request.post(origin + '/admin/api/mcp/test', { ...access, data: { name } })
      expect((await test('p-docs')).ok()).toBe(false)
      expect((await test('p-tested')).ok()).toBe(true)
      const change = (service: object) =>
        page.request.post(origin + '/admin/api/mcp', {
          ...access,
          data: { action: 'save', service: { name: 'p-docs', url: mcpUrl, description: '', ...service } },
        })
      expect((await change({ removeCredentials: ['imported1'] })).ok()).toBe(true)
      expect((await services())[0]?.name).toBeTruthy()
      const repaired = (await services()).find((row: { name: string }) => row.name === 'p-docs')
      expect(repaired.credentialNames).toContain('imported1')
      await openDocsAccess()
      await page
        .getByRole('button', { name: /Credential source/u })
        .nth(1)
        .click()
      await page.getByRole('option', { name: 'Use platform credential', exact: true }).click()
      await page
        .getByRole('button', { name: /Platform credential/u })
        .and(page.locator('[aria-haspopup="listbox"]'))
        .last()
        .click()
      await page.getByRole('option').filter({ hasText: replacement.name }).click()
      await saveEditor()
      expect((await test('p-docs')).ok()).toBe(true)
      expect(received.at(-1)).toBe('repair-platform-key')
      const shortKey = await (await page.request.post(origin + '/admin/api/credentials', { ...access, data: { name: 'Short fixture', secret: 'q9Zx' } })).json()
      expect((await change({ credentialId: shortKey.id, url: mcpUrl + '?sample=q9Zx', headers: [{ name: 'X-Fixed', value: 'literal-q9Zx' }] })).ok()).toBe(true)
      const shortView = async () => (await services()).find((row: { name: string }) => row.name === 'p-docs')
      expect(JSON.stringify(await shortView())).not.toContain('q9Zx')
      for (const switchSlot of [{ credentialId: replacement.id }, { clearCredential: true }]) {
        expect((await change({ ...switchSlot, url: '', headers: [{ name: 'X-Fixed', value: '' }] })).ok()).toBe(true)
        expect(JSON.stringify(await shortView())).not.toContain('q9Zx')
        expect((await change({ credentialId: shortKey.id, url: '', headers: [{ name: 'X-Fixed', value: '' }] })).ok()).toBe(true)
      }

      expect(
        (
          await page.request.post(origin + '/admin/api/credentials/' + shortKey.id, {
            ...access,
            data: { action: 'rotate', revision: shortKey.revision, secret: 'other-value' },
          })
        ).ok(),
      ).toBe(true)
      expect(JSON.stringify(await shortView())).not.toContain('q9Zx')
    } finally {
      await repairDb.close()
    }
    const rejected = await page.request.post(origin + '/admin/api/mcp', {
      data: {
        action: 'save',
        service: { name: 'p-bocha', description: '', url: '', run: { location: 'member', command: 'node', args: [], env: [], prepareCommand: '' } },
      },
    })
    expect(rejected.status()).toBe(400)
  } finally {
    await browser.close()
    await app.stop()
    upstream.closeAllConnections()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
    await removeCommunityFixture(root)
  }
})
