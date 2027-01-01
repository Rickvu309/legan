import { createHmac } from 'node:crypto'
import { checkAddress, nearAddresses, placeAddresses } from './address.mjs'
import { savedSharedKey } from './accounts.mjs'
import { proxySwitch } from './proxy-switch.mjs'

const EVERY_MS = 60_000

const markOf = (key, network) => (key && network ? createHmac('sha256', key).update(`tailscale-network:${network}`).digest('hex') : null)

export function watchNetwork({ home, network, tell, held, open = () => false, everyMs = EVERY_MS, now = Date.now }) {
  const sharing = proxySwitch(home)
  let latest = null
  let lookedAt = -Infinity
  let looking = null
  const checking = new Set()

  async function look() {
    const [{ network: id, ...state }, addresses] = await Promise.all([network.state(), placeAddresses(home, network, { held })])
    latest = { ...state, mark: markOf(savedSharedKey(home), id), ...(addresses.length && { addresses }) }
  }

  function begin() {
    lookedAt = now()
    looking = look().catch(() => {}).finally(() => { looking = null })
    return looking
  }

  return {
    async again() {
      await looking
      await begin()
    },
    report() {
      if (network.state && !looking && Math.abs(now() - lookedAt) >= everyMs) begin()
      const { addresses, ...state } = latest ?? {}
      return { ...(latest && { network: { ...state, ...(addresses && open() && { addresses }), sharing: sharing.on() } }), ...(checking.size && { checking: [...checking] }) }
    },
    async check({ check, source }) {
      if (checking.has(check)) return
      checking.add(check)
      try {
        const found = nearAddresses(home).find(({ id }) => id === source)
        await tell({ check, result: found ? await checkAddress(found.url.href) : 'missing' })
      } finally {
        checking.delete(check)
      }
    },
    looking: () => looking,
  }
}
