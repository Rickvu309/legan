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

const MOVED: readonly [RegExp, string][] = [
  [/^\/workbench(\/.+?)?\/?$/, '/work$1'],
  [/^\/settings\/(members|teams)$/, '/$1'],
  [/^\/settings\/members\//, '/person/'],
  [/^\/settings\/connections\/(email|telegram)$/, '/bot/$1'],
  [/^\/settings\/(agents\/)?computer$/, '/router'],
  [/^\/settings(?=\/computer\/)/, '/router'],
]

const canonicalPath = (raw: string): string => raw.replace(/^[^?]*/, path => MOVED.reduce((to, [from, next]) => to.replace(from, next), path))

function rawRoute(): string {
  return byPath()
    ? '/' + location.pathname.split('/').slice(2).join('/') + location.search
    : location.hash.slice(1) || '/'
}

function read(): Route {
  const raw = canonicalPath(rawRoute())
  const [path, q = ''] = raw.split('?') as [string, string?]
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)), raw }
}
let current: Route = typeof location === 'undefined' ? { path: '/', query: {}, raw: '/' } : read()
const listeners = new Set<() => void>()
const changed = () => { current = read(); listeners.forEach(l => l()) }

function follow(): void {
  if (byPath() && location.hash.startsWith('#/')) {
    const to = canonicalPath(location.hash.slice(1))
    if (otherAddress(to)) return location.replace(hrefTo(to))
    history.replaceState(history.state, '', hrefTo(to))
  } else if (byPath()) {
    const raw = rawRoute()
    const to = canonicalPath(raw)
    if (to !== raw) history.replaceState(history.state, '', hrefTo(to) + location.hash)
  } else if (location.hash.startsWith('#/')) {
    const raw = location.hash.slice(1)
    const to = canonicalPath(raw)
    if (to !== raw) history.replaceState(history.state, '', '#' + to)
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

export const hrefTo = (to: string): string => {
  const next = canonicalPath(to)
  return byPath() ? (otherAddress(next) ?? '') + base() + next : '#' + next
}

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  const next = canonicalPath(to)
  if (!byPath()) {
    const hash = '#' + next
    if (location.hash === hash) return
    if (replace) { history.replaceState(null, '', hash); changed() }
    else location.hash = next
    return
  }
  const target = new URL(hrefTo(next), location.href).href
  if (target === location.href) return
  if (otherAddress(next)) return replace ? location.replace(target) : location.assign(target)
  history[replace ? 'replaceState' : 'pushState'](null, '', target)
  changed()
}
