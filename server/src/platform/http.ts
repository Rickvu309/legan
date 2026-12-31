import { createHash, timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { constants as zlibConstants, createBrotliCompress } from 'node:zlib'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { COMPRESSIBLE_CONTENT_TYPE_REGEX, compress } from 'hono/compress'
import { ZodError } from 'zod'
import { bodySize, takes } from './bodySize.ts'
import type { Config, Secret } from './config.ts'
import { DatabaseTimeout } from './db.ts'
import { newId } from './ids.ts'
import { callerOf, mcpHostGuard } from './mcpHost.ts'
import { startModules, type Env, type Module, type ModuleHandle, type Platform } from './module.ts'
import { hostOf, runnerHostGuard } from './runnerHost.ts'

export type ErrorBody = { error: { code: string; message: string } }

export class HttpError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    if (status === 502 || status === 504) throw new RangeError(`HttpError cannot use status ${status}. The edge replaces it with its own page. Use 503.`)
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

const TOO_LARGE = 'This is too large to send. Make it smaller, then try again.'

export const takesUpTo = (bytes: number, message = TOO_LARGE, code = 'too_large'): MiddlewareHandler<Env> =>
  takes(bytes, () => new HttpError(413, code, message))

const MAIL_PAGES = new Set(['/api/bot/unsubscribe', '/api/bot/again'])

const RUNNER_PATHS = '/api/runner/'
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const BODY_TYPES = new Set(['application/json', 'multipart/form-data'])

function browserMutationGuard({ ownOrigins, taskOrigin, edgeSecret }: Config): MiddlewareHandler<Env> {
  const ours = new Set(ownOrigins)
  return async (c, next) => {
    const origin = c.req.header('origin')
    const named = edgeSecret ? c.req.header('x-legan-origin') : undefined
    const spokenFor = named !== undefined && ours.has(named) ? named : null
    const listed = origin !== undefined && ours.has(origin) ? origin : null
    c.set('pageOrigin', spokenFor ?? listed ?? taskOrigin)
    c.set('caller', callerOf(c.req.header('x-legan-client-ip')?.trim() ?? ''))
    if (!MUTATING.has(c.req.method) || /^Bearer\s+\S/i.test(c.req.header('authorization') ?? '')) return next()
    if (origin === undefined && c.req.header('cookie') === undefined) return next()
    if (c.req.method === 'POST' && MAIL_PAGES.has(c.req.path)) return next()
    if (!listed || (spokenFor && listed !== spokenFor)) throw new HttpError(403, 'origin_refused', 'Legan can’t take changes from this page. Reload it, or open Legan at its usual address.')
    const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
    if (!BODY_TYPES.has(type)) throw new HttpError(415, 'unsupported_content_type', 'Send the request as JSON, or as multipart for an upload.')
    return next()
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

function edgeGuard(secret: Secret<string> | null): MiddlewareHandler<Env> {
  if (!secret) return (_c, next) => next()
  const want = digest(secret.reveal())
  return async (c, next) => {
    if (c.req.path === '/api/health' || c.get('atRunnerHost')) return next()
    if (!timingSafeEqual(digest(c.req.header('x-legan-edge') ?? ''), want)) return nothing(c)
    return next()
  }
}

function fail(c: Context<Env>, status: number, code: string, message: string) {
  const body: ErrorBody = { error: { code, message } }
  return c.json(body, status as 400)
}

const nothing = (c: Context<Env>) => fail(c, 404, 'not_found', 'Nothing is here.')

const SSE_TYPE = /^\s*text\/event-stream(?:[;\s]|$)/i
const NO_TRANSFORM = /(?:^|,)\s*no-transform\s*(?:,|$)/i
const VARY_ENCODING = /(?:^|,)\s*accept-encoding\s*(?:,|$)/i
const COMPRESS_THRESHOLD = 1024

function isCompressibleType(type: string): boolean {
  return !SSE_TYPE.test(type) && COMPRESSIBLE_CONTENT_TYPE_REGEX.test(type)
}

function acceptsBrotli(header: string | undefined): boolean {
  if (!header) return false
  for (const part of header.split(',')) {
    const [rawName, ...params] = part.trim().split(';')
    if (rawName?.trim().toLowerCase() !== 'br') continue
    const qParam = params.map(p => p.trim()).find(p => p.toLowerCase().startsWith('q='))
    if (!qParam) return true
    const q = Number(qParam.slice(2))
    return Number.isFinite(q) && q > 0
  }
  return false
}

const honoCompress = compress({
  threshold: COMPRESS_THRESHOLD,
  contentTypeFilter: isCompressibleType,
})

function responseCompression(): MiddlewareHandler<Env> {
  return async (c, next) => {
    await honoCompress(c, async () => {
      await next()
      if (!c.res.body || c.res.headers.has('content-length') || c.res.headers.has('content-encoding') || c.res.headers.has('transfer-encoding')) return
      const type = c.res.headers.get('content-type')
      if (!type || !isCompressibleType(type)) return
      const cacheControl = c.res.headers.get('cache-control')
      if (cacheControl && NO_TRANSFORM.test(cacheControl)) return
      const bytes = new Uint8Array(await c.res.arrayBuffer())
      const headers = new Headers(c.res.headers)
      headers.set('content-length', String(bytes.byteLength))
      c.res = new Response(bytes, { status: c.res.status, statusText: c.res.statusText, headers })
    })
    if (c.res.headers.has('content-encoding') || !c.res.body) return
    if (c.res.status === 206 || c.res.headers.has('transfer-encoding')) return
    const cacheControl = c.res.headers.get('cache-control')
    if (cacheControl && NO_TRANSFORM.test(cacheControl)) return
    const type = c.res.headers.get('content-type')
    if (!type || !isCompressibleType(type)) return
    const length = c.res.headers.get('content-length')
    if (length && Number(length) < COMPRESS_THRESHOLD) return
    if (!acceptsBrotli(c.req.header('accept-encoding'))) return
    const vary = c.res.headers.get('vary')
    if (vary !== '*' && !(vary && VARY_ENCODING.test(vary))) {
      c.header('vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding')
    }
    const headers = new Headers(c.res.headers)
    headers.delete('content-length')
    headers.set('content-encoding', 'br')
    const etag = headers.get('etag')
    if (etag && !etag.startsWith('W/')) headers.set('etag', `W/${etag}`)
    if (c.req.method === 'HEAD') {
      c.res = new Response(null, { status: c.res.status, statusText: c.res.statusText, headers })
      return
    }
    const source = Readable.fromWeb(c.res.body as WebReadableStream<Uint8Array>)
    const encoded = source.pipe(createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }))
    c.res = new Response(Readable.toWeb(encoded) as ReadableStream<Uint8Array>, { status: c.res.status, statusText: c.res.statusText, headers })
  }
}

function answered(app: Hono<Env>, platform: Platform): void {
  app.use(async (c, next) => {
    const requestId = newId('req')
    const log = platform.log.child({ requestId })
    const start = performance.now()
    c.set('requestId', requestId)
    c.set('log', log)
    c.set('within', async request => app.fetch(request, c.env))
    await next()
    c.header('x-request-id', requestId)
    if (c.req.path.startsWith(RUNNER_PATHS)) c.header('x-legan-answer', '1')
    if (platform.shutdown.aborted) c.header('connection', 'close')
    if (c.get('atRunnerHost') === 'refused' || c.get('atMcpHost') === 'refused') return
    log.info('http.request', { method: c.req.method, path: c.req.path, status: c.res.status, ms: Math.round(performance.now() - start) })
  })
  app.notFound(nothing)
  app.onError((error, c) => {
    if (error instanceof HttpError) return fail(c, error.status, error.code, error.message)
    if (error instanceof ZodError) {
      const problems = error.issues.map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      return fail(c, 400, 'invalid_request', problems.join('; '))
    }
    if (error instanceof SyntaxError) return fail(c, 400, 'invalid_json', 'The request body is not valid JSON.')
    if (error instanceof DatabaseTimeout) {
      c.get('log').warn('http.database_busy', { method: c.req.method, path: c.req.path, kind: error.kind, work: error.work })
      return fail(c, 503, 'database_busy', 'Legan is taking too long to answer. Try again in a minute.')
    }
    c.get('log').error('http.error', { method: c.req.method, path: c.req.path, error })
    return fail(c, 500, 'internal', 'Something went wrong on our side. Try again.')
  })
}

const usualSize = ({ clock }: Platform) => bodySize(() => new HttpError(413, 'too_large', TOO_LARGE), () => clock.now().getTime())

function agentsApp(handles: readonly ModuleHandle[], platform: Platform): Hono<Env> {
  const app = new Hono<Env>()
  answered(app, platform)
  app.use('/oauth/*', async (c, next) => {
    await next()
    const { status } = c.res
    if (c.error && c.req.path === '/' && (status === 429 || status === 503)) c.res = c.json({ error: 'temporarily_unavailable' }, status)
  })
  app.use(mcpHostGuard(platform, (status, code, message) => new HttpError(status, code, message)))
  app.use('/mcp/*', takesUpTo(1_000_000))
  app.use('/oauth/*', takesUpTo(64 * 1024))
  app.use(usualSize(platform))
  for (const handle of handles) handle.direct?.(app)
  return app
}

export function createApp(modules: readonly Module[], platform: Platform): Hono<Env> {
  const handles = startModules(modules, platform)
  const app = new Hono<Env>()

  const { mode, host } = platform.config.mcp
  if (mode !== 'off' && host) {
    const agents = agentsApp(handles, platform)
    app.use(async (c, next) => (hostOf(c.req.header('host')) === host ? agents.fetch(c.req.raw) : next()))
  }
  answered(app, platform)
  app.use(runnerHostGuard(platform, handles, { nothing }))
  app.use(edgeGuard(platform.config.edgeSecret))
  app.use(browserMutationGuard(platform.config))
  app.use(usualSize(platform))
  app.use(responseCompression())
  app.use((c, next) => /^[^?]*%00/.test(c.req.url) ? Promise.resolve(fail(c, 404, 'not_found', 'Nothing is here.')) : next())

  const api = new Hono<Env>()
  api.get('/health', async c => {
    const ok = await platform.db.ping()
    return c.json({ ok, version: platform.config.version, db: ok ? 'ok' : 'unreachable' }, ok ? 200 : 503)
  })
  for (const handle of handles) handle.routes?.(api)
  app.route('/api', api)
  return app
}
