import { useSyncExternalStore } from 'react'
import { fresh, seed } from '../data/seed.js'
import { remoteMode } from './mode.js'
import { addBenchInbox, addBenchRecords, benchSize } from './benchData.js'

let areas = []
let seeded = null

function initial() {
  if (remoteMode()) return (seeded ??= build())
  return build()
}

function build() {
  const state = seed()
  const size = import.meta.env?.MODE === 'bench' ? benchSize(location.search) : 0
  if (size) Object.assign(state, addBenchRecords(state, size))
  for (const mod of areas) {
    if (!mod.data) continue
    Object.assign(state, typeof mod.data === 'function' ? mod.data(state) : mod.data)
  }
  if (size) Object.assign(state, addBenchInbox(state, size))
  return state
}

let state
const listeners = new Set()

export function startStore(areaModules) {
  areas = areaModules
  seeded = null
  state = initial()
  if (remoteMode()) return
  const qs = new URLSearchParams(location.search)
  if (qs.has('in')) state = { ...state, session: { ...state.session, signedIn: true } }
  if (qs.has('fresh')) startFresh({ name: 'Tuấn Đỗ', workspace: 'Kestrel Co', email: 'tuan@kestrel.example' })
}

export const getState = () => state

export function update(fn) {
  const next = typeof fn === 'function' ? fn(state) : fn
  state = { ...state, ...next }
  listeners.forEach(l => l())
}

export function freshState(info) {
  const base = initial()
  const next = { ...base, ...fresh(base, { ...info, signedIn: remoteMode() }), session: { ...base.session, signedIn: state.session.signedIn } }
  for (const mod of areas) {
    if (!mod.fresh) continue
    Object.assign(next, mod.fresh(next, info))
  }
  return next
}

export function startFresh(info) {
  if (remoteMode()) return
  state = freshState(info)
  listeners.forEach(l => l())
}

export function changeWorkspace(targetId, { discardCurrent = false } = {}) {
  if (remoteMode()) return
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
  if (remoteMode()) return
  state = initial()
  listeners.forEach(l => l())
}

export const subscribe = l => { listeners.add(l); return () => listeners.delete(l) }

export function useStore(select = s => s) {
  return useSyncExternalStore(subscribe, () => select(state))
}

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export const uid = (prefix = 'id') => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(14)), b => ID_ALPHABET[b % 36]).join('')}`

export function patch(key, id, changes) {
  update(s => ({ [key]: s[key].map(x => x.id === id ? { ...x, ...(typeof changes === 'function' ? changes(x) : changes) } : x) }))
}
export function insert(key, item, atStart = false) {
  update(s => ({ [key]: atStart ? [item, ...s[key]] : [...s[key], item] }))
}
export function remove(key, id) {
  update(s => ({ [key]: s[key].filter(x => x.id !== id) }))
}
