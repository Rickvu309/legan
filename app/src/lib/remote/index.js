import { freshState, getState, subscribe, update } from '../store.js'
import { LOGIN, loginAddress, workspaceAddress } from '../address.js'
import { createClient } from './client.js'
import { createApi } from './api.ts'
import { createSaver } from './documents.js'
import { clearSnapshots, lastSeq, snapshotCache } from './cache.js'
import { browserStorage, forgetDrafts, keepDrafts } from './drafts.js'
import { createLive, liveSource, useLive } from './live.js'
import { createSaveState, showSaveState } from './saveState.js'

export { remoteMode } from '../mode.js'
export { ApiError, createApi, newRequestId } from './api.ts'
export { followRun } from './follow.js'
export { same } from './records.js'
export { currentSaveState, useSaveState } from './saveState.js'

let client = null
let saver = null
const saveListeners = new Set()
const RESTORE_AFTER_MS = 1000
const START_RETRIES = [1000, 2500]
const refusedAtStart = status => status === 0 || status >= 500 || status === 408 || status === 429
const unheard = []
const hear = event => {
  if (saveListeners.size) for (const fn of saveListeners) fn(event)
  else if (event.status !== 'saved') unheard.push(event)
}
let signOutNow = async () => false
let workspace = null
let saveNow = async () => ({ ok: false, code: 'signed_out', message: '' })

let pageAccount = null
const PAGE_ACCOUNT = 'x-legan-account'
const naming = send => (url, init = {}) => {
  if (!pageAccount) return send(url, init)
  const headers = new Headers(init.headers)
  headers.set(PAGE_ACCOUNT, pageAccount)
  return send(url, { ...init, headers })
}
const namingStream = Source =>
  Source &&
  class extends Source {
    constructor(url, options) {
      super(pageAccount ? `${url}${url.includes('?') ? '&' : '?'}account=${encodeURIComponent(pageAccount)}` : url, options)
    }
  }
const namingUpload = Request =>
  Request &&
  class extends Request {
    open(...args) {
      super.open(...args)
      if (pageAccount) this.setRequestHeader(PAGE_ACCOUNT, pageAccount)
    }
  }

function initialsOf(name) {
  const words = name.split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] || '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || 'ME'
}

function nameFrom(email) {
  const local = String(email || '').split('@')[0] || 'Me'
  return local.charAt(0).toUpperCase() + local.slice(1)
}

