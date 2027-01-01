import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Revoked, Unreachable } from './api.mjs'
import { ProxyFailure, TIMES } from './proxy-wire.mjs'

const AGAIN_MS = [500, 2000]

export async function askLegan(request, signal, lent = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request()
    } catch (error) {
      if (error instanceof Unreachable && attempt < AGAIN_MS.length && !signal?.aborted) {
        await sleep(AGAIN_MS[attempt], undefined, { signal }).catch(() => {})
        continue
      }
      throw failureOf(error, lent)
    }
  }
}

export function saidOf(found) {
  const unasked = found.flatMap(one => one.unasked ? [one.agent] : [])
  return { signedIn: found.filter(one => !one.unasked), ...(unasked.length && { unasked }) }
}

export function failureOf(error, lent = false) {
  if (lent && error instanceof Revoked) return new ProxyFailure('machine_revoked', 'The computer with the account was removed from Legan. Connect it again, or choose another account.')
  if (error instanceof Revoked) return new ProxyFailure('machine_revoked', 'This computer is no longer connected to Legan. Connect it again on Router.')
  if (error instanceof Refused) return new ProxyFailure(error.code ?? 'grant_refused', error.message)
  if (error instanceof Unreachable) return Object.assign(new ProxyFailure('grant_refused', 'Legan couldn’t be reached to check that this run is allowed. Check the internet connection, then run it again.'), { unheard: true })
  return error
}

export function keepAsking({ api, session, onEnd, lent = false, beatMs = TIMES.beatMs, unheardMs = TIMES.unheardMs }) {
  const over = new AbortController()
  void (async () => {
    let heard = performance.now()
    while (!over.signal.aborted) {
      await sleep(beatMs, undefined, { signal: over.signal }).catch(() => {})
      if (over.signal.aborted) return
      try {
        await api.grants.beat({ session })
        heard = performance.now()
      } catch (error) {
        if (over.signal.aborted) return
        if (!(error instanceof Refused || error instanceof Revoked)) {
          if (performance.now() - heard < unheardMs) continue
          return onEnd(Object.assign(new ProxyFailure('grant_refused', 'Legan couldn’t be reached for a minute to check that this run may go on, so it was ended. Run it again when the connection is back.'), { unheard: true }))
        }
        return onEnd(failureOf(error, lent))
      }
    }
  })()
  return () => over.abort()
}
