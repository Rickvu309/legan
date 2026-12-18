import { newRequestId } from './api.js'
import { same } from './records.js'

const COLLECTION = 'documents'
export const KEEPALIVE_BYTES = 60_000

export function createSaver({
  client,
  api,
  emit = () => {},
  delay = 1500,
  settleWithin = 10_000,
  retries = [1000, 3000, 8000],
  wait,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  requestId = () => newRequestId('save'),
  keepaliveBytes = KEEPALIVE_BYTES,
}) {
  const timers = new Map()
  const running = new Map()
  const pinned = new Map()

  function pause(ms) {
    if (wait) return { promise: wait(ms), cancel() {} }
    let timer
    return {
      promise: new Promise(resolve => {
        timer = setTimer(resolve, ms)
      }),
      cancel() {
        clearTimer(timer)
      },
    }
  }

  function cancel(id) {
    clearTimer(timers.get(id))
    timers.delete(id)
  }

  function schedule(id) {
    cancel(id)
    timers.set(id, setTimer(() => {
      timers.delete(id)
      void save(id).catch(() => {})
    }, delay))
  }

  function idFor(id, held) {
    const known = pinned.get(id)
    if (known && known.baseRev === held.baseRev && same(known.fields, held.fields)) return known.requestId
    const next = { requestId: requestId(), baseRev: held.baseRev, fields: held.fields }
    pinned.set(id, next)
    return next.requestId
  }

  function prepare(id, newVersion, held) {
    const { data, rev } = held ? { data: held.data, rev: held.baseRev } : client.current(COLLECTION, id)
    if (!data) return null
    const content = data.kind === 'deck' ? { slides: data.slides ?? [] } : { body: data.body ?? [] }
    const ask = held && !newVersion ? idFor(id, held) : requestId()
    return { requestId: ask, baseRev: rev, ...content, ...(newVersion ? { newVersion: true } : {}) }
  }

  async function send(id, input, options) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await api.documents.save(id, input, options)
      } catch (error) {
        if (error?.code !== 'network' || attempt >= retries.length) throw error
        await pause(retries[attempt]).promise
      }
    }
  }

  async function finish(id, input, held, newVersion, sending) {
    let result
    try {
      result = await sending
    } catch (error) {
      if (error?.code !== 'network' && pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
      emit({ id, status: 'error', error, newVersion })
      throw error
    }
    if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
    if (result.status === 'saved') {
      const settled = pause(settleWithin)
      try {
        await Promise.race([client.reached(COLLECTION, id, result.rev), settled.promise])
      } finally {
        settled.cancel()
      }
      client.release(COLLECTION, id, held?.fields ?? {}, result.rev)
      if (client.held(COLLECTION, id)) schedule(id)
    } else {
      client.release(COLLECTION, id)
    }
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  async function once(id, newVersion) {
    await client.idle()
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const input = prepare(id, newVersion, held)
    if (!input) return null
    return finish(id, input, held, newVersion, send(id, input))
  }

  function queue(id, work) {
    const before = running.get(id)
    const run = before ? before.catch(() => null).then(work) : work()
    running.set(id, run)
    const done = () => {
      if (running.get(id) === run) running.delete(id)
    }
    run.then(done, done)
    return run
  }

  function save(id, { newVersion = false } = {}) {
    cancel(id)
    return queue(id, () => once(id, newVersion))
  }

  function hide() {
    let budget = keepaliveBytes
    const ids = new Set([...timers.keys(), ...running.keys()])
    const out = []
    for (const id of ids) {
      cancel(id)
      const held = client.held(COLLECTION, id)
      if (!held) continue
      const input = prepare(id, false, held)
      if (!input) continue
      const bytes = new TextEncoder().encode(JSON.stringify(input)).length
      if (bytes > budget) {
        out.push(save(id).catch(() => null))
        continue
      }
      budget -= bytes
      const sending = api.documents.save(id, input, { keepalive: true })
      const run = finish(id, input, held, false, sending)
      running.set(id, run)
      const done = () => {
        if (running.get(id) === run) running.delete(id)
      }
      run.then(done, done)
      out.push(run.catch(() => null))
    }
    return Promise.all(out)
  }

  const off = client.onHeld((collection, id) => {
    if (collection === COLLECTION) schedule(id)
  })

  return {
    save,
    hide,
    flush(id) {
      if (!timers.has(id) && !client.held(COLLECTION, id)) return running.get(id) ?? Promise.resolve(null)
      return save(id)
    },
    flushAll() {
      return Promise.allSettled([...timers.keys()].map(id => save(id)))
    },
    stop() {
      off()
      for (const id of [...timers.keys()]) cancel(id)
    },
  }
}
