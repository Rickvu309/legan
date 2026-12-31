import { readUpdate } from '../activity/index.ts'
import { forgetChoicesAndWords, joinedKeys } from './removed.ts'
import type { AppState } from '../store.ts'
import type { Client } from './client.ts'
import type { Saver } from './documents.ts'
import { markLeft, whenAlone, wipeText } from './device.ts'
import type { DeviceStorage } from './device.ts'
import { PREFIX, endDrafts, moveOlder } from './drafts.ts'
import { dropKept, keptOn, tabOf } from './onDevice.ts'
import type { Kept } from './onDevice.ts'
import { isStarted, joined, startedAs, waitingAs } from './stored.ts'
import type { TabLocks } from './tabs.ts'

export { endDrafts } from './drafts.ts'
export { clearOthers, sweepLeft as sweepDrafts } from './device.ts'
export { createTabs } from './tabs.ts'
export { leaveHere, prepareExit, recover } from './leaveHere.ts'
export { nextDoor, withNextDoors } from './nextDoor.ts'

type Leaving = NonNullable<AppState['leaving']>

export type Unsaved = Leaving['left'][number]

export type Ended = boolean | 'unreachable'

type Known = Pick<AppState, 'askedChanges' | 'composerDrafts' | 'pendingWork' | 'pendingReplies'> & Partial<Pick<AppState, 'issueDrafts'>>

export type LeaveOptions = {
  flush(): Promise<unknown>
  review?: ((shown?: Unsaved[]) => string) | undefined
  unsaved(): Unsaved[]
  online(): boolean
  watch(fn: () => void): () => void
  show(next: Leaving | null): void
  end(): Promise<Ended>
  close?: () => Promise<unknown>
  open?: () => void
  stayed?: () => void
  later?: (fn: () => void, ms: number) => () => void
  limit?: number
  settle?: number
}

export const ASK_AFTER_MS = 5000
const SETTLE_MS = 100
const SIGN_OUT_WITHIN_MS = 10_000
const ANOTHER_ACCOUNT = 409
const SHOW_AFTER_MS = 100
const UNSENT = /^start:(.+)$|^session:([^:]+):unsent$/
const ATTACHED = /^(.+):(?:files|extras):unsent$/
const SOURCES = ':sources'
const OWED = /^session:([^:]+):stop:unsent$/

const laterTimer = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms)
  return () => clearTimeout(timer)
}

function messages({ composerDrafts, pendingWork, pendingReplies }: Known): Unsaved[] {
  return Object.keys(composerDrafts ?? {}).flatMap(key => {
    const found = UNSENT.exec(key)
    if (!found) return []
    const [, start, reply] = found
    const work = start ? pendingWork?.[start] : null
    if (work?.sent) return []
    const going = start ? !!work && !work.error && !work.stoppedAt && !('waitingForFirst' in work && work.waitingForFirst) : /^(sending|stopping)$/.test(pendingReplies?.[reply!]?.state ?? '')
    return [{ collection: 'messages', id: (start ?? reply)!, stuck: !going }]
  })
}

const parsed = (saved: unknown): unknown => {
  try {
    return JSON.parse(String(saved))
  } catch {
    return null
  }
}

function drafts({ composerDrafts }: Known): Unsaved[] {
  return Object.entries(composerDrafts ?? {}).flatMap(([key, saved]): Unsaved[] => {
    if (UNSENT.test(key) || isStarted('composerDrafts', key) || !saved.trim()) return []
    if (key.startsWith('activity:update:') && !readUpdate(saved)) return []
    if (key.endsWith(SOURCES)) return [{ collection: 'unsent', id: key.slice(0, -SOURCES.length), stuck: true }]
    const owed = OWED.exec(key)?.[1]
    const attached = ATTACHED.exec(key)?.[1]
    const list = owed || attached ? parsed(saved) : null
    if (owed) return Array.isArray(list) && list.length ? [{ collection: 'stops', id: owed, stuck: false }] : []
    if (attached && (!list || (Array.isArray(list) && list.every(file => file?.state === 'failed')))) return []
    return [{ collection: 'unsent', id: attached ?? key, stuck: true }]
  })
}

const started = ({ issueDrafts, composerDrafts }: Known): Unsaved[] => [
  ...Object.entries(issueDrafts ?? {}),
  ...Object.entries(composerDrafts ?? {}).filter(([key, saved]) => isStarted('composerDrafts', key) && saved.trim()),
].map(([id, value]) => startedAs(id, value))

export const namedDrafts = (stored: Pick<Known, 'composerDrafts'>): Unsaved[] => [...messages(stored), ...drafts(stored)]

