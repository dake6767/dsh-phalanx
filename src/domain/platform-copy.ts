import { en as publicationEn, zhCN as publicationZh } from './publication-messages.js'
import { en as initialModelEn, zhCN as initialModelZh } from './initial-model-messages.js'
import { en as nativeEn, zhCN as nativeZh } from './native-feature-messages.js'
import { en as statusEn, zhCN as statusZh } from './system-status-messages.js'
import { en as databaseEn, zhCN as databaseZh } from './database-onboarding-messages.js'
import { en as recoveryEn, zhCN as recoveryZh } from './environment-reset-messages.js'
import { en as resourceEn, zhCN as resourceZh } from './instance-resource-messages.js'
import { en as usageEn, zhCN as usageZh } from './usage-messages.js'
import { en as expertEn, zhCN as expertZh } from './expert-messages.js'
import { en as downloadEn, zhCN as downloadZh } from './download-source-messages.js'
import { en as dependencyEn, zhCN as dependencyZh } from './runtime-dependency-messages.js'
import { en as suiteEn, zhCN as suiteZh } from './suite-messages.js'
import { en as mcpEn, zhCN as mcpZh } from './mcp-messages.js'
import { en as importEn, zhCN as importZh } from './skill-import-messages.js'
import { en as packEn, zhCN as packZh } from './skill-pack-messages.js'
import { en as skillEn, zhCN as skillZh, zhSkillReasons } from './skill-messages.js'
import { en as pluginEn, zhCN as pluginZh, pluginFailureReasons } from './plugin-messages.js'
import { en as pluginSourceEn, zhCN as pluginSourceZh } from './plugin-source-messages.js'
import { en as groupEn, zhCN as groupZh } from './group-messages.js'
import { en as updateEn, zhCN as updateZh } from './model-update-messages.js'
import { en as accountEn, zhCN as accountZh } from './account-messages.js'
import { en as platformEn, zhCN as platformZh } from './platform-messages.js'
import { enErrorMessages, zhErrorMessages } from './platform-error-messages.js'
import type { PlatformLocale } from './platform-language.js'
import type { CommunityErrorParams } from './admin-contract.js'
const en = {
  ...publicationEn,
  ...initialModelEn,
  ...nativeEn,
  ...statusEn,
  ...databaseEn,
  ...recoveryEn,
  ...resourceEn,
  ...usageEn,
  ...expertEn,
  ...downloadEn,
  ...dependencyEn,
  ...suiteEn,
  ...mcpEn,
  ...platformEn,
  ...accountEn,
  ...updateEn,
  ...groupEn,
  ...pluginEn,
  ...pluginSourceEn,
  ...skillEn,
  ...packEn,
  ...importEn,
}
const zhCN = {
  ...publicationZh,
  ...initialModelZh,
  ...nativeZh,
  ...statusZh,
  ...databaseZh,
  ...recoveryZh,
  ...resourceZh,
  ...usageZh,
  ...expertZh,
  ...downloadZh,
  ...dependencyZh,
  ...suiteZh,
  ...mcpZh,
  ...platformZh,
  ...accountZh,
  ...updateZh,
  ...groupZh,
  ...pluginZh,
  ...pluginSourceZh,
  ...skillZh,
  ...packZh,
  ...importZh,
}
export { pluginFailureReasons }
export const platformMessages = { en, 'zh-CN': zhCN }
export const platformErrorMessages = { en: enErrorMessages, 'zh-CN': zhErrorMessages }
export type PlatformMessageKey = keyof typeof en
export interface PlatformMessage {
  readonly key: PlatformMessageKey
  readonly params?: CommunityErrorParams
}
export function interpolateMessage(message: string, params: CommunityErrorParams = {}): string {
  return message.replace(/\{([a-zA-Z]+)\}/gu, (placeholder, key: string) => (params[key] === undefined ? placeholder : String(params[key])))
}
export function platformText(locale: PlatformLocale, key: PlatformMessageKey, params?: CommunityErrorParams): string {
  return interpolateMessage((locale === 'zh-CN' ? zhCN : en)[key], params)
}
/** Unknown/new server codes retain the English diagnostic for older clients. */
export function platformError(
  locale: PlatformLocale,
  error: { readonly code?: string | undefined; readonly error: string; readonly params?: CommunityErrorParams | undefined },
): string {
  if (error.code === 'plugin-install-failed' && typeof error.params?.reason === 'string') {
    const reason = pluginFailureReasons[locale][error.params.reason]
    if (reason) return reason
  }
  const template =
    locale === 'zh-CN' && error.code && Object.hasOwn(zhErrorMessages, error.code)
      ? zhErrorMessages[error.code as keyof typeof zhErrorMessages]
      : error.error ||
        (error.code && Object.hasOwn(enErrorMessages, error.code)
          ? enErrorMessages[error.code as keyof typeof enErrorMessages]
          : platformText(locale, 'Request failed'))
  if (locale === 'zh-CN' && error.code === 'platform-credential-format' && typeof error.params?.requirementsZh === 'string') {
    return interpolateMessage(template, { ...error.params, requirements: error.params.requirementsZh })
  }
  const phases: Record<string, string> = { stop: '停止实例', backup: '备份', reset: '重置', start: '启动实例' }
  const params =
    locale === 'zh-CN' && error.code === 'environment-recovery-failed' && typeof error.params?.phase === 'string'
      ? { ...error.params, phase: phases[error.params.phase] ?? error.params.phase }
      : error.params
  const localized =
    locale === 'zh-CN' && error.code?.startsWith('skill-') && typeof params?.reason === 'string'
      ? { ...params, reason: zhSkillReasons[params.reason] ?? params.reason }
      : params
  return interpolateMessage(template, localized)
}
