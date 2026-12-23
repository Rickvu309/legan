import { useSyncExternalStore } from 'react'
import { basePath } from './address.ts'
import { otherAddress, readPlaces } from './places/places.ts'
import { subscribe } from './store.ts'

export { match } from './routeMatch.ts'

type Route = { path: string; query: Record<string, string>; raw: string }

type Slug = () => string | null | undefined

let workspaceSlug: Slug | null = null
const byPath = (): boolean => workspaceSlug !== null
const base = (): string => basePath(workspaceSlug!())

function read(): Route {
  const raw = byPath()
    ? '/' + location.pathname.split('/').slice(2).join('/') + location.search
    : location.hash.slice(1) || '/'
  const [path, q = ''] = raw.split('?') as [string, string?]
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)), raw }
}
let current: Route = typeof location === 'undefined' ? { path: '/', query: {}, raw: '/' } : read()
const listeners = new Set<() => void>()
const changed = () => { current = read(); listeners.forEach(l => l()) }

function follow(): void {
  if (byPath() && location.hash.startsWith('#/')) {
    const to = location.hash.slice(1)
    if (otherAddress(to)) return location.replace(hrefTo(to))
    history.replaceState(history.state, '', hrefTo(to))
  }
  changed()
}
if (typeof addEventListener === 'function') addEventListener('hashchange', follow)

function followLink(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const a = (e.target as Partial<Element>).closest?.<HTMLAnchorElement>('a[href]')
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.getAttribute('href')!.startsWith('#')) return
  const url = new URL(a.href)
  const prefix = base()
  if (url.origin !== location.origin || (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/'))) return
  e.preventDefault()
  navigate((url.pathname.slice(prefix.length) || '/') + url.search)
}

export function routeByPath(slug: Slug): void {
  workspaceSlug = slug
  readPlaces()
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

export function useRoute(): Route {
  return useSyncExternalStore(onRoute, () => current)
}
export const getRoute = (): Route => current
export function onRoute(fn: () => void): () => boolean {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const hrefTo = (to: string): string => (byPath() ? (otherAddress(to) ?? '') + base() + to : '#' + to)

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  if (!byPath()) {
    const hash = '#' + to
    if (location.hash === hash) return
    if (replace) { history.replaceState(null, '', hash); changed() }
    else location.hash = to
    return
  }
  const target = new URL(hrefTo(to), location.href).href
  if (target === location.href) return
  if (otherAddress(to)) return replace ? location.replace(target) : location.assign(target)
  history[replace ? 'replaceState' : 'pushState'](null, '', target)
  changed()
}
export const back = (): void => history.back()
