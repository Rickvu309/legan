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

export function keepDrafts({ store, storage, account }) {
  if (!storage || !account) return () => {}
  const key = PREFIX + account
  const saved = read(storage, key)
  const current = store.getState()
  store.update(Object.fromEntries(SLICES.map(slice => [slice, { ...saved[slice], ...current[slice] }])))
  const last = Object.fromEntries(SLICES.map(slice => [slice, store.getState()[slice] ?? {}]))
  return store.subscribe(() => {
    const now = store.getState()
    const changed = SLICES.filter(slice => (now[slice] ?? {}) !== last[slice])
    if (!changed.length) return
    const stored = read(storage, key)
    for (const slice of changed) {
      const before = last[slice]
      const after = now[slice] ?? {}
      const next = { ...stored[slice] }
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[id] === after[id]) continue
        delete next[id]
        if (VALID[slice](after[id])) next[id] = after[id]
      }
      stored[slice] = Object.fromEntries(Object.entries(next).slice(-LIMIT))
      last[slice] = after
    }
    write(storage, key, stored)
  })
}

export function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function forgetDrafts(storage) {
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i)
      if (key?.startsWith(PREFIX)) storage.removeItem(key)
    }
  } catch {}
}
