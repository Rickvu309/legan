const PREFIX = 'legan.drafts.'
const LIMIT = 50

const VALID = {
  issueDrafts: v => !!v && typeof v === 'object' && typeof v.title === 'string' && typeof v.description === 'string' && Array.isArray(v.links) && Array.isArray(v.subs),
  composerDrafts: v => typeof v === 'string' && v.trim() !== '',
}
const SLICES = Object.keys(VALID)

function read(storage, key) {
  let saved = null
  try {
    saved = JSON.parse(storage.getItem(key))
  } catch {
    return {}
  }
  if (!saved || typeof saved !== 'object') return {}
  return Object.fromEntries(SLICES.map(slice => {
    const map = saved[slice] && typeof saved[slice] === 'object' ? saved[slice] : {}
    return [slice, Object.fromEntries(Object.entries(map).filter(([, v]) => VALID[slice](v)))]
  }))
}

function write(storage, key, stored) {
  try {
    if (SLICES.some(slice => Object.keys(stored[slice] ?? {}).length)) storage.setItem(key, JSON.stringify(stored))
    else storage.removeItem(key)
  } catch {}
}

const keepers = new Set()
const TIMERS = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) }

export function keepDrafts({ store, storage, account, delay = 300, timers = TIMERS, page = globalThis }) {
  if (!storage || !account) return () => {}
  const key = PREFIX + account
  const saved = read(storage, key)
  const current = store.getState()
  store.update(Object.fromEntries(SLICES.map(slice => [slice, { ...saved[slice], ...current[slice] }])))
  const last = Object.fromEntries(SLICES.map(slice => [slice, store.getState()[slice] ?? {}]))
  const dirty = Object.fromEntries(SLICES.map(slice => [slice, new Set()]))
  let timer = null
  const flush = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    const changed = SLICES.filter(slice => dirty[slice].size)
    if (!changed.length) return
    const stored = read(storage, key)
    for (const slice of changed) {
      const next = { ...stored[slice] }
      for (const id of dirty[slice]) {
        delete next[id]
        if (VALID[slice](last[slice][id])) next[id] = last[slice][id]
      }
      dirty[slice].clear()
      stored[slice] = Object.fromEntries(Object.entries(next).slice(-LIMIT))
    }
    write(storage, key, stored)
  }
  const unsubscribe = store.subscribe(() => {
    const now = store.getState()
    let any = false
    for (const slice of SLICES) {
      const before = last[slice]
      const after = now[slice] ?? {}
      if (after === before) continue
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[id] === after[id]) continue
        dirty[slice].delete(id)
        dirty[slice].add(id)
        any = true
      }
      last[slice] = after
    }
    if (!any || timer !== null) return
    timer = timers.set(flush, delay)
    if (!SLICES.some(slice => dirty[slice].size)) timer = null
  })
  const onHidden = () => { if (page.document?.visibilityState !== 'visible') flush() }
  page.addEventListener?.('pagehide', flush)
  page.addEventListener?.('visibilitychange', onHidden)
  const end = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    unsubscribe()
    page.removeEventListener?.('pagehide', flush)
    page.removeEventListener?.('visibilitychange', onHidden)
    keepers.delete(end)
  }
  keepers.add(end)
  return () => { flush(); end() }
}

export function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function forgetDrafts(storage) {
  for (const end of [...keepers]) end()
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i)
      if (key?.startsWith(PREFIX)) storage.removeItem(key)
    }
  } catch {}
}
