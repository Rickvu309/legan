import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { ZodError } from 'zod'
import type { Secret } from './config.ts'
import { newId } from './ids.ts'
import { startModules, type Env, type Module, type Platform } from './module.ts'

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }

export type ErrorBody = { error: { code: string; message: string } }

// Throw it from a route to answer with { error: { code, message } }. The message is shown to people, so keep secrets out.
export class HttpError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const BODY_TYPES = new Set(['application/json', 'multipart/form-data'])

// A browser mutation is one that carries an Origin or a Cookie and no bearer token. It must come from the site
// and carry JSON, or multipart for an upload. Runner requests (bearer token) and webhooks (neither header) pass;
// their routes check their own credentials.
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

// With EDGE_SECRET set, only requests through the legan.app Worker are served: anything else gets the same 404 as an
// unknown path. Health is exempt, since Railway's health check calls the service directly. The site origin always
// comes from config, never from Host: behind the Worker, Host is the backend's own Railway address.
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

// Builds the HTTP app: starts each module in order, mounts its routes under /api, and adds the health route,
// request ids, the browser mutation guard and the error envelope.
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
    log.info('http.request', { method: c.req.method, path: c.req.path, status: c.res.status, ms: Math.round(performance.now() - start) })
  })
  app.use(edgeGuard(platform.config.edgeSecret))
  app.use(browserMutationGuard(platform.config.siteOrigin))

  const api = new Hono<Env>()
  api.get('/health', async c => {
    const ok = await platform.db.ping()
    return c.json({ ok, version, db: ok ? 'ok' : 'unreachable' }, ok ? 200 : 503)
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
