import { startStore, update } from './lib/store.js'
import { remoteMode, startRemote } from './lib/remote/index.js'
import { setFeaturePages } from './shell/sidebarItems.js'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))
startStore(Object.values(import.meta.glob('./pages/*/data.js', { eager: true })))

export const ready = remoteMode()
  ? startRemote().catch(error => {
    console.error('remote.start_failed', error)
    update(s => ({ session: { ...s.session, signedIn: false } }))
  })
  : Promise.resolve()
