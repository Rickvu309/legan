import { freshState, getState, subscribe, update } from '../store.js'
import { createClient } from './client.js'

export { SYNCED, STRICT } from './keys.js'

export const remoteMode = () => import.meta.env?.VITE_LEGAN_REMOTE === '1'

let client = null

function nameFrom(email) {
  const local = String(email || '').split('@')[0] || 'Me'
  return local.charAt(0).toUpperCase() + local.slice(1)
}

export async function startRemote({ fetch = globalThis.fetch.bind(globalThis), EventSource = globalThis.EventSource, base = '/api' } = {}) {
  const res = await fetch(`${base}/auth/session`, { credentials: 'same-origin' })
  if (res.status !== 200) {
    update(s => ({ session: { ...s.session, signedIn: false } }))
    return null
  }
  const { account } = await res.json()
  const info = { name: nameFrom(account.email), workspace: 'My workspace', email: account.email }
  update(s => ({ session: { ...s.session, signedIn: true, newAccount: false } }))
  client = createClient({
    store: { getState, update, subscribe },
    fetch,
    EventSource,
    base,
    defaults: () => freshState(info),
    log: (event, fields) => console.warn(event, fields),
  })
  await client.start()
  return client
}

export const remote = () => client

export function onConflict(collection, fn) {
  if (!client) return () => {}
  return client.onConflict(collection, fn)
}
