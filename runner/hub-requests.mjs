import { setTimeout as sleep } from 'node:timers/promises'
import { Unreachable } from './api.mjs'
import { createHubActions } from './hub-actions.mjs'
import { hubServiceOf } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { leganHere } from './command.mjs'
import { createTailscaleSignIn } from './tailscale-sign-in.mjs'

const RETRY_MS = [500, 1000, 2000, 5000]
const ANSWER_FOR_MS = 5 * 60_000
const SIGN_IN = 'tailscale_sign_in'

const ACTIONS = new Map([
  ['hub_on', ({ actions, request }) => actions().on(request)], ['hub_off', ({ actions }) => actions().off()], ['hub_restart', ({ actions, request }) => actions().restart(request)],
  ['keep_awake', ({ change }) => change('keep_awake')], ['start_after_restart', ({ change }) => change('start_after_restart')],
])

function actionsHere({ home, network, api, log }) {
  const store = hubStore(home, log)
  return createHubActions({ home, config: home.readConfig(), store, service: hubServiceOf(home, store), network, api, command: line => `${leganHere()} hub ${line}`, tell: line => log(`hub: ${line}`) })
}

export function createHubRequests({ home, network, api, log, signal, change, platform = process.platform, actions = () => actionsHere({ home, network, api, log }), unfinished = () => hubStore(home).asked(), turn = () => hubStore(home).settings().turn, retryMs = RETRY_MS, answerForMs = ANSWER_FOR_MS, onNetwork, signIn = null }) {
  const running = new Set()
  let acting = false
  const tailscale = signIn ?? createTailscaleSignIn({ network, tell: (json, counts) => heard(() => api.hub.requests.signIn(json), counts), onChange: onNetwork, log, signal })

  async function act(action, request, since) {
    const does = ACTIONS.get(action)
    if (!does && action !== SIGN_IN) return { failed: 'not_known' }
    if (platform === 'win32') return { failed: 'windows' }
    if (action === SIGN_IN) {
      tailscale.begin(request)
      return { done: true }
    }
    if (action === 'hub_off' && Number.isInteger(since) && turn() > since) return { failed: 'turned_on_since' }
    if (acting) return { failed: 'busy' }
    return doing(() => does({ actions, change, request }))
  }

  async function doing(run) {
    acting = true
    try {
      const { ok, reason } = await run()
      return ok ? { done: true } : { failed: reason }
    } catch (error) {
      log(`hub: ${error.message}`)
      return { failed: 'failed' }
    } finally {
      acting = false
    }
  }

  async function heard(send, counts = () => true) {
    const end = performance.now() + answerForMs
    for (let tries = 0; ; tries++) {
      try {
        return await send()
      } catch (error) {
        const wait = retryMs[Math.min(tries, retryMs.length - 1)]
        if (!(error instanceof Unreachable) || signal?.aborted || performance.now() + wait > end) throw error
        await sleep(wait, null, { signal })
        if (!counts()) return
      }
    }
  }

  async function tell(request, action, why, result) {
    log(`hub: ${ACTIONS.has(action) || action === SIGN_IN ? `${action} ${why}` : 'Legan asked for something this version doesn’t know'}. ${result.done ? 'Done.' : `Not done (${result.failed}).`}`)
    await heard(() => api.hub.requests.answer({ request, ...result }))
  }

  return {
    async resume() {
      if (platform === 'win32') return
      const left = unfinished()
      if (!left) return
      running.add(left.request)
      try {
        await tell(left.request, left.action, 'was not finished when the last runner stopped', await doing(() => actions().finish(left)))
      } finally {
        running.delete(left.request)
      }
    },
    working: () => [...running],
    signingIn: () => tailscale.going(),
    async take({ request }) {
      if (running.has(request)) return
      running.add(request)
      try {
        const { action, turn: since } = await api.hub.requests.start({ request })
        await tell(request, action, 'was asked for in Legan', await act(action, request, since))
      } finally {
        running.delete(request)
      }
    },
  }
}
