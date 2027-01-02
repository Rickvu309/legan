import routes from 'virtual:legan-page-routes'
import { FRAME_WIDE_FROM, SIDEBAR_SIZE, sidebarInitial, storedSidebarWidth, type SidebarSize } from './design-system/frameSizes.ts'
import { layoutOf, lookOf, officeWasClosed } from './frames.ts'
import { mayShow, productShown } from './lib/available.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { SIDEBARS } from './shell/home.ts'

try {
  const [, workspace = '', ...rest] = location.pathname.split('/')
  const path = '/' + rest.join('/')
  const closed = officeWasClosed(workspace)
  document.title = productShown({ officeClosed: closed }, path)?.title ?? 'Legan'
  const route = pageResolver(routes)(path)?.route
  const look = route ? lookOf(route, closed) : null
  const root = document.documentElement
  if (!look && layoutOf(route) === 'home') {
    root.style.setProperty('--boot-side', storedSidebarWidth(SIDEBARS.home.id) + 'px')
    root.setAttribute('data-boot-frame', '')
  }
  if (look) {
    const size: SidebarSize = { ...SIDEBAR_SIZE, ...(SIDEBARS as Partial<Record<string, Partial<SidebarSize>>>)[look] }
    const initial = sidebarInitial(size, innerWidth)
    root.style.setProperty('--boot-side', (innerWidth < FRAME_WIDE_FROM || !mayShow({ officeClosed: closed }, path) ? 0 : storedSidebarWidth(look, { ...size, initial })) + 'px')
    root.setAttribute('data-look', look)
  }
} catch {}
