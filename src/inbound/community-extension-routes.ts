import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CommunityAccountRecord } from '../domain/community-account.js'
import type { PlatformLocale } from '../domain/platform-language.js'
import { sendCommunityJson } from './community-errors.js'
import { requestLanguage } from './platform-language.js'

interface RouteOptions {
  readonly path: string
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
}
type Handler<T> = (request: IncomingMessage, response: ServerResponse, context: T & { signal: AbortSignal }) => void | Promise<void>
export type CommunityExtensionRoute = RouteOptions &
  (
    | {
        readonly access: 'public'
        readonly allowExternalNavigation?: boolean
        readonly takeover?: boolean
        readonly handle: Handler<{ locale: PlatformLocale }>
      }
    | { readonly access: 'member' | 'admin'; readonly handle: Handler<{ locale: PlatformLocale; account: CommunityAccountRecord }> }
  )

/** An exact method and path form one route; reserved registration pages need an explicit owner. */
export class CommunityExtensionRoutes {
  private readonly routes = new Map<string, CommunityExtensionRoute>()
  private readonly pending = new Map<AbortController, Promise<void>>()
  private stopped = false
  constructor(private readonly viewer: (request: IncomingMessage) => Promise<CommunityAccountRecord | undefined>) {}
  register(route: CommunityExtensionRoute): void {
    const { path, access, method, handle } = route
    const takeover = 'takeover' in route && route.takeover === true
    const allowExternalNavigation = 'allowExternalNavigation' in route && route.allowExternalNavigation === true
    if (!['public', 'member', 'admin'].includes(access) || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || typeof handle !== 'function')
      throw Error('Invalid extension route')
    const reserved = path === '/register' || path === '/signup'
    const allowed = reserved
      ? access === 'public' && takeover
      : path.startsWith(`/extensions/${access}/`) && /^\/extensions\/(?:public|member|admin)(?:\/[a-z0-9][a-z0-9_-]*)+$/u.test(path)
    if (!allowed || (!reserved && takeover) || (allowExternalNavigation && (method !== 'GET' || access !== 'public')))
      throw Error('Extension route is outside its allowed scope')
    const key = `${method} ${path}`
    if (this.routes.has(key)) throw Error('Duplicate extension route')
    this.routes.set(
      key,
      access === 'public'
        ? { method, path, access, takeover, allowExternalNavigation, handle: handle.bind(route) }
        : { method, path, access, handle: handle.bind(route) },
    )
  }
  match(method: string | undefined, path: string) {
    return this.routes.get(`${method} ${path}`)
  }
  async dispatch(route: CommunityExtensionRoute, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.stopped) return sendCommunityJson(response, 503, { error: 'Service Unavailable' })
    const controller = new AbortController()
    const closed = () => {
      if (!response.writableFinished) controller.abort()
    }
    response.once('close', closed)
    const work = this.handle(route, request, response, controller.signal)
    this.pending.set(controller, work)
    try {
      await work
    } finally {
      response.off('close', closed)
      this.pending.delete(controller)
    }
  }
  async stop(): Promise<void> {
    this.stopped = true
    for (const controller of this.pending.keys()) controller.abort()
    await Promise.allSettled(this.pending.values())
  }
  private async handle(route: CommunityExtensionRoute, request: IncomingMessage, response: ServerResponse, signal: AbortSignal): Promise<void> {
    const { locale } = requestLanguage(request)
    response.setHeader('cache-control', 'no-store')
    if (route.access === 'public') return await route.handle(request, response, { locale, signal })
    const account = await this.viewer(request)
    if (signal.aborted) return
    if (!account) return sendCommunityJson(response, 401, { code: 'sign-in-required', error: 'Sign in is required' })
    if (route.access === 'admin' && !account.admin)
      return sendCommunityJson(response, 403, { code: 'admin-required', error: 'Administrator access is required' })
    await route.handle(request, response, { locale, account, signal })
  }
}
