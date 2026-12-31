import { randomInt } from 'node:crypto'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Revoked, Unreachable, createApi } from './api.mjs'
import { cancelUnused } from './hub-invite.mjs'
import { foundAgain, isSame, isStill, recordOf } from './hub-service.mjs'
import { splitAddress, withPort } from './tailscale.mjs'

export const FINISH_MS = 30_000
const START_MS = 15_000
const AGAIN_MS = 5000
const UNFINISHED_MS = 10 * 60_000

export const HUB_REASONS = [
  'not_connected', 'revoked', 'legan_unreachable', 'legan_refused', 'not_open',
  'no_tailscale', 'waits_for_tailscale', 'tailscale_off', 'port_taken', 'no_free_port', 'no_start_time',
  'another_legan', 'no_systemd', 'service_refused', 'stuck', 'earlier_ending', 'not_listening', 'not_running',
  'still_stopping', 'codes_kept', 'is_off', 'turned_off', 'failed',
]

const did = (state, lines, more) => ({ ok: true, state, reason: null, lines, ...more })
const didNot = (reason, line, lines = []) => ({ ok: false, state: null, reason, lines: [...lines, line] })

const reaches = address => new Promise(ok => {
  const at = splitAddress(address)
  if (!at) return ok(false)
  const socket = connect(at)
  const say = answer => { socket.destroy(); ok(answer) }
  socket.setTimeout(2000, () => say(false))
  socket.once('connect', () => say(true))
  socket.once('error', () => say(false))
})

async function freePort(host) {
  for (let tries = 0; tries < 20; tries++) {
    const port = randomInt(20_000, 32_000)
    const free = await new Promise(ok => {
      const probe = createServer()
      probe.once('error', () => ok(false))
      probe.listen({ host, port }, () => probe.close(() => ok(true)))
    })
    if (free) return port
  }
  throw Object.assign(new Error('This computer has no free port for the hub.'), { reason: 'no_free_port' })
}

