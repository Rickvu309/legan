import { homePath } from './shell/sidebarItems.js'
import { hiddenPath } from './lib/available.js'
import { Suspense, lazy, startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { useRoute, match, navigate, hrefTo } from './lib/router.js'
import { useDisplayPeople } from './lib/presentation.js'
import { useStore } from './lib/store.js'
import { DesignSystemProvider, OverlayHost, EmptyState, Button, Panel, useDelayedPending } from './design-system'
import { WorkspaceFrame, HomeSidebar } from './shell/Shell.jsx'
import { OfflineLine } from './OfflineLine.jsx'
import { Auth } from './auth/Auth.jsx'
import { actions } from './shell/actions.js'
import { pageRoutes, packNames, loadedPack, loadPack, onPackLoad, prefetchPacks } from './pagePacks.js'

const Styleguide = lazy(() => import('./styleguide/Styleguide.jsx').then(m => ({ default: m.Styleguide })))

const routes = [...pageRoutes].sort((a, b) => specificity(b.path) - specificity(a.path))
function specificity(p) { return p.split('/').reduce((n, seg) => n + (seg.startsWith(':') ? 1 : seg ? 3 : 0), 0) }

function resolve(path) {
  for (const r of routes) { const params = match(r.path, path); if (params) return { route: r, params } }
  return null
}

const packsOf = (...hits) => hits.includes(null) ? packNames : [...new Set(hits.filter(Boolean).map(hit => hit.route.pack))]
const componentOf = route => loadedPack(route.pack)?.routes.find(r => r.path === route.path)?.Component

function pathOfHref(href) {
  const url = new URL(href, location.href)
  if (url.origin !== location.origin) return null
  const prefix = hrefTo('')
  if (prefix.startsWith('#')) return url.hash.startsWith('#/') ? url.hash.slice(1).split('?')[0] : null
  return url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : null
}

function prefetchOnIntent(event) {
  const link = event.target.closest?.('a[href]')
  const path = link && pathOfHref(link.href)
  if (path) packsOf(resolve(path)).forEach(pack => loadPack(pack).catch(() => {}))
}

function usePagePacks(packs, raw) {
  const [, setLoads] = useState(0)
  const [failed, setFailed] = useState(null)
  const missing = packs.filter(pack => !loadedPack(pack))
  const wanted = missing.join()
  useEffect(() => onPackLoad(() => startTransition(() => setLoads(n => n + 1))), [])
  useEffect(() => {
    if (!wanted) return
    let current = true
    Promise.all(wanted.split(',').map(loadPack)).catch(() => { if (current) setFailed(raw) })
    return () => { current = false }
  }, [wanted, raw])
  return { ready: !missing.length, failed: failed === raw }
}

function PageFailed() {
  return (
    <Panel title="">
      <EmptyState title="Legan didn’t finish loading" text="Check your connection, then reload the page.">
        <Button kind="primary" onClick={() => location.reload()}>Reload</Button>
      </EmptyState>
    </Panel>
  )
}

function NotFound() {
  return (
    <Panel title="Page not found">
      <EmptyState title="Page not found" text="This page was moved or never existed.">
        <Button kind="primary" onClick={() => navigate('/workspace')}>Back to Home</Button>
      </EmptyState>
    </Panel>
  )
}

function useSyncPause() {
  const status = useStore(s => s.remote?.status)
  const paused = useDelayedPending(status != null && status !== 'live', { delay: 2000, minDuration: 500 })
  useEffect(() => {
    if (!paused) return
    const root = document.documentElement
    root.dataset.sync = 'paused'
    return () => { delete root.dataset.sync }
  }, [paused])
}

export function App() {
  const { signedIn, workspace } = useStore(s => s.session)
  const home = useStore(homePath)
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  const themePref = useStore(s => s.settings?.preferences?.theme)
  const theme = themePref === 'Dark' ? 'dark' : themePref === 'Light' ? 'light' : undefined
  const pointerCursors = useStore(s => !!s.settings?.preferences?.pointerCursors)
  useEffect(() => { document.documentElement.toggleAttribute('data-pointer-cursors', pointerCursors) }, [pointerCursors])
  useSyncPause()
  const { path, query, raw } = useRoute()
  const isAuth = path.startsWith('/auth') || path === '/login' || path === '/signup'
  const isSystem = path === '/design-system'
  const hit = resolve(path)
  const modal = hit?.route.layout === 'modal'
  const lastPage = useRef(null)
  useEffect(() => { if (signedIn && !modal && !isAuth && !isSystem && path !== '/') lastPage.current = raw }, [signedIn, modal, isAuth, isSystem, path, raw])
  const under = modal ? lastPage.current || home : null
  const underlay = useMemo(() => {
    if (!under) return null
    const [p, q = ''] = under.split('?')
    return { path: p, query: Object.fromEntries(new URLSearchParams(q)), hit: resolve(p) }
  }, [under])
  const page = !signedIn || isAuth || isSystem || path === '/' || hiddenPath(path) ? null
    : { path, query, hit, modal, under, underlay }
  const { ready, failed } = usePagePacks(page ? packsOf(page.hit, page.underlay?.hit) : [], raw)
  const lastReady = useRef(null)
  if (page && ready) lastReady.current = page
  const shown = ready ? page : failed ? null : lastReady.current

  useEffect(() => {
    if (isSystem) return
    if (!signedIn && !isAuth) navigate('/login', { replace: true })
    if (signedIn && (isAuth || path === '/' || hiddenPath(path))) navigate(home, { replace: true })
  }, [signedIn, isAuth, isSystem, path, home])

  useEffect(() => { if (signedIn) prefetchPacks() }, [signedIn])
  useEffect(() => {
    const intents = ['pointerover', 'pointerdown', 'focusin']
    intents.forEach(type => document.addEventListener(type, prefetchOnIntent, { capture: true, passive: true }))
    return () => intents.forEach(type => document.removeEventListener(type, prefetchOnIntent, { capture: true }))
  }, [])

  const wrap = node => (
    <DesignSystemProvider people={people} agent={agent} labels={labels} theme={theme} routeHref={hrefTo}>
      <OverlayHost key={signedIn ? workspace : 'signed-out'}>{node}</OverlayHost>
    </DesignSystemProvider>
  )

  if (isSystem) return wrap(<Suspense fallback={null}><Styleguide /></Suspense>)
  if (!signedIn) return wrap(<Auth />)
  if (!page) return wrap(null)

  const hosts = packNames.flatMap(pack => { const Host = loadedPack(pack)?.Host; return Host ? [<Host key={pack} />] : [] })
  const view = shown?.underlay || shown || page.underlay || page
  const layout = view.hit?.route.layout || 'home'
  const area = view.hit?.route.area || 'home'
  const Component = shown && (view.hit ? componentOf(view.hit.route) : actions.NotFound || NotFound)
  const Modal = shown?.modal && componentOf(shown.hit.route)
  const content = Component
    ? <Component params={view.hit?.params || {}} query={view.query} path={view.path} />
    : failed ? <PageFailed /> : layout === 'bare' ? null : <Panel title="" aria-busy="true" />
  return wrap(
    <>
      {hosts}
      <OfflineLine />
      {layout === 'bare' ? content : (
        <WorkspaceFrame area={area} sidebar={layout === 'home' && <HomeSidebar />}>
          {content}
        </WorkspaceFrame>
      )}
      {Modal && <Modal params={shown.hit.params} query={shown.query} path={shown.path} under={shown.under} />}
    </>
  )
}
