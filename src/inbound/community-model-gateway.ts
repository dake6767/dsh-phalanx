import type { UsageAttempt } from '../ports/usage-records.js'
import type { UsageMember } from '../domain/usage-record.js'
import type { UsagePolicy } from '../use-cases/usage-policy.js'
import { modelUsageObserver } from '../dsh/model-usage.js'
import { modelProtocolForPath } from '../dsh/model-protocol.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CommunityModelAccessError, CommunityModelRouteError } from '../domain/community-model.js'
import { admitCommunityModel, type CommunityModelAuthorization } from '../use-cases/community-model-authorization.js'
import type { CommunityModelUpstreamPort } from '../ports/community-model-upstream.js'
import type { SessionRegistryPort } from '../ports/session-registry.js'
import { CommunityRequestError, readCommunityJson } from './community-request.js'
import { downstreamAbort, pipeUpstreamBody } from './upstream-stream.js'

const MAX_MODEL_BODY_BYTES = 16 * 1024 * 1024
const GATEWAY_ORIGIN = 'http://dsh-phalanx-model-gateway.invalid'

/** The opaque member token of either supported inbound authentication shape. */
function modelAccessToken(request: IncomingMessage): string | undefined {
  const apiKey = request.headers['x-api-key']
  if (typeof apiKey === 'string' && apiKey !== '') return apiKey
  const authorization = request.headers.authorization
  const bearer = typeof authorization === 'string' ? /^Bearer\s+(\S+)$/iu.exec(authorization.trim()) : undefined
  return bearer?.[1]
}

/** Per-protocol gateway route, scoped by current identity; no vault or KEY dependencies. */
export function createCommunityModelGateway(deps: {
  readonly usage?: Pick<UsagePolicy, 'begin'>
  readonly authorization: Pick<CommunityModelAuthorization, 'authorize' | 'register'>
  readonly connections: Pick<SessionRegistryPort, 'track' | 'untrack'>
  readonly model?: string
  readonly upstream?: CommunityModelUpstreamPort
}) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (request.method !== 'POST') {
      failure(response, 405, 'Use POST for default model requests')
      return
    }
    const protocol = modelProtocolForPath(new URL(request.url ?? '/', GATEWAY_ORIGIN).pathname)
    if (protocol === undefined) {
      failure(response, 404, 'Not Found')
      return
    }
    const { controller, cleanup } = downstreamAbort(request, response)
    let member: UsageMember | undefined,
      attempt: UsageAttempt | undefined,
      observer: ReturnType<typeof modelUsageObserver> | undefined,
      completed = false,
      denied = false
    try {
      let accessError: unknown, admission: Awaited<ReturnType<typeof admitCommunityModel>> | undefined
      const token = modelAccessToken(request)
      try {
        admission = await admitCommunityModel(deps.authorization, token, value => {
          member = value
        })
      } catch (error) {
        if (!member) throw error
        accessError = error
      }
      let body: unknown
      try {
        body = await readCommunityJson(request, MAX_MODEL_BODY_BYTES)
      } catch (error) {
        throw accessError ?? error
      }
      if (
        typeof body !== 'object' ||
        body === null ||
        Array.isArray(body) ||
        typeof (body as Record<string, unknown>).model !== 'string' ||
        (deps.model !== undefined && (body as Record<string, unknown>).model !== deps.model)
      ) {
        if (accessError) throw accessError
        failure(response, 403, 'Default model route is unavailable')
        return
      }
      if (member) {
        const started = deps.usage?.begin(member, { kind: 'model', id: (body as Record<string, unknown>).model as string, operation: 'messages' })
        attempt = started instanceof Promise ? await started : started
      }
      if (accessError) throw accessError
      await admission!.current()
      if (response.destroyed || controller.signal.aborted) return
      if (attempt && !attempt.allowed) {
        denied = true
        failure(response, 402, 'This use is not allowed.', 'usage-not-allowed')
        return
      }
      if (deps.upstream === undefined) {
        failure(response, 503, 'Shared models are not configured. Ask an administrator to configure a provider in Model settings.')
        return
      }
      const registered = await admission!.register((current, onAbort) => {
        if (response.destroyed || controller.signal.aborted) return false
        onAbort(() => {
          controller.abort()
          deps.connections.untrack(request.socket)
          request.socket.destroy()
        })
        deps.connections.track(current, request.socket)
        return true
      })
      if (!registered || response.destroyed || controller.signal.aborted) return
      const upstream = await deps.upstream.send(body as Record<string, unknown>, request.headers.accept ?? 'text/event-stream', protocol, controller.signal)
      if (response.destroyed || controller.signal.aborted) {
        await upstream.body?.cancel()
        return
      }
      // Account state may have changed while waiting for upstream response headers.
      try {
        await admission!.current()
      } catch (error) {
        controller.abort()
        await upstream.body?.cancel()
        throw error
      }
      if (!upstream.ok) {
        await upstream.body?.cancel()
        failure(response, 502, `Default model upstream rejected the request (HTTP ${upstream.status})`)
        return
      }
      observer = modelUsageObserver(protocol, upstream.headers.get('content-type') ?? 'application/json')
      response.writeHead(upstream.status, { 'cache-control': 'no-store', 'content-type': upstream.headers.get('content-type') ?? 'application/json' })
      completed = (await pipeUpstreamBody(response, upstream.body, controller, undefined, observer.observe)) === 'complete'
    } catch (error) {
      denied = error instanceof CommunityModelAccessError
      if (response.destroyed) return
      if (response.headersSent) {
        response.destroy()
        return
      }
      if (error instanceof CommunityModelAccessError) failure(response, error.kind === 'unauthenticated' ? 401 : 403, error.message)
      else if (error instanceof CommunityModelRouteError) failure(response, error.kind === 'unconfigured' ? 503 : 403, error.message)
      else if (error instanceof CommunityRequestError) failure(response, error.status, error.message)
      else failure(response, 502, 'Default model upstream is unavailable; retry or contact the deployer')
    } finally {
      cleanup()
      deps.connections.untrack(request.socket)
      try {
        await attempt?.finish({
          outcome: denied ? 'denied' : completed ? 'succeeded' : 'failed',
          ...(response.headersSent ? { httpStatus: response.statusCode } : {}),
          ...(denied ? { reason: attempt.allowed ? 'access' : 'policy' } : completed ? {} : { reason: controller.signal.aborted ? 'cancelled' : 'transport' }),
          ...(observer?.finish() ?? { tokens: { input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null }, usageUnknown: true }),
        })
      } catch {
        console.warn('Usage record could not be saved')
      }
    }
  }
}

function failure(response: ServerResponse, status: number, message: string, code?: string): void {
  response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
  response.end(
    JSON.stringify({
      type: 'error',
      ...(code === undefined ? {} : { code }),
      error: { type: status === 401 ? 'authentication_error' : status === 402 || status === 403 ? 'permission_error' : 'api_error', message },
    }),
  )
}
