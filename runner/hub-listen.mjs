import { createAdmission } from './hub-callers.mjs'
import { createLogLimit } from './hub-log.mjs'
import { recordOf } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { createGuests } from './hub-invite.mjs'
import { createGuard, learnBoot } from './hub-limits.mjs'
import { createUsage, readTotals } from './hub-usage.mjs'
import { LIMITS, createDoor } from './hub.mjs'
import { withPort } from './tailscale.mjs'

const LOOK_MS = 5000
const FINISH_MS = 30_000
const CONNECTIONS_EACH = 256

const WAITING = {
  settings: 'hub: waiting for its port. Turn the hub on again to choose one.',
  tailscale: 'hub: waiting for Tailscale. It isn’t running or signed in on this computer.',
  port: 'hub: another program uses the hub’s port on this computer. The hub keeps its address, so it tries again until the port is free.',
}

export function createHub({ home, network, log, limits: chosen, wait = null, lookMs = LOOK_MS, seenMs, wrong, fresh, now }) {
  const limits = { ...LIMITS, ...chosen }
  const store = hubStore(home, log)
  const lists = store.lists(log)
  const seen = store.keepSeen({ callers: lists.callers, everyMs: seenMs, log })
  const usage = createUsage({ home, log, now })
  const guard = createGuard({ limits: lists.limits, spent: usage.spent, now })
  const admit = createAdmission({ callers: lists.callers, unsure: lists.unsure, shared: lists.shared, heard: lists.heard, wait, network, limits, log, seen, wrong, fresh })
  const guests = createGuests({ store, unsure: lists.unsure, stranger: admit.stranger, accounts: lists.accounts, totals: options => readTotals(home, options), limited: guard.limited, log })
  const limitLog = createLogLimit({ home, log })
  const closing = new Set()
  let listening = null
  let own = null
  let said = ''
  let timer = null
  let looking = null
  let closed = null

  const say = line => {
    if (line !== said) log(line)
    said = line
  }

  function onlyTailnet(server) {
    const connected = new Map()
    server.prependListener('connection', socket => {
      const from = socket.remoteAddress
      const count = connected.get(from) ?? 0
      if (!network.allowed(from) || count >= CONNECTIONS_EACH) return socket.destroy()
      connected.set(from, count + 1)
      socket.once('close', () => {
        const left = connected.get(from) - 1
        if (left) connected.set(from, left)
        else connected.delete(from)
      })
    })
  }

  function tell(address) {
    const now = store.live()
    if (!now || now.pid === process.pid) store.setLive({ ...own, address })
  }

  function shut(waitMs) {
    const { door } = listening
    listening = null
    tell(null)
    const ended = door.close({ waitMs }).finally(() => closing.delete(ended))
    closing.add(ended)
  }

  async function listen() {
    const { port } = store.settings()
    if (!port) return 'settings'
    const host = await network.address()
    if (!host) return 'tailscale'
    own ??= await recordOf(process.pid)
    if (closed) return null
    const door = createDoor({ admit, again: admit.again, heard: lists.heard, accounts: lists.accounts, guests, guard, limits, usage, log, now })
    onlyTailnet(door.server)
    try {
      await new Promise((ok, no) => {
        door.server.once('error', no)
        door.server.listen({ host, port, exclusive: true }, () => {
          door.server.off('error', no)
          ok()
        })
      })
    } catch (error) {
      if (error.code === 'EADDRINUSE') return 'port'
      if (error.code === 'EADDRNOTAVAIL') return 'tailscale'
      throw error
    }
    door.server.on('error', error => log(`hub: ${error.message}`))
    listening = { door, host, address: withPort(host, port) }
    tell(listening.address)
    say(`hub: on, at ${listening.address} on Tailscale only.`)
    return null
  }

  async function look() {
    learnBoot()
    guests.tidy()
    limitLog()
    if (listening && !network.held(listening.host)) shut(FINISH_MS)
    if (listening) return null
    const waiting = await listen()
    if (waiting) say(WAITING[waiting])
    return waiting
  }

  const lookOnce = () => (looking ??= look().catch(error => {
    say(`hub: couldn’t start: ${error.message}`)
    return 'settings'
  }).finally(() => { looking = null }))

  return {
    async start() {
      usage.start()
      wait?.start()
      const waiting = await lookOnce()
      if (!closed) timer = setInterval(lookOnce, lookMs)
      return waiting ? { waiting } : { address: listening?.address ?? null }
    },
    address: () => listening?.address ?? null,
    open: () => listening?.door.open() ?? 0,
    close({ waitMs = FINISH_MS } = {}) {
      closed ??= (async () => {
        clearInterval(timer)
        await looking
        wait?.close()
        if (listening) shut(waitMs)
        await Promise.all(closing)
        seen.save()
        await usage.close()
        store.clearLive()
      })()
      return closed
    },
  }
}
