import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { HEARD_WORDS, NOT_HEARD } from './hub-limits.mjs'
import { MODEL_PATH, OWN, WAITS, chosenIn } from './hub-wire.mjs'
import { plain } from './proxy-wire.mjs'
import { plainAddress } from './tailscale.mjs'

const KEY = /^lgh_[A-Za-z0-9_-]{43}$/
const BEARER = /^Bearer +(\S+)$/i
const WRONG = { max: 10, ms: 60_000 }
const FRESH = { askMs: 30_000, keepMs: 60_000 }
const SAME_LINE_MS = 30_000

const WORDS = {
  no_key: 'it brought no key',
  wrong_key: 'its key is not one of this hub’s',
  unsure: 'a list of the hub’s teammates can’t be read, so nobody can say whose key or code it is',
  wrong_code: 'it brought no code that this hub takes',
  forwarded: 'it came through Tailscale’s Funnel or serve',
  browser: 'it came from a web page',
  unknown_device: 'Tailscale doesn’t know the device',
  subnet_router: 'it came through a device that routes another network',
  not_its_address: 'the address isn’t the device’s own',
  tagged: 'the device has a tag, so it belongs to nobody',
  other_device: 'the key belongs to another device',
  other_user: 'the device belongs to another Tailscale user',
  too_many_tries: 'too many requests without a valid key came from one address',
  tailscale_silent: 'Tailscale did not say who is calling',
  busy: 'it has too many requests open at once',
  not_heard: `this hub has not heard from Legan for ${HEARD_WORDS}, so it answers no teammate until it has`,
  [WAITS]: 'this hub has just started or its computer slept, and it waits to hear from Legan',
}

const NOT_YET = {
  status: 503, headers: { [OWN]: WAITS },
  message: 'The hub has just started or its computer slept, and it waits to hear from Legan. Try again in a moment.',
}

const FOR_NOW = new Set(['unsure', 'unknown_device'])

const ANY_DEVICE = [
  ['unknown_device', who => !who],
  ['subnet_router', who => who.routes.length > 0],
  ['not_its_address', (who, from) => !who.addresses.includes(from)],
]
const DEVICE_RULES = [
  ...ANY_DEVICE,
  ['tagged', (who, _, { device }) => who.tagged && device.tag !== true],
  ['other_device', (who, _, { device }) => who.id !== device.id],
  ['other_user', (who, _, { device }) => who.user !== device.user || (device.tag === true && !who.tagged)],
]

const firstBroken = (rules, who, from, device) => rules.find(([, broken]) => broken(who, from, { device }))?.[0] ?? null
export const brokenRule = (who, from, device) => firstBroken(DEVICE_RULES, who, from, device)
export const strangerRule = (who, from) => firstBroken(ANY_DEVICE, who, from)

const moment = () => ({ wall: Date.now(), up: performance.now() })

function younger(than, at) {
  const now = moment()
  const wall = now.wall - at.wall
  return wall >= 0 && wall < than && now.up - at.up < than
}

export function createHubCheck(network, { keepMs = 30_000, silentMs = 5000, againMs = 500 } = {}) {
  const kept = new Map()

  async function whoIs(address) {
    const known = kept.get(address)
    if (known && younger(keepMs, known.at)) return known.who
    kept.delete(address)
    const at = moment()
    const [own, who] = await Promise.all([network.address(), network.whois(address)]).catch(() => [])
    if (!own || !who) return null
    kept.set(address, { who, at })
    return who
  }

  return async function isHub(host, device, going = () => true) {
    const address = plainAddress(host)
    if (!network.allowed(address)) return false
    const until = performance.now() + silentMs
    while (true) {
      const who = await whoIs(address)
      if (who) return !brokenRule(who, address, device)
      if (performance.now() + againMs >= until || !going()) return false
      await sleep(againMs)
      if (!going()) return false
    }
  }
}

export const hashOf = key => createHash('sha256').update(key).digest('hex')

export function newKey() {
  const key = `lgh_${randomBytes(32).toString('base64url')}`
  return { key, hash: hashOf(key) }
}

function keyOf(headers) {
  const keys = new Set([headers['x-api-key'], BEARER.exec(headers.authorization ?? '')?.[1]].filter(key => KEY.test(key)))
  return keys.size === 1 ? [...keys][0] : null
}

function holderOf(key, callers) {
  const hash = Buffer.from(hashOf(key ?? ''), 'hex')
  return callers.filter(caller => timingSafeEqual(Buffer.from(caller.hash, 'hex'), hash))[0] ?? null
}

function pathOf(headers) {
  if (Object.keys(headers).some(name => name.startsWith('tailscale-'))) return 'forwarded'
  return headers.origin === undefined ? null : 'browser'
}

function createTries({ max, ms }) {
  const tries = new Map()
  return {
    full(from) {
      const since = performance.now() - ms
      for (const [who, at] of tries) if (at.at(-1) <= since) tries.delete(who)
      return (tries.get(from) ?? []).filter(at => at > since).length >= max
    },
    add: from => tries.set(from, [...(tries.get(from) ?? []), performance.now()].slice(-max)),
  }
}

