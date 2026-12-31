import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import type { Context, MiddlewareHandler } from 'hono'
import type { AccountId } from './ids.ts'
import type { Env, Platform } from './module.ts'
import { createTurns } from './turns.ts'

const COUNT_EVERY_MS = 60_000
const WINDOW_MS = 60_000
const BODY_MS = 10_000
const PIECE_BYTES = 16 * 1024
const REMEMBERED = 10_000
const COUNTED = 100_000
const WAIT_MS = 3000
const LOOK_UPS = { each: 4, all: 8 }
const OF_CONNECTION = { tokens: 3, asks: 600, bodies: 2 }
const OF_PERSON = { asks: 1200, bodies: 4, bodiesOfAll: 1024 }
const PACE = { fromSeconds: 3, bytesPerSecond: 32 * 1024 }
const BEARER = /^Bearer +([\w-]{43})$/i

type Bodies = { each: number; all: number }
type Kind = { asks: number; bodies: Bodies }
type Holder = { person: AccountId; connection: string }
type Limit = (caller: string | null) => number

const CALLS: Kind = { asks: 1200, bodies: { each: 32, all: 1024 } }
const SIGN_INS: Kind = { asks: 300, bodies: { each: 32, all: 1024 } }
const REGISTRATIONS: Kind = { asks: 10, bodies: { each: 4, all: 32 } }

