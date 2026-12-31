import { hubNamed } from './hub-guest.mjs'
import { hubUse } from './hub-join.mjs'
import { openNear } from './hub-near.mjs'
import { PROGRAMS, openSource } from './source.mjs'

const KIND = /^[a-z_]{1,40}$/
const ACCOUNT = /^[\w-]{1,64}$/

const WAYS = {
  claude: {
    form: 'anthropic', path: '', env: { CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1' },
    brokeOff: /^API Error: (?:Stream (?:idle timeout|ended without)|Connection (?:to the API was lost|lost|closed)|Server error mid-response|The response (?:stalled|stopped|stream was malformed)|Part of the response never arrived)/,
  },
  codex: {
    form: 'responses', path: '/v1', refusals: new Set([402]), unpaid: /\bunexpected status 402\b/,
    brokeOff: /^stream disconnected before completion: (?:stream closed before|idle timeout|Transport error)/,
  },
}

export const goesThroughHub = agent => Object.hasOwn(WAYS, agent)

const isText = value => typeof value === 'string' && value !== ''

export const hubProblem = ({ hub, source }) => hub === null || (source === null && isText(hub.join) && isText(hub.name) && (hub.account === undefined || (typeof hub.account === 'string' && ACCOUNT.test(hub.account)))) ? null : 'The run names an AI address that the runner cannot use.'

const endOf = ({ reason, message, until }) => ({
  reason, error: message,
  ...(reason === 'plan_limit' && { limit: until ? { resetsAt: until } : {} }),
})

export async function openHub(run, { home, network, limits, loads, onLimit, log }) {
  const { join, name, kind, account = null } = run.hub
  const { form, path, refusals, env, brokeOff, unpaid } = WAYS[run.agent]
  const guest = join.startsWith('guest_')
  const hub = hubNamed({ name }, guest)
  if (!hubUse(home).of(join)) throw Object.assign(new Error(`This computer no longer uses ${hub}.`), { reason: 'hub_left' })
  const door = await openNear({ home, join, kind: KIND.test(kind ?? '') ? kind : null, chosen: account, network, limits, onLimit, log })
  let source
  let named = null
  try {
    const told = run.model === null || account !== null ? await door.asks(run.work.signal, form) : null
    if (told?.older) throw Object.assign(new Error(told.older.message), { reason: told.older.reason })
    named = run.model === null && told ? told.model : null
    source = openSource({ address: door.address + path, key: door.key }, { sources: home.sources, agent: run.agent, loads, refusals, home, place: `hub ${join}` })
  } catch (error) {
    await door.close()
    throw error
  }
  const noModel = `No account on ${hub} answered ${PROGRAMS[run.agent]}. ${guest ? 'Ask its owner to check' : 'Check on the hub’s computer'} that the account for ${PROGRAMS[run.agent]} is on and that Legan there is up to date, then try again.`
  const cantPay = `The provider of the account on ${hub} answered that payment is needed. ${guest ? 'Ask the hub’s owner to check the credit of that account' : 'Check the credit of that account with its provider'}, then try again.`
  const gone = new AbortController()
  let closing = null
  let end = null
  void (async () => {
    const fact = await door.ended
    if (!closing) gone.abort(fact)
  })()

  const close = () => closing ??= (async () => {
    source.close()
    await door.close()
    const fact = await door.ended
    end = !fact ? null : fact.reason === 'hub_no_account' && named === undefined ? { error: noModel } : endOf(fact)
  })()

  return {
    ...source, model: named ?? null, close, gone: gone.signal,
    env: own => ({ ...source.env(own), ...env }),
    end: error => end ?? (unpaid?.test(error) ? { error: cantPay } : brokeOff.test(error) ? { error: `The answer from ${hub} broke off. Try again to go on.` } : null),
    during: runAgent => async options => {
      try {
        return await runAgent({ ...options, signal: AbortSignal.any([options.signal, gone.signal]) })
      } finally {
        await close()
      }
    },
  }
}
