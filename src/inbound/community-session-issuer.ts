import type { IncomingMessage, ServerResponse } from 'node:http'
import { parseCookie } from 'cookie-es'
import type { CommunityAccountState } from '../domain/community-account.js'
import { platformError } from '../domain/platform-copy.js'
import { communitySpacePath } from '../domain/community-space.js'
import { accountChangeCookie } from './account-change-cookie.js'
import { currentSignedInSession } from './platform-signed-in-accounts.js'
import { requestLanguage } from './platform-language.js'
import { sendHtml } from './http-response.js'
import { communityLoginPage } from './community-account-pages.js'
import {
  PLATFORM_COOKIE,
  platformSessionCookie,
  loginStorageHeaders,
  mountedDshCookie,
  secureDshCookie,
  type PlatformSessionCodec,
} from './platform-session.js'
import type { SignedInAccountRoutes } from './signed-in-account-routes.js'

export function createCommunitySessionIssuer(deps: {
  readonly loginPage?: typeof communityLoginPage
  readonly sessions: PlatformSessionCodec
  readonly signedInAccounts: SignedInAccountRoutes
}) {
  const loginPage = deps.loginPage ?? communityLoginPage
  /** A successful sign in remembers the account; bootstrap of a fresh installation never depends on stale cookies. */
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    origin: URL,
    account: CommunityAccountState,
    cookies: readonly string[],
    remember: 'remembered-accounts' | 'bootstrap',
    directed?: { target: CommunityAccountState; actor: CommunityAccountState },
  ): Promise<void> => {
    const token = deps.sessions.issue(account)
    const remembered = deps.signedInAccounts.forLogin(
      request,
      account,
      token,
      directed
        ? {
            userId: directed.actor.username,
            marker: deps.sessions.storageAccountMarker(directed.actor.spaceId),
            token: parseCookie(request.headers.cookie ?? '')[PLATFORM_COOKIE]!,
          }
        : undefined,
    )
    if (remembered === 'full' && remember === 'remembered-accounts') {
      // The browser already remembers ten accounts; none is displaced and the sign-in is refused.
      const { locale, preference } = requestLanguage(request)
      sendHtml(
        response,
        403,
        loginPage(
          platformError(locale, {
            code: 'signed-in-accounts-full',
            error: 'This browser already remembers 10 accounts. Remove one before signing in to another.',
          }),
          locale,
          preference,
          directed ? [] : await deps.signedInAccounts.loginChoices(request),
          directed?.target.username,
          false,
          directed?.target.spaceId,
        ),
      )
      return
    }
    response.writeHead(303, {
      location: remember === 'bootstrap' ? '/admin/initial-model' : account.admin && !directed ? '/admin' : communitySpacePath(account.spaceId),
      'cache-control': 'no-store',
      ...loginStorageHeaders(request, deps.sessions, account.spaceId, origin, [
        platformSessionCookie(token, deps.sessions.maxAgeSeconds, origin),
        ...(currentSignedInSession(deps.sessions, request)?.spaceId === account.spaceId ? [] : [accountChangeCookie('switched', origin)]),
        // Bootstrap of a fresh installation proceeds without remembering when the list is full.
        ...(remembered === 'full' ? [] : [remembered]),
        ...cookies.map(cookie => secureDshCookie(mountedDshCookie(cookie, communitySpacePath(account.spaceId)), origin)),
      ]),
    })
    response.end()
  }
}
