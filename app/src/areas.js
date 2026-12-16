import { startStore } from './lib/store.js'
import { setFeaturePages } from './shell/sidebarItems.js'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))
startStore(Object.values(import.meta.glob('./pages/*/data.js', { eager: true })))
