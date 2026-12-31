import { cut } from './proxy-wire.mjs'

export function handingOver({ wire, signal, onAway, handMs }) {
  const over = new AbortController()
  const came = Promise.withResolvers()
  const halted = Promise.withResolvers()
  halted.promise.catch(() => {})
  let began = false
  let handsOver = false
  let late = null
  let instead = null

  const quit = () => {
    over.abort(cut())
    wire.destroy()
  }

  function stop() {
    if (!onAway || !handsOver) {
      instead = began ? 'runner_outdated' : null
      return quit()
    }
    late = setTimeout(() => { instead = 'timed_out'; quit() }, handMs)
    wire.put('stop').catch(() => {})
    halted.reject(signal.reason)
  }

  return {
    over: over.signal,
    stopped: () => !!signal?.aborted,
    ready(knows) {
      began = true
      handsOver = knows
    },
    during(talk) {
      onAway?.({ came: came.promise, cut: quit })
      signal?.addEventListener('abort', stop, { once: true })
      if (signal?.aborted) stop()
      const talking = talk().then(ended => {
        came.resolve(null)
        return ended
      }, error => {
        came.resolve(began ? instead ?? error.reason ?? 'not_brought' : 'nothing')
        signal?.throwIfAborted()
        throw error
      }).finally(() => {
        clearTimeout(late)
        signal?.removeEventListener('abort', stop)
      })
      return Promise.race([talking, halted.promise])
    },
  }
}
