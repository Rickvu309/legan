import { startStore } from './lib/store.ts'
import { currentWorkspace, remoteMode, startRemote } from './lib/remote/index.ts'
import { routeByPath } from './lib/router.ts'
import { setFeaturePages } from './shell/sidebarItems.ts'
import { toast } from './design-system/index.ts'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))
startStore(Object.values(import.meta.glob('./pages/*/data.ts', { eager: true })))

const signOutFailed = () => toast('Couldn’t sign out. Check your connection, then try again.')

export const ready: Promise<{ state: string; status?: number }> = remoteMode()
  ? startRemote({ onSignOutFailed: signOutFailed }).then(started => {
    if (started.state === 'signed-in') routeByPath(() => currentWorkspace()!.slug)
    return started
  }).catch(error => {
    console.warn('remote.start_failed', { error: String(error) })
    return { state: 'unavailable', status: 0 }
  })
  : Promise.resolve({ state: 'demo' })
