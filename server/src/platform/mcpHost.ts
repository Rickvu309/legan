import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import type { Context, MiddlewareHandler } from 'hono'
import type { AccountId } from './ids.ts'
import type { Env, Platform } from './module.ts'

const COUNT_EVERY_MS = 60_000
const WINDOW_MS = 60_000
const BODY_MS = 10_000
const PIECE_BYTES = 16 * 1024
const REMEMBERED = 10_000

type Share = { each: number; all: number }
type Kind = { asks: Share; bodies: Share }

const CALLS: Kind = { asks: { each: 1200, all: 12_000 }, bodies: { each: 32, all: 128 } }
const SIGN_INS: Kind = { asks: { each: 300, all: 3000 }, bodies: { each: 32, all: 1024 } }
const REGISTRATIONS: Kind = { asks: { each: 10, all: 60 }, bodies: { each: 4, all: 32 } }

const OPEN: Readonly<Record<string, Kind>> = {
  'POST /mcp': CALLS,
  'GET /mcp': CALLS,
  'HEAD /mcp': CALLS,
  'DELETE /mcp': CALLS,
  'GET /.well-known/oauth-protected-resource': CALLS,
  'GET /.well-known/oauth-protected-resource/mcp': CALLS,
  'GET /.well-known/oauth-authorization-server': CALLS,
  'POST /oauth/register': REGISTRATIONS,
  'POST /oauth/token': SIGN_INS,
  'POST /oauth/revoke': SIGN_INS,
}

const KEPT = /^(accept|authorization|connection|content-length|content-type|host|last-event-id|mcp-[a-z0-9-]+|transfer-encoding|user-agent|x-real-ip)$/

const HOLDS_IPV4 = new Set(['0:0:0:0:0:ffff', '64:ff9b:0:0:0:0'])

export function callerOf(said: string): string | null {
  const version = isIP(said)
  if (version !== 6) return version ? said : null
  if (said.includes('%')) return null
  const [head = '', tail = ''] = new URL(`http://[${said}]`).hostname.slice(1, -1).split('::').map(half => half.split(':').filter(Boolean))
  const groups = [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail]
  const ipv4 = (at: number) => groups.slice(at, at + 2).flatMap(group => [Number.parseInt(group, 16) >> 8, Number.parseInt(group, 16) & 255]).join('.')
  if (HOLDS_IPV4.has(groups.slice(0, 6).join(':'))) return ipv4(6)
  return groups[0] === '2002' ? ipv4(1) : `${groups.slice(0, 4).join(':')}::`
}

export function createLimit({ each, all, ms }: { each: number; all: number; ms: number }, now: () => number): (caller: string | null) => number {
  let from = -Infinity
  let total = 0
  const asked = new Map<string, number>()
  return caller => {
    const at = now()
    if (at < from || at >= from + ms) {
      from = at
      total = 0
      asked.clear()
    }
    const before = caller === null ? 0 : (asked.get(caller) ?? 0)
    if (before >= each || total >= all) return Math.ceil((from + ms - at) / 1000)
    if (caller !== null) asked.set(caller, before + 1)
    total++
    return 0
  }
}

function createPlaces({ each, all }: Share) {
  let open = 0
  const held = new Map<string, number>()
  return (caller: string | null): (() => void) | null => {
    const before = caller === null ? 0 : (held.get(caller) ?? 0)
    if (before >= each || open >= all) return null
    open++
    if (caller !== null) held.set(caller, before + 1)
    let isLeft = false
    return () => {
      if (isLeft) return
      isLeft = true
      open--
      if (caller === null) return
      const rest = (held.get(caller) ?? 1) - 1
      if (rest) held.set(caller, rest)
      else held.delete(caller)
    }
  }
}

