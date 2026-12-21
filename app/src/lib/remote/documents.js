import { newRequestId, refusedForNow } from './api.ts'
import { same } from './records.js'

const COLLECTION = 'documents'
const intentOf = ({ requestId, baseRev, newVersion, ...content }) => content
const UNHELD = ['kept', 'replay']
export const KEEPALIVE_BYTES = 60_000
const LEFT_PREFIX = 'legan.drafts.documents.'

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
      return true
    } catch {
      return false
    }
  }
  return {
    all: read,
    keep(id, entry) {
      if (!storage || !account) return false
      const all = read()
      return write({ ...all, [id]: entry }) || write({ ...all, [id]: { ...entry, base: null } })
    },
    put(id, entry) {
      return !!storage && !!account && write({ ...read(), [id]: entry })
    },
    stamp(id) {
      return storage && account ? read()[id]?.requestId ?? null : null
    },
    forget(id, sent, older = null) {
      if (!storage || !account) return false
      const all = read()
      if (!(id in all)) return false
      const superseded = older !== null && all[id]?.requestId === older
      if (!superseded && sent && !same(all[id]?.content, sent)) return false
      delete all[id]
      write(all)
      return true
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
  let refusedCount = 0
  const wrote = new Map()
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
    timers.set(id, setTimer(() => {
      timers.delete(id)
      void save(id).catch(() => {})
    }, delay))
    changed()
  }

  function idFor(id, held, content) {
    const known = pinned.get(id)
    const { title } = content
    const kind = held.data.kind ?? null
    const field = 'slides' in content ? 'slides' : 'body'
    if (known && known.baseRev === held.baseRev && known.title === title && known.kind === kind && known.field === field && same(known.fields, held.fields)) return known.requestId
    const next = { requestId: requestId(), baseRev: held.baseRev, fields: held.fields, title, kind, field }
    pinned.set(id, next)
    return next.requestId
  }

  function intended(id, data) {
    const content = data.kind === 'deck' ? { slides: data.slides ?? [] } : { body: data.body ?? [] }
    const title = titles.get(id) ?? client.parked(COLLECTION, id).title
    return typeof title === 'string' && title.trim() ? { ...content, title } : content
  }

  function refusedAlready(id, content, baseRev) {
    const refusal = refusals.get(id)?.save
    return !!refusal && refusal.baseRev === baseRev && same(refusal.content, content)
  }

  function refuse(id, kind, error, content, baseRev) {
    refusals.set(id, { ...refusals.get(id), [kind]: { error, content, baseRev, at: ++refusedCount } })
    changed()
  }

  function shownRefusal(id) {
    const all = refusals.get(id)
    if (!all) return null
    const held = client.held(COLLECTION, id) !== null
    const shown = Object.entries(all).filter(([kind]) => held || UNHELD.includes(kind)).map(([, r]) => r)
    return shown.reduce((last, r) => (!last || r.at > last.at ? r : last), null)
  }

  function refusedHeld(id) {
    const held = client.held(COLLECTION, id)
    return !!held && refusedAlready(id, intended(id, held.data), held.baseRev)
  }

  function prepare(id, newVersion, held) {
    const { data, rev } = held ? { data: held.data, rev: held.baseRev } : client.current(COLLECTION, id)
    if (!data) return null
    const content = intended(id, data)
    const ask = held && !newVersion ? idFor(id, held, content) : requestId()
    return { requestId: ask, baseRev: rev, ...content, ...(newVersion ? { newVersion: true } : {}) }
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

  async function finish(id, input, held, sending, older = null) {
    const newVersion = !!input.newVersion
    let result
    const ask = { input, held }
    asking.set(id, ask)
    try {
      result = await sending
    } catch (error) {
      if (asking.get(id) === ask) asking.delete(id)
      const forNow = refusedForNow(error)
      if (!forNow && pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
      if (!forNow) refuse(id, newVersion ? 'version' : held ? 'save' : 'replay', error, intentOf(input), input.baseRev)
      emit({ id, status: forNow ? 'waiting' : 'error', error, newVersion })
      if (forNow && !stopped && client.held(COLLECTION, id)) schedule(id)
      throw error
    }
    if (asking.get(id) === ask) asking.delete(id)
    if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
    if (left.forget(id, intentOf(input), result.status === 'saved' ? older : null)) wrote.delete(id)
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
      client.release(COLLECTION, id, held?.fields, undefined, held ? held.hold : null)
    }
    if (refusals.has(id) && !refusedHeld(id)) {
      refusals.delete(id)
      changed()
    }
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  async function once(id, newVersion) {
    await client.idle()
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const own = wrote.get(id)
    const older = own && held && own.hold === held.hold && left.stamp(id) === own.requestId ? own.requestId : null
    const input = prepare(id, newVersion, held)
    if (!input) return null
    if (!newVersion && refusedAlready(id, intentOf(input), input.baseRev)) return null
    return finish(id, input, held, send(id, input, { endless: !newVersion }), older)
  }

  function track(id, run) {
    running.set(id, run)
    changed()
    const done = answered => {
      if (running.get(id) === run) {
        running.delete(id)
        if (answered && !stopped && !timers.has(id) && client.held(COLLECTION, id) && !refusedHeld(id)) schedule(id)
      }
      changed()
    }
    run.then(result => done(!!result), () => done(false))
    return run
  }

  function queue(id, work) {
    const before = running.get(id)
    return track(id, before ? before.catch(() => null).then(work) : work())
  }

  function beside(id, run) {
    const before = running.get(id)
    return track(id, before ? before.catch(() => null).then(() => run) : run)
  }

  function save(id, { newVersion = false } = {}) {
    cancel(id)
    return queue(id, () => once(id, newVersion))
  }

  function hide() {
    let budget = keepaliveBytes
    const ids = new Set([...timers.keys(), ...running.keys(), ...stuck.keys()])
    const out = []
    for (const id of ids) {
      const answer = answered.get(id)
      if (answer) {
        answered.delete(id)
        client.release(COLLECTION, id, answer.fields, answer.rev, answer.hold)
      }
      const held = client.held(COLLECTION, id)
      if (!held) continue
      const draft = prepare(id, false, held)
      if (!draft) continue
      const { requestId: ask, baseRev, ...content } = draft
      const unanswered = asking.get(id)?.input
      const strict = input => ('slides' in input ? { slides: input.slides } : { body: input.body })
      const typedOn = unanswered && unanswered.baseRev !== 0 && asking.get(id).held?.hold === held.hold
      const bases = [held.base, ...(typedOn ? [strict(unanswered)] : [])]
      const refused = refusedAlready(id, content, baseRev)
      if (left.keep(id, { requestId: ask, baseRev, content, base: bases, at: now() })) wrote.set(id, { requestId: ask, hold: held.hold })
      else wrote.delete(id)
      const replay = unanswered && Object.entries(strict(unanswered)).every(([f, value]) => same(value, content[f]))
      if ((unanswered && !replay) || client.answering(COLLECTION, id) || refused) continue
      const input = replay ? unanswered : draft
      const from = replay ? asking.get(id).held : held
      cancel(id)
      const bytes = new TextEncoder().encode(JSON.stringify(input)).length
      if (bytes > budget) {
        out.push(save(id).catch(() => null))
        continue
      }
      budget -= bytes
      const sending = api.documents.save(id, input, { keepalive: true })
      const run = finish(id, input, from, sending)
      beside(id, run)
      out.push(run.catch(() => null))
    }
    return Promise.all(out)
  }

  async function restore() {
    const out = []
    const sending = []
    const forget = id => {
      wrote.delete(id)
      left.forget(id)
    }
    for (const [id, entry] of Object.entries(left.all())) {
      const content = entry?.content
      const field = content && ('slides' in content ? 'slides' : 'body' in content ? 'body' : null)
      if (!field || !Number.isSafeInteger(entry.baseRev) || typeof entry.requestId !== 'string') {
        forget(id)
        continue
      }
      const copy = client.copy(COLLECTION, id)
      if (!copy) {
        if (client.gone(COLLECTION, id)) forget(id)
        continue
      }
      if (entry.conflict === true && entry.baseRev === 0) {
        const input = { requestId: entry.requestId, baseRev: 0, ...content }
        out.push(id)
        sending.push(queue(id, () => finish(id, input, null, send(id, input))).catch(() => null))
        continue
      }
      const data = copy.data
      const sameText = same(data[field], content[field])
      const sameTitle = typeof content.title !== 'string' || content.title === data.title
      if (sameText && sameTitle) {
        forget(id)
        continue
      }
      const title = typeof content.title === 'string' ? content.title : data.title
      const bases = Array.isArray(entry.base) && entry.base.every(b => b && typeof b === 'object' && field in b) ? entry.base : null
      const apart = client.held(COLLECTION, id) !== null
      if (!sameText && !apart && bases && bases.some(b => same(b[field], data[field]))) {
        const retitled = title !== data.title && typeof title === 'string' && title.trim()
        if (retitled) titles.set(id, title)
        if (!client.restore(COLLECTION, id, { [field]: content[field] })) {
          if (retitled && titles.get(id) === title) titles.delete(id)
          continue
        }
        forget(id)
        emit({ id, status: 'restored', title, at: entry.at })
        out.push(id)
        continue
      }
      const fresh = !(bases && !apart)
      const input = fresh ? { requestId: requestId(), baseRev: 0, ...content } : { requestId: entry.requestId, baseRev: entry.baseRev, ...content }
      wrote.delete(id)
      if (fresh && !left.put(id, { requestId: input.requestId, baseRev: 0, content, conflict: true, at: entry.at })) {
        refuse(id, 'kept', Object.assign(new Error('This draft could not be kept on this device, so it was not sent.'), { code: 'draft_not_kept' }), content)
        continue
      }
      out.push(id)
      sending.push(queue(id, () => finish(id, input, null, send(id, input))).catch(() => null))
    }
    await Promise.all(sending)
    return out
  }

  const off = client.onHeld((collection, id) => {
    if (collection === COLLECTION) schedule(id)
  })

  function state(id) {
    if (waitingOn.has(id)) return { state: 'waiting', error: waitingOn.get(id) }
    if (running.has(id) || (timers.has(id) && !refusedHeld(id))) return { state: 'saving', error: null }
    const refusal = shownRefusal(id)
    if (refusal) return { state: 'refused', error: refusal.error }
    return { state: 'saved', error: null }
  }

  return {
    save,
    hide,
    restore,
    state,
    unsaved: () => new Set([...timers.keys(), ...running.keys(), ...waitingOn.keys(), ...[...refusals.keys()].filter(id => shownRefusal(id))]).size,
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
      wrote.clear()
      off()
      for (const id of [...timers.keys()]) cancel(id)
    },
  }
}
