import routes from 'virtual:legan-page-routes'
import { FRAME_WIDE_FROM, sidebarInitial, storedSidebarWidth } from './design-system/frameSizes.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { FACTORY, FACTORY_SIDEBAR_SIZE, HOME_SIDEBAR } from './shell/home.ts'

try {
  const path = '/' + location.pathname.split('/').slice(2).join('/')
  const layout = pageResolver(routes)(path)?.route.layout
  const root = document.documentElement
  if (layout === 'home') {
    root.style.setProperty('--boot-side', storedSidebarWidth(HOME_SIDEBAR) + 'px')
    root.setAttribute('data-boot-frame', '')
  }
  if (layout === FACTORY) {
    const initial = sidebarInitial(FACTORY_SIDEBAR_SIZE, innerWidth)
    root.style.setProperty('--boot-side', (innerWidth < FRAME_WIDE_FROM ? 0 : storedSidebarWidth(FACTORY, { ...FACTORY_SIDEBAR_SIZE, initial })) + 'px')
    root.setAttribute('data-look', FACTORY)
  }
} catch {}
