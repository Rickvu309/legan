import { homePath } from './shell/sidebarItems.ts'
import { hiddenPath, mayShow, officeOpen } from './lib/available.ts'
import { Suspense, lazy, startTransition, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRoute, navigate, hrefTo } from './lib/router.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { productOf } from './lib/places/places.ts'
import { useDisplayPeople } from './lib/presentation.ts'
import { useStore } from './lib/store.ts'
import { DesignSystemProvider, OverlayHost, EmptyState, Button, Frame, Panel, toast, useDelayedPending, paintStatusBar } from './design-system/index.ts'
import { WorkspaceFrame, HomeSidebar } from './shell/Shell.tsx'
import { OfflineLine } from './OfflineLine.tsx'
import { OfficeClosed } from './OfficeClosed.tsx'
import { Boundary, PageCantShow, WholeApp, useTheme } from './Boundary.tsx'
import { Auth } from './auth/Auth.tsx'
import { actions } from './shell/actions.ts'
import { issueOnDemand } from './issueAction.ts'
import { keepOfficeClosed, layoutOf, lookOf, ownFrame } from './frames.ts'
import { pageRoutes, packNames, loadedPack, loadPack, onPackLoad, prefetchPacks } from './pagePacks.ts'
import type { PageRoute } from './pagePacks.ts'
import type { ReactNode } from 'react'

const Styleguide = lazy(() => import('./styleguide/Styleguide.tsx').then(m => ({ default: m.Styleguide })))

const SignIn = import.meta.env.VITE_LEGAN_REMOTE === '1' ? null : Auth

actions.newIssue ??= issueOnDemand(
  () => loadPack('issue'),
  () => toast('Couldn’t load the issue editor. Check your connection and try again.', { tone: 'error' }),
)

const resolve = pageResolver(pageRoutes)

type Hit = ReturnType<typeof resolve>

const homePack = (route: PageRoute) => (ownFrame(route) && resolve(productOf(route.path)!.home)?.route.pack) || route.pack
const packsOf = (...hits: (Hit | undefined)[]) => hits.includes(null) ? packNames : [...new Set(hits.filter(Boolean).flatMap(hit => hit!.route.pack === 'router' ? ['router', 'settings'] : [hit!.route.pack, homePack(hit!.route)]))]
const componentOf = (route: PageRoute) => loadedPack(route.pack)?.routes.find(r => r.path === route.path)?.Component

function pathOfHref(href: string) {
  const url = new URL(href, location.href)
  if (url.origin !== location.origin) return null
  const prefix = hrefTo('')
  if (prefix.startsWith('#')) return url.hash.startsWith('#/') ? url.hash.slice(1).split('?')[0] : null
  return url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : null
}

function prefetchOnIntent(event: Event) {
  const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[href]')
  const path = link && pathOfHref(link.href)
  if (path) packsOf(resolve(path)).forEach(pack => loadPack(pack).catch(() => {}))
}

function usePagePacks(packs: string[], raw: string) {
  const [, setLoads] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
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
      <EmptyState title="Page not found">
        <Button kind="primary" onClick={() => navigate('/workspace')}>Back to home</Button>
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
    root.dataset['sync'] = 'paused'
    return () => { delete root.dataset['sync'] }
  }, [paused])
}

function useLook(look: string | null) {
  useInsertionEffect(() => {
    const root = document.documentElement
    if (look) root.dataset['look'] = look
    else delete root.dataset['look']
    return () => { delete root.dataset['look'] }
  }, [look])
  useLayoutEffect(paintStatusBar, [look])
}

export const App = () => <WholeApp><Shown /></WholeApp>

