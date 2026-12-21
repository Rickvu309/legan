import routes from 'virtual:legan-page-routes'
import { storedSidebarWidth } from './design-system/frameSizes.ts'
import { pageResolver } from './lib/routeMatch.js'
import { HOME_SIDEBAR } from './shell/home.js'

try {
  const path = '/' + location.pathname.split('/').slice(2).join('/')
  if (pageResolver(routes)(path)?.route.layout === 'home') {
    const root = document.documentElement
    root.style.setProperty('--boot-side', storedSidebarWidth(HOME_SIDEBAR) + 'px')
    root.setAttribute('data-boot-frame', '')
  }
} catch {}
