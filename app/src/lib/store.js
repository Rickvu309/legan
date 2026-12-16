import { useSyncExternalStore } from 'react'
import { fresh, seed } from '../data/seed.js'

let areas = []

function initial() {
  const state = seed()
  for (const mod of areas) {
    if (!mod.data) continue
    Object.assign(state, typeof mod.data === 'function' ? mod.data(state) : mod.data)
  }
  return state
}

let state
const listeners = new Set()

// The entry calls this once with every src/pages/<area>/data.js.
// Dev and QA shortcut: ?in opens the app signed in; ?in&fresh starts an empty workspace.
export function startStore(areaModules) {
  areas = areaModules
  state = initial()
  const qs = new URLSearchParams(location.search)
  if (qs.has('in')) state = { ...state, session: { ...state.session, signedIn: true } }
  if (qs.has('fresh')) startFresh({ name: 'Minh Quân Vũ', workspace: 'Minh Corp', email: 'quan@minhcorp.vn' })
}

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
function freshState(info) {
  const base = initial()
  const next = { ...base, ...fresh(base, info), session: { ...base.session, signedIn: state.session.signedIn } }
  for (const mod of areas) {
    if (!mod.fresh) continue
    Object.assign(next, mod.fresh(next, info))
  }
  return next
}

export function startFresh(info) {
  state = freshState(info)
  listeners.forEach(l => l())
}

// Workspace changes are atomic. A subscriber should never see one workspace's
// session or pending job paired with another workspace's data.
export function changeWorkspace(targetId, { discardCurrent = false } = {}) {
  const { session, workspaces, workspaceSnapshots, ...current } = state
  let list = workspaces.filter(w => !discardCurrent || w.id !== session.workspace)
    .map(w => w.id === session.workspace ? { ...w, name: current.workspace.name, initials: current.workspace.initials } : w)
  if (!list.length && discardCurrent) list = [{ id: uid('workspace'), name: 'Personal', initials: 'P' }]
  const target = discardCurrent ? list[0] : list.find(w => w.id === targetId)
  if (!target || target.id === session.workspace) return
  const snapshots = { ...workspaceSnapshots }
  if (!discardCurrent) snapshots[session.workspace] = { ...current, agentPanel: null, reviewsAs: session.me }
  const me = current.people.find(p => p.id === session.me)
  const next = snapshots[target.id] || freshState({ name: me.name, workspace: target.name, email: me.email })
  delete snapshots[target.id]
  state = {
    ...next, workspace: { ...next.workspace, id: target.id, name: target.name, initials: target.initials },
    session: { ...session, workspace: target.id, signedIn: !discardCurrent && session.signedIn },
    workspaces: list, workspaceSnapshots: snapshots,
  }
  listeners.forEach(l => l())
  return target
}

export function reset() {
  state = initial()
  listeners.forEach(l => l())
}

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
