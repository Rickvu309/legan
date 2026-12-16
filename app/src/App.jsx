import { HOME_VIEWS } from './shell/sidebarItems.js'
import { useEffect } from 'react'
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
const modules = import.meta.glob('./pages/*/index.jsx', { eager: true })
const hosts = Object.values(modules).map(m => m.Host).filter(Boolean)
// page: the route's folder under src/pages, which tells the Home sidebar which feature item a detail page belongs to.
const routes = Object.entries(modules).flatMap(([file, m]) => (m.routes || []).map(r => ({ ...r, page: file.split('/')[2] })))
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
  // A workspace led by a section (a new one leads with the Legan beta) opens where that section says.
  const home = useStore(s => (s.sidebarLead && actions.leadHome?.(s)) || HOME_VIEWS[s.settings.preferences.home] || '/issues')
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  const themePref = useStore(s => s.settings?.preferences?.theme)
  const theme = themePref === 'Dark' ? 'dark' : themePref === 'Light' ? 'light' : undefined
  const { path, query } = useRoute()
  const isAuth = path.startsWith('/auth') || path === '/login' || path === '/signup'
  const isSystem = path === '/design-system'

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

  const hit = resolve(path)
  const Component = hit?.route.Component || actions.NotFound || NotFound
  const layout = hit?.route.layout || 'home'
  const area = hit?.route.area || 'home'
  const page = <Component params={hit?.params || {}} query={query} path={path} />
  return wrap(
    <>
      {hosts.map((Host, i) => <Host key={i} />)}
      {layout === 'bare' ? page : (
        <WorkspaceFrame area={area} sidebar={layout === 'home' && <HomeSidebar page={hit?.route.page} />}>
          {page}
        </WorkspaceFrame>
      )}
    </>
  )
}
