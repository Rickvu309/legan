import { startStore } from './lib/store.js'
import { setFeaturePages } from './shell/sidebarItems.js'

// Import this before any page so the sidebar and the store hold every area's manifest and data when pages load.
setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))
startStore(Object.values(import.meta.glob('./pages/*/data.js', { eager: true })))
