import table from 'virtual:legan-page-routes'
import { match } from './lib/router.ts'

const packOf = file => file.split('/')[2]
const loaders = Object.fromEntries(Object.entries(import.meta.glob('./pages/*/index.{jsx,tsx}')).map(([file, load]) => [packOf(file), load]))
const loaded = {}
const pending = {}
const listeners = new Set()
const IDLE_TIMEOUT_MS = 2000

export const pageRoutes = table
export const packNames = Object.keys(loaders)
export const loadedPack = pack => loaded[pack]

export function loadPack(pack) {
  pending[pack] ??= loaders[pack]().then(module => {
    loaded[pack] = module
    listeners.forEach(listener => listener())
    return module
  }, error => {
    delete pending[pack]
    throw error
  })
  return pending[pack]
}

export function onPackLoad(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const whenIdle = run => typeof requestIdleCallback === 'function'
  ? requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
  : setTimeout(run, IDLE_TIMEOUT_MS / 2)

export function prefetchPacks() {
  whenIdle(() => packNames.forEach(pack => loadPack(pack).catch(() => {})))
}

const fixedSegments = path => path.split('/').filter(segment => segment && !segment.startsWith(':')).length
const addressed = '/' + location.pathname.split('/').slice(2).join('/')
const [owner] = table.filter(route => match(route.path, addressed)).sort((a, b) => fixedSegments(b.path) - fixedSegments(a.path))
if (owner) loadPack(owner.pack).catch(() => {})
