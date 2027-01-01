import { moment } from './hub-limits.mjs'

const LEAST_MS = 15_000
const BREAK_MS = 45_000

function restartOf(before, now, startedAt) {
  if (!Number.isFinite(before?.at)) return null
  if (before.boot && now.boot) return before.boot === now.boot ? 'not_running' : 'restarted'
  if (now.up === null) return null
  return startedAt - now.up > before.at ? 'restarted' : 'not_running'
}

export function createSilence({ before, sleptFromMs, clock = Date.now, now = moment() }) {
  const startedAt = clock()
  const why = restartOf(before, now, startedAt)
  let known = why && { why, since: startedAt }
  let answeredAt = null
  let slept = 0
  let sent = { at: startedAt, slept }
  let last = null

  function look() {
    const at = clock()
    const passed = last === null ? 0 : at - last
    last = at
    if (passed >= sleptFromMs) slept += passed
  }

  function reason() {
    if (known) return known
    const ago = clock() - answeredAt
    if (answeredAt === null || ago < LEAST_MS) return null
    return { why: slept < BREAK_MS ? 'no_internet' : 'asleep', since: answeredAt }
  }

  return {
    began: { at: startedAt, boot: now.boot },
    look,
    report() {
      look()
      sent = { at: clock(), slept }
      const found = reason()
      return found ? { silence: { why: found.why, agoMs: Math.max(0, clock() - found.since) } } : {}
    },
    answered() {
      look()
      known = null
      answeredAt = slept > sent.slept ? sent.at : clock()
      slept -= sent.slept
    },
  }
}