function arriving(body: ReadableStream<Uint8Array>, enter: () => (() => void) | null, broken: (how: 'full' | 'late' | 'cut') => Error) {
  const reader = body.getReader()
  let leave: (() => void) | null = null
  let timer: NodeJS.Timeout | undefined
  let isOver = false
  const end = () => {
    isOver = true
    clearTimeout(timer)
    leave?.()
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(() => {
        end()
        controller.error(broken('late'))
      }, BODY_MS)
    },
    async pull(controller) {
      leave ??= enter()
      if (!leave) {
        end()
        return controller.error(broken('full'))
      }
      const piece = new Uint8Array(PIECE_BYTES)
      let filled = 0
      const pass = () => { if (filled) controller.enqueue(piece.subarray(0, filled)) }
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (isOver) return
          if (done) {
            end()
            pass()
            return controller.close()
          }
          if (filled + value.byteLength > PIECE_BYTES) {
            pass()
            return controller.enqueue(value)
          }
          piece.set(value, filled)
          filled += value.byteLength
        }
      } catch {
        if (isOver) return
        end()
        controller.error(broken('cut'))
      }
    },
    cancel: end,
  }, { highWaterMark: 0 })
  return { stream, end }
}

export function mcpHostGuard({ config, clock, log, every }: Platform, refusal: (status: number, code: string, message: string) => Error): MiddlewareHandler<Env> {
  const now = () => clock.now().getTime()
  const sharesOf = ({ asks, bodies }: Kind) => ({ wait: createLimit({ ...asks, ms: WINDOW_MS }, now), enter: createPlaces(bodies) })
  const kinds = new Map([CALLS, SIGN_INS, REGISTRATIONS].map(kind => [kind, sharesOf(kind)]))
  const open = new Map(Object.entries(OPEN).map(([route, kind]) => [route, kinds.get(kind)]))
  const known = sharesOf(CALLS)
  const people = new Map<string, AccountId>()
  let refused = 0
  let limited = 0
  every(COUNT_EVERY_MS, () => {
    if (refused) log.info('http.refused', { host: config.mcp.host, count: refused, limited })
    refused = limited = 0
  })
  const refuse = (c: Context<Env>, status: number, code: string, message: string) => {
    refused++
    c.set('atMcpHost', 'refused')
    return refusal(status, code, message)
  }
  const later = (c: Context<Env>, seconds: number) => {
    limited++
    c.header('retry-after', String(seconds))
    return refuse(c, 429, 'too_many_requests', `Too many requests. Try again in ${seconds} seconds.`)
  }
  return async (c, next) => {
    const { method, raw } = c.req
    const { headers } = raw
    const kind = open.get(`${method} ${new URL(c.req.url).pathname}`)
    if (!kind) throw refuse(c, 404, 'not_found', 'Nothing is here.')
    if (headers.has('origin')) throw refuse(c, 403, 'origin_refused', 'This address is for agents. A web page can’t use it.')
    if (headers.has('cookie') && method !== 'GET' && method !== 'HEAD') throw refuse(c, 403, 'cookie_refused', 'This address is for agents. It takes no cookies.')
    const caller = callerOf(headers.get('x-real-ip') ?? '')
    const said = kind === kinds.get(CALLS) ? headers.get('authorization') : null
    const token = said && createHash('sha256').update(said).digest('base64url')
    const holder = undefined
    const wait = holder ? 0 : kind.wait(caller)
    if (wait) throw later(c, wait)
    const dropped = [...headers.keys()].filter(header => !KEPT.test(header))
    for (const header of dropped) headers.delete(header)
    if (caller === null) headers.delete('x-real-ip')
    else headers.set('x-real-ip', caller)
    let person: AccountId | undefined
    const seconds0 = false
    c.set('known', who => {
      if (seconds0) person = who
      if (token) people.set(token, who)
      const [oldest] = people.keys()
      if (oldest && people.size > REMEMBERED) people.delete(oldest)
      const seconds = known.wait(who)
      if (seconds) throw later(c, seconds)
    })
    const body = raw.body && arriving(raw.body, () => {
      const who = person ?? holder
      return who ? known.enter(who) : kind.enter(caller)
    }, how => {
      if (how === 'full') return later(c, BODY_MS / 1000)
      return how === 'late'
        ? refuse(c, 408, 'too_slow', 'The request took too long to arrive. Send it again.')
        : refuse(c, 400, 'cut_off', 'The request ended before all of it arrived. Send it again.')
    })
    if (body) c.req.raw = new Request(raw, { body: body.stream, duplex: 'half' } as RequestInit)
    try {
      await next()
    } finally {
      body?.end()
      if (token && !person) people.delete(token)
    }
  }
}
