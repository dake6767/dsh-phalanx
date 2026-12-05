import type { PlatformCredentialReference } from './admin-contract.js'
import { validImageCredential } from './plugin-upstream.js'
import { BusinessRuleError } from './business-error.js'

export const invalidCredential = () =>
  new BusinessRuleError('invalid', 'Check the credential name, notes and single-line value.', 'platform-credential-invalid')
export const missingCredential = () => new BusinessRuleError('missing', 'Platform credential not found.', 'not-found')
export const searchCredentialReference = { ownerKind: 'platform-search', ownerKey: 'platform', slotKey: 'apiKey' } as const
export const validSearchCredential = (value: string) => value.length > 0 && value.length <= 2048 && !/[^\x21-\x7e]/u.test(value)

export const sharedModelReference = (id: string) => ({ ownerKind: 'shared-model', ownerKey: id, slotKey: 'apiKey' })
export const validSharedModelKey = (value: string) => value.trim().length > 0 && !/[^\x20-\x7e]/u.test(value)

type CredentialRule = {
  readonly ownerKind: string
  readonly accepts: (value: string, reference: PlatformCredentialReference) => boolean
  readonly requirement: { readonly en: string; readonly 'zh-CN': string }
}

const searchRule: CredentialRule = {
  ownerKind: searchCredentialReference.ownerKind,
  accepts: validSearchCredential,
  requirement: {
    en: 'Web search requires 1–2048 visible ASCII characters without whitespace.',
    'zh-CN': '平台联网搜索要求 1–2048 个可见 ASCII 字符，不能包含空白。',
  },
}

/** One rule set serves both binding and rotation under the credential row lock. */
export class PlatformCredentialRules {
  private readonly rules: readonly CredentialRule[]
  constructor(additional: readonly CredentialRule[] = []) {
    this.rules = [
      searchRule,
      {
        ownerKind: 'mcp-service',
        accepts: value => !/[^\x20-\x7e]/u.test(value),
        requirement: { en: 'MCP services require printable ASCII credentials.', 'zh-CN': 'MCP 服务要求凭据使用可打印 ASCII 字符。' },
      },
      {
        ownerKind: 'shared-model',
        accepts: validSharedModelKey,
        requirement: { en: 'Model providers require a nonblank printable ASCII key.', 'zh-CN': '模型供应商要求非空的可打印 ASCII 密钥。' },
      },
      {
        ownerKind: 'skill-execution',
        accepts: (value, ref) => !ref.slotKey.startsWith('service/') || Boolean(value.trim()),
        requirement: { en: 'Skill service backends require a nonblank credential.', 'zh-CN': '技能服务后端要求凭据包含非空白字符。' },
      },
      {
        ownerKind: 'plugin-upstream',
        accepts: (value, ref) => (ref.slotKey.startsWith('image/') ? validImageCredential(value) : !/[^\x20-\x7e]/u.test(value)),
        requirement: {
          en: 'Plugin upstreams require printable ASCII. Image keys must have no whitespace.',
          'zh-CN': '插件上游要求可打印 ASCII，生图密钥不能包含空白。',
        },
      },
      {
        ownerKind: 'plugin-service',
        accepts: (value, ref) => !ref.slotKey.startsWith('key/') || validImageCredential(value),
        requirement: { en: 'Native plugin service keys require visible ASCII without whitespace.', 'zh-CN': '原生插件服务密钥要求无空白的可见 ASCII。' },
      },
      {
        ownerKind: 'plugin-service',
        accepts: (value, ref) => ref.slotKey.startsWith('key/') || Boolean(value.trim()),
        requirement: { en: 'Native plugin service fields require a nonblank credential.', 'zh-CN': '原生插件服务字段要求凭据包含非空白字符。' },
      },
      ...additional,
    ]
  }

  check(value: string, references: readonly PlatformCredentialReference[]) {
    const requirements = new Set<CredentialRule>()
    const conflicts = references.filter(ref => {
      const rejected = this.rules.filter(rule => rule.ownerKind === ref.ownerKind && !rule.accepts(value, ref))
      for (const rule of rejected) requirements.add(rule)
      return rejected.length > 0
    })
    if (!conflicts.length) return
    const locations = referenceLocations(conflicts)
    const english = Array.from(requirements, rule => rule.requirement.en).join(' ')
    const chinese = Array.from(requirements, rule => rule.requirement['zh-CN']).join(' ')
    throw new BusinessRuleError('invalid', english + ' ' + locations, 'platform-credential-format', {
      locations,
      requirements: english,
      requirementsZh: chinese,
    })
  }
}

export const platformCredentialRules = new PlatformCredentialRules()

export function credentialReferenceError(references: readonly PlatformCredentialReference[]) {
  const locations = referenceLocations(references)
  return new BusinessRuleError('conflict', 'Remove the credential references first: ' + locations, 'platform-credential-referenced', { locations })
}

function referenceLocations(references: readonly PlatformCredentialReference[]) {
  return references.map(ref => [ref.ownerKind, ref.ownerName ?? ref.ownerKey, ref.slotKey].join(' / ')).join(', ')
}

export function credentialMetadata(name: unknown, notes: unknown) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    [...name.trim()].length > 80 ||
    typeof notes !== 'string' ||
    [...notes].length > 500 ||
    /[\p{Cc}\p{Cs}]/u.test(name.trim()) ||
    notes.includes('\0') ||
    /\p{Cs}/u.test(notes)
  )
    throw invalidCredential()
  return { name: name.trim(), notes }
}

export function credentialValue(secret: unknown): string {
  if (typeof secret !== 'string' || !secret || /[\p{Cs}\p{Cc}\p{Zl}\p{Zp}]/u.test(secret) || new TextEncoder().encode(secret).length > 8192)
    throw invalidCredential()
  return secret
}
