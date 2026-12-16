import { freshState, getState, subscribe, update } from '../store.js'
import { createClient } from './client.js'
import { createApi } from './api.js'

export { remoteMode } from '../mode.js'
export { SYNCED, STRICT } from './keys.js'
export { ApiError, FILE_REFUSALS, createApi, newRequestId } from './api.js'
export { followRun } from './follow.js'

export const LOGIN = '/login'

let client = null
let signOutNow = async () => false

function nameFrom(email) {
  const local = String(email || '').split('@')[0] || 'Me'
  return local.charAt(0).toUpperCase() + local.slice(1)
}

export async function startRemote({
  fetch = globalThis.fetch.bind(globalThis),
  EventSource = globalThis.EventSource,
  base = '/api',
  leave = path => location.replace(path),
  onSignOutFailed = () => {},
} = {}) {
  let res
  try {
    res = await fetch(`${base}/auth/session`, { credentials: 'same-origin', cache: 'no-store' })
  } catch {
    return { state: 'unavailable', status: 0 }
  }
  if (res.status === 401) {
    leave(LOGIN)
    return { state: 'signed-out' }
  }
  if (res.status !== 200) return { state: 'unavailable', status: res.status }
  const { account } = await res.json()
  const info = { name: nameFrom(account.email), workspace: 'My workspace', email: account.email }
  const session = getState().session
  update({ ...freshState(info), session: { ...session, signedIn: true, newAccount: false } })

  const started = createClient({
    store: { getState, update, subscribe },
    fetch,
    EventSource,
    base,
    defaults: () => freshState(info),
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
    await Promise.race([started.idle(), new Promise(resolve => setTimeout(resolve, 2000))])
    const out = await fetch(`${base}/auth/sign-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    }).catch(() => null)
    signingOut = false
    if (out && (out.ok || out.status === 401)) {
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

  try {
    if (!(await started.start())) {
      goToLogin()
      return { state: 'signed-out' }
    }
  } catch (error) {
    started.stop()
    console.warn('remote.start_failed', { error: String(error) })
    return { state: 'unavailable', status: 0 }
  }
  client = started
  return { state: 'signed-in', client }
}

export const signOut = () => signOutNow()

export const remote = () => client

let shared = null
export const api = () => (shared ??= createApi({ onSignedOut: () => location.replace(LOGIN) }))

export function onConflict(collection, fn) {
  if (!client) return () => {}
  return client.onConflict(collection, fn)
}
