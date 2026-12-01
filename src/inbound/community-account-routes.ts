import { CommunityAuthenticationError } from '../domain/community-account.js'
import { handleCommunityFailure } from './community-errors.js'
import { currentSignedInSession } from './platform-signed-in-accounts.js'
import { requestedPlatformDatabaseConnection } from '../domain/platform-database.js'
import { BusinessRuleError } from '../domain/business-error.js'
import type { CommunityDatabaseOnboarding } from '../use-cases/community-database-onboarding.js'
import { communityDatabaseForm } from './community-database-page.js'
import { sendCommunityJson } from './community-errors.js'
import { requestLanguage } from './platform-language.js'
import { platformError } from '../domain/platform-copy.js'
import { communitySpacePath } from '../domain/community-space.js'
import type { createCommunitySessionIssuer } from './community-session-issuer.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CommunityEntry } from '../use-cases/community-entry.js'
import type { CommunityOnboarding } from '../use-cases/community-onboarding.js'
import { assertCommunityOrigin, readCommunityForm } from './community-request.js'
import { communityAdministratorForm, communityBootstrapClosedPage, communityBootstrapPage, communityLoginPage } from './community-account-pages.js'
import { sendHtml, sendText } from './http-response.js'
import type { PlatformSessionCodec } from './platform-session.js'
import type { SignedInAccountRoutes } from './signed-in-account-routes.js'

export function communityAccountRoutes(deps: {
  readonly loginPage?: typeof communityLoginPage
  readonly databaseOnboarding?: CommunityDatabaseOnboarding
  readonly recordsReady?: () => boolean
  readonly onboarding: CommunityOnboarding
  readonly entry: CommunityEntry
  readonly sessions: PlatformSessionCodec
  readonly origin: () => URL
  readonly signedIn: ReturnType<typeof createCommunitySessionIssuer>
  readonly signedInAccounts: SignedInAccountRoutes
}) {
  const loginPage = deps.loginPage ?? communityLoginPage
  const directedTarget = async (request: IncomingMessage) => {
    const query = new URL(request.url ?? '/', deps.origin()).searchParams
    if (!query.has('member')) return undefined
    const session = currentSignedInSession(deps.sessions, request)
    if (!session) throw new CommunityAuthenticationError('Sign in is required', 'sign-in-required')
    const actor = await deps.onboarding.viewer(session.userId)
    if (actor.spaceId !== session.spaceId || actor.sessionEpoch !== session.sessionEpoch)
      throw new CommunityAuthenticationError('Sign in is required', 'sign-in-required')
    const target = (await deps.onboarding.list(actor.username)).find(
      account => account.username === query.get('member') && account.spaceId === query.get('space'),
    )
    if (!target || target.disabled || !target.hasLocalPassword) throw new BusinessRuleError('missing', 'Account is no longer active', 'account-inactive')
    return { actor, target }
  }
  return {
    enter: async (request: IncomingMessage, response: ServerResponse, username: string): Promise<void> => {
      const account = await deps.entry.account(username)
      response.writeHead(303, { location: communitySpacePath(account.spaceId), 'cache-control': 'no-store' })
      response.end()
    },
    loginForm: async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      const { locale, preference } = requestLanguage(request)
      const query = new URL(request.url ?? '/', deps.origin()).searchParams
      const directed = await directedTarget(request)
      if (directed) {
        sendHtml(response, 200, loginPage(undefined, locale, preference, [], directed.target.username, false, directed.target.spaceId))
        return
      }
      const other = query.get('other')
      const username = query.get('username')
      const choices = other === null && username === null ? await deps.signedInAccounts.loginChoices(request) : []
      const accounts = query.has('accounts') || choices.some(account => account.status === 'available' || account.status === 'current') ? choices : []
      sendHtml(response, 200, loginPage(undefined, locale, preference, accounts, username === null ? undefined : username, choices.length > 0))
    },
    bootstrap: async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      const { locale, preference } = requestLanguage(request)
      if (deps.recordsReady?.() !== false && (await deps.onboarding.bootstrapComplete())) {
        sendHtml(response, 404, communityBootstrapClosedPage(locale, preference))
        return
      }
      if (request.method === 'GET') {
        sendHtml(response, 200, communityBootstrapPage(undefined, locale, preference))
        return
      }
      if (request.method !== 'POST') {
        sendText(response, 405, 'Method Not Allowed')
        return
      }
      assertCommunityOrigin(request, deps.origin())
      const form = await readCommunityForm(request)
      const invitation = form.get('credential') ?? '',
        action = form.get('action')
      if (action === 'database-authorize') {
        deps.onboarding.authorizeBootstrap(invitation)
        sendCommunityJson(response, 200, { html: deps.databaseOnboarding?.pending() ? communityDatabaseForm(locale) : communityAdministratorForm(locale) })
        return
      }
      if (action === 'database-test' || action === 'database-select') {
        deps.onboarding.authorizeBootstrap(invitation)
        if (!deps.databaseOnboarding) {
          sendText(response, 503, 'Database initialization is unavailable')
          return
        }
        const kind = form.get('databaseKind') ?? 'builtin'
        if (kind !== 'builtin' && kind !== 'external')
          throw new BusinessRuleError('invalid', 'Invalid platform database selection', 'database-connection-invalid')
        const connection =
          kind === 'builtin'
            ? undefined
            : requestedPlatformDatabaseConnection({
                host: form.get('databaseHost') ?? '',
                port: form.get('databasePort') ?? '',
                database: form.get('databaseName') ?? '',
                username: form.get('databaseUsername') ?? '',
                password: form.get('databasePassword') ?? '',
                tls: form.get('databaseTls') ?? 'disable',
                ca: form.get('databaseCa') ?? '',
              })
        if (action === 'database-test') {
          sendCommunityJson(response, 200, await deps.databaseOnboarding.test(invitation, connection))
          return
        }
        await deps.databaseOnboarding.select(invitation, connection)
        sendCommunityJson(response, 200, { html: communityAdministratorForm(locale) })
        return
      }
      if (deps.recordsReady?.() === false) {
        if (!deps.databaseOnboarding) {
          sendText(response, 503, 'Database initialization is unavailable')
          return
        }
        await deps.databaseOnboarding.resume(form.get('credential') ?? '')
      }
      const account = await deps.onboarding.bootstrap(form.get('credential') ?? '', {
        username: form.get('username') ?? '',
        email: form.get('email') ?? '',
        password: form.get('password') ?? '',
      })
      await deps.signedIn(request, response, deps.origin(), account, [], 'bootstrap')
    },
    login: async (request: IncomingMessage, response: ServerResponse, origin: URL): Promise<void> => {
      assertCommunityOrigin(request, origin)
      const form = await readCommunityForm(request)
      const directed = await directedTarget(request)
      try {
        const { account, cookies } = await deps.entry.signIn(directed?.target.username ?? form.get('username') ?? '', form.get('password') ?? '')
        if (directed) {
          const current = await directedTarget(request)
          if (!current || account.spaceId !== current.target.spaceId || account.sessionEpoch !== current.target.sessionEpoch)
            throw new CommunityAuthenticationError('Account is no longer active', 'account-inactive')
        }
        await deps.signedIn(request, response, origin, account, cookies, 'remembered-accounts', directed)
      } catch (error) {
        if (!directed) throw error
        const { locale, preference } = requestLanguage(request)
        handleCommunityFailure(response, error, false, detail =>
          loginPage(platformError(locale, detail), locale, preference, [], directed.target.username, false, directed.target.spaceId),
        )
      }
    },
  }
}
