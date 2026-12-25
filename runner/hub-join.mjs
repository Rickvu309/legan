import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Refused, Revoked } from './api.mjs'
import { alive, onlyMe, writePrivate } from './home.mjs'
import { brokenRule, hashOf, newKey } from './hub-callers.mjs'
import { isStill } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { plain } from './proxy-wire.mjs'
import { secretsOf } from './source.mjs'
import { plainAddress, splitAddress, withPort } from './tailscale.mjs'

const USED_STEP_MS = 15 * 60_000
const SILENT_MS = 2 * 60_000
const RETRY_MS = [2000, 5000, 10_000, 30_000]
const STATES = ['asked', 'offered', 'joined', 'refused']
const FINAL = ['hub_join_gone', 'hub_join_refused', 'hub_not_offered', 'hub_closed']

const REASONS = { unknown_device: 'not_found', subnet_router: 'subnet_router', not_its_address: 'subnet_router', tagged: 'tagged', other_device: 'other_device', other_user: 'other_user' }

const nameOf = (name, home) => plain(name, 100, home.secrets()) || 'A computer without a name'
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isText = value => typeof value === 'string' && value !== ''

function readWanted(answer) {
  const { rev, callers, join: own } = answer ?? {}
  const sound = isText(rev) && Array.isArray(callers)
    && callers.every(one => isText(one?.join) && isText(one.name) && isHash(one.hash) && isText(one.address) && STATES.includes(one.state))
    && (own === null || (isText(own?.id) && STATES.includes(own.state) && (own.hash === null || isHash(own.hash)) && isText(own.hub?.name) && typeof own.hub.address === 'string'))
  if (!sound) throw new Error('Legan gave an answer about the hub that can’t be read.')
  return { rev, callers, own }
}

export const useSecrets = home => secretsOf(hubUse(home).read() ?? {})

export function hubUse(home, { platform = process.platform, protect = onlyMe } = {}) {
  const name = 'hub-use.json'
  const file = join(home.home, name)
  function drop(start) {
    let left = []
    try { left = readdirSync(home.home).filter(one => one.startsWith(start)) } catch {}
    for (const one of left) rmSync(join(home.home, one), { force: true })
  }
  const clear = () => drop(name)
  function guard() {
    if (platform !== 'win32') return
    try {
      protect(file)
    } catch (error) {
      clear()
      throw error
    }
  }
  return {
    guard,
    read() {
      try {
        const use = JSON.parse(readFileSync(file, 'utf8'))
        return isText(use?.join) && isText(use.key) && isText(use.address) && isText(use.device?.id) && isText(use.device.user) ? use : null
      } catch {
        return null
      }
    },
    save(use) {
      home.ensure()
      writePrivate(file, use)
      guard()
    },
    clear,
    dropHalves: () => drop(`${name}.`),
  }
}

class Silent extends Error {}
class Ended extends Error {}

