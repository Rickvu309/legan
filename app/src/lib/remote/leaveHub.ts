import type { AppState } from '../store.ts'
import { clearSnapshots } from './device.ts'
import type { DeviceStorage } from './device.ts'
import { FRESH_WITHIN_MS, addressesNow, doorsFrom, tagged } from './doors.ts'
import type { Door } from './doors.ts'
import { createLeave, endSession, forgetHere, namedDrafts, together } from './leave.ts'
import type { Ended, Unsaved } from './leave.ts'
import { textLeft } from './leftText.ts'
import { itemsOf, labelled, nextDoor, withNextDoors } from './nextDoor.ts'
import { REST } from './owners.ts'

type HubLeaveOptions = {
  account: string
  show(next: AppState['leaving']): void
  leave(path: string): void
  failed(): void
}

const SESSION_WITHIN_MS = 5000
const nothing = () => {}
const pause = (ms: number) => new Promise<null>(resolve => setTimeout(resolve, ms, null))

function textHere(storage: DeviceStorage, account: string): Unsaved[] {
  return textLeft(storage, account, html => [html]).flatMap(({ store, id, text }) => {
    const [collection = '', record = ''] = id.split(/\/([^]*)/)
    const place = store === 'documents' || store === 'changes' ? [store, id] : ['drafts', store, id]
    return itemsOf(namedDrafts, place, store === 'changes' ? { collection, record } : text).map(item => labelled(item, REST))
  })
}

export function leaveHub({ account, show, leave, failed }: HubLeaveOptions) {
  const tab = crypto.getRandomValues(new Uint32Array(3)).join('-')
  const send = (path: string, init: RequestInit) => fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'content-type': 'application/json', 'x-legan-account': account } })
  const session = (): Promise<'over' | 'alive' | 'unknown'> => send('/api/auth/session', { signal: AbortSignal.timeout(SESSION_WITHIN_MS) }).then(res => (res.status === 401 ? 'over' : res.status === 200 ? 'alive' : 'unknown'), () => 'unknown')
  const doorTo = (there: Door) => nextDoor({ ...there, old: there.here !== undefined, account, tab, session, named: namedDrafts, took: async () => false })
  const doors = doorsFrom('', tagged()).map(doorTo)
  const own = { begin: async () => {}, left: () => [], alone: () => true, leads: () => true, close: async () => {}, open: nothing, stay: nothing, onChange: () => () => true }
  const sides = withNextDoors(own, location.origin, doors)
  let presses = 0

  async function addNew() {
    const press = ++presses
    const now = await Promise.race([addressesNow(send).catch(() => null), pause(FRESH_WITHIN_MS)])
    if (!now || press !== presses) return
    await Promise.all(doorsFrom('', now).filter(({ origin }) => doors.every(door => door.at !== origin)).map(there => sides.add(doorTo(there))))
  }

  async function outIfOver(): Promise<boolean> {
    if (await session() !== 'over') return false
    leave('/login')
    return true
  }

  async function out(): Promise<boolean> {
    if (!sides.leads()) return outIfOver()
    forgetHere(localStorage, account)
    await Promise.all([clearSnapshots().catch(nothing), ...doors.map(door => door.forget())])
    leave('/logout')
    return true
  }

  async function end(): Promise<Ended> {
    if (!sides.leads()) return outIfOver()
    await Promise.all(doors.map(door => door.mark(true)))
    const ended = await endSession({ ask: signal => send('/api/auth/sign-out', { method: 'POST', body: '{}', signal }), hold: nothing, onSignedOut: nothing, out, failed, alone: sides.alone })
    if (ended !== true) for (const door of doors) void door.mark(false)
    return ended
  }

  const leaver = createLeave({
    flush: () => Promise.all([sides.begin(), addNew()]),
    unsaved: () => together(textHere(localStorage, account), [], sides.left()),
    online: () => navigator.onLine !== false,
    watch: sides.onChange,
    show,
    end,
    close: sides.close,
    open: sides.open,
    stayed: () => { presses++; sides.stay() },
  })
  return { ...leaver, warm: () => { for (const door of doors) door.warm() } }
}
