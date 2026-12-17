import { useSyncExternalStore } from 'react'
import { basePath } from './address.js'
import { subscribe } from './store.js'

let workspaceSlug = null
const byPath = () => workspaceSlug !== null
const base = () => basePath(workspaceSlug())

function read() {
  const raw = byPath()
    ? '/' + location.pathname.split('/').slice(2).join('/') + location.search
    : location.hash.slice(1) || '/'
  const [path, q = ''] = raw.split('?')
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)), raw }
}
let current = typeof location === 'undefined' ? { path: '/', query: {}, raw: '/' } : read()
const listeners = new Set()
const changed = () => { current = read(); listeners.forEach(l => l()) }

function follow() {
  if (byPath() && location.hash.startsWith('#/')) history.replaceState(history.state, '', hrefTo(location.hash.slice(1)))
  changed()
}
if (typeof addEventListener === 'function') addEventListener('hashchange', follow)

function followLink(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const a = e.target.closest?.('a[href]')
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.getAttribute('href').startsWith('#')) return
  const url = new URL(a.href)
  const prefix = base()
  if (url.origin !== location.origin || (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/'))) return
  e.preventDefault()
  navigate((url.pathname.slice(prefix.length) || '/') + url.search)
}

export function routeByPath(slug) {
  workspaceSlug = slug
  let shown = slug()
  addEventListener('popstate', follow)
  addEventListener('click', followLink)
  subscribe(() => {
    if (slug() === shown) return
    shown = slug()
    changed()
  })
  follow()
}

export function useRoute() {
  return useSyncExternalStore(onRoute, () => current)
}
export const getRoute = () => current
export function onRoute(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const hrefTo = to => (byPath() ? base() + to : '#' + to)

export function navigate(to, { replace = false } = {}) {
  if (!byPath()) {
    const hash = '#' + to
    if (location.hash === hash) return
    if (replace) { history.replaceState(null, '', hash); changed() }
    else location.hash = to
    return
  }
  const target = new URL(hrefTo(to), location.href).href
  if (target === location.href) return
  history[replace ? 'replaceState' : 'pushState'](null, '', target)
  changed()
}
export const back = () => history.back()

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
