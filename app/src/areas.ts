import { getState, startStore } from './lib/store.ts'
import type { DemoRows } from './benchData.ts'
import { currentWorkspace, remote, startRemote } from './lib/remote/index.ts'
import { routeByPath } from './lib/router.ts'
import { setFeaturePages } from './shell/sidebarItems.ts'
import { toast } from './design-system/index.ts'
import { tellNotSaved, type Naming } from './notSaved.ts'

setFeaturePages(Object.values(import.meta.glob('./pages/*/feature.json', { eager: true, import: 'default' })))

type Areas = Parameters<typeof startStore>[0]
const areas: Areas = Object.values(import.meta.glob('./pages/*/data.ts', { eager: true }))
let demoStarted = false

export function startDemo({ base, added }: DemoRows): void {
  demoStarted = true
  startStore([...base, ...areas, ...added])
}

export const signOutFailed = (status?: number) => status === 412
  ? toast('Couldn’t log out. Reload and try again.', { tone: 'error', duration: Infinity, action: 'Reload', onAction: () => location.reload() })
  : toast('Couldn’t log out. Check your connection and try again.', { tone: 'error' })

const storageFull = () => toast('Browser storage is full. Unsent drafts won’t be saved locally.', { tone: 'error' })

const nameInStore: Naming = (collection, id) => {
  const rows = (getState() as unknown as Record<string, unknown>)[collection]
  const row = Array.isArray(rows) ? (rows as { id?: unknown; name?: unknown; title?: unknown }[]).find(one => one.id === id) : null
  const name = row?.name ?? row?.title
  return typeof name === 'string' ? name : null
}

const demo = import.meta.env.VITE_LEGAN_REMOTE === '1' ? null : import('./demoRows.ts')
if (!demo) startStore(areas)

export const ready: Promise<{ state: string; status?: number }> = demo
  ? demo.then(({ demoRows }) => {
    if (!demoStarted) startDemo(demoRows)
    return { state: 'demo' }
  })
  : startRemote({ onSignOutFailed: signOutFailed, onStorageFull: storageFull }).then(started => {
    if (started.state === 'signed-in') routeByPath(() => currentWorkspace()!.slug)
    const client = remote()
    if (client) tellNotSaved(client, nameInStore, text => toast(text, { tone: 'error', replaceKey: 'not-saved' }))
    return started
  }).catch(error => {
    console.warn('remote.start_failed', { error: String(error) })
    return { state: 'unavailable', status: 0 }
  })
