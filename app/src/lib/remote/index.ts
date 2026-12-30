import { createMembers } from './members.ts'
import { joinedKeys, removeMissing, showNotices } from './removed.ts'
import { forgetOtherPerson } from './lastPerson.ts'
import { OWN_KEYS, choosePlace, deviceKey, namedLink, naming, namingUpload, placesOf, rememberPlace, staysHere, type Page } from './workspaces.ts'
import { createTakenOut } from './takenOut.ts'
import { freshState, getState, subscribe, update } from '../store.ts'
import type { AppState } from '../store.ts'

type Patch = Partial<AppState>
import { LOGIN, loginAddress, slugShaped, workspaceAddress } from '../address.ts'
import { createClient } from './client.ts'
import type { Client, PrefetchedSnapshot, StreamSourceClass, SyncResponse } from './client.ts'
import { createApi, refusedForNow } from './api.ts'
import { createSaver, stillChecking } from './documents.ts'
import type { SaveEvent, Saver } from './documents.ts'
import type { Keeper, KeptLocks } from './kept.ts'
import type { Unsaved, createLeave } from './leave.ts'
import type { TabChannel, TabLocks, Tabs } from './tabs.ts'
import type { Handover } from './takeover.ts'
import type { DraftStore } from './drafts.ts'
import { lastSeq, snapshotCache } from './cache.ts'
import { KEPT_PREFIX } from './stored.ts'
import { LEADS_FOR_MS, LEFT_MARK, NEW_TAB, PLACE, PREFIX, clearSnapshots, isLeft, leadOf, markLeft, startUnmarked, unlessLeft } from './device.ts'
import { browserStorage, draftedOn, flushDrafts, hasAside, keepDrafts, ownerOf, storedDrafts } from './drafts.ts'
import { OWNERS, REST } from './owners.ts'
import { FRESH_WITHIN_MS, addressesNow, doorsFrom, said, tagged } from './doors.ts'
import type { Door } from './doors.ts'
import { createLive, liveSource, useLive } from './live.ts'
import type { LiveSession } from './liveView.ts'
import { createSaveState, currentSaveState, showSaveState } from './saveState.ts'

export { remoteMode } from '../mode.ts'
export { ApiError, createApi, newRequestId } from './api.ts'
export { followRun } from './follow.ts'
export { same } from './records.ts'
export { currentSaveState, useSaveState } from './saveState.ts'

type PageFetch = (url: string, init: RequestInit) => Promise<SyncResponse>

type PageStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

interface Where {
  pathname: string
  search: string
  hash: string
}

interface SessionAnswer {
  alone?: boolean
  invites?: true
  invited?: true
  signIn?: string
  account: { id: string, email: string }
  workspace: { slug: string, name: string } | null
}

interface RefusalBody {
  error?: { code?: string, message?: string, suggestion?: string | null }
}

interface WorkspaceChanges {
  create?: true
  name?: string
  slug?: string
}

type SaveWorkspaceAnswer =
  | { ok: true, workspace: { slug: string, name: string } }
  | { ok: false, code: string, message: string, suggestion?: string | null }

type StartAnswer =
  | { state: 'signed-in', client: Client }
  | { state: 'signed-out' }
  | { state: 'unavailable', status: number }

interface StartOptions {
  fetch?: PageFetch
  EventSource?: StreamSourceClass
  base?: string
  leave?: (path: string) => void
  here?: () => Where
  replaceAddress?: (path: string) => void
  onSignOutFailed?: (status?: number) => void
  onStorageFull?: () => void
  indexedDB?: IDBFactory | null | undefined
  storage?: PageStorage | null
  handover?: Promise<Handover> | null
  app?: string
  pause?: (ms: number) => Promise<unknown>
  locks?: TabLocks | null
  channel?: (name: string) => TabChannel | null
}

let client: Client | null = null
let saver: Saver | null = null
const KEPT_WITHIN_MS = 2000
const TAKE_OVER_WITHIN_MS = 1500
const LOGOUT = '/logout'
const LEAVING = 'x-legan-leaving'
const CLEAR_WITHIN_MS = 500
const SESSION_WITHIN_MS = 5000
const COVERED_WITHIN_MS = 13_000
const FREE_WITHIN_MS = 2000
const leavePart = () => import('./leave.ts')

const pageApp = (): string => Object.entries(tagged().places).find(([, origin]) => origin === location.origin)?.[0] ?? ''

