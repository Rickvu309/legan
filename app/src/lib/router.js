import { useSyncExternalStore } from 'react'

// Hash routes: #/issues, #/issue/MKT-1?tab=activity
const read = () => {
  const raw = location.hash.slice(1) || '/'
  const [path, q = ''] = raw.split('?')
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)), raw }
}
let current = read()
const listeners = new Set()
addEventListener('hashchange', () => { current = read(); listeners.forEach(l => l()) })

export function useRoute() {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => current)
}
export const getRoute = () => current

export function navigate(to, { replace = false } = {}) {
  const hash = '#' + to
  if (location.hash === hash) return
  if (replace) { history.replaceState(null, '', hash); current = read(); listeners.forEach(l => l()) }
  else location.hash = to
}
export const back = () => history.back()

// match('/issue/:id', '/issue/MKT-1') -> { id: 'MKT-1' } or null
export function match(pattern, path) {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) { try { params[a[i].slice(1)] = decodeURIComponent(b[i]) } catch { return null } }
    else if (a[i] !== b[i]) return null
  }
  return params
}