export function createHubActions({ home, config, store, service, network, api, command, tell, startMs = START_MS, finishMs = FINISH_MS, againMs = AGAIN_MS, myRecord = () => recordOf(process.pid) }) {
  const living = () => foundAgain(store.live() ?? undefined)

  async function running() {
    const live = await living()
    return live?.address && await reaches(live.address) ? live : null
  }

  async function listens() {
    for (const limit = performance.now() + startMs; performance.now() < limit && store.settings().on; await sleep(100)) {
      const live = await running()
      if (live) return live
    }
    return null
  }

  async function waits() {
    const live = await living()
    const earlier = (await Promise.all([live?.stuck && live, ...(live?.before ?? [])].map(one => one && foundAgain(one)))).filter(Boolean)
    const stuck = earlier.find(one => one.stuck)
    if (stuck) return didNot('stuck', `The hub is turned on, but it can’t start, because an earlier one can’t be ended (process ${stuck.pid}). Restart this computer, then run: ${command('on')}`)
    if (earlier.length) return didNot('earlier_ending', `The hub is turned on, and starts by itself when the one before it has ended (process ${earlier[0].pid}). That one may still finish its open answers.`)
    const own = await network.address()
    if (!own) return didNot('waits_for_tailscale', 'The hub is turned on, and waits for Tailscale, which isn’t running or signed in on this computer. Start Tailscale, and the hub goes on by itself.')
    const { port } = store.settings()
    if (port && !await running() && await reaches(withPort(own, port))) return didNot('port_taken', `The hub is turned on, and waits for port ${port}, which another program uses on this computer. When that program ends, the hub goes on by itself.`)
    return didNot('not_listening', `The hub is turned on, but it isn’t listening yet. The reason is in ${join(home.home, 'hub.log')}. Check it again with: ${command('status')}`)
  }

  async function look() {
    const { on: wanted, port } = store.settings()
    if (!wanted || !port) return { runs: false }
    for (const end = performance.now() + againMs; ; await sleep(againMs / 20)) {
      const live = await living()
      if (!live) return { runs: false, why: 'The hub is turned on, but it isn’t running. Legan starts it again.' }
      if (!live.address || await reaches(live.address)) return { runs: true }
      if (performance.now() >= end) return { runs: false, why: 'The hub is running, but it doesn’t answer. Legan starts it again.' }
    }
  }

  async function serves() {
    if (await service.current()) return true
    await sleep(againMs / 5)
    return service.current()
  }

  async function starting({ request, action, at = Date.now(), hub }, { prepare = () => {}, begin, say }) {
    if (request) store.saveAsked({ request, action, at, hub: hub === undefined ? await living() : hub })
    try {
      await prepare()
      for (let start = begin; ; start = () => service.start()) {
        try {
          await start()
        } catch (error) {
          if (store.settings().on) throw error
        }
        const live = store.settings().on && await network.address() ? await listens() : null
        const answer = live ? await say(live) : await waits()
        if (store.settings().on) return answer
        try { await service.remove() } catch {}
        if (!store.settings().on) break
      }
      return didNot('turned_off', `The hub was turned off on this computer in the meantime, so it stays off. Turn it on with: ${command('on')}`)
    } finally {
      if (request) store.clearAsked()
    }
  }

  const byHand = request => ({ ...store.settings(), ...(!request && { turn: store.settings().turn + 1 }) })

  async function on(request) {
    const { runs, why } = await look()
    if (runs) {
      return starting({ request, action: 'hub_on' }, {
        prepare: () => { if (!request) store.saveSettings(byHand(request)) },
        async begin() {
          if (await serves()) return
          tell('The background service of the hub has stopped or changed. Legan starts it again.')
          await service.start()
        },
        say: async live => did('on', [`The hub is already on, at http://${live.address}. ${await service.lasts()}`]),
      })
    }
    if (!config?.token) return didNot('not_connected', 'This computer is not connected to Legan yet, so it can’t be a hub. Copy a command from Legan (Router) and run it, then turn on the hub.')
    let answer
    try {
      answer = await (api ?? createApi(config)).me()
    } catch (error) {
      if (error instanceof Revoked) return didNot('revoked', 'Legan no longer accepts this computer, so the hub stays off. Copy a fresh command from Legan (Router) and run it, then turn on the hub.')
      if (error instanceof Unreachable) return didNot('legan_unreachable', 'Couldn’t reach Legan to check that this workspace may have a hub, so the hub stays off. Check the internet connection, then try again.')
      return didNot('legan_refused', `Legan refused to turn on the hub: ${error.message}`)
    }
    if (answer?.hub !== true) return didNot('not_open', 'A hub is not open for this workspace yet.')
    const own = await network.address()
    if (!own) return didNot('no_tailscale', 'A hub needs Tailscale, and Tailscale isn’t running or signed in on this computer. Start it, then turn on the hub.')
    if (!await myRecord().catch(() => null)) return didNot('no_start_time', `This computer doesn’t say when a program on it started, so Legan couldn’t tell this hub from a later one. Nothing was changed. Restart this computer, then run: ${command('on')}`)
    await service.canTurnOn()
    const free = store.settings().port ?? await freePort(own)
    return starting({ request, action: 'hub_on' }, {
      prepare() {
        store.saveSettings({ ...byHand(request), on: true, port: store.settings().port ?? free })
        if (why) tell(why)
      },
      begin: () => service.start(),
      say: async live => did('on', [`The hub is on, at http://${live.address}. Only computers that you allow can use it, over Tailscale.`, await service.lasts()], { began: true }),
    })
  }

  const restarted = live => did('on', [`The hub has restarted, at http://${live.address}.`])

  async function restart(request) {
    if (!store.settings().on) return didNot('is_off', `The hub is off. Turn it on with: ${command('on')}`)
    if (!await network.address()) return didNot('no_tailscale', 'A hub needs Tailscale, and Tailscale isn’t running or signed in on this computer. Start it, then restart the hub.')
    return starting({ request, action: 'hub_restart' }, { begin: () => service.start(), say: restarted })
  }

  async function finish(left) {
    const live = await living()
    const settled = live && (!isSame(live, left.hub) || Date.now() - left.at > UNFINISHED_MS)
    return starting(left, { begin: () => settled || !store.settings().on ? undefined : service.start(), say: restarted })
  }

  function endCodes() {
    try {
      return { ended: cancelUnused(store) }
    } catch (error) {
      return { problem: error.message }
    }
  }

  async function off() {
    await service.canTurnOff()
    const live = await living()
    store.saveSettings({ ...store.settings(), on: false })
    const codes = endCodes()
    const gone = async () => !await isStill(live)
    if (live) {
      const from = performance.now()
      for (let told = false; !await gone() && performance.now() - from < finishMs + 5000; await sleep(100)) {
        if (told || performance.now() - from < 2000) continue
        tell(`Open answers have up to ${finishMs / 1000} seconds to finish.`)
        told = true
      }
    }
    await service.remove()
    if (live && !await gone()) return didNot('still_stopping', `The hub takes no new requests, but it has not stopped yet. Check it with: ${command('status')}`)
    const off = 'The hub is off. No computer can use the accounts on it until you turn it on again.'
    if (codes.problem) return didNot('codes_kept', `Codes that nobody has used yet may work again when you turn it on, because Legan couldn’t cancel them. ${codes.problem}`, [off])
    return did('off', [off, ...(codes.ended ? ['Codes that nobody had used yet no longer work.'] : [])])
  }

  async function status() {
    const held = await living()
    const { on: wanted } = store.settings()
    if (!wanted) return held ? did('stopping', ['The hub is turning off.']) : did('off', [`The hub is off. Turn it on with: ${command('on')}`])
    const live = await running()
    if (live) return did('on', [`The hub is on, at http://${live.address}. ${await service.lasts()}`])
    if (held) return waits()
    return await network.address()
      ? didNot('not_running', `The hub is turned on, but it isn’t running. Start it with: ${command('on')}`)
      : didNot('tailscale_off', 'The hub is turned on, but Tailscale isn’t running or signed in on this computer. Start Tailscale first.')
  }

  const resulting = action => async (...given) => {
    try {
      return await action(...given)
    } catch (error) {
      return didNot(HUB_REASONS.includes(error.reason) ? error.reason : 'failed', error.message)
    }
  }

  return { on: resulting(on), off: resulting(off), restart: resulting(restart), finish: resulting(finish), status: resulting(status), waits, running, living }
}
