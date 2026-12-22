import { startStore } from './lib/store.ts'
import { currentWorkspace, startRemote } from './lib/remote/index.ts'
import { routeByPath } from './lib/router.ts'
import { setFeaturePages } from './shell/sidebarItems.ts'
import { toast } from './design-system/index.ts'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))

type Areas = Parameters<typeof startStore>[0]
const areas: Areas = Object.values(import.meta.glob('./pages/*/data.ts', { eager: true }))
let demoStarted = false
startStore(areas)

export function startDemo(rows: Areas[number]): void {
  demoStarted = true
  startStore([...areas, rows])
}

const signOutFailed = () => toast('Couldn’t sign out. Check your connection, then try again.')

const demoRows = import.meta.env.VITE_LEGAN_REMOTE === '1' ? null : import('./data/demo.ts')

export const ready: Promise<{ state: string; status?: number }> = demoRows
  ? demoRows.then(({ demo }) => {
    if (!demoStarted) startDemo(demo)
    return { state: 'demo' }
  })
  : startRemote({ onSignOutFailed: signOutFailed }).then(started => {
    if (started.state === 'signed-in') routeByPath(() => currentWorkspace()!.slug)
    return started
  }).catch(error => {
    console.warn('remote.start_failed', { error: String(error) })
    return { state: 'unavailable', status: 0 }
  })