function createDevices(whois, { askMs, keepMs }) {
  const kept = new Map()
  const asking = new Map()
  function ask(from) {
    if (!asking.has(from)) {
      const known = kept.get(from)
      const at = moment()
      if (known) known.asked = at
      asking.set(from, whois(from).then(who => {
        kept.set(from, { who, at, asked: at })
        return who
      }).finally(() => asking.delete(from)))
    }
    return asking.get(from)
  }
  const known = async from => {
    for (const [address, { who, at }] of kept) if (!younger(who ? keepMs : askMs, at)) kept.delete(address)
    const known = kept.get(from)
    if (!known) return ask(from)
    if (!younger(askMs, known.asked)) ask(from).catch(() => {})
    return known.who
  }
  return { known, ask }
}

export function createAdmission({ callers, unsure = () => false, shared = () => false, heard = () => false, wait = null, network, limits, log, seen, wrong = WRONG, fresh = FRESH }) {
  const tries = createTries(wrong)
  const devices = createDevices(network.whois, fresh)
  const open = new Map()
  const said = new Map()
  const knocking = new Set()

  function say(line) {
    const now = performance.now()
    for (const [old, at] of said) if (now - at >= SAME_LINE_MS) said.delete(old)
    if (said.has(line)) return
    said.set(line, now)
    log(line)
  }

  function refused(status, reason, caller = null) {
    if (caller) seen.refused(caller.id, reason)
    say(`hub: refused ${caller ? plain(caller.name, 100) : 'a request'}: ${WORDS[reason]}.`)
    return { status, reason }
  }

  const mayAnswer = async req => !wait || wait.isOver() || (chosenIn(req.url).url !== MODEL_PATH && await wait.held(req))

  const counts = ({ id, hash }) => callers().some(one => one.id === id && one.hash === hash)

  async function again(req, caller) {
    if (!await mayAnswer(req)) return { ...refused(NOT_YET.status, WAITS, caller), ...NOT_YET }
    return counts(caller) ? null : unsure() ? refused(503, 'unsure', caller) : refused(401, 'wrong_key', caller)
  }

  async function stranger(req) {
    const from = plainAddress(req.socket.remoteAddress)
    if (tries.full(from)) return refused(429, 'too_many_tries')
    if (knocking.has(from)) return refused(429, 'busy')
    knocking.add(from)
    const done = () => knocking.delete(from)
    const turnAway = (reason, status = 401) => {
      tries.add(from)
      return refused(status, reason)
    }
    const no = refusal => {
      done()
      return refusal
    }
    const path = pathOf(req.headers)
    if (path) return no(turnAway(path))
    if (!await mayAnswer(req)) return no(refused(NOT_YET.status, WAITS))
    if (shared() && !heard()) return no(refused(NOT_HEARD.status, 'not_heard'))
    let who
    try {
      who = await devices.ask(from)
    } catch {
      return no(refused(503, 'tailscale_silent'))
    }
    const reason = strangerRule(who, from)
    return reason ? no(turnAway(reason)) : { who, done, wrong: () => (unsure() ? turnAway('unsure', 503) : turnAway('wrong_code')).status }
  }

  async function admit(req) {
    const from = plainAddress(req.socket.remoteAddress)
    const key = keyOf(req.headers)
    const caller = holderOf(key, callers())
    const full = tries.full(from)
    if (full && !caller) return refused(429, 'too_many_tries')
    const turnAway = reason => {
      if (full) return refused(429, reason, caller)
      tries.add(from)
      return refused(FOR_NOW.has(reason) ? 503 : 401, reason, caller)
    }
    const path = pathOf(req.headers)
    if (path) return turnAway(path)
    let who
    try {
      who = await devices.known(from)
    } catch {
      return refused(503, 'tailscale_silent')
    }
    const reason = caller ? brokenRule(who, from, caller.device) : !key ? 'no_key' : unsure() ? 'unsure' : 'wrong_key'
    if (reason) return turnAway(reason)
    const running = open.get(caller.id) ?? 0
    if (running >= limits.each) return refused(429, 'busy', caller)
    open.set(caller.id, running + 1)
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      const left = open.get(caller.id) - 1
      if (left) open.set(caller.id, left)
      else open.delete(caller.id)
    }
    const no = refusal => {
      done()
      return refusal
    }
    if (!await mayAnswer(req)) return no({ ...refused(NOT_YET.status, WAITS, caller), ...NOT_YET })
    if (!counts(caller)) return no(turnAway(unsure() ? 'unsure' : 'wrong_key'))
    if (caller.guest && !heard()) return no({ ...refused(NOT_HEARD.status, 'not_heard', caller), ...NOT_HEARD })
    seen.used(caller.id)
    return { caller, done }
  }

  return Object.assign(admit, { stranger, again })
}
