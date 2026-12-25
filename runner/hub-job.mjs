import { hubUse } from './hub-join.mjs'
import { openNear } from './hub-near.mjs'
import { openSource } from './source.mjs'

const KIND = /^[a-z_]{1,40}$/

const isText = value => typeof value === 'string' && value !== ''

export const hubProblem = ({ hub, source }) => hub === null || (source === null && isText(hub.join) && isText(hub.name)) ? null : 'The run names an AI address that the runner cannot use.'

const endOf = ({ reason, message, until }) => ({
  reason, error: message,
  ...(reason === 'plan_limit' && { limit: until ? { resetsAt: until } : {} }),
})

export async function openHub(run, { home, network, limits, loads, log }) {
  const { join, name, kind } = run.hub
  if (hubUse(home).read()?.join !== join) throw Object.assign(new Error(`This computer no longer uses the hub on ${name}.`), { reason: 'hub_left' })
  const door = await openNear({ home, join, kind: KIND.test(kind ?? '') ? kind : null, network, limits, log })
  let source
  let model = null
  try {
    model = run.model === null ? await door.model(run.work.signal) : null
    source = openSource(door, { sources: home.sources, loads })
  } catch (error) {
    await door.close()
    throw error
  }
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
    end = fact && endOf(fact)
  })()

  return {
    ...source, model, close, gone: gone.signal,
    end: () => end,
    during: runAgent => async options => {
      try {
        return await runAgent({ ...options, signal: AbortSignal.any([options.signal, gone.signal]) })
      } finally {
        await close()
      }
    },
  }
}
