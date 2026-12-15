import { useSyncExternalStore } from 'react'
import { fresh, seed } from '../data/seed.js'

const areas = Object.values(import.meta.glob('../pages/*/data.js', { eager: true }))

function initial() {
  const state = seed()
  for (const mod of areas) {
    if (!mod.data) continue
    Object.assign(state, typeof mod.data === 'function' ? mod.data(state) : mod.data)
  }
  return state
}

let state = initial()
// Dev and QA shortcut: ?in opens the app signed in; ?in&fresh starts an empty workspace.
const qs = new URLSearchParams(location.search)
if (qs.has('in')) state = { ...state, session: { ...state.session, signedIn: true } }
const listeners = new Set()

export const getState = () => state

// update(draft => { draft.issues[0].title = 'x' }) or update({ key: value }).
// The function receives a shallow copy; replace nested objects you change
// (immutable style) so selectors see new references.
export function update(fn) {
  const next = typeof fn === 'function' ? fn(state) : fn
  state = { ...state, ...next }
  listeners.forEach(l => l())
}

// A brand-new account (sign-up path): every area empties its own data.
// Each src/pages/<area>/data.js may export fresh(state, info) returning the keys to replace.
export function startFresh(info) {
  const next = { ...state, ...fresh(state, info) }
  for (const mod of areas) {
    if (!mod.fresh) continue
    Object.assign(next, mod.fresh(next, info))
  }
  state = next
  listeners.forEach(l => l())
}

export function reset() {
  state = initial()
  listeners.forEach(l => l())
}

if (qs.has('fresh')) startFresh({ name: 'Minh Quân Vũ', workspace: 'Minh Corp', email: 'quan@minhcorp.vn' })

const subscribe = l => { listeners.add(l); return () => listeners.delete(l) }

// Select a value that already exists in state (an object, array or primitive).
// Do not build new arrays or objects inside the selector: derive them with
// useMemo in the component instead.
export function useStore(select = s => s) {
  return useSyncExternalStore(subscribe, () => select(state))
}

let seq = 1000
export const uid = (prefix = 'id') => `${prefix}-${++seq}`

// Helpers for collections stored as arrays of objects with an `id`.
export function patch(key, id, changes) {
  update(s => ({ [key]: s[key].map(x => x.id === id ? { ...x, ...(typeof changes === 'function' ? changes(x) : changes) } : x) }))
}
export function insert(key, item, atStart = false) {
  update(s => ({ [key]: atStart ? [item, ...s[key]] : [...s[key], item] }))
}
export function remove(key, id) {
  update(s => ({ [key]: s[key].filter(x => x.id !== id) }))
}