function openHandover(): Promise<Handover> | null {
  const { places, others, late: left } = tagged()
  const app = pageApp()
  const late = [...(OWNERS.some(([product]) => product === app) ? Object.values(places) : []), ...left].flatMap(origin => (origin && origin !== location.origin && !others.includes(origin) ? [origin] : []))
  return others.length || late.length ? import('./takeover.ts').then(m => m.handover([
    ...others.map(origin => ({ at: new URL(origin).host, ask: m.openKept(origin, { asker: 'taking' }).ask })),
    ...late.map(origin => {
      let kept: ReturnType<typeof m.openKept> | null = null
      return { at: new URL(origin).host, late: true, closed: left.includes(origin), ask: (question: object) => (kept ??= m.openKept(origin, { asker: 'taking' })).ask(question) }
    }),
  ], app)) : null
}
const hasKept = (storage: PageStorage | null, account: string) => Array.from({ length: storage?.length ?? 0 }, (_, i) => storage!.key(i)).some(key => key?.startsWith(`${KEPT_PREFIX}${account}.`))
const saveListeners = new Set<(event: SaveEvent) => void>()
const RESTORE_AFTER_MS = 1000
let restoreEdits = () => {}
const START_RETRIES = [1000, 2500]
const refusedAtStart = (status: number) => status === 0 || status >= 500 || status === 408 || status === 429
const unheard: SaveEvent[] = []
const hear = (event: SaveEvent) => {
  if (saveListeners.size) for (const fn of saveListeners) fn(event)
  else if (event.status !== 'saved') unheard.push(event)
}
type Leaver = ReturnType<typeof createLeave>

const sent = new Set<Unsaved>()
const sentWatchers = new Set<() => void>()
function counted<T>(item: Pick<Unsaved, 'collection' | 'id'>, answer: Promise<T>, done: (answer: { value: T } | { error: unknown }) => boolean): Promise<T> {
  const out = { ...item, stuck: false }
  const settle = (value: { value: T } | { error: unknown }) => {
    if (done(value)) sent.delete(out)
    else out.stuck = true
    for (const fn of sentWatchers) fn()
  }
  sent.add(out)
  answer.then(value => settle({ value }), (error: unknown) => settle({ error }))
  return answer
}

let signingOut: Promise<void> | null = null
let heardSignedOut: (() => void) | null = null
let sessionOver: ((path: string) => void) | null = null

const COVER = { state: 'saving' as const, reachable: true, left: [] }

const openChannel = (name: string): TabChannel | null => (typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null)

function leaveField() {
  const field = globalThis.document?.activeElement
  if (!field || field === document.body || !(field instanceof HTMLElement)) return
  field.blur()
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}
const held = <R>(send: (url: string, init: RequestInit) => Promise<R>) => (url: string, init: RequestInit): Promise<R> => (signingOut ? signingOut.then(() => send(url, init)) : send(url, init))

let signOutNow = async (_step: 'press' | 'stay' | 'lose'): Promise<boolean> => false
const OLD_DEFAULT_COLOR = '#E0785A'
let workspace: AppState['workspace'] | null = null
let saveNow = async (_changes: WorkspaceChanges): Promise<SaveWorkspaceAnswer> => ({ ok: false, code: 'signed_out', message: '' })

const namingStream = (page: Page, Source: StreamSourceClass): StreamSourceClass =>
  Source &&
  class extends Source {
    constructor(url: string, options: { withCredentials: boolean }) {
      super(namedLink(page, url, true), options)
      this.addEventListener('error', () => page.recheck?.())
    }
  }

function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] || '') + (words.length > 1 ? words[words.length - 1]?.[0] : '')).toUpperCase() || 'ME'
}

function nameFrom(email: unknown): string {
  const local = String(email || '').split('@')[0] || 'Me'
  return local.charAt(0).toUpperCase() + local.slice(1)
}

