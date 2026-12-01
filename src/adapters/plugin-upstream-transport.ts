import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { PluginUpstreamTransportError, HOP_HEADERS, PLUGIN_BODY_LIMIT, PLUGIN_TIMEOUT_MS } from '../domain/plugin-upstream.js'
import type { PluginUpstreamTransportPort } from '../ports/plugin-upstreams.js'

/** Direct host HTTP with explicit limits; never follows redirects or buffers bodies. */
export class NodePluginUpstreamTransport implements PluginUpstreamTransportPort {
  constructor(
    private readonly timeout: 'bounded' | 'idle' = 'bounded',
    private readonly timeoutMs = PLUGIN_TIMEOUT_MS,
    private readonly bodyLimit = PLUGIN_BODY_LIMIT,
  ) {}
  async send(input: Parameters<PluginUpstreamTransportPort['send']>[0]): Promise<Response> {
    const base = new URL(input.upstream.baseUrl)
    const headers: Record<string, string | string[]> = {}
    const connection = input.headers.connection
    const blocked = new Set([
      ...HOP_HEADERS,
      ...(typeof connection === 'string' ? connection.split(',').map(value => value.trim().toLowerCase()) : []),
      'host',
      'authorization',
      'cookie',
      'x-api-key',
      'expect',
      ...input.upstream.headers.map(row => row.name.toLowerCase()),
    ])
    for (const [name, value] of Object.entries(input.headers))
      if (value !== undefined && !blocked.has(name.toLowerCase()) && !name.toLowerCase().startsWith('proxy-'))
        headers[name] = typeof value === 'string' ? value : [...value]
    for (const header of input.upstream.headers)
      headers[header.name.toLowerCase()] =
        input.headerMode === 'literal' ? header.value : header.value.replaceAll('{credential}', () => input.upstream.credential)
    // Node otherwise omits framing for unknown-length GET/DELETE/OPTIONS bodies.
    if (headers['content-length'] === undefined) headers['transfer-encoding'] = 'chunked'
    const declared = Number(headers['content-length'])
    const bodyLimit = this.bodyLimit
    const oversized = () => new PluginUpstreamTransportError(413, `Plugin request body exceeds ${bodyLimit / (1024 * 1024)} MiB`)
    if (Number.isFinite(declared) && declared > bodyLimit) throw oversized()
    return await new Promise<Response>((resolve, reject) => {
      const outgoing = (base.protocol === 'https:' ? httpsRequest : httpRequest)({
        protocol: base.protocol,
        hostname: base.hostname.replace(/^\[|\]$/gu, ''),
        port: base.port,
        method: input.method,
        path: input.path === null ? `${base.pathname}${base.search}` : `${base.pathname.replace(/\/$/u, '')}${input.path}`,
        headers,
        signal: input.signal,
      })
      let received: IncomingMessage | undefined
      const expire = (message: string) => {
        const error = new PluginUpstreamTransportError(504, message)
        received?.destroy(error)
        outgoing.destroy(error)
      }
      const timer = this.timeout === 'idle' ? undefined : setTimeout(() => expire('Plugin upstream response timed out'), this.timeoutMs)
      timer?.unref()
      outgoing.setTimeout(this.timeoutMs, () => expire('Plugin upstream idle timeout'))
      outgoing.once('error', reject)
      outgoing.once('close', () => clearTimeout(timer))
      outgoing.once('response', incoming => {
        received = incoming
        clearTimeout(timer)
        const responseHeaders = new Headers()
        const responseBlocked = new Set([
          ...HOP_HEADERS,
          'set-cookie',
          ...(incoming.headers.connection?.split(',').map(value => value.trim().toLowerCase()) ?? []),
        ])
        for (const [name, value] of Object.entries(incoming.headers))
          if (value !== undefined && !responseBlocked.has(name)) {
            for (const entry of Array.isArray(value) ? value : [value]) responseHeaders.append(name, entry)
          }
        const status = incoming.statusCode ?? 502
        const noBody = input.method === 'HEAD' || [204, 205, 304].includes(status)
        if (noBody) incoming.resume()
        resolve(new Response(noBody ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), { status, headers: responseHeaders }))
      })
      let bytes = 0
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length
          callback(bytes > bodyLimit ? oversized() : null, chunk)
        },
      })
      void pipeline(Readable.fromWeb(input.body as import('node:stream/web').ReadableStream<Uint8Array>), limit, outgoing).catch(error => {
        outgoing.destroy()
        reject(error)
      })
    })
  }
}
