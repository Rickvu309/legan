import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Refused, Revoked } from './api.mjs'
import { alive, onlyMe, writePrivate } from './home.mjs'
import { brokenRule, hashOf, newKey } from './hub-callers.mjs'
import { isStill } from './hub-service.mjs'
import { leaveHub } from './hub-guest.mjs'
import { SOON, cancelUnused } from './hub-invite.mjs'
import { isHeard, isLimit, moment } from './hub-limits.mjs'
import { byCommand, hubStore } from './hub-store.mjs'
import { usedOf } from './hub-usage.mjs'
import { removeFiles } from './own-files.mjs'
import { plain } from './proxy-wire.mjs'
import { secretsOf } from './source.mjs'
import { plainAddress, splitAddress, withPort } from './tailscale.mjs'

const USED_STEP_MS = 15 * 60_000
const HEARD_STEP_MS = 5 * 60_000
const SILENT_MS = 2 * 60_000
const RETRY_MS = [2000, 5000, 10_000, 30_000]
const STATES = ['asked', 'offered', 'joined', 'refused']
const FINAL = ['hub_join_gone', 'hub_join_refused', 'hub_not_offered', 'hub_closed']

const REASONS = { unknown_device: 'not_found', subnet_router: 'subnet_router', not_its_address: 'subnet_router', tagged: 'tagged', other_device: 'other_device', other_user: 'other_user' }

const nameOf = (name, home) => plain(name, 100, home.secrets()) || 'A computer without a name'
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isText = value => typeof value === 'string' && value !== ''

function stepOf(at) {
  const last = Date.parse(at)
  return Number.isNaN(last) ? null : new Date(Math.floor(last / USED_STEP_MS) * USED_STEP_MS).toISOString()
}

function readWanted(answer) {
  const { rev, callers, join: own, removed = [], limits = [] } = answer ?? {}
  const sound = isText(rev) && Array.isArray(callers) && Array.isArray(removed) && removed.every(isText) && Array.isArray(limits)
    && callers.every(one => isText(one?.join) && isText(one.name) && isHash(one.hash) && isText(one.address) && STATES.includes(one.state))
    && (own === null || (isText(own?.id) && STATES.includes(own.state) && (own.hash === null || isHash(own.hash)) && isText(own.hub?.name) && typeof own.hub.address === 'string'))
  if (!sound) throw new Error('Legan gave an answer about the hub that can’t be read.')
  return { rev, callers, own, removed, limits: limits.filter(one => isText(one?.guest) && isText(one.change) && isLimit(one.limit) && Array.isArray(one.was)) }
}

export const useSecrets = home => secretsOf(hubUse(home).read() ?? {})

export function hubUse(home, { platform = process.platform, protect = onlyMe } = {}) {
  const file = join(home.home, 'hub-use.json')
  const clear = () => removeFiles(home.home, /^hub-use\.json(?:\.\d+\.tmp)?$/)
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
    dropHalves: () => removeFiles(home.home, /^hub-use\.json\.\d+\.tmp$/),
  }
}

class Silent extends Error {}
class Ended extends Error {}

