import { newRequestId } from './api.js'

const COLLECTION = 'documents'

export function createSaver({
  client,
  api,
  emit = () => {},
  delay = 1500,
  settleWithin = 10_000,
  retries = [1000, 3000, 8000],
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  requestId = () => newRequestId('save'),
}) {
  const timers = new Map()
  const running = new Map()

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

  async function send(id, input) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await api.documents.save(id, input)
      } catch (error) {
        if (error?.code !== 'network' || attempt >= retries.length) throw error
        await wait(retries[attempt])
      }
    }
  }

  async function once(id, newVersion) {
    await client.idle()
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const { data, rev } = held ? { data: held.data, rev: held.baseRev } : client.current(COLLECTION, id)
    if (!data) return null
    const content = data.kind === 'deck' ? { slides: data.slides ?? [] } : { body: data.body ?? [] }
    const input = { requestId: requestId(), baseRev: rev, ...content, ...(newVersion ? { newVersion: true } : {}) }
    let result
    try {
      result = await send(id, input)
    } catch (error) {
      emit({ id, status: 'error', error, newVersion })
      throw error
    }
    if (result.status === 'saved') {
      await Promise.race([client.reached(COLLECTION, id, result.rev), wait(settleWithin)])
      client.release(COLLECTION, id, held?.fields ?? {}, result.rev)
      if (client.held(COLLECTION, id)) schedule(id)
    } else {
      client.release(COLLECTION, id)
    }
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  function save(id, { newVersion = false } = {}) {
    cancel(id)
    const before = running.get(id)
    const run = (before ? before.catch(() => null) : Promise.resolve()).then(() => once(id, newVersion))
    running.set(id, run)
    const done = () => {
      if (running.get(id) === run) running.delete(id)
    }
    run.then(done, done)
    return run
  }

  const off = client.onHeld((collection, id) => {
    if (collection === COLLECTION) schedule(id)
  })

  return {
    save,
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