export async function startRemote({
  fetch = globalThis.fetch.bind(globalThis),
  EventSource = globalThis.EventSource,
  base = '/api',
  leave = path => location.replace(path),
  here = () => location,
  replaceAddress = path => history.replaceState(history.state, '', path),
  onSignOutFailed = () => {},
  indexedDB = globalThis.indexedDB,
  storage = browserStorage(),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  pageAccount = null
  fetch = naming(fetch)
  EventSource = namingStream(EventSource)
  const forget = () => {
    forgetDrafts(storage)
    return clearSnapshots(indexedDB).catch(() => {})
  }
  const askSession = () => fetch(`${base}/auth/session`, { credentials: 'same-origin', cache: 'no-store' })
  const asked = askSession()
  const askSnapshot = seq => fetch(`${base}/sync/snapshot`, seq > 0 ? { credentials: 'same-origin', headers: { 'if-none-match': `W/"${seq}"` } } : { credentials: 'same-origin' })
  const hinted = indexedDB?.open ? lastSeq(indexedDB) : null
  const snapshot = hinted ? hinted.then(seq => askSnapshot(seq).then(res => ({ res, seq }))) : askSnapshot(0).then(res => ({ res, seq: 0 }))
  snapshot.catch(() => {})
  let res = null
  for (let attempt = 0; ; attempt++) {
    try {
      res = await (attempt ? askSession() : asked)
    } catch {
      res = null
    }
    if (!refusedAtStart(res?.status ?? 0) || attempt >= START_RETRIES.length) break
    await pause(START_RETRIES[attempt])
  }
  if (!res) return { state: 'unavailable', status: 0 }
  if (res.status === 401) {
    void forget()
    leave(loginAddress(here()))
    return { state: 'signed-out' }
  }
  if (res.status !== 200) return { state: 'unavailable', status: res.status }
  const answer = await res.json()
  const { account } = answer
  pageAccount = account.id
  if (!answer.workspace) {
    leave(loginAddress(here()))
    return { state: 'signed-out' }
  }
  const moveTo = slug => {
    const where = here()
    const target = workspaceAddress(slug, where)
    if (target !== where.pathname + where.search + where.hash) replaceAddress(target)
  }
  moveTo(answer.workspace.slug)
  const info = { name: nameFrom(account.email), workspace: answer.workspace.name, email: account.email }
  const session = getState().session
  const start = freshState(info)
  workspace = { ...start.workspace, name: answer.workspace.name, slug: answer.workspace.slug }
  update({ ...start, workspace, session: { ...session, signedIn: true, newAccount: false } })
  keepDrafts({ store: { getState, update, subscribe }, storage, account: account.id })
  subscribe(() => {
    const shown = getState().workspace
    if (!shown || (shown.name === workspace.name && shown.slug === workspace.slug)) return
    update(s => ({ workspace: { ...s.workspace, name: workspace.name, slug: workspace.slug, initials: workspace.initials } }))
  })
  saveNow = async changes => {
    let out
    try {
      out = await fetch(`${base}/auth/workspace`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(changes),
      })
    } catch {
      return { ok: false, code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.' }
    }
    const body = await out.json().catch(() => null)
    if (!out.ok) {
      if (out.status === 401) leave(loginAddress(here()))
      const error = body?.error ?? {}
      return { ok: false, code: error.code ?? `http_${out.status}`, message: error.message ?? '', suggestion: error.suggestion ?? null }
    }
    const next = body.workspace
    const initials = next.name === workspace.name ? workspace.initials : initialsOf(next.name)
    workspace = { ...workspace, name: next.name, slug: next.slug, initials }
    update(s => ({ workspace: { ...s.workspace, name: workspace.name, slug: workspace.slug, initials } }))
    moveTo(next.slug)
    return { ok: true, workspace: { slug: next.slug, name: next.name } }
  }

  const started = createClient({
    store: { getState, update, subscribe },
    fetch,
    EventSource,
    base,
    defaults: () => freshState(info),
    snapshot,
    cache: snapshotCache(account.id, indexedDB),
    log: (event, fields) => console.warn(event, fields),
  })
  let leaving = false
  const goToLogin = () => {
    if (leaving) return
    leaving = true
    started.stop()
    leave(LOGIN)
  }
  started.onStatus(status => status === 'signed-out' && goToLogin())

  let signingOut = false
  signOutNow = async () => {
    if (signingOut || leaving) return false
    signingOut = true
    await Promise.race([Promise.all([saver?.flushAll(), started.idle()]), new Promise(resolve => setTimeout(resolve, 2000))])
    const out = await fetch(`${base}/auth/sign-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    }).catch(() => null)
    signingOut = false
    if (out && (out.ok || out.status === 401)) {
      started.stop()
      await forget()
      goToLogin()
      return true
    }
    onSignOutFailed()
    return false
  }
  subscribe(() => {
    if (getState().session.signedIn) return
    update(s => ({ session: { ...s.session, signedIn: true } }))
    void signOutNow()
  })

  for (let attempt = 0; ; attempt++) {
    try {
      if (!(await started.start())) {
        goToLogin()
        return { state: 'signed-out' }
      }
      break
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 0
      if (refusedAtStart(status) && attempt < START_RETRIES.length) {
        await pause(START_RETRIES[attempt])
        continue
      }
      started.stop()
      console.warn('remote.start_failed', { error: String(error) })
      return { state: 'unavailable', status }
    }
  }
  client = started
  saver = createSaver({ client: started, api: api(), emit: hear, storage, account: account.id })
  showSaveState(createSaveState({ client: started, saver }))
  const restoreLater = () => setTimeout(() => void saver.restore().catch(() => {}), RESTORE_AFTER_MS)
  if (globalThis.document?.readyState === 'complete') restoreLater()
  else globalThis.addEventListener?.('load', restoreLater, { once: true })
  const hidden = () => void saver.hide()
  globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hidden() })
  globalThis.addEventListener?.('pagehide', hidden)
  return { state: 'signed-in', client }
}

export const signOut = () => signOutNow()

export const currentWorkspace = () => (workspace ? { slug: workspace.slug, name: workspace.name } : null)

export const saveWorkspace = changes => saveNow(changes)

export const remote = () => client

let shared = null
export const api = () => (shared ??= createApi({
  fetch: naming((...args) => globalThis.fetch(...args)),
  XMLHttpRequest: namingUpload(globalThis.XMLHttpRequest),
  onSignedOut: () => location.replace(loginAddress(location)),
}))

export const useLiveSession = session => useLive(liveSource(() => createLive({ api: api() })), session)

export function onConflict(collection, fn) {
  if (!client) return () => {}
  return client.onConflict(collection, fn)
}

export const saveDocument = (id, options) => (saver ? saver.save(id, options) : Promise.resolve(null))

export const flushDocument = id => (saver ? saver.flush(id) : Promise.resolve(null))

export function onDocumentSave(fn) {
  saveListeners.add(fn)
  for (const event of unheard.splice(0)) fn(event)
  return () => saveListeners.delete(fn)
}
