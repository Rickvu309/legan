import { DERIVED, MIRRORS, STRICT, SYNCED } from './keys.js'
import { assemble, backfill, changes, keyOf, project, rk, same } from './records.js'

const BATCH = 100
const REBUILDS = 3
const READ_WITHIN = 20_000
const READ_LIMIT = 600_000

const OUTCOMES = ['applied', 'conflict', 'refused']
const STOPPED = Symbol('stopped')
const SIGNED_OUT = Symbol('signed out')
const aborter = () => (typeof AbortController === 'function' ? new AbortController() : null)

function laterTimer(fn, ms) {
  const timer = setTimeout(fn, ms)
  timer.unref?.()
  return () => clearTimeout(timer)
}

const MAX_BACKOFF = 30_000
const OWN_LIMIT = 2000
const CACHE_DELAY = 1500
const MAX_TIMER = 2 ** 31 - 1
const SILENT_MS = 45_000
const WATCH_MS = 5_000

function everyInterval(fn, ms) {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return () => clearInterval(timer)
}

function onVisible(fn) {
  const page = globalThis.document
  if (!page?.addEventListener) return () => {}
  const check = () => page.visibilityState === 'visible' && fn()
  page.addEventListener('visibilitychange', check)
  return () => page.removeEventListener('visibilitychange', check)
}