export function createHubJoin({ home, api, network, version = null, log, onChange = () => {}, onRevoked = () => {}, lookMs = 2000, retryMs = RETRY_MS, silentMs = SILENT_MS, platform = process.platform, protect, now = Date.now }) {
  const store = hubStore(home, log)
  const lists = store.lists(() => {})
  const file = hubUse(home, { platform, protect })
  const silent = new Map()
  const stepped = new Map()
  let rev = null
  let done = null
  let heardAt = null
  let unsaved = null
  let state = null
  let on = null
  let known = null
  let ended = false
  let confirmed = null
  let noticed = null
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

  function endGuests(ids) {
    if (!ids.length) return
    const ending = store.guests().filter(one => !byCommand(one) && ids.includes(one.id))
    if (!ending.length) return
    going()
    const invites = ending.map(({ invite }) => invite)
    store.mark([...ending.map(({ id }) => id), ...invites], SOON)
    log(`hub: ${ending.length === 1 ? 'a teammate' : `${ending.length} teammates`} can no longer use this hub. It was ended in Legan.`)
    store.cancel(invites, SOON)
  }

  function hear(at) {
    if (!heardAt || at.up >= heardAt.up) heardAt = at
    keepHeard()
  }

  function keepHeard() {
    if (ended || !isHeard(heardAt) || !lists.shared() || performance.now() < unsaved) return
    const saved = lists.heardAt()
    if (isHeard(saved) && heardAt.up - saved.up < HEARD_STEP_MS) return
    try {
      store.saveHeard(heardAt, SOON)
      unsaved = null
    } catch (error) {
      if (unsaved === null) log(`hub: couldn’t save when Legan was last heard: ${error.message}`)
      unsaved = performance.now() + retryMs.at(-1)
    }
  }

  const teammates = () => lists.callers().filter(({ guest }) => guest)

  function setLimits(wanted) {
    if (!wanted.length) return
    const here = teammates()
    for (const { guest, change, limit, was } of wanted) {
      const one = here.find(({ id }) => id === guest)
      if (!one || store.limits().find(old => old.guest === guest)?.change === change) continue
      going()
      let known = false
      store.changeLimit(guest, old => {
        const own = old?.limit ?? null
        known = was.some(seen => isDeepStrictEqual(seen, own))
        return { limit: known ? limit : own, change }
      }, SOON)
      const name = plain(one.name, 80)
      log(known ? `hub: the limit of ${name} was ${limit ? 'set' : 'ended'} in Legan.` : `hub: the limit of ${name} stays as it was set on this computer. A change in Legan came from before that.`)
    }
  }

  async function limitOf(id) {
    if (!lists.limits.isSound()) return {}
    const { limit = null, change = null, ...entry } = lists.limits().find(({ guest }) => guest === id) ?? {}
    const at = now()
    const heard = limit && await usedOf(home, { ...entry, limit }, { now: new Date(at) })
    const { tokens, until, reached = false } = heard ?? {}
    const facts = JSON.stringify([limit, change, until, reached])
    const before = stepped.get(id)
    const same = before?.facts === facts && Math.floor(before.at / USED_STEP_MS) === Math.floor(at / USED_STEP_MS)
    const last = same ? before : { facts, at, tokens }
    stepped.set(id, last)
    return { limit, used: heard && { tokens: last.tokens, until }, reached, change }
  }

  async function useHub(own) {
    const saved = file.read()
    const mine = saved?.join === own?.id ? saved : null
    const other = saved?.by === 'code' ? saved : null
    const drop = () => { if (!other) file.clear() }
    if (!own || own.state === 'refused' || !mine) drop()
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
      return drop()
    }
    const use = { join: id, name: nameOf(hub.name, home), address, device: checked.device, key: mine?.key ?? newKey().key }
    if (!isDeepStrictEqual(use, mine)) saveUse(use)
    if (other) {
      log(`hub: this computer uses the hub on ${use.name} now, and no longer a teammate’s.`)
      void leaveHub(other, network).then(told => told || log(`hub: a teammate’s hub didn’t answer, so its owner may still see this computer in the list.`))
    }
    if (offered) return
    if (!await told(() => api.hub.offer({ join: id, hash: hashOf(use.key), address: checked.own }))) file.clear()
  }

  async function round() {
    const at = moment()
    const waiting = store.waiting()
    const wanted = readWanted(await api.hub.wanted())
    going()
    rev = wanted.rev
    done = null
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
    await step(() => {
      endGuests(wanted.removed)
      done = wanted.rev
      hear(at)
    })
    await step(() => setLimits(wanted.limits))
    await step(() => {
      letNoneBut(wanted.callers)
      if (!problems.length) confirm(waiting)
    })
    for (const caller of wanted.callers) await step(() => lists.forgotten().includes(caller.join) ? forget(caller.join) : letIn(caller))
    await step(() => useHub(wanted.own))
    if (problems.length) throw problems.find(error => !(error instanceof Silent)) ?? problems[0]
  }

  function confirm(waiting) {
    if (!waiting || waiting === confirmed) return
    store.confirm(waiting)
    confirmed = waiting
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
    const guests = lists.guests() && await Promise.all(teammates().map(async one =>
      ({ id: one.id, by: byCommand(one) ? 'command' : 'code', name: plain(one.name, 80), computer: one.computer, lastUsedAt: stepOf(seen[one.id]?.at), ...(one.before && { before: one.before }), ...await limitOf(one.id) })))
    return {
      address: live.address,
      version,
      accounts: lists.accounts().map(({ id, label, kind, form, on }) => ({ id, label, kind, form, on })),
      callers: lists.joined().filter(({ id }) => !forgotten.includes(id)).map(({ id }) => {
        const { at, refused } = seen[id] ?? {}
        return { join: id, lastUsedAt: stepOf(at), refused: refused && !(Date.parse(at) >= Date.parse(refused.at)) ? REASONS[refused.reason] ?? null : null }
      }),
      ...(guests && { guests }),
    }
  }

  function setOn() {
    try {
      return store.settings().on
    } catch {
      return null
    }
  }

  async function look() {
    const next = await report().catch(() => state)
    if (ended) return
    keepHeard()
    const wanted = setOn()
    if (wanted !== on || !isDeepStrictEqual(next, state)) {
      state = next
      on = wanted
      onChange()
    }
    const forgotten = lists.forgotten()
    const waiting = store.waiting()
    if (waiting && waiting !== confirmed && waiting !== noticed) {
      noticed = waiting
      attempt = 0
      return start()
    }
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
    facts: () => ({ rev, on, state }),
    asking: report => ({ rev: report.hub?.rev ?? null, at: moment() }),
    heard(next, asked = null) {
      if (isText(next) && next !== rev) {
        rev = next
        done = null
        attempt = 0
        return start()
      }
      if (asked && done !== null && (next ?? asked.rev) === done) hear(asked.at)
    },
    removed() {
      close()
      try {
        file.clear()
        if (lists.joined().length || joinedNow() === null) store.saveJoined([])
      } catch (error) {
        log(`hub: couldn’t end the joins of this computer: ${error.message}`)
      }
      try {
        if (cancelUnused(store)) log('hub: the codes that nobody had used no longer work.')
      } catch (error) {
        log(`hub: couldn’t cancel the open codes: ${error.message}`)
      }
    },
    close,
  }
}
