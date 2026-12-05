import { expect, it } from 'vitest'
import { platformError, platformErrorMessages, platformMessages, platformText } from '../src/domain/platform-copy.js'
import { communityLoginPage } from '../src/inbound/community-account-pages.js'
it('localizes known codes, preserves server English for unknown codes and renders template parameters literally', () => {
  expect(platformError('zh-CN', { code: 'email-in-use', error: 'Email is already in use' })).toBe('此邮箱已被使用。')
  expect(platformError('en', { code: 'email-in-use', error: 'Email is already in use' })).toBe('Email is already in use')
  expect(platformError('zh-CN', { code: 'future-code', error: 'New server diagnostic' })).toBe('New server diagnostic')
  expect(platformError('zh-CN', { code: 'constructor', error: 'Unknown' })).toBe('Unknown')
  expect(platformError('zh-CN', { code: 'model-input-invalid', error: 'Declare an input type' })).toBe('模型输入必须是文本或文本加图片。')
  expect(
    platformText('zh-CN', 'Restart failed. {error} You can retry or ask an administrator to reset your DSH environment.', { error: '$& <raw>' }),
  ).toContain('$& <raw>')
})
it('emits localized first paint and escapes user-visible error text independently of admin assets', () => {
  const html = communityLoginPage('<img onerror=attack()>', 'zh-CN', 'zh-CN')
  expect(html).toContain('<html lang="zh-CN">')
  expect(html).toContain('<h1>登录 dsh-phalanx</h1>')
  expect(html).toContain('data-language-choice="zh-CN" aria-checked="true"')
  expect(html).toContain('&lt;img onerror=attack()&gt;')
  expect(html).not.toContain('/admin/assets/')
})

it('keeps both complete dictionaries and every interpolation parameter in sync', () => {
  const placeholders = (value: string) => [...value.matchAll(/\{([a-zA-Z]+)\}/gu)].map(match => match[1]).sort()
  for (const dictionary of [platformMessages, platformErrorMessages]) {
    expect(Object.keys(dictionary['zh-CN']).sort()).toEqual(Object.keys(dictionary.en).sort())
    for (const [key, value] of Object.entries(dictionary.en)) {
      const translated = (dictionary['zh-CN'] as Record<string, string>)[key]!
      expect(value.length, key).toBeGreaterThan(0)
      expect(translated.length, key).toBeGreaterThan(0)
      expect(placeholders(translated), key).toEqual(placeholders(value))
    }
  }
  expect(platformError('zh-CN', { code: 'runtime-profile-unavailable', error: 'Diagnostic' })).toContain('无法准备 DSH 私有配置')
  expect(platformError('zh-CN', { code: 'environment-recovery-failed', error: 'Failed', params: { phase: 'backup' } })).toContain('阶段：备份')
})

it('explains native build-script refusals in the selected language', () => {
  const failure = { code: 'plugin-install-failed', error: 'Native operation failed.', params: { reason: 'build-blocked' } }
  expect(platformError('en', failure)).toContain('build scripts')
  expect(platformError('zh-CN', failure)).toContain('构建脚本')
})

it('shows the credential format requirement and its reference in both languages', () => {
  const locations = 'platform-search / platform / apiKey'
  const params = { requirements: 'Use visible ASCII.', requirementsZh: '请使用可见 ASCII 字符。', locations }
  const failure = { code: 'platform-credential-format', error: '', params }
  expect(platformError('en', failure)).toBe(`Use visible ASCII. ${locations}`)
  expect(platformError('zh-CN', failure)).toBe(`请使用可见 ASCII 字符。 引用位置：${locations}`)
})
