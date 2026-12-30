import type { Context, MiddlewareHandler } from 'hono'
import type { Env, Platform } from './module.ts'

const COUNT_EVERY_MS = 60_000
const WINDOW_MS = 60_000

const CALLS = { each: 1200, all: 12_000 }
const SIGN_INS = { each: 300, all: 3000 }

const OPEN: Readonly<Record<string, typeof CALLS>> = {
  'POST /mcp': CALLS,
  'GET /mcp': CALLS,
  'HEAD /mcp': CALLS,
  'DELETE /mcp': CALLS,
  'GET /.well-known/oauth-protected-resource': CALLS,
  'GET /.well-known/oauth-protected-resource/mcp': CALLS,
  'GET /.well-known/oauth-authorization-server': CALLS,
  'POST /oauth/register': SIGN_INS,
  'POST /oauth/token': SIGN_INS,
  'POST /oauth/revoke': SIGN_INS,
}

const KEPT = /^(accept|accept-encoding|authorization|connection|content-length|content-type|host|last-event-id|mcp-[a-z0-9-]+|transfer-encoding|user-agent|x-real-ip)$/

type Answers = {
  nothing(c: Context<Env>): Response
  fail(c: Context<Env>, status: number, code: string, message: string): Response
}

function createLimit({ each, all }: typeof CALLS, now: () => number) {
  let from = -Infinity
  let total = 0
  const asked = new Map<string, number>()
  return (address: string): number => {
    const at = now()
    if (at < from || at >= from + WINDOW_MS) {
      from = at
      total = 0
      asked.clear()
    }
    const before = asked.get(address) ?? 0
    if (before >= each || total >= all) return Math.ceil((from + WINDOW_MS - at) / 1000)
    asked.set(address, before + 1)
    total++
    return 0
  }
}

export function mcpHostGuard({ config, clock, log, every }: Platform, { nothing, fail }: Answers): MiddlewareHandler<Env> {
  const now = () => clock.now().getTime()
  const limits = new Map([CALLS, SIGN_INS].map(limit => [limit, createLimit(limit, now)]))
  const open = new Map(Object.entries(OPEN).map(([route, limit]) => [route, limits.get(limit)]))
  let refused = 0
  let limited = 0
  every(COUNT_EVERY_MS, () => {
    if (refused) log.info('http.refused', { host: config.mcp.host, count: refused, limited })
    refused = limited = 0
  })
  const refuse = (c: Context<Env>, answer: Response) => {
    refused++
    c.set('atMcpHost', 'refused')
    return answer
  }
  return async (c, next) => {
    const { method, raw: { headers } } = c.req
    const limit = open.get(`${method} ${new URL(c.req.url).pathname}`)
    if (!limit) return refuse(c, nothing(c))
    if (headers.has('origin')) return refuse(c, fail(c, 403, 'origin_refused', 'This address is for agents. A web page can’t use it.'))
    if (headers.has('cookie') && method !== 'GET' && method !== 'HEAD') return refuse(c, fail(c, 403, 'cookie_refused', 'This address is for agents. It takes no cookies.'))
    const wait = limit(headers.get('x-real-ip')?.trim().slice(0, 64) || 'unknown')
    if (wait) {
      limited++
      c.header('retry-after', String(wait))
      return refuse(c, fail(c, 429, 'too_many_requests', `Too many requests. Try again in ${wait} seconds.`))
    }
    const dropped = [...headers.keys()].filter(header => !KEPT.test(header))
    for (const header of dropped) headers.delete(header)
    return next()
  }
}