export async function startRemote({
  fetch = globalThis.fetch.bind(globalThis),
  EventSource = globalThis.EventSource,
  base = '/api',
  leave = path => location.replace(path),
  here = () => location,
  replaceAddress = path => history.replaceState(history.state, '', path),
  onSignOutFailed = () => {},
  onStorageFull = () => {},
  indexedDB = globalThis.indexedDB,
  storage = browserStorage(),
  handover = openHandover(),
  app = pageApp(),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
  locks = (globalThis.navigator?.locks as unknown as TabLocks | undefined) ?? null,
  channel = openChannel,
}: StartOptions = {}): Promise<StartAnswer> {
  shared = null
  signingOut = null
  heardSignedOut = null
  sessionOver = null
  sent.clear()
  let opened: Handover | null = null
  handover?.then(there => { opened = there }, () => {})
  const clear = (drafts: (part: typeof import('./leave.ts')) => unknown) => Promise.all([leavePart().then(drafts), clearSnapshots(indexedDB)]).catch(() => {})
  const askSession = () => fetch(`${base}/auth/session`, { headers: { 'x-legan-page-session': 'open' }, credentials: 'same-origin', cache: 'no-store' })
  const asked = askSession()
  const askSnapshot = (seq: number) => fetch(`${base}/sync/snapshot`, seq > 0 ? { credentials: 'same-origin', headers: { 'if-none-match': `W/"${seq}"` } } : { credentials: 'same-origin' })
  const hinted = indexedDB?.open ? lastSeq(indexedDB) : null
  let snapshot: PrefetchedSnapshot | null = hinted ? hinted.then(seq => askSnapshot(seq).then(res => ({ res, seq }))) : askSnapshot(0).then(res => ({ res, seq: 0 }))
  snapshot.catch(() => {})
  let res: SyncResponse | null = null
  for (let attempt = 0; ; attempt++) {
    try {
      res = await (attempt ? askSession() : asked)
    } catch {
      res = null
    }
    if (!refusedAtStart(res?.status ?? 0) || attempt >= START_RETRIES.length) break
    await pause(START_RETRIES[attempt] ?? 0)
  }
  if (!res) return { state: 'unavailable', status: 0 }
  let selected: Page | null = null
  let membership: ReturnType<typeof placesOf> = null
  let missed = false
  const slug = here().pathname.split('/')[1] ?? ''
  if (res.status === 409 && (await res.json().catch(() => null) as RefusalBody | null)?.error?.code === 'workspace_needed') {
    const list = await fetch(`${base}/auth/workspaces`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null)
    const places = list?.status === 200 && placesOf(await list.json().catch(() => null))
    if (!places) return { state: 'unavailable', status: list?.status ?? 0 }
    membership = places
    const choice = choosePlace(places, slug, storage)
    if (!choice.place) {
      await removeMissing(storage, indexedDB, places)
      leave(loginAddress(here()))
      return { state: 'signed-out' }
    }
    missed = choice.missed
    selected = { person: places.person, workspace: choice.place.id }
    fetch = naming(selected, fetch)
    snapshot = null
    res = await askSession().catch(() => null)
    if (!res) return { state: 'unavailable', status: 0 }
  }
  if (res.status === 401) {
    await leavePart().then(m => m.sweepDrafts(storage, null, locks as LockManager | null, indexedDB)).catch(() => {})
    leave(loginAddress(here()))
    return { state: 'signed-out' }
  }
  if (res.status !== 200) return { state: 'unavailable', status: res.status }
  const answer = (await res.json()) as SessionAnswer
  const { account } = answer
  if (selected && selected.person !== account.id) return { state: 'unavailable', status: 401 }
  if (selected && membership?.workspaces.find(entry => entry.id === selected.workspace)?.slug !== answer.workspace?.slug) return { state: 'unavailable', status: 409 }
  const page: Page = selected ?? { person: account.id }
  if (!selected) fetch = naming(page, fetch)
  const different = answer.workspace && slug && slug !== 'app' && slug !== answer.workspace.slug
  if (!selected && (different || (storage && joinedKeys(storage, account.id).length))) {
    const list = await fetch(`${base}/auth/workspaces`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null)
    const places = list?.status === 200 && placesOf(await list.json().catch(() => null))
    if (places && places.person === account.id) membership = places
    missed = !!different && !membership?.workspaces.some(w => w.own && w.oldSlugs?.includes(slug))
  }
  if (membership) await removeMissing(storage, indexedDB, membership)
  showNotices(storage, account.id, missed)
  forgetOtherPerson(storage, account.id)
  const key = deviceKey(account.id, page.workspace)
  EventSource = namingStream(page, EventSource)
  shared = createSharedApi(page, EventSource)
  const tab = crypto.getRandomValues(new Uint32Array(3)).join('-')
  const marks = [`${PLACE}${key}.${tab}`, `${NEW_TAB}${said('legan-places') ? 'split' : 'one'}.${key}.${tab}`]
  if (key !== account.id) marks.push(`${PREFIX}changes.${account.id}.${tab}`)
  for (const name of marks) void locks?.request(name, {}, () => new Promise(() => {})).catch(() => {})
  const goingOn = !(await startUnmarked(storage, account.id, locks))
  const left = () => isLeft(storage, account.id)
  const kept = storage && unlessLeft(storage, account.id)
  if (!answer.workspace) {
    leave(loginAddress(here()))
    return { state: 'signed-out' }
  }
  const moveTo = (slug: string) => {
    const where = here()
    const target = workspaceAddress(slug, where)
    if (target !== where.pathname + where.search + where.hash) replaceAddress(target)
  }
  rememberPlace(storage, account.id, page.workspace)
  if (missed) {
    replaceAddress('/' + answer.workspace.slug)
  } else moveTo(answer.workspace.slug)
  const joined = page.workspace && page.workspace !== account.id ? page.workspace : null
  const roleIn = (places: typeof membership) => (joined ? places?.workspaces.find(entry => entry.id === joined)?.role ?? 'Member' : 'Owner')
  const info = { name: nameFrom(account.email), workspace: answer.workspace.name, ...(joined ? { me: account.id } : { email: account.email }) }
  const session = { ...getState().session, email: account.email, invited: answer.invited === true }
  const start = freshState(info)
  workspace = { ...start.workspace, isShared: answer.alone !== true, role: roleIn(membership), name: answer.workspace.name, slug: answer.workspace.slug }
  const entries = (places: NonNullable<typeof membership>) => places.workspaces.map(({ id, name, slug, role, own }) => ({
    id, name, slug, role, initials: initialsOf(name), current: id === (page.workspace ?? account.id), ...(own && { own }),
  }))
  update({ ...start, workspace, workspaceInvites: answer.invites === true, workspaces: membership ? entries(membership) : [], session: { ...session, me: start.session.me, signedIn: true, newAccount: false }, ...(goingOn && { leaving: COVER }) })
  const drafts: DraftStore = { getState, update: next => update(next as Patch), subscribe }
  let running = false
  const askThere = (ask: (there: Handover) => Promise<unknown>) => handover && Promise.race([handover.then(ask).catch(() => {}), pause(TAKE_OVER_WITHIN_MS)])
  const bring = (only?: 'late') => key === account.id && askThere(there => there.bring({ account: key, storage: kept!, running: () => (running ? drafts : null), ...(only && { only }) }))
  if (handover && storage) await bring()
  if (kept && hasAside(kept, key)) await import('./takeover.ts').then(m => m.putBackAlone(kept, key, tab, locks)).catch(() => {})
  running = true
  const useless = (key: string) => {
    const on = draftedOn(key)
    return !!on && !!client?.gone(...on)
  }
  const stopDrafts = keepDrafts({ store: drafts, storage: kept, account: key, locks, useless, onFull: onStorageFull })
  const stopWorkspace = subscribe(() => {
    const shown = getState().workspace
    if (shown && shown.isShared === workspace!.isShared && shown.role === workspace!.role && shown.name === workspace!.name && shown.slug === workspace!.slug && shown.color !== OLD_DEFAULT_COLOR) return
    update(s => {
      const { color, ...kept } = s.workspace ?? workspace!
      return { workspace: { ...kept, isShared: workspace!.isShared === true, role: workspace!.role!, ...(color && color !== OLD_DEFAULT_COLOR && { color }), name: workspace!.name, slug: workspace!.slug, initials: workspace!.initials } }
    })
  })
  saveNow = async ({ create, ...changes }) => {
    let out
    try {
      out = await fetch(`${base}/auth/workspace`, {
        method: create ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(changes),
      })
    } catch {
      return { ok: false, code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.' }
    }
    const body = await out.json().catch(() => null)
    if (!out.ok) {
      if (out.status === 401) sessionOver?.(loginAddress(here()))
      const error = (body as RefusalBody | null)?.error ?? {}
      return { ok: false, code: error.code ?? `http_${out.status}`, message: error.message ?? '', suggestion: error.suggestion ?? null }
    }
    const next = (body as { workspace?: { slug: string, name: string } } | null)?.workspace
    if (!slugShaped(next?.slug) || typeof next.name !== 'string') return { ok: false, code: 'invalid_response', message: '' }
    if (create) return { ok: true, workspace: next }
    const initials = next.name === workspace!.name ? workspace!.initials : initialsOf(next.name)
    workspace = { ...workspace!, name: next.name, slug: next.slug, initials }
    update(s => ({ workspace: { ...s.workspace, name: workspace!.name, slug: workspace!.slug, initials } }))
    moveTo(next.slug)
    return { ok: true, workspace: { slug: next.slug, name: next.name } }
  }

  const copy = snapshotCache(key, indexedDB, left)
  let keeper: Keeper | null = null
  let keeping: Promise<unknown> | null = null
  const keep = () => (keeping ??= !storage ? Promise.resolve() : import('./kept.ts').then(m => {
    keeper = started.keep(queue => m.keepChanges(queue, { storage: kept!, account: key, tab, locks: locks as KeptLocks | null, tell: askedChanges => update({ askedChanges }), onFull: onStorageFull }))
    return keeper.taken
  }).catch(() => {}))
  const takenOut = createTakenOut(() => !!getState()?.workspace.isShared)
  const started = createClient({
    store: { getState, update, subscribe },
    fetch: held(fetch as never) as typeof fetch,
    EventSource,
    base,
    defaults: () => {
      const all = freshState(info)
      return joined ? Object.fromEntries(OWN_KEYS.flatMap(key => (key in all ? [[key, all[key]]] : []))) : all
    },
    ...(joined && { shownWithout: { ...start, workspace }, staysHere: (change: { collection: string; id: string }) => staysHere(change, workspace?.role) }),
    takenOut,
    snapshot,
    cache: copy,
    draftOwner: key,
    shared: workspace.isShared,
    onShared: () => {
      if (started.status === 'stopped' || workspace!.isShared) return
      workspace = { ...workspace!, isShared: true }
      update(s => ({ workspace: { ...s.workspace, isShared: true } }))
    },
    before: hasKept(storage, key) ? () => Promise.race([keep(), pause(KEPT_WITHIN_MS).then(() => { throw stillChecking() })]) : null,
    log: (event, fields) => console.warn(event, fields),
  })
  if (handover && storage) subscribe(() => {
    if (started.status === 'stopped' || !opened?.freed(getState())) return
    flushDrafts()
    void bring()
  })
  let leaving = false
  let tabs: Tabs | null = null
  let wiped = false
  let logout = LOGOUT
  const cleared = () => (copy ? Promise.race([copy.clear().catch(() => {}), pause(CLEAR_WITHIN_MS)]) : null)
  const goTo = (path: string) => {
    if (heardSignedOut) return heardSignedOut()
    if (leaving) return
    leaving = true
    const go = () => leave(path === LOGOUT ? logout : path)
    if (path !== LOGOUT && (left() || halted !== null)) path = LOGIN
    if (path === LOGOUT) {
      started.stop()
      return go()
    }
    leaveField()
    cover(true)
    if (left()) return void forgetOrKeep().then(cleared).then(go)
    void saver?.hide()
    started.stop()
    const done = cleared()
    if (done) void done.then(go)
    else go()
  }
  let coveredFromStart = goingOn
  const unasked = (m: typeof import('./leave.ts')) => !coveredFromStart && !tabs?.agreed() && !agreed && mine(m, !flushDrafts()).length > 0
  const forgetOrKeep = () => leavePart().then(async m => {
    if (unasked(m)) await locks?.request(leadOf(account.id), { mode: 'shared', signal: AbortSignal.timeout(FREE_WITHIN_MS) }, () => {}).catch(() => {})
    if (unasked(m)) {
      markLeft(storage, account.id, false)
      void saver?.hide()
      return started.stop()
    }
    if (await askServer() !== 'over' || !left()) return started.stop()
    started.stop()
    wiped = true
    saver?.stop()
    m.forgetHere(storage, account.id)
  }).catch(() => started.stop())
  sessionOver = goTo
  const goToLogin = () => goTo(loginAddress(here()))
  started.onStatus(status => {
    if (status === 'signed-out') goToLogin()
    if (status === 'stopped') {
      stopWorkspace()
      stopDrafts()
      update(s => ({ session: { ...s.session, email: undefined } }))
      tabs?.stop()
      globalThis.removeEventListener?.('pageshow', checkPage)
      globalThis.document?.removeEventListener('visibilitychange', checkPage)
    }
  })

  let checking: Promise<void> | null = null
  const reload = () => {
    if (leaving || wiped || started.status === 'stopped') return
    leaving = true
    leaveField()
    cover(true)
    started.stop()
    saver?.stop()
    const where = here()
    leave(where.pathname + where.search + where.hash)
  }
  const checkMembership = async () => {
    const list = await fetch(`${base}/auth/workspaces`, { credentials: 'same-origin', cache: 'no-store' })
    if (list.status !== 200) return
    const places = placesOf(await list.json())
    if (!places || places.person !== account.id || leaving || wiped || started.status === 'stopped') return
    if (!page.workspace) {
      if (places.workspaces.some(w => !w.own)) reload()
      return
    }
    if (places.workspaces.some(w => w.id === page.workspace)) {
      const role = roleIn(places)
      workspace = { ...workspace!, role }
      update(s => ({ workspaces: entries(places), workspace: s.workspace.role === role ? s.workspace : { ...s.workspace, role } }))
      return
    }
    leaving = true
    leaveField()
    cover(true)
    const { issueDrafts, composerDrafts } = getState()
    started.stop()
    saver?.stop()
    const where = here()
    try {
      await removeMissing(storage, indexedDB, places, { workspace: page.workspace, drafts: { issueDrafts, composerDrafts } })
    } finally {
      leave(where.pathname + where.search + where.hash)
    }
  }
  page.reload = reload
  page.recheck = () => {
    if (checking || leaving || wiped || started.status === 'stopped') return
    checking = checkMembership().catch(() => {}).finally(() => { checking = null })
  }
  const checkPage = (event: Event) => {
    if (globalThis.document?.visibilityState === 'hidden') return
    if (!page.workspace && event?.type === 'pageshow' && !('persisted' in event && event.persisted)) return
    page.recheck?.()
  }
  globalThis.addEventListener?.('pageshow', checkPage)
  globalThis.document?.addEventListener('visibilitychange', checkPage)

  let counted: import('./onDevice.ts').Kept[] = []
  const out = async (late = false) => {
    if (wiped) return
    wiped = true
    tabs?.over()
    started.stop()
    saver?.stop()
    await Promise.all([late ? Promise.all([leavePart().then(m => m.forgetDrafts(storage, account.id)), cleared()]).catch(() => {}) : clear(m => m.forgetDrafts(storage, account.id, key === account.id ? counted : [])), askThere(there => there.forget(account.id, storage)), ...nextDoors.map(door => door.forget())])
    heardSignedOut = null
    goTo(late ? LOGIN : LOGOUT)
  }
  const resume = (unmark: boolean) => {
    if (unmark) markLeft(storage, account.id, false)
    if (left()) return
    flushDrafts()
    keeper?.save()
  }
  globalThis.addEventListener?.('storage', event => {
    if (event.key !== LEFT_MARK + account.id || wiped || leaving) return
    if (event.newValue === null) resume(false)
    else if (left()) tabs?.coverSelf()
  })
  const saveAll = () => {
    keeper?.save()
    void saver?.flushAll()
  }
  const mine = (m: typeof import('./leave.ts'), all: boolean) => {
    const stored = storedDrafts(storage, key)
    const state = getState()
    const now = <T,>(kept: Record<string, T>, typed: Record<string, T> | undefined, ours: (key: string) => boolean) => ({ ...(all && kept), ...Object.fromEntries(Object.entries(typed ?? {}).filter(([key]) => key in kept || (all && ours(key)))) })
    const composerDrafts = now(stored.composerDrafts, state.composerDrafts, key => app !== REST || ownerOf(key) === REST)
    const issueDrafts = now(stored.issueDrafts, state.issueDrafts, () => true)
    return m.unsavedIn({ ...state, composerDrafts, issueDrafts }, started, saver, false, sent)
  }
  const heardFrom = (fn: () => void) => {
    sentWatchers.add(fn)
    globalThis.addEventListener?.('storage', fn)
    const offs = [() => sentWatchers.delete(fn), () => globalThis.removeEventListener?.('storage', fn), subscribe(fn), started.onQueue(fn), saver?.onChange(fn)]
    return () => offs.forEach(off => off?.())
  }
  const commit = () => { leaveField(); void saver?.flushAll() }
  const cover = (on: boolean) => {
    if (!on && leaving) return
    if (!on) coveredFromStart = false
    if (on ? !getState().leaving : !pressed) update({ leaving: on ? COVER : null })
  }
  let part: typeof import('./leave.ts') | null = null
  const opensTabs = (m: typeof import('./leave.ts')) => {
    if (tabs) return tabs
    part = m
    tabs = m.createTabs({
      account: account.id,
      tab,
      channel: channel(`legan.tabs.${account.id}`),
      locks,
      commit,
      ready: () => { restoreEdits(); return Promise.all([keep(), started.whenChecked()]).then(saveAll) },
      left: () => mine(m, !flushDrafts()),
      watch: heardFrom,
      cover,
      session: askServer,
      ended: goToLogin,
      resume,
    })
    if (goingOn || left()) tabs.coverSelf()
    return tabs
  }
  const askServer = (): Promise<'over' | 'alive' | 'unknown'> => fetch(`${base}/auth/session`, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(SESSION_WITHIN_MS) }).then(res => (res.status === 401 ? 'over' : res.status === 200 ? 'alive' : 'unknown'), () => 'unknown')
  const outUnlessLate = async (gone: boolean): Promise<boolean> => {
    if (halted !== null || (tabs!.leads() && nextDoors.every(door => door.leads()) && (!marked || left()))) {
      await out(gone || (halted !== null && Date.now() - halted > LEADS_FOR_MS))
      return true
    }
    heardSignedOut = null
    if (await askServer() !== 'over') return false
    goTo(LOGIN)
    return true
  }
  let agreed = false
  let marked = false
  let halted: number | null = null
  let pressed = false
  let leaver: Promise<Leaver> | null = null
  const nextDoors: import('./nextDoor.ts').NextDoor[] = []
  let presses = 0
  const toLeave = () => (leaver ??= leavePart().then(m => {
    const own = opensTabs(m)
    const doorTo = (there: Door) => m.nextDoor({ ...there, old: there.here !== undefined, account: account.id, tab, session: askServer, named: m.namedDrafts, took: async (place, text) => opened?.took(new URL(there.origin).host, place, text) ?? false })
    if (app && !nextDoors.length) nextDoors.push(...doorsFrom(app, tagged()).map(doorTo))
    void pause(RESTORE_AFTER_MS).then(() => { for (const door of nextDoors) door.cameBack() })
    const tabs = m.withNextDoors(own, location.origin, nextDoors)
    const addNew = async () => {
      if (!app) return
      const press = ++presses
      const now = await Promise.race([addressesNow(fetch).catch(() => null), pause(FRESH_WITHIN_MS).then(() => null)])
      if (!now || press !== presses) return
      await Promise.all(doorsFrom(app, now).filter(({ origin }) => nextDoors.every(door => door.at !== origin)).map(there => tabs.add(doorTo(there))))
    }
    return { m, own, tabs, addNew }
  }).then(({ m, own, tabs, addNew }) => m.createLeave({
    flush: () => {
      for (const item of sent) if (item.stuck) sent.delete(item)
      restoreEdits()
      return Promise.all([tabs.begin(), addNew(), keep(), started.whenChecked(), bring()]).then(() => pause(0)).then(saveAll)
    },
    unsaved: () => {
      flushDrafts()
      counted = m.unreadHere(storage, key, own.answered())
      const onDevice = [...m.otherDrafts(storage, account.id, key), ...counted.flatMap(({ items }) => items), ...(opened?.left(nextDoors.filter(door => door.answers()).map(door => new URL(door.at).host)) ?? []), ...(saver?.leftIds() ?? []).map(id => ({ collection: 'documents', id, stuck: true })), ...(keeper?.elsewhere(own.answered()) ? [{ collection: 'tabs', id: 'other', stuck: true }] : [])]
      return m.together(mine(m, true), onDevice, tabs.left())
    },
    online: () => currentSaveState().online,
    watch: fn => {
      const offs = [heardFrom(fn), tabs.onChange(fn)]
      return () => offs.forEach(off => off())
    },
    close: () => tabs.close().then(commit),
    open: tabs.open,
    stayed: () => { presses++; tabs.stay() },
    show: leaving => update({ leaving: leaving?.state === 'offline' && client?.endsWithPage() ? { ...leaving, endsWithPage: true } : leaving }),
    end: async () => {
      if (!tabs.leads()) return outUnlessLate(true)
      agreed = true
      halted = null
      const named = answer.signIn !== undefined
      const markHere = async () => {
        markLeft(storage, account.id, true)
        marked = left()
        await Promise.all(nextDoors.map(door => door.mark(true)))
      }
      if (!named) {
        await markHere()
        void copy?.clear().catch(() => {})
      }
      const mark = crypto.randomUUID()
      logout = answer.signIn === undefined ? `${LOGOUT}?by=${mark}` : `${LOGOUT}?ended`
      const ended = await m.endSession({
        ask: signal => fetch(`${base}/auth/sign-out`, { method: 'POST', headers: { 'content-type': 'application/json', ...(answer.signIn === undefined ? { [LEAVING]: mark } : { 'x-legan-page-session': answer.signIn }) }, credentials: 'same-origin', body: '{}', signal }),
        hold: until => { signingOut = until },
        onSignedOut: fn => { heardSignedOut = fn },
        out: async gone => {
          if (named && tabs.leads()) await markHere()
          return outUnlessLate(gone)
        },
        failed: onSignOutFailed,
        alone: tabs.alone,
      })
      if (ended === true) return true
      if (!named) for (const door of nextDoors) void door.mark(false)
      agreed = false
      const led = tabs.leads()
      halted = ended === 'unreachable' && led ? Date.now() : null
      resume(led && !named)
      if (!led) void pause(0).then(() => { if (left()) own.coverSelf() })
      return ended
    },
  })))
  signOutNow = async step => {
    if (leaving) return false
    if (step === 'press') {
      pressed = true
      void saver?.flushAll()
    }
    if (step === 'stay' && !signingOut) heardSignedOut = null
    return toLeave().then(leaver => leaver[step]()).then(gone => {
      if (gone) return gone
      pressed = false
      if (tabs?.covered()) cover(true)
      return gone
    }, () => {
      leaver = null
      pressed = false
      onSignOutFailed()
      return false
    })
  }
  subscribe(() => {
    if (getState().session.signedIn) return
    update(s => ({ session: { ...s.session, signedIn: true } }))
    void signOutNow('press')
  })

  for (let attempt = 0; ; attempt++) {
    try {
      if (!(await started.start())) {
        goToLogin()
        return { state: 'signed-out' }
      }
      break
    } catch (error) {
      const thrown = (error as { status?: unknown } | null | undefined)?.status
      const status = typeof thrown === 'number' && Number.isInteger(thrown) ? thrown : 0
      if (refusedAtStart(status) && attempt < START_RETRIES.length) {
        await pause(START_RETRIES[attempt] ?? 0)
        continue
      }
      started.stop()
      console.warn('remote.start_failed', { error: String(error) })
      return { state: 'unavailable', status }
    }
  }
  client = started
  saver = createSaver({ client: started, api: api(), emit: hear, storage: kept, account: key, tab, locks, takenOut })
  showSaveState(createSaveState({ client: started, saver }))
  let restored = false
  const restoring = saver
  restoreEdits = () => {
    if (restored) return
    restored = true
    void restoring.restore().catch(() => {})
  }
  const restoreLater = () => setTimeout(restoreEdits, RESTORE_AFTER_MS)
  const drawn = () => {
    void keep()
    if (goingOn) void pause(COVERED_WITHIN_MS).then(() => {
      if (tabs || leaving) return
      resume(true)
      cover(false)
    })
    void toLeave().catch(() => { leaver = null })
    void leavePart().then(m => m.sweepDrafts(storage, account.id, locks as LockManager | null, indexedDB).then(() => m.clearOthers(indexedDB, account.id)).then(() => m.tidyDrafts(kept, key, tab, locks))).catch(() => {})
    restoreLater()
  }
  if (handover && storage) void pause(RESTORE_AFTER_MS).then(() => { if (!wiped && !leaving) void bring('late') })
  if (globalThis.document?.readyState === 'complete') drawn()
  else globalThis.addEventListener?.('load', drawn, { once: true })
  const hidden = (closing = false) => {
    if (wiped || signingOut) return
    if (closing) leaveField()
    if (closing && left() && part && unasked(part)) {
      markLeft(storage, account.id, false)
      flushDrafts()
    }
    keeper?.save()
    void saver!.hide(closing && leaving)
    if (closing && !leaving && !left()) void client?.closing()
  }
  globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hidden() })
  globalThis.addEventListener?.('pagehide', () => hidden(true))
  return { state: 'signed-in', client }
}

