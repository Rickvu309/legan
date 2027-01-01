import type { AppState } from '../store.ts'
import { clearSnapshots, markLeft } from './device.ts'
import { FRESH_WITHIN_MS, addressesNow, doorsFrom, tagged } from './doors.ts'
import type { Door } from './doors.ts'
import { createLeave, endSession, namedDrafts, together } from './leave.ts'
import type { Ended } from './leave.ts'
import { leaveHere, prepareExit } from './leaveHere.ts'
import { labelled, nextDoor, withNextDoors } from './nextDoor.ts'
import { REST } from './owners.ts'
import type { Data } from './records.ts'
import { isData } from './records.ts'

type HubLeaveOptions = {
  signIn?: string | undefined
  account: string
  workspace?: string | undefined
  show(next: AppState['leaving']): void
  known(records: Record<string, Data[]>): void
  leave(path: string): void
  again(): void
  behind(): void
  failed(status?: number): void
}

const SESSION_WITHIN_MS = 5000
const CHECKED_WITHIN_MS = 1000
const ANOTHER_ACCOUNT = 409
const LAST_APP = 'legan.choose.last.'
const LOGGED_OUT = '/login?here'
const nothing = () => {}
const pause = (ms: number) => new Promise<null>(resolve => setTimeout(resolve, ms, null))

export function leaveHub({ account, workspace, signIn, show, known, leave, again, behind, failed }: HubLeaveOptions) {
  const tab = crypto.getRandomValues(new Uint32Array(3)).join('-')
  const send = (path: string, init: RequestInit) => fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'content-type': 'application/json', 'x-legan-account': account, ...(workspace && path !== '/api/auth/sign-out' && { 'x-legan-workspace': workspace }), ...(signIn !== undefined && path === '/api/auth/sign-out' && { 'x-legan-page-session': signIn }) } })
  const session = (): Promise<'over' | 'alive' | 'unknown'> => send('/api/auth/session', { signal: AbortSignal.timeout(SESSION_WITHIN_MS) }).then(res => (res.status === 401 ? 'over' : res.status === 200 ? 'alive' : 'unknown'), () => 'unknown')
  const doorTo = (there: Door) => nextDoor({ ...there, old: there.here !== undefined, account, tab, session, named: stored => namedDrafts(stored).map(item => ({ ...item, stuck: true })), took: async () => false })
  const doors = doorsFrom('', tagged()).map(doorTo)
  const own = { begin: async () => {}, left: () => [], alone: () => true, leads: () => true, close: async () => {}, open: nothing, stay: nothing, onChange: () => () => true }
  const sides = withNextDoors(own, location.origin, doors)
  let here = leaveHere(localStorage, account)
  let cancelExit: (() => void) | null = null
  let presses = 0

  async function addNew() {
    const press = ++presses
    const now = await Promise.race([addressesNow(send).catch(() => null), pause(FRESH_WITHIN_MS)])
    if (!now || press !== presses) return
    await Promise.all(doorsFrom('', now).filter(({ origin }) => doors.every(door => door.at !== origin)).map(there => sides.add(doorTo(there))))
  }

  async function nameRecords() {
    if (!unsaved().length) return
    const res = await send('/api/sync/snapshot', { signal: AbortSignal.timeout(CHECKED_WITHIN_MS) })
    const answer: unknown = res.ok ? await res.json() : null
    const records: Record<string, Data[]> = {}
    for (const record of isData(answer) && Array.isArray(answer['records']) ? answer['records'] : []) {
      if (isData(record) && !record['deleted'] && isData(record['data'])) (records[String(record['collection'])] ??= []).push({ ...record['data'], id: record['id'] })
    }
    known(records)
  }

  async function outIfOver(): Promise<boolean> {
    if (await session() !== 'over') return false
    behind()
    again()
    return true
  }

  async function out(another: boolean): Promise<boolean> {
    if (another) {
      if (signIn === undefined) await Promise.all(doors.map(door => door.mark(false)))
      sides.stay()
      again()
      return true
    }
    if (!sides.leads()) return outIfOver()
    if (signIn !== undefined && !cancelExit) {
      behind()
      leave(LOGGED_OUT)
      return true
    }
    const [left] = await Promise.all([here.forget().catch(() => true), clearSnapshots(undefined, [account]).catch(nothing), ...doors.map(door => door.forget(signIn !== undefined))])
    cancelExit?.()
    if (signIn === undefined) markLeft(localStorage, account, false)
    try {
      localStorage.removeItem(LAST_APP + account)
    } catch {}
    if (left || doors.some(door => door.leftBehind())) behind()
    leave(LOGGED_OUT)
    return true
  }

  async function end(): Promise<Ended> {
    if (!sides.leads()) return outIfOver()
    if (signIn === undefined) await Promise.all(doors.map(door => door.mark(true)))
    else cancelExit = await prepareExit(localStorage, account, signIn, here)
    let another = false
    const ask = (signal: AbortSignal) => send('/api/auth/sign-out', { method: 'POST', body: '{}', signal }).then(res => {
      another = res.status === ANOTHER_ACCOUNT
      return res
    })
    const ended = await endSession({ ask, hold: nothing, onSignedOut: nothing, out: () => out(another), failed, alone: sides.alone })
    if (another || ended === false) cancelExit?.()
    if (ended !== true && signIn === undefined) for (const door of doors) void door.mark(false)
    return ended
  }

  const unsaved = () => together(here.items.map(item => labelled(item, REST)), [], sides.left())

  async function begin(): Promise<void> {
    cancelExit?.()
    cancelExit = null
    here = leaveHere(localStorage, account)
    const [who] = await Promise.all([Promise.race([session(), pause(CHECKED_WITHIN_MS)]), sides.begin(), addNew()])
    if (who === 'over') {
      void leaver.stay()
      behind()
      again()
      return new Promise(nothing)
    }
    await Promise.race([nameRecords().catch(nothing), pause(CHECKED_WITHIN_MS)])
  }

  const leaver = createLeave({
    flush: begin,
    review: signIn === undefined ? undefined : shown => JSON.stringify([here.found, doors.map(door => door.review(!!shown))]),
    unsaved,
    online: () => navigator.onLine !== false,
    watch: sides.onChange,
    show: leaving => show(leaving?.state === 'offline' ? { ...leaving, pending: !!cancelExit && !!here.found.length } : leaving),
    end,
    close: async () => {
      await Promise.all(doors.map(door => door.check()))
      await sides.close()
      if (signIn !== undefined) here = leaveHere(localStorage, account)
    },
    open: sides.open,
    stayed: () => { presses++; sides.stay() },
  })
  const { press, stay, lose } = leaver
  return { press, stay, lose, warm: () => { for (const door of doors) door.warm() } }
}