function Shown() {
  const { signedIn, workspace } = useStore(s => s.session)
  const home = useStore(homePath)
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  const theme = useTheme()
  const pointerCursors = useStore(s => !!s.settings?.preferences?.pointerCursors)
  useEffect(() => { document.documentElement.toggleAttribute('data-pointer-cursors', pointerCursors) }, [pointerCursors])
  useSyncPause()
  const { path, query, raw } = useRoute()
  const isAuth = path.startsWith('/auth') || path === '/login' || path === '/signup'
  const isSystem = path === '/design-system'
  const office = useStore(officeOpen)
  const closed = useStore(s => !mayShow(s, path))
  const title = (signedIn && productOf(path)?.title) || 'Legan'
  useLayoutEffect(() => { document.title = title }, [title])
  const hit = resolve(path)
  const modal = hit?.route.layout === 'modal'
  const lastPage = useRef<string | null>(null)
  useEffect(() => { if (signedIn && !modal && !isAuth && !isSystem && path !== '/') lastPage.current = raw }, [signedIn, modal, isAuth, isSystem, path, raw])
  const under = modal ? lastPage.current || home : null
  const underlay = useMemo(() => {
    if (!under) return null
    const [p, q = ''] = under.split('?') as [string, string?]
    return { path: p, query: Object.fromEntries(new URLSearchParams(q)), hit: resolve(p) }
  }, [under])
  const goesHome = signedIn && (isAuth || path === '/' || (!closed && hiddenPath(path)))
  const page = !signedIn || isSystem || goesHome || closed ? null
    : { path, query, raw, hit, modal, under, underlay }
  const { ready, failed } = usePagePacks(page ? [...new Set([...packsOf(page.hit, page.underlay?.hit), ...(office || ownFrame(hit?.route) ? [] : ['settings'])])] : [], raw)
  const lastReady = useRef<typeof page>(null)
  if (page && ready) lastReady.current = page
  const shown = ready ? page : failed ? null : lastReady.current
  const view = shown?.underlay || shown || page?.underlay || page
  const layout = layoutOf(view?.hit?.route) || 'home'
  const own = ownFrame(view?.hit?.route)
  useLook(signedIn && !isSystem ? lookOf(view?.hit?.route, !office) : null)
  const address = useStore(s => s.workspace.slug)
  useEffect(() => { if (signedIn && address) keepOfficeClosed(address, !office) }, [signedIn, address, office])
  const inSettings = !own && (!office || layout === 'settings')

  useEffect(() => {
    if (isSystem) return
    if (!signedIn && !isAuth) navigate('/login', { replace: true })
    if (goesHome) navigate(home, { replace: true })
  }, [signedIn, isAuth, isSystem, path, home, goesHome])

  useEffect(() => { if (signedIn) prefetchPacks() }, [signedIn])
  useEffect(() => {
    const intents = ['pointerover', 'pointerdown', 'focusin']
    intents.forEach(type => document.addEventListener(type, prefetchOnIntent, { capture: true, passive: true }))
    return () => intents.forEach(type => document.removeEventListener(type, prefetchOnIntent, { capture: true }))
  }, [])

  const wrap = (node: ReactNode) => (
    <DesignSystemProvider people={people} agent={agent} labels={labels} theme={theme} routeHref={hrefTo}>
      <OverlayHost key={signedIn ? workspace : 'signed-out'}>{node}</OverlayHost>
    </DesignSystemProvider>
  )

  if (isSystem) return wrap(<Suspense fallback={null}><Styleguide /></Suspense>)
  if (!signedIn) return wrap(SignIn && <SignIn />)
  const hosts = packNames.flatMap(pack => { const Host = loadedPack(pack)?.Host; return Host ? [<Host key={pack} />] : [] })
  if (closed && !goesHome) return wrap(<>{hosts}<OfflineLine /><OfficeClosed /></>)
  if (!page || !view) return wrap(null)

  const area = view.hit?.route.area || 'home'
  const Component = shown && (view.hit ? componentOf(view.hit.route) : actions.NotFound || NotFound)
  const OwnSidebar = actions.sidebars[own ?? (office ? 'settings' : 'account')]
  const Modal = shown?.modal && componentOf(shown.hit!.route)
  const content = Component
    ? <Boundary at={shown?.raw ?? raw} instead={<PageCantShow />}><Component params={view.hit?.params || {}} query={view.query} path={view.path} /></Boundary>
    : failed ? <PageFailed /> : <Panel title="" aria-busy="true" />
  return wrap(
    <>
      {hosts}
      <OfflineLine />
      {inSettings && !OwnSidebar && !failed ? null : own || inSettings ? <Frame sidebar={OwnSidebar && <OwnSidebar />}>{content}</Frame> : (
        <WorkspaceFrame area={area} sidebar={layout === 'home' && <HomeSidebar />}>
          {content}
        </WorkspaceFrame>
      )}
      {Modal && <Modal params={shown.hit!.params} query={shown.query} path={shown.path} under={shown.under} />}
    </>
  )
}
