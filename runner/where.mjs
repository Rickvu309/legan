const HOUR_MS = 60 * 60 * 1000
const WAIT_MS = 2 * 60 * 1000
const FAILED = 2

export function addressFor(given, origin) {
  if (typeof given !== 'string') return null
  const [own, paired] = [URL.parse(given), new URL(origin)]
  return own && own.origin === given && own.protocol === 'https:' && own.port === paired.port && own.hostname.endsWith(`.${paired.hostname}`) ? given : null
}

export function createWhere({ origin, log, hourMs = HOUR_MS, now = () => performance.now() }) {
  const missed = new Map()
  let own = null
  let homeAt = 0
  let notBefore = -Infinity
  let wait = WAIT_MS

  function leave(from, why) {
    if (own === null || from !== own) return
    own = null
    missed.clear()
    notBefore = now() + wait
    wait = Math.min(2 * wait, hourMs)
    log(`${from} ${why}, so this computer talks to ${origin} again.`)
  }

  return {
    at: () => own ?? origin,
    due: () => own !== null && now() >= homeAt,
    held() {
      homeAt = now() + hourMs
      wait = WAIT_MS
    },
    told(given) {
      const next = now() >= notBefore ? addressFor(given, origin) : null
      homeAt = now() + hourMs
      if (next === own) return
      log(next ? `This computer now talks to ${next}, an address of Legan’s for connected computers.` : `This computer talks to ${origin} again.`)
      own = next
      missed.clear()
    },
    answered(from, request) { if (from === own) missed.delete(request) },
    missed(from, request) {
      if (from !== own) return
      missed.set(request, (missed.get(request) ?? 0) + 1)
      if (missed.get(request) >= FAILED) leave(from, 'didn’t answer twice')
    },
    leave,
  }
}