export function createClient({ store, fetch, EventSource, base = '/api', defaults = () => ({}), sleep, random = Math.random, log = () => {}, snapshot = null, cache = null, now = Date.now, every = everyInterval, visible = onVisible, later = laterTimer }) {
  const server = new Map()
  const pending = []
  const pendingByRk = new Map()
  const pendingIds = new Set()
  const own = new Set()
  const byKey = new Map()
  const shadow = {}
  const conflictHandlers = new Map()
  const unresolved = []
  const statusListeners = new Set()
  const idleWaiters = new Set()
  const revWaiters = new Set()
  const held = new Map()
  const pins = new Map()
  let holds = 0
  const heldListeners = new Set()
  const queueListeners = new Set()
  let cursor = 0
  let status = 'starting'
  let transport = 'starting'
  let signedOut = false
  let notifying = false
  let stopped = false
  let sending = false
  let source = null
  let streaming = false
  let heardAt = 0
  let unwatch = null
  let streamFailures = 0
  let unreachable = false
  let unsubscribe = null
  let dirty = new Set()
  let rebuildQueued = false
  let prefetched = snapshot
  let complete = false
  let cacheTimer = null
  let derivedTimer = null
  let derivedAt = null

  const wait = sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const pause = ms => {
    let cancel = null
    const promise = new Promise(resolve => {
      cancel = later(resolve, ms)
    })
    return { promise, cancel: () => cancel?.() }
  }
  let overdue = 0
  const asking = new Set()
  const backoff = attempt => Math.min(MAX_BACKOFF, 500 * 2 ** attempt) * (0.75 + random() * 0.5)
  const mutationId = () => `m-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('')}`

  function reached(answered) {
    if (unreachable === !answered) return
    unreachable = !answered
    for (const fn of queueListeners) fn()
  }

  function shown() {
    if (stopped) return 'stopped'
    if (signedOut) return 'signed-out'
    if (overdue) return 'offline'
    return transport
  }

  function show() {
    const next = shown()
    if (status === next) return
    status = next
    store.update({ remote: { status: next } })
    if (notifying) return
    notifying = true
    try {
      let told = null
      while (told !== status) {
        told = status
        for (const fn of [...statusListeners]) {
          try {
            fn(told)
          } catch {
            log('remote.listener_failed', { status: told })
          }
        }
      }
    } finally {
      notifying = false
    }
  }

  function setStatus(next) {
    if (next === 'signed-out') {
      signedOut = true
      for (const end of [...asking]) end(SIGNED_OUT)
    } else transport = next
    show()
  }

  function index(key, k) {
    let set = byKey.get(key)
    if (!set) byKey.set(key, (set = new Set()))
    set.add(k)
  }

  function setServer(record) {
    const k = rk(record.collection, record.id)
    const current = server.get(k)
    if (current && current.rev > record.rev) return false
    server.set(k, record)
    const key = keyOf(record.collection, record.id)
    if (key) index(key, k)
    return true
  }

  function addPending(entry) {
    pending.push(entry)
    pendingIds.add(entry.m.mutationId)
    const list = pendingByRk.get(entry.rk)
    if (list) list.push(entry)
    else pendingByRk.set(entry.rk, [entry])
    for (const fn of queueListeners) fn()
  }

  function dropPending(entry) {
    const at = pending.indexOf(entry)
    if (at < 0) return
    pending.splice(at, 1)
    pendingIds.delete(entry.m.mutationId)
    const list = pendingByRk.get(entry.rk)
    if (list) {
      const i = list.indexOf(entry)
      if (i >= 0) list.splice(i, 1)
      if (!list.length) pendingByRk.delete(entry.rk)
    }
    for (const fn of queueListeners) fn()
  }

  function remember(id) {
    own.add(id)
    if (own.size <= OWN_LIMIT) return
    for (const old of own) {
      if (own.size <= OWN_LIMIT) break
      if (pendingIds.has(old)) continue
      own.delete(old)
    }
  }

  function saveCache() {
    if (!cache || stopped) return
    if (cacheTimer) clearTimeout(cacheTimer)
    cacheTimer = setTimeout(() => {
      cacheTimer = null
      if (stopped) return
      void Promise.resolve(cache.write({ seq: cursor, records: [...server.values()] })).catch(() => {})
    }, CACHE_DELAY)
  }

  function view(k) {
    const data = pendingView(k)
    const mine = held.get(k)
    return data && mine ? { ...data, ...mine.fields } : data
  }

  function pendingView(k) {
    const current = server.get(k)
    let data = current && !current.deleted ? current.data : null
    for (const e of pendingByRk.get(k) ?? []) {
      if (e.m.op === 'put') data = e.m.data
      else if (e.m.op === 'patch') data = data ? { ...data, ...e.m.data } : data
      else data = null
    }
    return data
  }

  function valueOf(key) {
    const entries = []
    for (const k of byKey.get(key) ?? []) {
      const data = view(k)
      if (data === null) continue
      const [collection, id] = k.split('\u0000')
      entries.push({ collection, id, data })
    }
    return assemble(key, entries, store.getState()[key])
  }

  function rebuild(keys) {
    const state = store.getState()
    const next = {}
    let any = false
    for (const key of keys) {
      const value = valueOf(key)
      const current = state[key]
      const unchanged = SYNCED[key] === 'records'
        ? Array.isArray(current) && current.length === value.length && current.every((x, i) => x === value[i])
        : SYNCED[key] === 'map'
          ? current && typeof current === 'object' && Object.keys(current).length === Object.keys(value).length && Object.entries(value).every(([k, v]) => current[k] === v || same(current[k], v))
          : same(current, value)
      if (unchanged) {
        shadow[key] = current
        continue
      }
      next[key] = value
      shadow[key] = value
      any = true
    }
    for (const [key, rule] of Object.entries(DERIVED)) {
      if (!(rule.from in next)) continue
      const value = rule.value(next[rule.from])
      if (!same(state[key], value)) next[key] = value
    }
    if (any) store.update(next)
    wake()
  }

  function refreshDerived() {
    const state = store.getState()
    const next = {}
    for (const [key, rule] of Object.entries(DERIVED)) {
      const value = rule.value(state[rule.from] ?? [])
      if (!same(state[key], value)) next[key] = value
    }
    if (Object.keys(next).length) store.update(next)
  }

  function scheduleDerived() {
    const state = store.getState()
    let soonest = null
    for (const rule of Object.values(DERIVED)) {
      const at = rule.next?.(state[rule.from] ?? [])
      if (at != null && (soonest === null || at < soonest)) soonest = at
    }
    if (soonest === derivedAt) return
    clearTimeout(derivedTimer)
    derivedAt = soonest
    if (soonest === null) return
    derivedTimer = setTimeout(() => {
      derivedAt = null
      if (stopped) return
      refreshDerived()
      scheduleDerived()
    }, Math.min(MAX_TIMER, Math.max(0, soonest - Date.now()) + 50))
  }

  function revOf(collection, id) {
    return server.get(rk(collection, id))?.rev ?? 0
  }

  function wake() {
    for (const w of revWaiters) {
      if (revOf(w.collection, w.id) < w.rev) continue
      revWaiters.delete(w)
      w.resolve()
    }
  }

  function markDirty(key) {
    dirty.add(key)
    if (rebuildQueued) return
    rebuildQueued = true
    queueMicrotask(() => {
      rebuildQueued = false
      const keys = dirty
      dirty = new Set()
      if (!stopped) rebuild(keys)
    })
  }

  function expectedRev(k) {
    return (server.get(k)?.rev ?? 0) + (pendingByRk.get(k)?.length ?? 0)
  }

  function enqueue(key, change, { quiet = false, baseRev, prior } = {}) {
    const k = rk(change.collection, change.id)
    const m = { mutationId: mutationId(), ...change }
    const strict = STRICT[change.collection]
    const rebuild = baseRev === undefined && !!strict && change.op === 'put' && prior !== undefined
    const guarded = strict && change.op !== 'delete' && expectedRev(k) > 0 && Object.keys(change.data).some(f => strict.includes(f))
    if (baseRev !== undefined) m.baseRev = baseRev
    else if (!rebuild && change.op === 'put' && change.collection === key && SYNCED[key] === 'records' && expectedRev(k) === 0) m.baseRev = 0
    else if (!rebuild && guarded) m.baseRev = expectedRev(k)
    remember(m.mutationId)
    addPending({ m, rk: k, key, quiet, sent: false, parked: held.has(k), tries: 0, ...(rebuild && { rebuild: intentOf(strict, prior, change.data) }) })
    index(key, k)
  }

  function hold(key, change) {
    const strict = STRICT[change.collection]
    const k = rk(change.collection, change.id)
    if (!strict) return { change, fields: null }
    if (change.op === 'delete') {
      drop(k)
      return { change, fields: null }
    }
    const before = pendingView(k)
    if (!before) return { change, fields: null }
    const data = { ...change.data }
    const fields = {}
    for (const f of strict) {
      if (!(f in data)) continue
      if (data[f] !== undefined) fields[f] = data[f]
      if (change.op === 'put' && f in before) data[f] = before[f]
      else delete data[f]
    }
    if (!Object.keys(fields).length) return { change, fields: null }
    const rest = Object.keys(data).length || change.op === 'put' ? { ...change, data } : null
    return { change: rest, fields, base: before }
  }

  const strictOf = (collection, data) => Object.fromEntries((STRICT[collection] ?? []).map(f => [f, data?.[f]]))

  function revHolding(k, collection, base) {
    const copy = server.get(k)
    return copy && !copy.deleted && same(strictOf(collection, copy.data), base) ? copy.rev : 0
  }

  function keep(k, collection, id, fields, base, pin = null) {
    const made = strictOf(collection, base)
    const existing = held.get(k)
    const entry = existing && (!pin || existing.hold === pin.saw)
      ? existing
      : { collection, id, fields: { ...existing?.fields }, hold: ++holds, ...(pin ? { base: pin.base, madeOn: pin.madeOn } : { base: made, madeOn: revHolding(k, collection, made) }) }
    for (const [f, value] of Object.entries(fields)) {
      if (same(base?.[f], value)) delete entry.fields[f]
      else entry.fields[f] = value
    }
    if (Object.keys(entry.fields).length) held.set(k, entry)
    else drop(k)
    for (const fn of heldListeners) fn(collection, id)
  }

  function drop(k) {
    if (!held.delete(k)) return
    let any = false
    for (const e of pendingByRk.get(k) ?? []) {
      if (!e.parked) continue
      e.parked = false
      any = true
    }
    if (any) queueMicrotask(() => void flush())
  }

  function onStoreChange() {
    if (stopped) return
    scheduleDerived()
    const state = store.getState()
    let queued = false
    for (const key of Object.keys(SYNCED)) {
      if (state[key] === shadow[key]) continue
      if (!(key in state) && !(key in shadow)) continue
      let previous = null
      for (const raw of changes(key, shadow[key], state[key])) {
        const { change, fields, base } = hold(key, raw)
        if (fields) {
          const k = rk(raw.collection, raw.id)
          keep(k, raw.collection, raw.id, fields, base, pins.get(k)?.armed ? pins.get(k) : null)
        }
        if (change) {
          const prior = change.op === 'put' && STRICT[change.collection] ? (previous ??= project(key, shadow[key])).get(rk(change.collection, change.id))?.data : undefined
          enqueue(key, change, { prior })
          queued = true
        }
      }
      shadow[key] = state[key]
    }
    if (queued) void flush()
  }

  function release(collection, id, sent, rev, holdId) {
    const k = rk(collection, id)
    const pin = pins.get(k)
    const fields = Object.entries(sent ?? {})
    if (pin && rev !== undefined && fields.length && fields.every(([f, value]) => f in pin.base && same(pin.base[f], value))) pin.madeOn = rev
    const entry = held.get(k)
    if (!entry || (holdId !== undefined && holdId !== entry.hold)) return
    if (sent) for (const [f, value] of Object.entries(sent)) if (same(entry.fields[f], value)) delete entry.fields[f]
    if (!sent || !Object.keys(entry.fields).length) drop(k)
    else if (rev !== undefined && Object.keys(sent).some(f => f in entry.base)) {
      entry.madeOn = rev
      entry.base = { ...entry.base, ...sent }
    }
    const key = keyOf(collection, id)
    if (key) markDirty(key)
  }

  function intentOf(strict, prior = {}, data) {
    const intent = {}
    for (const f of new Set([...Object.keys(prior), ...Object.keys(data)])) {
      if (strict.includes(f) || same(prior[f], data[f])) continue
      intent[f] = { from: prior[f], to: data[f] }
    }
    return intent
  }

  function rebuilt(entry) {
    const copy = server.get(entry.rk)
    if (!copy || copy.deleted) return false
    const data = { ...copy.data }
    for (const [f, { from, to }] of Object.entries(entry.rebuild)) {
      if (!same(data[f], from) && !same(data[f], to)) return false
      if (to === undefined) delete data[f]
      else data[f] = to
    }
    entry.m = { ...entry.m, data, baseRev: copy.rev }
    return true
  }

  function conflicted(entry, record) {
    if (entry.quiet) return
    const conflict = { key: entry.key, collection: entry.m.collection, id: entry.m.id, mine: entry.m, server: record ?? null }
    const handler = conflictHandlers.get(entry.m.collection)
    if (handler) handler(conflict)
    else unresolved.push(conflict)
  }

  function cannotRebuild(entry) {
    dropPending(entry)
    markDirty(entry.key)
    conflicted(entry, server.get(entry.rk))
  }

  function settle(entry, result) {
    const outcome = result.status === 'duplicate' ? result.first : result
    if (entry.rebuild && outcome.status === 'conflict' && outcome.record && !outcome.record.deleted && entry.tries < REBUILDS) {
      setServer(outcome.record)
      markDirty(entry.key)
      pendingIds.delete(entry.m.mutationId)
      entry.m = { ...entry.m, mutationId: mutationId() }
      remember(entry.m.mutationId)
      pendingIds.add(entry.m.mutationId)
      entry.tries++
      entry.sent = false
      return
    }
    dropPending(entry)
    if (outcome.status === 'applied') {
      const known = revOf(outcome.record.collection, outcome.record.id)
      setServer(outcome.record)
      if (entry.rebuild || outcome.record.rev !== known + 1) markDirty(entry.key)
      saveCache()
      wake()
      return
    }
    if (outcome.record) setServer(outcome.record)
    markDirty(entry.key)
    if (outcome.status === 'conflict') {
      if (entry.quiet) return
      if (result.status !== 'duplicate' && entry.m.op === 'put' && entry.m.baseRev === 0 && outcome.record?.deleted) {
        enqueue(entry.key, { op: 'put', collection: entry.m.collection, id: entry.m.id, data: entry.m.data }, { baseRev: outcome.record.rev })
        return
      }
      conflicted(entry, outcome.record)
      return
    }
    const benign = entry.m.op === 'delete' && (outcome.reason === 'deleted' || outcome.reason === 'not_found')
    if (!benign) log('remote.refused', { collection: entry.m.collection, id: entry.m.id, reason: outcome.reason })
  }

  async function flush() {
    if (sending || stopped || signedOut) return
    const batch = []
    const waiting = new Set()
    for (const e of [...pending]) {
      if (batch.length >= BATCH) break
      if (waiting.has(e.rk)) continue
      if (e.rebuild) waiting.add(e.rk)
      if (e.sent || e.parked) continue
      if (e.rebuild && pendingByRk.get(e.rk)?.[0] !== e) continue
      if (e.rebuild && !rebuilt(e)) {
        waiting.delete(e.rk)
        cannotRebuild(e)
        continue
      }
      batch.push(e)
    }
    if (!batch.length) {
      if (pending.some(e => e.sent)) return
      for (const fn of idleWaiters) fn()
      idleWaiters.clear()
      return
    }
    sending = true
    for (const e of batch) e.sent = true
    const body = JSON.stringify({ mutations: batch.map(e => e.m) })
    const post = signal => fetch(`${base}/sync/mutations`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body, ...(signal ? { signal } : {}) })
    const control = aborter()
    let res = null
    for (let attempt = 0; !stopped && !signedOut; attempt++) {
      try {
        res = await post(control?.signal)
        reached(true)
        if (res.status < 500 && res.status !== 408 && res.status !== 429) break
      } catch {
        res = null
        reached(false)
      }
      setStatus('offline')
      await wait(backoff(attempt))
    }
    sending = false
    if (stopped) return
    if (signedOut) {
      for (const e of batch) e.sent = false
      return
    }
    if (!res) return
    if (res.status === 401) {
      for (const e of batch) e.sent = false
      setStatus('signed-out')
      return
    }
    if (transport === 'offline') setStatus(streaming ? 'live' : 'connecting')
    if (!res.ok) {
      log('remote.batch_refused', { status: res.status })
      for (const e of batch) {
        dropPending(e)
        markDirty(e.key)
      }
    } else {
      if (queued()) void flush()
      if (signedOut || stopped) return
      const answer = await answerOf(batch, res, control, post)
      if (answer === STOPPED || answer === SIGNED_OUT || stopped || signedOut) return
      let failure = null
      for (const [i, e] of batch.entries()) {
        if (stopped) break
        try {
          settle(e, answer.results[i])
        } catch (error) {
          failure ??= { error }
        }
      }
      void flush()
      if (failure) throw failure.error
      return
    }
    void flush()
  }

  function queued() {
    const waiting = new Set()
    for (const e of pending) {
      if (waiting.has(e.rk)) continue
      if (e.rebuild) waiting.add(e.rk)
      if (e.sent || e.parked) continue
      if (e.rebuild && pendingByRk.get(e.rk)?.[0] !== e) continue
      return true
    }
    return false
  }

  function whole(answer, batch) {
    if (!answer || !Array.isArray(answer.results) || answer.results.length !== batch.length) return false
    return batch.every((e, i) => {
      const result = answer.results[i]
      if (!result || typeof result !== 'object' || result.mutationId !== e.m.mutationId) return false
      const outcome = result.status === 'duplicate' ? result.first : result
      if (!outcome || typeof outcome !== 'object' || !OUTCOMES.includes(outcome.status)) return false
      return outcome.status !== 'applied' || recordShaped(outcome.record)
    })
  }

  function recordShaped(record) {
    return !!record && typeof record === 'object' && typeof record.collection === 'string' && typeof record.id === 'string' && typeof record.rev === 'number'
  }

  function answerOf(batch, first, firstControl, post) {
    return new Promise(resolve => {
      let done = false
      let late = false
      let again = null
      let timer = null
      const end = value => {
        if (done) return
        done = true
        asking.delete(end)
        timer?.cancel()
        firstControl?.abort()
        again?.abort()
        if (late) {
          overdue--
          show()
        }
        resolve(stopped ? STOPPED : value)
      }
      asking.add(end)
      const read = res => {
        Promise.resolve()
          .then(() => res.json())
          .then(answer => {
            if (whole(answer, batch)) end(answer)
          }, () => {})
      }
      const nap = ms => {
        timer = pause(ms)
        return timer.promise
      }
      read(first)
      const ask = async () => {
        await nap(READ_WITHIN)
        if (done) return
        late = true
        overdue++
        show()
        let within = READ_WITHIN
        for (let attempt = 0; !done && !stopped && !signedOut; attempt++) {
          again = aborter()
          const control = again
          const window = pause(within)
          timer = window
          const { res, slow } = await Promise.race([post(control?.signal).then(got => ({ res: got }), () => ({ res: null })), window.promise.then(() => ({ res: null, slow: true }))])
          window.cancel()
          if (done) return
          if (!res) {
            control?.abort()
            if (slow) within = Math.min(within * 2, READ_LIMIT)
            await nap(backoff(attempt))
            continue
          }
          if (res.status === 401) return setStatus('signed-out')
          if (!res.ok) {
            control?.abort()
            await nap(backoff(attempt))
            continue
          }
          read(res)
          await nap(within)
          if (done) return
          control?.abort()
          within = Math.min(within * 2, READ_LIMIT)
        }
        end(STOPPED)
      }
      void ask()
    })
  }

  function apply(change) {
    cursor = Math.max(cursor, change.seq)
    const record = { collection: change.collection, id: change.id, data: change.data, rev: change.rev, deleted: change.deleted }
    const k = rk(change.collection, change.id)
    if (own.has(change.mutationId)) {
      if (pendingIds.has(change.mutationId)) return
      const known = server.get(k)?.rev ?? 0
      if (!setServer(record)) return
      saveCache()
      const key = keyOf(change.collection, change.id)
      if (key && record.rev > known) markDirty(key)
      return
    }
    if (!setServer(record)) return
    saveCache()
    if (record.deleted) {
      pins.delete(k)
      drop(k)
    }
    const key = keyOf(change.collection, change.id)
    if (key) markDirty(key)
  }

  function fill(records, seq, whole = false) {
    complete = whole
    server.clear()
    byKey.clear()
    for (const e of pending) index(e.key, e.rk)
    for (const record of records) setServer(record)
    cursor = seq
  }

  async function loadSnapshot({ known = 0 } = {}) {
    const early = prefetched
    prefetched = null
    const answer = early && (await early.catch(() => null))
    const usable = answer && (answer.res.status !== 304 || (known > 0 && answer.seq === known))
    const headers = known > 0 ? { 'if-none-match': `W/"${known}"` } : undefined
    const res = usable ? answer.res : await fetch(`${base}/sync/snapshot`, headers ? { credentials: 'same-origin', headers } : { credentials: 'same-origin' })
    if (res.status === 401) return false
    if (res.status === 304 && known > 0) {
      complete = true
      return true
    }
    if (!res.ok) throw Object.assign(new Error(`snapshot answered ${res.status}`), { status: res.status })
    const snap = await res.json()
    fill(snap.records, snap.seq, true)
    saveCache()
    return true
  }

  async function readCache() {
    if (!cache) return null
    try {
      const snap = await cache.read()
      return snap && Array.isArray(snap.records) && Number.isSafeInteger(snap.seq) ? snap : null
    } catch {
      return null
    }
  }

  function seedDefaults() {
    const fresh = defaults()
    for (const key of Object.keys(SYNCED)) {
      if (!(key in fresh)) continue
      const kept = MIRRORS[key] && byKey.has(key) ? valueOf(key) : undefined
      for (const [k, entry] of project(key, kept ?? fresh[key])) {
        if (pendingByRk.has(k)) continue
        if (server.has(k)) {
          const fill = backfill(key, server.get(k), entry.data)
          if (fill) enqueue(key, { op: 'patch', collection: entry.collection, id: entry.id, data: fill }, { quiet: true })
          continue
        }
        enqueue(key, { op: 'put', collection: entry.collection, id: entry.id, data: JSON.parse(JSON.stringify(entry.data)) }, { quiet: true, baseRev: 0 })
      }
    }
  }

  function connect() {
    if (stopped) return
    if (transport !== 'offline') setStatus('connecting')
    const es = new EventSource(`${base}/sync/stream?after=${cursor}`, { withCredentials: true })
    source = es
    streaming = false
    heardAt = now()
    const heard = () => {
      if (source === es) heardAt = now()
    }
    es.addEventListener('ping', heard)
    es.addEventListener('change', event => {
      heard()
      apply(JSON.parse(event.data))
    })
    es.addEventListener('ready', () => {
      if (source !== es) return
      heard()
      streaming = true
      streamFailures = 0
      if (transport !== 'offline') setStatus('live')
    })
    es.addEventListener('resync', () => {
      es.close()
      source = null
      streaming = false
      if (transport !== 'offline') setStatus('connecting')
      void resync()
    })
    es.onerror = () => dropStream(es)
  }

  function dropStream(es) {
    if (source !== es) return
    es.close()
    source = null
    streaming = false
    void reconnect()
  }

  function watch() {
    if (source && now() - heardAt >= SILENT_MS) dropStream(source)
  }

  async function reconnect() {
    if (stopped) return
    setStatus('connecting')
    const delay = backoff(streamFailures++)
    if (streamFailures % 4 === 0) {
      try {
        const res = await fetch(`${base}/auth/session`, { credentials: 'same-origin' })
        if (res.status === 401) return setStatus('signed-out')
      } catch {}
    }
    await wait(delay)
    connect()
  }

  async function resync() {
    try {
      if (!(await loadSnapshot())) return setStatus('signed-out')
      rebuild(Object.keys(SYNCED).filter(key => key in store.getState() || byKey.has(key)))
      connect()
    } catch (error) {
      log('remote.resync_failed', { error: String(error) })
      void reconnect()
    }
  }

  function begin() {
    seedDefaults()
    const state = store.getState()
    for (const key of Object.keys(SYNCED)) if (key in state) shadow[key] = state[key]
    rebuild(Object.keys(SYNCED).filter(key => key in state || byKey.has(key)))
    unsubscribe = store.subscribe(onStoreChange)
    scheduleDerived()
    const stopEvery = every(watch, WATCH_MS)
    const stopVisible = visible(watch)
    unwatch = () => {
      stopEvery()
      stopVisible()
    }
  }

  async function revalidate(known) {
    try {
      if (!(await loadSnapshot({ known }))) return setStatus('signed-out')
      if (stopped) return
      seedDefaults()
      rebuild(Object.keys(SYNCED).filter(key => key in store.getState() || byKey.has(key)))
      connect()
      void flush()
    } catch (error) {
      log('remote.revalidate_failed', { error: String(error) })
      void reconnect()
    }
  }

  async function start() {
    store.update({ remote: { status } })
    const cached = await readCache()
    if (cached) {
      fill(cached.records, cached.seq)
      begin()
      void revalidate(cached.seq)
      return true
    }
    if (!(await loadSnapshot())) {
      setStatus('signed-out')
      return false
    }
    begin()
    connect()
    void flush()
    return true
  }

  return {
    start,
    stop() {
      stopped = true
      for (const end of [...asking]) end(STOPPED)
      clearTimeout(derivedTimer)
      if (cacheTimer) clearTimeout(cacheTimer)
      cacheTimer = null
      source?.close()
      source = null
      streaming = false
      unwatch?.()
      unsubscribe?.()
      setStatus('stopped')
    },
    get status() {
      return status
    },
    get cursor() {
      return cursor
    },
    pendingCount: () => pending.length,
    get unreachable() {
      return unreachable
    },
    onQueue(fn) {
      queueListeners.add(fn)
      return () => queueListeners.delete(fn)
    },
    onStatus(fn) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    onConflict(collection, fn) {
      conflictHandlers.set(collection, fn)
      const waiting = unresolved.filter(c => c.collection === collection)
      for (const c of waiting) {
        unresolved.splice(unresolved.indexOf(c), 1)
        fn(c)
      }
      return () => {
        if (conflictHandlers.get(collection) === fn) conflictHandlers.delete(collection)
      }
    },
    unresolvedConflicts: () => [...unresolved],
    revOf,
    held(collection, id) {
      const k = rk(collection, id)
      const entry = held.get(k)
      if (!entry) return null
      return { hold: entry.hold, fields: { ...entry.fields }, baseRev: revHolding(k, entry.collection, entry.base) || entry.madeOn, data: view(k), base: Object.fromEntries(Object.keys(entry.fields).map(f => [f, entry.base[f]])) }
    },
    pin(collection, id, shown) {
      const k = rk(collection, id)
      if (pins.has(k)) return
      const data = pendingView(k)
      if (!data) return
      const base = strictOf(collection, { ...data, ...shown })
      const hold = held.get(k)
      const shownHeld = hold && Object.entries(hold.fields).every(([f, value]) => !(shown && f in shown) || same(value, shown[f]))
      pins.set(k, { base, madeOn: revHolding(k, collection, base), saw: shownHeld ? hold.hold : 0 })
    },
    arm(collection, id, fields) {
      const k = rk(collection, id)
      const pin = pins.get(k)
      if (!pin) return
      const view = pendingView(k)
      pin.armed = (STRICT[collection] ?? []).some(f => f in fields && !same(view?.[f], fields[f]))
    },
    unpin(collection, id) {
      pins.delete(rk(collection, id))
    },
    parked(collection, id) {
      const data = {}
      for (const e of pendingByRk.get(rk(collection, id)) ?? []) if (e.parked && e.m.data) Object.assign(data, e.m.data)
      return data
    },
    answering(collection, id) {
      return (pendingByRk.get(rk(collection, id)) ?? []).some(e => e.sent)
    },
    restore(collection, id, fields) {
      const k = rk(collection, id)
      const before = pendingView(k)
      if (!before) return false
      keep(k, collection, id, fields, before)
      const key = keyOf(collection, id)
      if (key) markDirty(key)
      return held.has(k)
    },
    gone(collection, id) {
      const k = rk(collection, id)
      if (pendingByRk.get(k)?.length) return false
      const record = server.get(k)
      return record ? !!record.deleted : complete
    },
    copy(collection, id) {
      const record = server.get(rk(collection, id))
      return record && !record.deleted ? { data: record.data, rev: record.rev } : null
    },
    current(collection, id) {
      const k = rk(collection, id)
      return { data: view(k), rev: revOf(collection, id) }
    },
    release,
    onHeld(fn) {
      heldListeners.add(fn)
      return () => heldListeners.delete(fn)
    },
    reached(collection, id, rev) {
      if (revOf(collection, id) >= rev) return Promise.resolve()
      return new Promise(resolve => revWaiters.add({ collection, id, rev, resolve }))
    },
    idle() {
      if (!sending && pending.every(e => e.parked)) return Promise.resolve()
      return new Promise(resolve => idleWaiters.add(resolve))
    },
  }
}
