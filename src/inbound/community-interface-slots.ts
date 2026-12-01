import type { CommunityAccountState } from '../domain/community-account.js'
import {
  COMMUNITY_INTERFACE_KEY,
  COMMUNITY_INTERFACE_PATH,
  COMMUNITY_ADMIN_PAGE_PATH,
  COMMUNITY_ADMIN_VIEW_PATH,
  type CommunityAccountMenuItem,
  type CommunityAdminPage,
  type CommunityInterfaceRegistration,
  type CommunityLoginEntry,
} from '../domain/community-interface.js'
import type { PlatformLocale } from '../domain/platform-language.js'

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const path = (value: unknown): value is string => typeof value === 'string' && COMMUNITY_INTERFACE_PATH.test(value)
function loginDestination(value: string, method: 'GET' | 'POST'): boolean {
  if (path(value)) return true
  if (method !== 'GET' || typeof value !== 'string' || !/^https:\/\//iu.test(value)) return false
  const url = new URL(value)
  return !url.username && !url.password
}
const key = (value: unknown): value is string => typeof value === 'string' && COMMUNITY_INTERFACE_KEY.test(value)
function labels(value: CommunityLoginEntry['label']) {
  if (!value) return undefined
  const { en, 'zh-CN': zh } = value
  return text(en) && text(zh) ? { en, 'zh-CN': zh } : undefined
}
function collect<T, U extends { readonly key: string }>(items: readonly T[] | undefined, target: Map<string, U>, read: (item: T) => U | undefined): void {
  if (!items) return
  let indices: string[]
  try {
    if (!Array.isArray(items)) return
    const length = items.length
    indices = Object.getOwnPropertyNames(items).filter(index => /^(?:0|[1-9]\d*)$/u.test(index) && Number(index) < length)
  } catch {
    return
  }
  for (const index of indices) {
    try {
      const row = read(items[Number(index)])
      if (row && !target.has(row.key)) target.set(row.key, row)
    } catch {
      // An unavailable entry leaves its peers and the built-in actions available.
    }
  }
}

function contribution<K extends keyof CommunityInterfaceRegistration>(registration: CommunityInterfaceRegistration, field: K) {
  try {
    return registration[field]
  } catch {
    return undefined
  }
}

const menuDeadlineMs = 1500
type MenuItems = readonly CommunityAccountMenuItem[] | undefined
type ReadMenu = NonNullable<CommunityInterfaceRegistration['accountMenu']>

class AccountMenuProvider {
  readonly pending = new Map<Promise<MenuItems>, AbortSignal>()
  constructor(private readonly read: ReadMenu) {}

  lookup(account: CommunityAccountState, locale: PlatformLocale, signal: AbortSignal, cancelled: Promise<undefined>) {
    for (const active of this.pending.values()) if (active.aborted) return undefined
    const work = Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return this.read({ ...account }, locale, signal)
      })
      .catch(() => undefined)
    this.pending.set(work, signal)
    void work.then(() => this.pending.delete(work))
    return Promise.race([work, cancelled])
  }
}

/** Optional interface contributions belong to the application graph that registered them. */
export class CommunityInterfaceSlots {
  private readonly login = new Map<string, CommunityLoginEntry>()
  private readonly pages = new Map<string, CommunityAdminPage>()
  private readonly providers: AccountMenuProvider[] = []

  constructor(private readonly withSignal: <T>(signal: AbortSignal, read: () => T) => T) {}

  register(registration: CommunityInterfaceRegistration): void {
    collect(contribution(registration, 'login'), this.login, ({ key: id, label, href, hint, method = 'GET' }) => {
      const name = labels(label)
      if (!key(id) || !name || !loginDestination(href, method) || (method !== 'GET' && method !== 'POST')) return
      const description = hint && labels(hint)
      return { key: id, label: name, href, method, ...(description && { hint: description }) }
    })
    collect(contribution(registration, 'administration'), this.pages, ({ key: id, label, path: page, view, icon = 'package' }) => {
      const name = labels(label)
      if (
        !key(id) ||
        !name ||
        typeof page !== 'string' ||
        !COMMUNITY_ADMIN_PAGE_PATH.test(page) ||
        typeof view !== 'string' ||
        !COMMUNITY_ADMIN_VIEW_PATH.test(view) ||
        this.adminPage(page) ||
        !['package', 'settings', 'activity', 'user'].includes(icon)
      )
        return
      return { key: id, label: name, path: page, view, icon }
    })
    const provider = contribution(registration, 'accountMenu')
    if (typeof provider === 'function')
      this.providers.push(
        new AccountMenuProvider((account, locale, signal) => this.withSignal(signal, () => provider.call(registration, account, locale, signal))),
      )
  }
  loginEntries(): readonly CommunityLoginEntry[] {
    return [...this.login.values()]
  }
  adminPages(): readonly CommunityAdminPage[] {
    return [...this.pages.values()]
  }
  adminPage(page: string) {
    return this.adminPages().find(item => item.path === page)
  }

  async identityMenu(account: CommunityAccountState, locale: PlatformLocale, lifetime: AbortSignal, deferred: boolean) {
    if (!this.providers.length || lifetime.aborted) return {}
    if (deferred) return { menuAvailable: true as const }
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(menuDeadlineMs)])
    let cancel!: () => void
    const aborted = new Promise<undefined>(resolve => {
      cancel = () => resolve(undefined)
    })
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const groups = await Promise.all(this.providers.map(provider => provider.lookup(account, locale, signal, aborted)))
      const items = new Map<string, CommunityAccountMenuItem>()
      for (const group of groups)
        collect(group, items, ({ key: id, label, href, detail, tone = 'default' }) => {
          if (!key(id) || !text(label) || !path(href) || (detail !== undefined && !text(detail)) || !['default', 'warning', 'danger'].includes(tone)) return
          return { key: id, label, href, tone, ...(detail && { detail }) }
        })
      return items.size ? { menuItems: [...items.values()] } : {}
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  async drain(): Promise<void> {
    const work = this.providers.flatMap(provider => [...provider.pending.keys()])
    if (!work.length) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled(work),
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, menuDeadlineMs)
        }),
      ])
    } finally {
      clearTimeout(timer)
      for (const provider of this.providers) provider.pending.clear()
    }
  }
}