export function createHubJoin({ home, api, network, version = null, log, onChange = () => {}, onRevoked = () => {}, lookMs = 2000, retryMs = RETRY_MS, silentMs = SILENT_MS, platform = process.platform, protect, now = Date.now }) {
  const store = hubStore(home)
  const lists = store.lists(() => {})
  const file = hubUse(home, { platform, protect })
  const silent = new Map()
  let rev = null
  let state = null
  let known = null
  let ended = false
  let running = null
  let again = false
  let attempt = 0
  let retry
  let timer

  const going = () => { if (ended) throw new Ended() }
  const saveUse = use => { going(); file.save(use) }
  const saveJoined = list => {
    going()
    if (!isDeepStrictEqual(list, joinedNow())) store.saveJoined(list)
  }

  function joinedNow() {
    try {
      return store.joined()
    } catch {
      return null
    }
  }

  async function lookUp(address) {
    try {
      const own = await network.address()
      const me = own && await network.whois(own)
      if (me) return { own, me, who: await network.whois(address) }
    } catch {}
    throw new Silent()
  }

  async function check(address, device) {
    const at = plainAddress(address)
    if (!network.allowed(at)) return { reason: 'not_found' }
    const { own, me, who } = await lookUp(at)
    const broken = brokenRule(me, own, me) ?? brokenRule(who, at, { id: device?.id ?? who?.id, user: me.user })
    return broken ? { reason: REASONS[broken] } : { own, device: { id: who.id, user: who.user } }
  }

  async function checkInTime(name, address, device, patient) {
    try {
      const checked = await check(address, device)
      silent.delete(name)
      return checked
    } catch (error) {
      if (!(error instanceof Silent) || patient) throw error
      const { ms, at } = silent.get(name) ?? { ms: 0, at: now() }
      const heard = { ms: ms + Math.min(now() - at, retryMs.at(-1)), at: now() }
      silent.set(name, heard)
      if (heard.ms < silentMs) throw error
      return { reason: 'tailscale_off' }
    }
  }

  async function told(request) {
    try {
      await request()
      return true
    } catch (error) {
      if (!(error instanceof Refused) || !FINAL.includes(error.code)) throw error
      log(`hub: Legan didn’t take this step of a join (${error.code}).`)
      return false
    }
  }

  async function letIn({ join: id, name, hash, address, state: heard }) {
    const before = lists.joined().find(one => one.id === id)
    if (before?.hash !== hash) {
      const { reason, device } = platform === 'win32' ? { reason: 'windows_hub' } : await checkInTime(`${id} ${hash}`, address, before?.device, !!before)
      going()
      const others = lists.joined().filter(one => one.id !== id)
      if (reason) {
        await told(() => api.hub.answer({ join: id, refused: reason }))
        return saveJoined(others)
      }
      saveJoined([...others, { id, name: nameOf(name, home), hash, device, addedAt: new Date().toISOString() }])
      log('hub: a computer joined and may use this hub.')
    }
    if (heard === 'offered') await told(() => api.hub.answer({ join: id, joined: true }))
  }

  function letNoneBut(callers) {
    const ids = new Set(callers.map(one => one.join))
    if (joinedNow() === null || lists.joined().some(one => !ids.has(one.id))) saveJoined(lists.joined().filter(one => ids.has(one.id)))
  }

  async function forget(id) {
    await told(() => api.hub.answer({ join: id, refused: 'removed_on_hub' }))
    saveJoined(lists.joined().filter(one => one.id !== id))
  }

  async function useHub(own) {
    const saved = file.read()
    const mine = saved?.join === own?.id ? saved : null
    if (!own || own.state === 'refused' || !mine) file.clear()
    if (!own || own.state === 'refused' || !own.hub.address) return
    const { id, state: heard, hub, hash } = own
    const at = splitAddress(hub.address)
    const address = at && withPort(at.host, at.port)
    const offered = !!mine && heard !== 'asked' && hash === hashOf(mine.key)
    if (offered && mine.address === address) return
    const checked = at ? await checkInTime(id, at.host, mine?.device, heard !== 'asked') : { reason: 'not_found' }
    going()
    if (checked.reason) {
      await told(() => api.hub.answer({ join: id, refused: checked.reason }))
      return file.clear()
    }
    const use = { join: id, name: nameOf(hub.name, home), address, device: checked.device, key: mine?.key ?? newKey().key }
    if (!isDeepStrictEqual(use, mine)) saveUse(use)
    if (offered) return
    if (!await told(() => api.hub.offer({ join: id, hash: hashOf(use.key), address: checked.own }))) file.clear()
  }

  async function round() {
    const wanted = readWanted(await api.hub.wanted())
    going()
    rev = wanted.rev
    onChange()
    const problems = []
    const step = async work => {
      try {
        await work()
      } catch (error) {
        if (error instanceof Revoked || error instanceof Ended) throw error
        problems.push(error)
      }
    }
    await step(() => letNoneBut(wanted.callers))
    for (const caller of wanted.callers) await step(() => lists.forgotten().includes(caller.join) ? forget(caller.join) : letIn(caller))
    await step(() => useHub(wanted.own))
    if (problems.length) throw problems.find(error => !(error instanceof Silent)) ?? problems[0]
  }

  function start() {
    if (ended) return
    if (running) { again = true; return }
    clearTimeout(retry)
    running = goThrough()
  }

  async function goThrough() {
    try {
      await round()
      attempt = 0
    } catch (error) {
      failed(error)
    }
    running = null
    void look()
    if (!again) return
    again = false
    start()
  }

  function failed(error) {
    if (ended || error instanceof Ended) return
    if (error instanceof Revoked) return onRevoked()
    if (attempt === 0) log(error instanceof Silent ? 'hub: Tailscale doesn’t answer on this computer, so a join waits.' : `hub: a join waits: ${error.message}`)
    retry = setTimeout(start, retryMs[Math.min(attempt++, retryMs.length - 1)]).unref()
  }

  async function listening() {
    const live = store.live()
    if (!live?.address || !alive(live.pid)) return null
    if (known?.pid !== live.pid || known.started !== live.started) known = await isStill(live) ? live : null
    return known && live
  }

  async function report() {
    const live = platform === 'win32' ? null : await listening()
    if (!live) return null
    const seen = store.seen()
    const forgotten = lists.forgotten()
    return {
      address: live.address,
      version,
      accounts: lists.accounts().map(({ id, label, kind, form, on }) => ({ id, label, kind, form, on })),
      callers: lists.joined().filter(({ id }) => !forgotten.includes(id)).map(({ id }) => {
        const { at, refused } = seen[id] ?? {}
        const last = Date.parse(at)
        return {
          join: id,
          lastUsedAt: Number.isNaN(last) ? null : new Date(Math.floor(last / USED_STEP_MS) * USED_STEP_MS).toISOString(),
          refused: refused && !(last >= Date.parse(refused.at)) ? REASONS[refused.reason] ?? null : null,
        }
      }),
    }
  }

  async function look() {
    const next = await report().catch(() => state)
    if (ended) return
    if (!isDeepStrictEqual(next, state)) {
      state = next
      onChange()
    }
    const forgotten = lists.forgotten()
    if (rev && !running && attempt === 0 && lists.joined().some(({ id }) => forgotten.includes(id))) start()
  }

  function close() {
    ended = true
    clearInterval(timer)
    clearTimeout(retry)
  }

  return {
    async start() {
      timer = setInterval(() => void look(), lookMs).unref()
      try {
        file.dropHalves()
        if (file.read()) file.guard()
      } catch (error) {
        log(`hub: couldn’t protect this computer’s key, so it makes a new one: ${error.message}`)
      }
      await look()
    },
    facts: () => ({ rev, state }),
    heard(next) {
      if (!isText(next) || next === rev) return
      rev = next
      attempt = 0
      start()
    },
    removed() {
      close()
      try {
        file.clear()
        if (lists.joined().length || joinedNow() === null) store.saveJoined([])
      } catch (error) {
        log(`hub: couldn’t end the joins of this computer: ${error.message}`)
      }
    },
    close,
  }
}
