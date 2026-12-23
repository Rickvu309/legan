import routes from 'virtual:legan-page-routes'
import { FRAME_WIDE_FROM, sidebarInitial, storedSidebarWidth } from './design-system/frameSizes.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { SIDEBARS } from './shell/home.ts'

try {
  const path = '/' + location.pathname.split('/').slice(2).join('/')
  const layout = pageResolver(routes)(path)?.route.layout
  const root = document.documentElement
  if (layout === 'home') {
    root.style.setProperty('--boot-side', storedSidebarWidth(SIDEBARS.home.id) + 'px')
    root.setAttribute('data-boot-frame', '')
  }
  const { factory } = SIDEBARS
  if (layout === factory.id) {
    const initial = sidebarInitial(factory, innerWidth)
    root.style.setProperty('--boot-side', (innerWidth < FRAME_WIDE_FROM ? 0 : storedSidebarWidth(factory.id, { ...factory, initial })) + 'px')
    root.setAttribute('data-look', factory.id)
  }
} catch {}
