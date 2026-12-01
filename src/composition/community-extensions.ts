import type { CommunityExtensionRoute, CommunityExtensionRoutes } from '../inbound/community-extension-routes.js'
import type { CommunityCompositionContext } from './community-application-options.js'

export interface CommunityExtensionLifecycle {
  start?(signal: AbortSignal): void | Promise<void>
  stop?(): void | Promise<void>
}

/** Registrations belong to one running application and finish before it accepts requests. */
export class CommunityExtensions {
  private readonly started: CommunityExtensionLifecycle[] = []
  private startup: Promise<void> | undefined
  private readonly lifetime = new AbortController()
  constructor(
    private readonly compose: ((context: CommunityCompositionContext) => void | Promise<void>) | undefined,
    private readonly context: () => Omit<CommunityCompositionContext, 'registerRoute' | 'registerLifecycle' | 'registerInterface' | 'signal'>,
    private readonly addRoute: (route: CommunityExtensionRoute) => void,
    private readonly addInterface: CommunityCompositionContext['registerInterface'],
  ) {}
  get signal(): AbortSignal {
    return this.lifetime.signal
  }
  start(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.reject(Error('Application extensions are stopping'))
    return (this.startup ??= this.initialize())
  }
  private async initialize(): Promise<void> {
    if (!this.compose) return
    const hooks: CommunityExtensionLifecycle[] = []
    let registering = true
    const assertRegistering = () => {
      if (!registering) throw Error('Application extension registration has closed')
    }
    try {
      await this.compose({
        ...this.context(),
        signal: this.lifetime.signal,
        registerInterface: contribution => {
          assertRegistering()
          this.addInterface(contribution)
        },
        registerRoute: route => {
          assertRegistering()
          this.addRoute(route)
        },
        registerLifecycle: hook => {
          assertRegistering()
          hooks.push({ ...(hook.start && { start: hook.start.bind(hook) }), ...(hook.stop && { stop: hook.stop.bind(hook) }) })
        },
      })
    } finally {
      registering = false
    }
    for (const hook of hooks) {
      if (this.lifetime.signal.aborted) throw Error('Application stopped during extension startup')
      this.started.push(hook)
      await hook.start?.(this.lifetime.signal)
    }
  }
  async stop(routes: Pick<CommunityExtensionRoutes, 'stop'>): Promise<void> {
    this.lifetime.abort()
    await routes.stop()
    await this.startup?.catch(() => {})
    const failures: unknown[] = []
    for (const hook of this.started.splice(0).reverse()) {
      try {
        await hook.stop?.()
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Application extension shutdown failed')
  }
}