const OPEN: Readonly<Record<string, Kind>> = {
  'POST /mcp': CALLS,
  'GET /mcp': CALLS,
  'HEAD /mcp': CALLS,
  'DELETE /mcp': CALLS,
  'GET /.well-known/oauth-protected-resource': CALLS,
  'HEAD /.well-known/oauth-protected-resource': CALLS,
  'GET /.well-known/oauth-protected-resource/mcp': CALLS,
  'HEAD /.well-known/oauth-protected-resource/mcp': CALLS,
  'GET /.well-known/oauth-authorization-server': CALLS,
  'HEAD /.well-known/oauth-authorization-server': CALLS,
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

export function createLimit({ each, ms }: { each: number; ms: number }, now: () => number): Limit {
  let from = -Infinity
  const asked = new Map<string, number>()
  return caller => {
    const at = now()
    if (at < from || at >= from + ms) {
      from = at
      asked.clear()
    }
    const before = caller === null ? 0 : (asked.get(caller) ?? 0)
    if (before >= each) return Math.ceil((from + ms - at) / 1000)
    if (caller !== null && (before || asked.size < COUNTED)) asked.set(caller, before + 1)
    return 0
  }
}

function createPlaces({ each, all }: Bodies) {
  const open = new Map<() => void, () => void>()
  const held = new Map<string, number>()
  return (caller: string | null, giveWay: () => void): (() => void) | null => {
    const before = caller === null ? 0 : (held.get(caller) ?? 0)
    if (before >= each) return null
    const [oldest] = open
    if (oldest && open.size >= all) for (const end of oldest) end()
    const leave = () => {
      if (!open.delete(leave) || caller === null) return
      const rest = (held.get(caller) ?? 1) - 1
      if (rest) held.set(caller, rest)
      else held.delete(caller)
    }
    open.set(leave, giveWay)
    if (caller !== null) held.set(caller, (held.get(caller) ?? 0) + 1)
    return leave
  }
}

function arriving(body: ReadableStream<Uint8Array>, enter: (giveWay: () => void) => Promise<{ leave: () => void; isPaced: boolean } | null>, broken: (how: 'full' | 'late' | 'cut') => Error) {
  const reader = body.getReader()
  let place: Awaited<ReturnType<typeof enter>> = null
  let timer: NodeJS.Timeout | undefined
  let pace: NodeJS.Timeout | undefined
  let isOver = false
  let arrived = 0
  const end = () => {
    isOver = true
    clearTimeout(timer)
    clearInterval(pace)
    place?.leave()
  }
  const tooSlow = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    end()
    controller.error(broken('late'))
  }
  const watch = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    let seconds = 0
    pace = setInterval(() => {
      seconds++
      if (seconds >= PACE.fromSeconds && arrived < seconds * PACE.bytesPerSecond) tooSlow(controller)
    }, 1000)
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(() => tooSlow(controller), BODY_MS)
    },
    async pull(controller) {
      if (!place) {
        place = await enter(() => tooSlow(controller))
        if (isOver) return place?.leave()
        if (!place) {
          end()
          return controller.error(broken('full'))
        }
        if (place.isPaced) watch(controller)
      }
      const piece = new Uint8Array(PIECE_BYTES)
      let filled = 0
      const pass = () => { if (filled) controller.enqueue(piece.subarray(0, filled)) }
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (isOver) return
          arrived += value?.byteLength ?? 0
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
  const sharesOf = ({ asks, bodies }: Kind) => ({ wait: createLimit({ each: asks, ms: WINDOW_MS }, now), enter: createPlaces(bodies) })
  const kinds = new Map([CALLS, SIGN_INS, REGISTRATIONS].map(kind => [kind, sharesOf(kind)]))
  const open = new Map(Object.entries(OPEN).map(([route, kind]) => [route, kinds.get(kind)]))
  const ofConnection = createLimit({ each: OF_CONNECTION.asks, ms: WINDOW_MS }, now)
  const ofPerson = createLimit({ each: OF_PERSON.asks, ms: WINDOW_MS }, now)
  const lookUps = createTurns(WAIT_MS)
  const uploads = createTurns(WAIT_MS)
  const known = new Map<string, Holder>()
  const remember = (key: string, holder: Holder) => {
    if (!known.delete(key)) {
      const [oldest] = known.keys()
      const [oldestOfConnection, ...others] = [...known].flatMap(([other, { connection }]) => (connection === holder.connection ? [other] : []))
      if (oldestOfConnection && others.length + 1 >= OF_CONNECTION.tokens) known.delete(oldestOfConnection)
      else if (oldest && known.size >= REMEMBERED) known.delete(oldest)
    }
    known.set(key, holder)
  }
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
  const later = (c: Context<Env>, seconds: number, status = 429) => {
    limited++
    c.header('retry-after', String(seconds))
    return refuse(c, status, 'too_many_requests', `Too many requests. Try again in ${seconds} seconds.`)
  }
  return async (c, next) => {
    const { method, raw } = c.req
    const { headers } = raw
    const { pathname } = new URL(c.req.url)
    const kind = open.get(`${method} ${pathname}`)
    if (!kind) throw refuse(c, 404, 'not_found', 'Nothing is here.')
    if (headers.has('origin')) throw refuse(c, 403, 'origin_refused', 'This address is for agents. A web page can’t use it.')
    if (headers.has('cookie') && method !== 'GET' && method !== 'HEAD') throw refuse(c, 403, 'cookie_refused', 'This address is for agents. It takes no cookies.')
    const caller = callerOf(headers.get('x-real-ip') ?? '')
    const said = headers.get('authorization')
    const token = (said && BEARER.exec(said)?.[1]) || null
    const key = token && createHash('sha256').update(token).digest('base64url')
    const holder = key && pathname === '/mcp' ? known.get(key) : undefined
    const wait = holder ? 0 : kind.wait(caller)
    if (wait) throw later(c, wait)
    const dropped = [...headers.keys()].filter(header => !KEPT.test(header))
    for (const header of dropped) headers.delete(header)
    if (caller === null) headers.delete('x-real-ip')
    else headers.set('x-real-ip', caller)
    let signedIn = holder
    c.set('token', token)
    const count = ({ person, connection }: Holder) => {
      const seconds = ofConnection(connection) || ofPerson(person)
      if (seconds) throw later(c, seconds)
    }
    c.set('found', async look => {
      if (holder) count(holder)
      const network = `look-ups of ${caller}`
      const leave = holder ? () => {} : await lookUps(network, [[network, LOOK_UPS.each], ['look-ups', LOOK_UPS.all]], raw.signal)
      if (!leave) throw later(c, WAIT_MS / 1000)
      const grant = await look().finally(leave)
      if (!grant) {
        if (key) known.delete(key)
        return null
      }
      signedIn = { person: grant.person, connection: grant.id }
      if (!holder) count(signedIn)
      if (key) remember(key, signedIn)
      return grant
    })
    const body = raw.body && arriving(raw.body, async giveWay => {
      if (!signedIn) {
        const leave = kind.enter(caller, giveWay)
        return leave && { leave, isPaced: false }
      }
      const { person, connection } = signedIn
      const leave = await uploads(person, [[connection, OF_CONNECTION.bodies], [person, OF_PERSON.bodies], ['bodies', OF_PERSON.bodiesOfAll]], raw.signal)
      return leave && { leave, isPaced: true }
    }, how => {
      if (how === 'cut') return refuse(c, 400, 'cut_off', 'The request ended before all of it arrived. Send it again.')
      if (pathname.startsWith('/oauth/')) return later(c, BODY_MS / 1000, 503)
      return how === 'full' ? later(c, BODY_MS / 1000) : refuse(c, 408, 'too_slow', 'The request took too long to arrive. Send it again.')
    })
    if (body) c.req.raw = new Request(raw, { body: body.stream, duplex: 'half' } as RequestInit)
    try {
      await next()
    } finally {
      body?.end()
    }
  }
}
