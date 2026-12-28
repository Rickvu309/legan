import { startStore } from './lib/store.ts'
import type { DemoRows } from './benchData.ts'
import { currentWorkspace, startRemote } from './lib/remote/index.ts'
import { routeByPath } from './lib/router.ts'
import { setFeaturePages } from './shell/sidebarItems.ts'
import { toast } from './design-system/index.ts'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))

type Areas = Parameters<typeof startStore>[0]
const areas: Areas = Object.values(import.meta.glob('./pages/*/data.ts', { eager: true }))
let demoStarted = false

export function startDemo({ base, added }: DemoRows): void {
  demoStarted = true
  startStore([...base, ...areas, ...added])
}

export const signOutFailed = (status?: number) => status === 412
  ? toast('You logged in again after this page opened, so you’re still logged in. Reload the page, then log out.', { tone: 'error', duration: Infinity, action: 'Reload', onAction: () => location.reload() })
  : toast('Couldn’t sign out. Check your connection, then try again.', { tone: 'error' })

const storageFull = () => toast('Storage is full. New text isn’t kept.', { tone: 'error' })

const demo = import.meta.env.VITE_LEGAN_REMOTE === '1' ? null : import('./demoRows.ts')
if (!demo) startStore(areas)

export const ready: Promise<{ state: string; status?: number }> = demo
  ? demo.then(({ demoRows }) => {
    if (!demoStarted) startDemo(demoRows)
    return { state: 'demo' }
  })
  : startRemote({ onSignOutFailed: signOutFailed, onStorageFull: storageFull }).then(started => {
    if (started.state === 'signed-in') routeByPath(() => currentWorkspace()!.slug)
    return started
  }).catch(error => {
    console.warn('remote.start_failed', { error: String(error) })
    return { state: 'unavailable', status: 0 }
  })
