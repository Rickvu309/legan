import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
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
}

const DEVICE_RULES = [
  ['unknown_device', who => !who],
  ['subnet_router', who => who.routes.length > 0],
  ['not_its_address', (who, from) => !who.addresses.includes(from)],
  ['tagged', who => who.tagged],
  ['other_device', (who, _, { device }) => who.id !== device.id],
  ['other_user', (who, _, { device }) => who.user !== device.user],
]

export const brokenRule = (who, from, device) => DEVICE_RULES.find(([, broken]) => broken(who, from, { device }))?.[0] ?? null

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
      if (known) known.asked = moment()
      asking.set(from, whois(from).then(who => {
        const at = moment()
        kept.set(from, { who, at, asked: at })
        return who
      }).finally(() => asking.delete(from)))
    }
    return asking.get(from)
  }
  return async from => {
    for (const [address, { who, at }] of kept) if (!younger(who ? keepMs : askMs, at)) kept.delete(address)
    const known = kept.get(from)
    if (!known) return ask(from)
    if (!younger(askMs, known.asked)) ask(from).catch(() => {})
    return known.who
  }
}

export function createAdmission({ callers, network, limits, log, seen, wrong = WRONG, fresh = FRESH }) {
  const tries = createTries(wrong)
  const deviceAt = createDevices(network.whois, fresh)
  const open = new Map()
  const said = new Map()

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

  return async function admit(req) {
    const from = plainAddress(req.socket.remoteAddress)
    const key = keyOf(req.headers)
    const caller = holderOf(key, callers())
    const full = tries.full(from)
    if (full && !caller) return refused(429, 'too_many_tries')
    const turnAway = reason => {
      if (full) return refused(429, reason, caller)
      tries.add(from)
      return refused(401, reason, caller)
    }
    const path = pathOf(req.headers)
    if (path) return turnAway(path)
    let who
    try {
      who = await deviceAt(from)
    } catch {
      return refused(503, 'tailscale_silent')
    }
    const reason = caller ? brokenRule(who, from, caller.device) : key ? 'wrong_key' : 'no_key'
    if (reason) return turnAway(reason)
    const running = open.get(caller.id) ?? 0
    if (running >= limits.each) return refused(429, 'busy', caller)
    open.set(caller.id, running + 1)
    seen.used(caller.id)
    let finished = false
    return {
      caller,
      done() {
        if (finished) return
        finished = true
        const left = open.get(caller.id) - 1
        if (left) open.set(caller.id, left)
        else open.delete(caller.id)
      },
    }
  }
}
