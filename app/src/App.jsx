import { homePath } from './shell/sidebarItems.js'
import { useEffect, useMemo, useRef } from 'react'
import { useRoute, match, navigate } from './lib/router.js'
import { useDisplayPeople } from './lib/presentation.js'
import { useStore } from './lib/store.js'
import { DesignSystemProvider, OverlayHost, EmptyState, Button, Panel } from './design-system'
import { WorkspaceFrame, HomeSidebar } from './shell/Shell.jsx'
import { Auth } from './auth/Auth.jsx'
import { actions } from './shell/actions.js'
import { Styleguide } from './styleguide/Styleguide.jsx'

// Every area folder exports `routes`: [{ path, area, layout, Component }]
//   area:   which rail item is current ('home' | 'inbox' | 'workbench' | 'reviews' | 'search' | 'settings' | 'agent')
//   layout: 'home'  -> rail + Home sidebar + Component (render a <Panel> yourself)
//           'rail'  -> rail + Component (draws its own side column and panel)
//           'bare'  -> Component only (full window, e.g. settings)
//           'modal' -> Component draws a dialog over the last page that isn't a modal (e.g. personal settings).
//                      It gets that page's path as `under` and closes by navigating there.
const modules = import.meta.glob('./pages/*/index.jsx', { eager: true })
const hosts = Object.values(modules).map(m => m.Host).filter(Boolean)
const routes = Object.values(modules).flatMap(m => m.routes || [])
  .sort((a, b) => specificity(b.path) - specificity(a.path))
function specificity(p) { return p.split('/').reduce((n, seg) => n + (seg.startsWith(':') ? 1 : seg ? 3 : 0), 0) }

function resolve(path) {
  for (const r of routes) { const params = match(r.path, path); if (params) return { route: r, params } }
  return null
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

export function App() {
  const { signedIn, workspace } = useStore(s => s.session)
  const home = useStore(homePath)
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  const themePref = useStore(s => s.settings?.preferences?.theme)
  const theme = themePref === 'Dark' ? 'dark' : themePref === 'Light' ? 'light' : undefined
  // Linear's "Use pointer cursors": base.css shows the pointer on interactive elements only under this attribute.
  const pointerCursors = useStore(s => !!s.settings?.preferences?.pointerCursors)
  useEffect(() => { document.documentElement.toggleAttribute('data-pointer-cursors', pointerCursors) }, [pointerCursors])
  const { path, query, raw } = useRoute()
  const isAuth = path.startsWith('/auth') || path === '/login' || path === '/signup'
  const isSystem = path === '/design-system'
  const hit = resolve(path)
  const modal = hit?.route.layout === 'modal'
  // The page a modal route opens over. Opened directly, a modal sits over the person's home.
  const lastPage = useRef(null)
  useEffect(() => { if (signedIn && !modal && !isAuth && !isSystem && path !== '/') lastPage.current = raw }, [signedIn, modal, isAuth, isSystem, path, raw])
  const under = modal ? lastPage.current || home : null
  const underlay = useMemo(() => {
    if (!under) return null
    const [p, q = ''] = under.split('?')
    return { path: p, query: Object.fromEntries(new URLSearchParams(q)), hit: resolve(p) }
  }, [under])

  useEffect(() => {
    if (isSystem) return
    if (!signedIn && !isAuth) navigate('/login', { replace: true })
    if (signedIn && (isAuth || path === '/')) navigate(home, { replace: true })
  }, [signedIn, isAuth, isSystem, path, home])

  const wrap = node => (
    <DesignSystemProvider people={people} agent={agent} labels={labels} theme={theme}>
      <OverlayHost key={signedIn ? workspace : 'signed-out'}>{node}</OverlayHost>
    </DesignSystemProvider>
  )

  if (isSystem) return wrap(<Styleguide />)
  if (!signedIn) return wrap(<Auth />)
  if (isAuth || path === '/') return wrap(null)

  const Modal = modal && hit.route.Component
  const view = underlay || { path, query, hit }
  const Component = view.hit?.route.Component || actions.NotFound || NotFound
  const layout = view.hit?.route.layout || 'home'
  const area = view.hit?.route.area || 'home'
  const page = <Component params={view.hit?.params || {}} query={view.query} path={view.path} />
  return wrap(
    <>
      {hosts.map((Host, i) => <Host key={i} />)}
      {layout === 'bare' ? page : (
        <WorkspaceFrame area={area} sidebar={layout === 'home' && <HomeSidebar />}>
          {page}
        </WorkspaceFrame>
      )}
      {Modal && <Modal params={hit.params} query={query} path={path} under={under} />}
    </>
  )
}
