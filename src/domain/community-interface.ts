import type { CommunityAccountState } from './community-account.js'
import type { PlatformLocale } from './platform-language.js'

type LocalizedLabel = Readonly<Record<PlatformLocale, string>>
export interface CommunityLoginEntry {
  readonly key: string
  readonly label: LocalizedLabel
  readonly href: string
  readonly method?: 'GET' | 'POST'
  readonly hint?: LocalizedLabel
}
export interface CommunityAdminPage {
  readonly key: string
  readonly label: LocalizedLabel
  readonly path: string
  readonly view: string
  readonly icon?: 'package' | 'settings' | 'activity' | 'user'
}
export interface CommunityAccountMenuItem {
  readonly key: string
  readonly label: string
  readonly href: string
  readonly detail?: string
  readonly tone?: 'default' | 'warning' | 'danger'
}
export interface CommunityInterfaceRegistration {
  readonly login?: readonly CommunityLoginEntry[]
  readonly administration?: readonly CommunityAdminPage[]
  readonly accountMenu?: (
    account: CommunityAccountState,
    locale: PlatformLocale,
    signal: AbortSignal,
  ) => readonly CommunityAccountMenuItem[] | Promise<readonly CommunityAccountMenuItem[]>
}

/** Root-relative links can include a query or fragment; backslashes and network-path references are excluded. */
export const COMMUNITY_INTERFACE_PATH = /^\/(?!\/)[a-zA-Z0-9_~./?&=%+#:@!$'()*,-]*$/u
export const COMMUNITY_INTERFACE_KEY = /^[a-z0-9][a-z0-9_-]*$/u

export const COMMUNITY_ADMIN_PAGE_PATH = /^\/admin\/extensions(?:\/[a-z0-9][a-z0-9_-]*)+$/u
export const COMMUNITY_ADMIN_VIEW_PATH = /^\/extensions\/admin(?:\/[a-z0-9][a-z0-9_-]*)+$/u
