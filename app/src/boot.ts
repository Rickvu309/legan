import routes from 'virtual:legan-page-routes'
import { FRAME_WIDE_FROM, SIDEBAR_SIZE, sidebarInitial, storedSidebarWidth, type SidebarSize } from './design-system/frameSizes.ts'
import { layoutOf, ownFrame } from './frames.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { productOf } from './lib/places/places.ts'
import { SIDEBARS } from './shell/home.ts'

try {
  const path = '/' + location.pathname.split('/').slice(2).join('/')
  document.title = productOf(path)?.title ?? 'Legan'
  const route = pageResolver(routes)(path)?.route
  const own = ownFrame(route)
  const root = document.documentElement
  if (layoutOf(route) === 'home') {
    root.style.setProperty('--boot-side', storedSidebarWidth(SIDEBARS.home.id) + 'px')
    root.setAttribute('data-boot-frame', '')
  }
  if (own) {
    const size: SidebarSize = { ...SIDEBAR_SIZE, ...(SIDEBARS as Partial<Record<string, Partial<SidebarSize>>>)[own] }
    const initial = sidebarInitial(size, innerWidth)
    root.style.setProperty('--boot-side', (innerWidth < FRAME_WIDE_FROM ? 0 : storedSidebarWidth(own, { ...size, initial })) + 'px')
    root.setAttribute('data-look', own)
  }
} catch {}
