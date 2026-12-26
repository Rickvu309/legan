import { uptime } from 'node:os'
import { bootOf } from './family.mjs'
import { OWN } from './hub-wire.mjs'

const MOST = 1e15
const SOON_S = 2
export const MOST_COUNTED = 8
const HEARD_MINUTES = 60
const HEARD_MS = HEARD_MINUTES * 60_000
const BOOT_AGAIN_MS = 60_000
export const HEARD_WORDS = `${HEARD_MINUTES} minutes`
const WHOLE = /^[1-9]\d{0,14}$/

const isWhole = value => Number.isSafeInteger(value) && value > 0 && value <= MOST
export const isLimit = limit => limit === null || (typeof limit === 'object'
  && (limit.tokens === null || (isWhole(limit.tokens?.max) && ['day', 'week'].includes(limit.tokens.per)))
  && (limit.requests === null || isWhole(limit.requests))
  && (limit.tokens !== null || limit.requests !== null))

let boot = null
let askAgainAt = -Infinity
export function learnBoot() {
  if (boot !== null || process.platform === 'win32' || performance.now() < askAgainAt) return
  boot = bootOf()
  askAgainAt = performance.now() + BOOT_AGAIN_MS
}
function upFor() {
  try {
    return Math.round(uptime() * 1000)
  } catch {
    return null
  }
}
const clocks = () => ({ wall: Date.now(), up: upFor(), boot })
export function moment() {
  learnBoot()
  return clocks()
}
export const isMoment = at => Number.isFinite(at?.wall) && Number.isFinite(at.up) && typeof at.boot === 'string' && at.boot !== ''
const within = passed => passed >= 0 && passed < HEARD_MS
export function isHeard(at) {
  const now = clocks()
  return isMoment(at) && isMoment(now) && at.boot === now.boot && within(now.wall - at.wall) && within(now.up - at.up)
}

export const NOT_HEARD = {
  status: 503, headers: { [OWN]: 'not_heard' },
  message: `The hub has not heard from Legan for ${HEARD_WORDS}, so it answers no teammate now. It goes on by itself when it has. If that takes long, ask the hub’s owner to check that its computer is online and Legan runs there.`,
}

const figure = number => number.toLocaleString('en-GB')
const dayOf = date => [String(date.getFullYear()).padStart(4, '0'), ...[date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0'))].join('-')
const later = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export function windowOf(per, now) {
  const first = later(now, per === 'week' ? -((now.getDay() + 6) % 7) : 0)
  const until = later(first, per === 'week' ? 7 : 1)
  return { from: dayOf(first), to: dayOf(later(until, -1)), until }
}

export const idsOf = ({ guest, before = [] }) => [guest, ...before]

function readNumber(option, text) {
  if (!WHOLE.test(text ?? '')) throw new Error(`Nothing was changed. After ${option}, type a whole number above 0, without spaces, dots or commas.`)
  return Number(text)
}

export function readLimit(words) {
  const start = words.findIndex(word => word.startsWith('--'))
  const name = (start < 0 ? words : words.slice(0, start)).join(' ').trim()
  const given = new Map()
  const rest = start < 0 ? [] : [...words.slice(start)]
  while (rest.length) {
    const option = rest.shift()
    if (!['--tokens', '--per', '--requests', '--none'].includes(option) || given.has(option)) return null
    given.set(option, option === '--none' || rest.shift())
  }
  if (!name || (given.has('--none') && given.size > 1)) return null
  if (given.has('--none')) return { name, none: true }
  if (!given.size) return { name }
  if (given.has('--tokens') !== given.has('--per') || (given.has('--per') && !['day', 'week'].includes(given.get('--per')))) throw new Error('Nothing was changed. A limit of tokens needs both: --tokens <n> --per day, or --tokens <n> --per week.')
  return {
    name,
    set: {
      ...(given.has('--tokens') && { tokens: { max: readNumber('--tokens', given.get('--tokens')), per: given.get('--per') } }),
      ...(given.has('--requests') && { requests: readNumber('--requests', given.get('--requests')) }),
    },
  }
}

export const limitWords = ({ tokens, requests }) => [
  tokens && `${figure(tokens.max)} token${tokens.max === 1 ? '' : 's'} a ${tokens.per}`,
  requests && `${figure(requests)} request${requests === 1 ? '' : 's'} at once`,
].filter(Boolean).join(' and ')

const startsAgain = until => `00:00 on ${until.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`

export const usedWords = ({ tokens: { per } }, used) => used
  ? `Used ${per === 'day' ? 'today' : 'this week'}: ${figure(used.tokens)} token${used.tokens === 1 ? '' : 's'}. ${used.reached ? 'The limit is reached, and new requests work again' : 'The count starts again'} at ${startsAgain(new Date(used.until))}.`
  : 'The count of tokens can’t be saved or read, so the hub answers no new requests of this person. Make sure that this computer’s disk has room, then type “legan hub off” and after it “legan hub on”.'

const UNKNOWN = {
  status: 503, headers: { [OWN]: 'person_unknown', 'x-should-retry': 'false' },
  message: 'The hub can’t check your limit now, so it takes no new requests from you. Ask the hub’s owner to look at it.',
}

const reached = ({ per }, until) => ({
  status: 429, headers: { [OWN]: 'person_limit', 'x-legan-until': until.toISOString(), 'x-should-retry': 'false' },
  message: `You have used the tokens that the hub’s owner allows you for ${per === 'day' ? 'today' : 'this week'}. New requests work again at ${startsAgain(until)}, on the clock of the hub’s computer. If you need more, ask the hub’s owner.`,
})

const busy = most => ({
  status: 429, headers: { [OWN]: 'person_busy', 'retry-after': String(SOON_S) },
  message: `The hub answers at most ${figure(most)} of your requests at once. Try again when one has finished.`,
})

export function createGuard({ limits, spent, now = () => new Date() }) {
  const running = new Map()

  async function overTokens(entry) {
    const { tokens } = entry.limit
    if (!tokens) return null
    const { from, to, until } = windowOf(tokens.per, now())
    const used = await spent(idsOf(entry), { from, to })
    if (used === null) return UNKNOWN
    return used >= tokens.max ? { ...reached(tokens, until), until } : null
  }

  const entryOf = ({ id }) => limits().find(({ guest, limit }) => guest === id && limit)

  async function again(caller) {
    if (!caller.guest) return null
    const entry = entryOf(caller)
    if (!limits.isSound()) return UNKNOWN
    return entry ? overTokens(entry) : null
  }

  return {
    again,
    async enter(caller) {
      const refused = await again(caller)
      if (refused) return { refused }
      const { tokens, requests } = (caller.guest && entryOf(caller)?.limit) || {}
      const most = requests ?? (tokens ? MOST_COUNTED : null)
      if (!most) return { leave() {} }
      const open = running.get(caller.id) ?? 0
      if (open >= most) return { refused: busy(most) }
      running.set(caller.id, open + 1)
      return {
        tokens: !!tokens,
        leave() {
          const left = running.get(caller.id) - 1
          if (left) running.set(caller.id, left)
          else running.delete(caller.id)
        },
      }
    },
    async limited(caller) {
      const entry = entryOf(caller)
      const until = entry && (await overTokens(entry))?.until
      return until ? { until: until.toISOString() } : null
    },
  }
}
