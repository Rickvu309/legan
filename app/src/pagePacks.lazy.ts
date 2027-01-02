import table from 'virtual:legan-page-routes'
import { homeHere, otherAddress, readPlaces } from './lib/places/places.ts'
import { match } from './lib/router.ts'
import type { PagePack, PageRoute } from './pagePacks.ts'

const packOf = (file: string) => file.split('/')[2]!
const loaders = Object.fromEntries(Object.entries(import.meta.glob<PagePack>('./pages/*/index.tsx')).map(([file, load]) => [packOf(file), load]))
const loaded: Record<string, PagePack> = {}
const pending: Record<string, Promise<PagePack>> = {}
const listeners = new Set<() => void>()
const IDLE_TIMEOUT_MS = 2000
const COMPANIONS: Readonly<Record<string, readonly string[]>> = { router: ['settings'] }
const GLOBAL_HOSTS = ['workspace', 'assist', 'org', 'settings'] as const

export const pageRoutes: PageRoute[] = table
export const packNames = Object.keys(loaders)
export const loadedPack = (pack: string): PagePack | undefined => loaded[pack]

export function loadPack(pack: string): Promise<PagePack> {
  pending[pack] ??= loaders[pack]!().then(module => {
    loaded[pack] = module
    listeners.forEach(listener => listener())
    return module
  }, (error: unknown) => {
    delete pending[pack]
    throw error
  })
  return pending[pack]
}

export function onPackLoad(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const whenIdle = (run: () => void) => typeof requestIdleCallback === 'function'
  ? requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
  : setTimeout(run, IDLE_TIMEOUT_MS / 2)

function prefetchTargets(): string[] {
  readPlaces()
  const wanted = new Set<string>(GLOBAL_HOSTS)
  if (!homeHere()) wanted.add('factory')
  for (const route of table) {
    if (otherAddress(route.path)) continue
    wanted.add(route.pack)
    for (const extra of COMPANIONS[route.pack] ?? []) wanted.add(extra)
  }
  return [...wanted].filter(pack => pack in loaders)
}

export function prefetchPacks() {
  whenIdle(() => prefetchTargets().forEach(pack => loadPack(pack).catch(() => {})))
}

const fixedSegments = (path: string) => path.split('/').filter(segment => segment && !segment.startsWith(':')).length
const addressed = '/' + location.pathname.split('/').slice(2).join('/')
const [owner] = table.filter(route => match(route.path, addressed)).sort((a, b) => fixedSegments(b.path) - fixedSegments(a.path))
if (owner) {
  loadPack(owner.pack).catch(() => {})
  for (const extra of COMPANIONS[owner.pack] ?? []) loadPack(extra).catch(() => {})
}