export function unsavedIn(state: Known, client: Pick<Client, 'waiting'>, saver: Pick<Saver, 'unsavedIds' | 'state'> | null, elsewhere: boolean, sent: Iterable<Unsaved> = []): Unsaved[] {
  const all = new Map<string, Unsaved>()
  const add = (item: Unsaved) => {
    const key = keyOf(item)
    all.set(key, joined(item, all.get(key)))
  }
  for (const change of client.waiting()) add({ ...change, stuck: false })
  for (const id of saver?.unsavedIds() ?? []) add({ collection: 'documents', id, stuck: saver!.state(id).state === 'refused' })
  for (const ask of state.askedChanges ?? []) for (const item of waitingAs(ask.collection, ask.record, ask.mine)) add({ ...item, stuck: true })
  for (const message of [...messages(state), ...drafts(state), ...started(state)]) add(message)
  for (const item of sent) add(item)
  if (elsewhere) add({ collection: 'tabs', id: 'other', stuck: true })
  return [...all.values()]
}

const keyOf = ({ collection, id, app, at }: Unsaved) => `${collection}\n${id}\n${app ?? ''}\n${at ?? ''}`
const historyOf = (item: Unsaved) => `${keyOf(item)}\nhistory`

export function together(own: readonly Unsaved[], onDevice: readonly Unsaved[], elsewhere: readonly Unsaved[]): Unsaved[] {
  const all = new Map(own.map(item => [keyOf(item), item]))
  const add = (item: Unsaved) => all.set(keyOf(item), joined(item, all.get(keyOf(item))))
  for (const item of elsewhere) {
    if (item.collection === 'messages' || item.collection === 'stops') all.set(keyOf(item), { ...item, stuck: item.stuck && (all.get(keyOf(item))?.stuck ?? true) })
    else add(item)
  }
  const told = new Set(elsewhere.map(keyOf))
  const begun = new Set(elsewhere.flatMap(({ collection, id, at }) => (collection === 'started' && at ? [`${new URL(at).host}\n${JSON.stringify(['drafts', isStarted('composerDrafts', id) ? 'composerDrafts' : 'issueDrafts', id])}`] : [])))
  const isNamed = ({ collection, id, at }: Unsaved) => collection === 'other-address' && begun.has(`${at}\n${id}`)
  for (const item of onDevice) if (!told.has(keyOf(item)) && !isNamed(item)) add(item)
  return [...all.values()]
}

type Run = { done: Promise<boolean>; answer: (left: boolean) => void; off: (() => void)[]; asked: boolean; ending: boolean; halted: boolean; heard: boolean; calm: boolean; ready: boolean; yes: Set<string>; stop?: () => void }

export function createLeave({ flush, review, unsaved, online, watch, show, end, close: closeUp, open = () => {}, stayed = () => {}, later = laterTimer, limit = ASK_AFTER_MS, settle = SETTLE_MS }: LeaveOptions) {
  let run: Run | null = null

  let version: string | undefined
  let changed = false
  let shown = ''
  let named: Unsaved[] | null = null

  function close(left: boolean) {
    const ended = run
    run = null
    for (const off of ended?.off ?? []) off()
    if (!left) {
      changed = false
      version = undefined
      shown = ''
      named = null
      show(null)
      stayed()
    }
    ended?.answer(left)
  }

  async function finish() {
    if (!run || run.ending) return
    run.ending = true
    say({ state: 'saving', reachable: true, left: [] })
    const ended = await end().catch(() => false as const)
    if (!run) return
    if (ended !== 'unreachable') return close(ended)
    run.ending = false
    run.halted = true
    open()
    say({ state: 'offline', reachable: false, left: unsaved() })
  }

  function say(next: Leaving) {
    if (changed && next.state === 'asking') next.changed = true
    const text = JSON.stringify(next)
    if (text === shown) return
    if (next.state === 'asking' && !run?.calm) version = review?.(next.left)
    shown = text
    named = next.left
    show(next)
  }

  const rest = (): Unsaved[] => unsaved().filter(item => !run?.yes.has(keyOf(item)) && !(item.history && run?.yes.has(historyOf(item))))

  function askLater() {
    const now = run!
    now.asked = false
    now.stop?.()
    now.stop = later(() => {
      now.asked = true
      if (run === now) look()
    }, limit)
  }

  async function closeThenFinish(now: Run) {
    now.calm = true
    await (closeUp ? closeUp() : new Promise<void>(resolve => { now.off.push(later(resolve, settle)) }))
    if (run !== now) return run ? undefined : open()
    if (now.ending) return
    now.calm = false
    const more = rest()
    if (version === undefined && !more.length) review?.([])
    if (version !== undefined && version !== review?.()) {
      changed = true
      now.asked = true
      now.yes.clear()
      version = undefined
    } else if (!more.length) return void finish()
    open()
    look()
  }

  function look() {
    if (!run || run.ending || run.halted || (review && run.calm)) return
    const left = run.ready ? rest() : [...rest(), { collection: 'device', id: 'drafts', stuck: false }]
    if (!left.length) {
      if (!run.calm) void closeThenFinish(run)
      return
    }
    say({ state: run.asked || left.every(item => item.stuck) ? 'asking' : 'saving', reachable: online(), left })
  }

  function hear() {
    if (!run || run.heard) return
    const now = run
    now.heard = true
    queueMicrotask(() => {
      now.heard = false
      if (run === now) look()
    })
  }

  return {
    press(): Promise<boolean> {
      if (run) return run.done
      let answer: (left: boolean) => void = () => {}
      const done = new Promise<boolean>(resolve => { answer = resolve })
      run = { done, answer, off: [], asked: false, ending: false, halted: false, heard: false, calm: false, ready: false, yes: new Set() }
      const now = run
      void flush().catch(() => {}).then(() => {
        now.ready = true
        if (run === now) look()
      })
      askLater()
      run.off.push(watch(hear), () => now.stop?.(), later(look, SHOW_AFTER_MS))
      return done
    },
    stay(): Promise<boolean> {
      const done = run?.done ?? Promise.resolve(false)
      if (run && !run.ending) close(false)
      return done
    },
    resume() {
      if (!run?.halted) return
      run.halted = false
      run.yes.clear()
      changed = false
      look()
    },
    lose(): Promise<boolean> {
      const done = run?.done ?? Promise.resolve(false)
      if (!run || run.ending) return done
      const now = run
      for (const item of named ?? unsaved()) now.yes.add(item.history ? historyOf(item) : keyOf(item))
      if (!closeUp || now.halted) void finish()
      else {
        say({ state: 'saving', reachable: true, left: [] })
        askLater()
        void closeThenFinish(now)
      }
      return done
    },
  }
}

