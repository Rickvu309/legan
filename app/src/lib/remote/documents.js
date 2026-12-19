import { newRequestId, refusedForNow } from './api.js'
import { same } from './records.js'

const COLLECTION = 'documents'
export const KEEPALIVE_BYTES = 60_000
const LEFT_PREFIX = 'legan.drafts.documents.'

export function contentHash(value) {
  const text = JSON.stringify(value ?? null)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(36) + '.' + text.length.toString(36)
}

function leftBehind(storage, account) {
  const key = LEFT_PREFIX + account
  const read = () => {
    try {
      const saved = JSON.parse(storage?.getItem(key) ?? 'null')
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
    } catch {
      return {}
    }
  }
  const write = all => {
    try {
      if (Object.keys(all).length) storage.setItem(key, JSON.stringify(all))
      else storage.removeItem(key)
    } catch {}
  }
  return {
    all: read,
    keep(id, entry) {
      if (!storage || !account) return
      write({ ...read(), [id]: entry })
    },
    stamp(id) {
      return storage && account ? read()[id]?.requestId ?? null : null
    },
    forget(id, sent, older = null) {
      if (!storage || !account) return
      const all = read()
      if (!(id in all)) return
      const superseded = older !== null && all[id]?.requestId === older
      if (!superseded && sent && !Object.keys(sent).every(f => same(all[id]?.content?.[f], sent[f]))) return
      delete all[id]
      write(all)
    },
  }
}

