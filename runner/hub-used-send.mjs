import { Refused, Revoked } from './api.mjs'
import { summed } from './hub-usage-send.mjs'
import { hubUsed, unnamed } from './report.mjs'

export function createTelling({ home, api, log }) {
  const sent = new Map()
  let quiet = false

  async function send(use, { ledger, days }) {
    for (const { day, totals } of days) {
      const key = JSON.stringify([use.join, ledger, day])
      const now = JSON.stringify(totals)
      if (!totals.length || sent.get(key) === now) continue
      try {
        const count = hubUsed({ mark: use.join, name: use.name, ledger, days: [{ day, totals }] }, home.secrets(), unnamed(log))
        await api.hub.used({ ...count, days: count.days.map(one => ({ ...one, totals: summed(one.totals) })) })
      } catch (error) {
        if (!(error instanceof Refused) || ![400, 413].includes(error.status)) throw error
        log(`hub: Legan didn’t take this computer’s own count of ${day}: ${error.message}`)
      }
      sent.set(key, now)
    }
  }

  return async function tell(use, facts) {
    if (!facts.ledger) return
    try {
      await send(use, facts)
      quiet = false
    } catch (error) {
      if (!quiet && !(error instanceof Revoked)) log(`hub: this computer’s own count waits: ${error.message}`)
      quiet = true
    }
  }
}
