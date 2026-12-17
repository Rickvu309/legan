import { createHash, timingSafeEqual } from 'node:crypto'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { ZodError } from 'zod'
import type { Secret } from './config.ts'
import { newId } from './ids.ts'
import { startModules, type Env, type Module, type Platform } from './module.ts'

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

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const BODY_TYPES = new Set(['application/json', 'multipart/form-data'])

function browserMutationGuard(siteOrigin: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!MUTATING.has(c.req.method) || /^Bearer\s+\S/i.test(c.req.header('authorization') ?? '')) return next()
    const origin = c.req.header('origin')
    if (origin === undefined && c.req.header('cookie') === undefined) return next()
    if (origin !== siteOrigin) throw new HttpError(403, 'origin_refused', 'This request must come from the Legan site.')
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
    if (c.req.path === '/api/health') return next()
    if (!timingSafeEqual(digest(c.req.header('x-legan-edge') ?? ''), want)) return fail(c, 404, 'not_found', 'Nothing is here.')
    return next()
  }
}

function fail(c: Context<Env>, status: number, code: string, message: string) {
  const body: ErrorBody = { error: { code, message } }
  return c.json(body, status as 400)
}

export function createApp(modules: readonly Module[], platform: Platform): Hono<Env> {
  const handles = startModules(modules, platform)
  const app = new Hono<Env>()

  app.use(async (c, next) => {
    const requestId = newId('req')
    const log = platform.log.child({ requestId })
    const start = performance.now()
    c.set('requestId', requestId)
    c.set('log', log)
    await next()
    c.header('x-request-id', requestId)
    if (platform.shutdown.aborted) c.header('connection', 'close')
    log.info('http.request', { method: c.req.method, path: c.req.path, status: c.res.status, ms: Math.round(performance.now() - start) })
  })
  app.use(edgeGuard(platform.config.edgeSecret))
  app.use(browserMutationGuard(platform.config.siteOrigin))

  const api = new Hono<Env>()
  api.get('/health', async c => {
    const ok = await platform.db.ping()
    return c.json({ ok, version: platform.config.version, db: ok ? 'ok' : 'unreachable' }, ok ? 200 : 503)
  })
  for (const handle of handles) handle.routes?.(api)
  app.route('/api', api)

  app.notFound(c => fail(c, 404, 'not_found', 'Nothing is here.'))
  app.onError((error, c) => {
    if (error instanceof HttpError) return fail(c, error.status, error.code, error.message)
    if (error instanceof ZodError) {
      const problems = error.issues.map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      return fail(c, 400, 'invalid_request', problems.join('; '))
    }
    if (error instanceof SyntaxError) return fail(c, 400, 'invalid_json', 'The request body is not valid JSON.')
    c.get('log').error('http.error', { method: c.req.method, path: c.req.path, error })
    return fail(c, 500, 'internal', 'Something went wrong on our side. Try again.')
  })
  return app
}