export function createSaver({
  client,
  api,
  emit = () => {},
  delay = 1500,
  settleWithin = 10_000,
  retries = [1000, 3000, 8000, 15_000, 30_000],
  patience = 3,
  wait,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  requestId = () => newRequestId('save'),
  keepaliveBytes = KEEPALIVE_BYTES,
  storage = null,
  account = null,
  now = () => Date.now(),
}) {
  const left = leftBehind(storage, account)
  const timers = new Map()
  const running = new Map()
  const pinned = new Map()
  const titles = new Map()
  const asking = new Map()
  const answered = new Map()
  const stuck = new Map()
  const watchers = new Set()
  const waitingOn = new Map()
  const refusals = new Map()
  const listeners = new Set()
  const changed = () => {
    for (const fn of [...listeners]) fn()
  }
  let stopped = false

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
    if (timers.delete(id)) changed()
  }

  function schedule(id) {
    cancel(id)
    refusals.delete(id)
    timers.set(id, setTimer(() => {
      timers.delete(id)
      void save(id).catch(() => {})
    }, delay))
    changed()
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
    const title = titles.get(id) ?? client.parked(COLLECTION, id).title
    const named = typeof title === 'string' && title.trim() ? { title } : {}
    return { requestId: ask, baseRev: rev, ...content, ...named, ...(newVersion ? { newVersion: true } : {}) }
  }

  function giveUpOn(id, error) {
    stuck.set(id, error)
    for (const fn of [...watchers]) fn(id, error)
  }

  async function send(id, input, { endless = true } = {}) {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await api.documents.save(id, input)
        } catch (error) {
          if (!refusedForNow(error) || !retries.length || stopped) throw error
          if (attempt === 0) {
            waitingOn.set(id, error)
            changed()
            emit({ id, status: 'waiting', error, newVersion: !endless })
          }
          if (attempt >= patience) {
            if (!endless) throw error
            if (!stuck.has(id)) giveUpOn(id, error)
          }
          await pause(retries[Math.min(attempt, retries.length - 1)]).promise
        }
      }
    } finally {
      if (endless) stuck.delete(id)
      if (waitingOn.delete(id)) changed()
    }
  }

  function awaited(id, run) {
    return new Promise((resolve, reject) => {
      const hear = (which, error) => {
        if (which !== id) return
        watchers.delete(hear)
        reject(error)
      }
      watchers.add(hear)
      run.then(value => {
        watchers.delete(hear)
        resolve(value)
      }, error => {
        watchers.delete(hear)
        reject(error)
      })
      if (stuck.has(id)) hear(id, stuck.get(id))
    })
  }

  async function finish(id, input, held, newVersion, sending, older = null) {
    let result
    const content = 'slides' in input ? { slides: input.slides } : { body: input.body }
    asking.set(id, content)
    try {
      result = await sending
    } catch (error) {
      if (asking.get(id) === content) asking.delete(id)
      const forNow = refusedForNow(error)
      if (!forNow && pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
      if (!forNow && !newVersion && client.held(COLLECTION, id)) {
        refusals.set(id, error)
        changed()
      }
      emit({ id, status: forNow ? 'waiting' : 'error', error, newVersion })
      if (forNow && !stopped && client.held(COLLECTION, id)) schedule(id)
      throw error
    }
    if (asking.get(id) === content) asking.delete(id)
    if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
    left.forget(id, content, older)
    if (titles.get(id) === input.title) titles.delete(id)
    if (result.status === 'saved') {
      const answer = { fields: held?.fields ?? {}, rev: result.rev, hold: held ? held.hold : null }
      answered.set(id, answer)
      const settled = pause(settleWithin)
      try {
        await Promise.race([client.reached(COLLECTION, id, result.rev), settled.promise])
      } finally {
        settled.cancel()
        if (answered.get(id) === answer) answered.delete(id)
      }
      client.release(COLLECTION, id, held?.fields ?? {}, result.rev, answer.hold)
    } else {
      client.release(COLLECTION, id, undefined, undefined, held ? held.hold : null)
    }
    if (!stopped && !timers.has(id) && client.held(COLLECTION, id)) schedule(id)
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  async function once(id, newVersion) {
    await client.idle()
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const older = left.stamp(id)
    const input = prepare(id, newVersion, held)
    if (!input) return null
    return finish(id, input, held, newVersion, send(id, input, { endless: !newVersion }), older)
  }

  function queue(id, work) {
    const before = running.get(id)
    const run = before ? before.catch(() => null).then(work) : work()
    running.set(id, run)
    changed()
    const done = () => {
      if (running.get(id) === run) running.delete(id)
      changed()
    }
    run.then(done, done)
    return run
  }

  function save(id, { newVersion = false } = {}) {
    cancel(id)
    refusals.delete(id)
    return queue(id, () => once(id, newVersion))
  }

  function hide() {
    let budget = keepaliveBytes
    const ids = new Set([...timers.keys(), ...running.keys(), ...stuck.keys()])
    const out = []
    for (const id of ids) {
      cancel(id)
      const answer = answered.get(id)
      if (answer) {
        answered.delete(id)
        client.release(COLLECTION, id, answer.fields, answer.rev, answer.hold)
      }
      const held = client.held(COLLECTION, id)
      if (!held) continue
      const input = prepare(id, false, held)
      if (!input) continue
      const { requestId: ask, baseRev, ...content } = input
      const unanswered = asking.get(id)
      const bases = [contentHash(held.base), ...(unanswered ? [contentHash(unanswered)] : [])]
      left.keep(id, { requestId: ask, baseRev, content, base: bases, at: now() })
      const resend = unanswered && Object.keys(unanswered).every(f => same(unanswered[f], content[f]))
      if ((unanswered && !resend) || client.answering(COLLECTION, id)) continue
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
        changed()
      }
      run.then(done, done)
      out.push(run.catch(() => null))
    }
    return Promise.all(out)
  }

  async function restore() {
    const out = []
    const sending = []
    for (const [id, entry] of Object.entries(left.all())) {
      const content = entry?.content
      const field = content && ('slides' in content ? 'slides' : 'body' in content ? 'body' : null)
      const { data, rev } = client.current(COLLECTION, id)
      if (!field || !data || !Number.isSafeInteger(entry.baseRev) || typeof entry.requestId !== 'string') {
        left.forget(id)
        continue
      }
      if (same(data[field], content[field])) {
        left.forget(id)
        continue
      }
      const title = typeof content.title === 'string' ? content.title : data.title
      const bases = Array.isArray(entry.base) ? entry.base : [entry.base]
      if (bases.includes(contentHash({ [field]: data[field] })) || rev === entry.baseRev) {
        left.forget(id)
        if (title !== data.title && typeof title === 'string' && title.trim()) titles.set(id, title)
        if (!client.restore(COLLECTION, id, { [field]: content[field] })) continue
        emit({ id, status: 'restored', title, at: entry.at })
        out.push(id)
        continue
      }
      const input = { requestId: entry.requestId, baseRev: entry.baseRev, ...content }
      out.push(id)
      sending.push(queue(id, () => finish(id, input, null, false, send(id, input))).catch(() => null))
    }
    await Promise.all(sending)
    return out
  }

  const off = client.onHeld((collection, id) => {
    if (collection === COLLECTION) schedule(id)
  })

  function state(id) {
    if (waitingOn.has(id)) return { state: 'waiting', error: waitingOn.get(id) }
    if (timers.has(id) || running.has(id)) return { state: 'saving', error: null }
    if (refusals.has(id)) return { state: 'refused', error: refusals.get(id) }
    return { state: 'saved', error: null }
  }

  return {
    save,
    hide,
    restore,
    state,
    unsaved: () => new Set([...timers.keys(), ...running.keys(), ...waitingOn.keys(), ...refusals.keys()]).size,
    unreachable: () => [...waitingOn.values()].some(error => error?.code === 'network'),
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    flush(id) {
      if (!timers.has(id) && !client.held(COLLECTION, id)) return running.has(id) ? awaited(id, running.get(id)) : Promise.resolve(null)
      return awaited(id, save(id))
    },
    flushAll() {
      return Promise.allSettled([...timers.keys()].map(id => save(id)))
    },
    stop() {
      stopped = true
      off()
      for (const id of [...timers.keys()]) cancel(id)
    },
  }
}
