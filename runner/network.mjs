import { createHmac } from 'node:crypto'
import { savedSharedKey } from './accounts.mjs'
import { proxySwitch } from './proxy-switch.mjs'

const EVERY_MS = 60_000

const markOf = (key, network) => (key && network ? createHmac('sha256', key).update(`tailscale-network:${network}`).digest('hex') : null)

export function watchNetwork({ home, network, everyMs = EVERY_MS, now = Date.now }) {
  const sharing = proxySwitch(home)
  let latest = null
  let lookedAt = -Infinity
  let looking = null

  async function look() {
    const { network: id, ...state } = await network.state()
    latest = { ...state, mark: markOf(savedSharedKey(home), id) }
  }

  return {
    report() {
      if (network.state && !looking && Math.abs(now() - lookedAt) >= everyMs) {
        lookedAt = now()
        looking = look().catch(() => {}).finally(() => { looking = null })
      }
      return latest ? { network: { ...latest, sharing: sharing.on() } } : {}
    },
    looking: () => looking,
  }
}