export type EndOptions = {
  ask(signal: AbortSignal): Promise<{ ok: boolean; status: number }>
  hold(until: Promise<void> | null): void
  onSignedOut(fn: (() => void) | null): void
  out(gone: boolean): Promise<boolean>
  failed(status?: number): void
  alone?: () => boolean
}

export async function endSession({ ask, hold, onSignedOut, out, failed, alone = () => true }: EndOptions): Promise<Ended> {
  let goOn = () => {}
  hold(new Promise(resolve => { goOn = resolve }))
  const over = { ok: true, status: 401 }
  const heard = new Promise<{ ok: boolean; status: number }>(resolve => onSignedOut(() => resolve(over)))
  const answer = await Promise.race([heard, ask(AbortSignal.timeout(SIGN_OUT_WITHIN_MS)).catch(() => null)])
  if (answer?.ok || answer?.status === 401 || answer?.status === ANOTHER_ACCOUNT) {
    return out(!answer.ok)
  }
  hold(null)
  onSignedOut(answer || !alone() ? null : () => void out(false))
  goOn()
  if (!answer) return 'unreachable'
  failed(answer.status)
  return false
}

export function otherDrafts(storage: DeviceStorage | null, person: string, active: string): Unsaved[] {
  if (!storage) return []
  const other = [person, ...joinedKeys(storage, person)].some(key => key !== active && keptOn(storage, key, namedDrafts).some(row => row.items.length))
  return other ? [{ collection: 'tabs', id: 'other', stuck: true }] : []
}

export const unreadHere = (storage: DeviceStorage | null, account: string, tabs: readonly string[]): Kept[] => (storage ? keptOn(storage, account, namedDrafts).filter(({ parts, unread }) => unread && !tabs.includes(tabOf(account, parts) ?? '')) : [])

export function forgetDrafts(storage: DeviceStorage | null | undefined, account: string, counted: readonly Kept[] = []) {
  endDrafts()
  if (!storage) return
  markLeft(storage, account, true)
  try {
    for (const list of ['back', 'sent']) storage.removeItem(PREFIX + list)
    dropKept(storage, account, namedDrafts, counted)
  } catch {}
  try {
    forgetChoicesAndWords(storage, account)
    wipeText(storage, account)
  } catch {}
}

export function forgetHere(storage: DeviceStorage | null | undefined, account: string) {
  endDrafts()
  try {
    if (storage) {
      forgetChoicesAndWords(storage, account)
      wipeText(storage, account)
    }
  } catch {}
}

export async function tidyDrafts(storage: DeviceStorage | null | undefined, account: string, tab: string, locks: TabLocks | null): Promise<void> {
  if (storage) await whenAlone(account, tab, locks, () => moveOlder(storage, account))
}