export const signOut = (step: 'press' | 'stay' | 'lose' = 'press') => signOutNow(step)

export const currentWorkspace = () => (workspace ? { slug: workspace.slug, name: workspace.name } : null)

export const saveWorkspace = (changes: WorkspaceChanges) => saveNow(changes)

export const remote = () => client

let shared: ReturnType<typeof createSharedApi> | null = null
function createSharedApi(page?: Page, source?: StreamSourceClass) {
  const send = (url: string, init: RequestInit) => globalThis.fetch(url, init)
  const fetch = page ? held(naming(page, send)) : send
  const onSignedOut = () => (heardSignedOut ? heardSignedOut() : sessionOver ? sessionOver(loginAddress(location)) : location.replace(loginAddress(location)))
  const made = createApi({
    fetch,
    ...(page && {
      XMLHttpRequest: namingUpload(page, globalThis.XMLHttpRequest),
      ...(page.workspace && { EventSource: source as typeof EventSource, link: (url: string) => namedLink(page, url) }),
    }),
    onSignedOut,
  })
  const { stop } = made.runs
  const { editSlide } = made.documents
  made.runs.stop = runId => counted({ collection: 'stops', id: runId }, stop(runId), answer => 'value' in answer || !refusedForNow(answer.error))
  made.documents.editSlide = (id, edit, options) => counted({ collection: 'documents', id }, editSlide(id, edit, options), answer => 'value' in answer && answer.value.status === 'saved')
  return { ...made, members: createMembers(fetch, onSignedOut) }
}
export const api = () => (shared ??= createSharedApi())

export const useLiveSession = <S extends LiveSession | null | undefined>(session: S) => useLive(liveSource(() => createLive({ api: api() })), session)

export function onConflict(collection: string, fn: Parameters<Client['onConflict']>[1]) {
  if (!client) return () => {}
  return client.onConflict(collection, fn)
}

export const saveDocument = (id: string, options?: Parameters<Saver['save']>[1]) => (saver ? saver.save(id, options) : Promise.resolve(null))

export function flushDocument(id: string): ReturnType<Saver['flush']>
export function flushDocument(id: string, until: { until: 'stored' }): ReturnType<Saver['stored']>
export function flushDocument(id: string, until?: { until: 'stored' }) {
  restoreEdits()
  if (until) return saver?.stored(id) ?? null
  return saver ? saver.flush(id) : Promise.resolve(null)
}

export function onDocumentSave(fn: (event: SaveEvent) => void) {
  saveListeners.add(fn)
  for (const event of unheard.splice(0)) fn(event)
  return () => saveListeners.delete(fn)
}

