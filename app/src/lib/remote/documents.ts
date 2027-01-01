import type { TakenOut } from './takenOut.ts'
import { retryWait } from './client.ts'
import { ApiError, newRequestId, refusedForNow } from './api.ts'
import { NEW_TAB, ONE_WRITER, PLACE, PREFIX, keysOf } from './device.ts'
import type { TabLocks } from './tabs.ts'
import type { Data } from './records.ts'
import { same } from './records.ts'
import { ASIDE, LEFT_PREFIX, documentPlaces, isData, isFull, isPlace, readPlace } from './stored.ts'
import type { Content, DraftStorage, KeptDocument, Place } from './stored.ts'
import { RUN_READS } from './runReads.ts'
import { documentText } from './typedText.ts'

export type SaveInput = { requestId: string; baseRev: number; newVersion?: true } & Content

export { ASIDE, LEFT_PREFIX, documentPlaces, readPlace } from './stored.ts'

type Held = { hold: number; fields: Data; baseRev: number; data: Data | null; base: Data; passed: boolean }

export type SaveAnswer = { status: string; rev: number; version?: { n: number } & Data }

type Refusal = { error: unknown; content: Content; baseRev: number | undefined; at: number; reason?: string; notice?: AbortController }

type Ask = { input: SaveInput; held: Held | null | undefined; n: number; movedOn?: boolean }

type Pin = { requestId: string; baseRev: number; fields: Data; title: unknown; kind: unknown; field: 'slides' | 'body' }

export type SaverClient = {
  busy(): boolean
  landing(collection: string, id: string, options?: { parked?: boolean }): Promise<boolean> | null
  idle(): Promise<unknown>
  held(collection: string, id: string): Held | null
  undone(collection: string, id: string): Held | null
  parked(collection: string, id: string): Data
  answering(collection: string, id: string): boolean
  current(collection: string, id: string): { data: Data | null; rev: number }
  copy(collection: string, id: string): { data: Data | null; rev: number } | null
  gone(collection: string, id: string): boolean
  restore(collection: string, id: string, fields: Data, sent?: Data[], baseRev?: number): boolean
  reached(collection: string, id: string, rev: number): Promise<unknown>
  sentText(collection: string, id: string, text: Data, baseRev: number, hold: number | null): (fate: 'landed' | 'refused' | 'conflict' | 'unknown', rev?: number) => void
  mayLand(collection: string, id: string, options?: { hold?: number | null; from?: number }): Data[]
  moveOnNow(collection: string, id: string): Promise<void>
  whenChecked(): Promise<void> | null
  typing(collection: string, id: string): boolean
  release(collection: string, id: string, sent?: Data, rev?: number, holdId?: number | null): void
  onHeld(fn: (collection: string, id: string, edited?: boolean) => void): () => void
}

export type SaverApi = { documents: { save(id: string, input: SaveInput & { undoes?: Record<string, string> }, options?: { keepalive?: boolean }): Promise<unknown> } }

export type SaveEvent = { id: string; status: string; error?: unknown; newVersion?: boolean; version?: SaveAnswer['version']; rev?: number; title?: unknown; at?: unknown; discard?: () => void; copyText?: string; partial?: boolean; signal?: AbortSignal }

export type DocumentSaveState = { state: 'waiting' | 'saving' | 'refused' | 'saved'; error: unknown }

export type SaverOptions = {
  client: SaverClient
  api: SaverApi
  emit?: (event: SaveEvent) => void
  delay?: number
  storeWithin?: number
  settleWithin?: number
  checkWithin?: number
  online?: (fn: () => void) => () => void
  retries?: number[]
  patience?: number
  wait?: ((ms: number) => Promise<unknown>) | undefined
  setTimer?(fn: () => void, ms: number): unknown
  clearTimer?(timer: unknown): void
  requestId?: () => string
  keepaliveBytes?: number
  storage?: DraftStorage | null
  account?: string | null
  tab?: string | null
  locks?: TabLocks | null
  now?: () => number
  takenOut?: TakenOut | null
}

export const stillChecking = () => Object.assign(new Error('Legan is still checking for changes from before this page opened, so nothing was sent. Try again in a moment.'), { code: 'still_checking' })
const COLLECTION = 'documents'
const textOf = (input: SaveInput): Data => ('slides' in input ? { slides: input.slides } : { body: input.body })
const intentOf = ({ requestId, baseRev, newVersion, ...content }: SaveInput): Content => content
const SET_ASIDE_MS = 150
const passed = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
const replayKey = (request: unknown) => `replay:${String(request)}`
export const KEEPALIVE_BYTES = 60_000
export const MOST_ASIDE = 10

const requestOf = (entry: KeptDocument | null | undefined) => entry?.requestId
const marked = (entry: KeptDocument | null | undefined) => typeof entry?.refused === 'string' && entry.refused
function refusalReason(error: unknown) {
  if (!(error instanceof ApiError) || !Number.isInteger(error.status) || error.status < 400 || error.status >= 500 || error.signedOut || error.status === 403 || refusedForNow(error)) return undefined
  return error.message && error.message !== error.code ? error.message : 'Legan gave no reason.'
}

async function openPlaces(locks: TabLocks, account: string, tab: string): Promise<(key: string) => boolean> {
  const others = async () => ((await locks.query()).held ?? []).map(({ name = '' }) => name)
  if ((await others()).some(name => name.startsWith(`${PLACE}${account}.`) && name !== `${PLACE}${account}.${tab}`)) await passed(SET_ASIDE_MS)
  const names = await others()
  const known = (id: string) => names.includes(`${PLACE}${account}.${id}`) || names.includes(`legan.visit.${id}`)
  const older = [`${PREFIX}changes.${account}.`, `${NEW_TAB}split.${account}.`, `${NEW_TAB}one.${account}.`].some(prefix => names.some(name => name.startsWith(prefix) && !known(name.slice(prefix.length))))
  const shared = LEFT_PREFIX + account
  return key => (key === shared ? older : names.includes(`${PLACE}${account}.${key.slice(shared.length + 1)}`))
}

function leftBehind(storage: DraftStorage | null, account: string | null, tab: string | null, locks: TabLocks | null) {
  const key = LEFT_PREFIX + account + (tab ? `.${tab}` : '')
  let last: { text: string | null; all: Place } | null = null
  const read = (): Place => {
    let text: string | null = null
    try {
      text = storage?.getItem(key) ?? null
    } catch {}
    if (last?.text !== text) last = { text, all: readPlace(storage, key) }
    return { ...last!.all }
  }
  const others = () => documentPlaces(storage, account).filter(place => place !== key)
  const attempt = (all: Place): { error: unknown } | null => {
    try {
      const text = Object.keys(all).length ? JSON.stringify(all) : null
      if (text === null) storage!.removeItem(key)
      else storage!.setItem(key, text)
      last = { text, all: { ...all } }
      return null
    } catch (error) {
      return { error }
    }
  }
  const write = (all: Place) => !attempt(all)
  const join = (all: Place, found: Place, mine: (id: string, entry: KeptDocument | null) => boolean) => {
    for (const [slot, entry] of Object.entries(found)) {
      const here = all[slot]
      if (here === undefined) all[slot] = entry
      if (!here || !entry || requestOf(here) === requestOf(entry) || same(here.content, entry.content)) continue
      const newer = !mine(slot, here) && (Number(entry.at) || 0) > (Number(here.at) || 0)
      const [first, second] = newer ? [entry, here] : [here, entry]
      all[slot] = first
      all[`${slot.split(ASIDE)[0]}${ASIDE}${String(requestOf(second))}`] = second
    }
    return all
  }
  function take(place: string, mine: (id: string, entry: KeptDocument | null) => boolean) {
    const text = storage!.getItem(place)
    if (text === null || !isPlace(text)) return
    const all = join(read(), readPlace(storage, place), mine)
    if (write(all)) return storage!.removeItem(place)
    storage!.removeItem(place)
    if (!write(all)) storage!.setItem(place, text)
  }
  const aside = (all: Place, id: string | null = null) => {
    const at = (slot: string) => Number(all[slot]?.at) || 0
    return Object.keys(all).filter(slot => slot.includes(ASIDE) && (id === null || slot.split(ASIDE)[0] === id)).sort((a, b) => at(a) - at(b))
  }
  return {
    all: read,
    everywhere: () => [key, ...others()].flatMap(place => Object.entries(readPlace(storage, place))),
    bring(mine: (id: string, entry: KeptDocument | null) => boolean, stopped: () => boolean): Promise<unknown> | null {
      if (!storage || !account || !tab || !others().length) return null
      const takeAll = (open: (place: string) => boolean) => { if (!stopped()) for (const place of others()) if (!open(place)) take(place, mine) }
      if (!locks) {
        takeAll(() => false)
        return null
      }
      return locks.request(ONE_WRITER, {}, async () => {
        await passed(0)
        takeAll(await openPlaces(locks, account, tab))
        await passed(0)
      })
    },
    keep(id: string, entry: KeptDocument, own: string | null = null, saved: (content: Content) => boolean = () => false): 'kept' | 'full' | 'unkept' {
      if (!storage || !account) return 'unkept'
      const all = read()
      const before = all[id]
      if (before && before.requestId !== own && before.requestId !== entry.requestId) all[id + ASIDE + String(before.requestId)] = before
      all[id] = entry
      for (const slot of aside(all, id)) {
        const content = all[slot]?.content
        if (!content || saved(content) || Object.entries(all).some(([other, kept]) => other !== slot && other.split(ASIDE)[0] === id && same(kept?.content, content))) delete all[slot]
      }
      for (const slot of aside(all, id).slice(0, -MOST_ASIDE)) if (!marked(all[slot])) delete all[slot]
      let refusal: { error: unknown } | null = null
      for (const slot of [...aside(all).filter(key => !marked(all[key])), null]) {
        refusal = attempt(all) && attempt({ ...all, [id]: { ...entry, base: null } })
        if (!refusal) return 'kept'
        if (slot !== null) delete all[slot]
      }
      return isFull(refusal?.error) ? 'full' : 'unkept'
    },
    done(request: string) {
      if (!storage || !account) return
      const all = read()
      const rest = Object.fromEntries(Object.entries(all).filter(([, entry]) => entry?.requestId !== request))
      if (Object.keys(rest).length !== Object.keys(all).length) write(rest)
    },
    put(id: string, entry: KeptDocument) {
      return !!storage && !!account && write({ ...read(), [id]: entry })
    },
    stamp(id: string) {
      return storage && account ? read()[id]?.requestId ?? null : null
    },
    forget(id: string, sent?: Content, older: string | null = null) {
      if (!storage || !account) return false
      const all = read()
      if (!(id in all)) return false
      const superseded = older !== null && all[id]?.requestId === older
      if (!superseded && sent && !same(all[id]?.content, sent)) return false
      delete all[id]
      write(all)
      return true
    },
  }
}

export function createSaver({
  client,
  api,
  emit = () => {},
  delay = 1500,
  storeWithin = 700,
  settleWithin = 10_000,
  checkWithin = 2000,
  online,
  retries = [1000, 3000, 8000, 15_000, 30_000],
  patience = 3,
  wait,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  requestId = () => newRequestId('save'),
  keepaliveBytes = KEEPALIVE_BYTES,
  storage = null,
  account = null,
  tab = null,
  locks = null,
  now = () => Date.now(),
  takenOut = null,
}: SaverOptions) {
  const retry = retryWait(online)
  const left = leftBehind(storage, account, tab, locks)
  const timers = new Map<string, unknown>()
  const storing = new Map<string, unknown>()
  const running = new Map<string, Promise<SaveAnswer | null>>()
  const pinned = new Map<string, Pin>()
  const titles = new Map<string, string>()
  const asking = new Map<string, Ask>()
  const sentOver = new WeakMap<SaveInput, Data>()
  const answers = new Set<(id: string, ask: Ask, result: SaveAnswer) => void>()
  let asks = 0
  const answered = new Map<string, { fields: Data; rev: number; hold: number | null; input: SaveInput }>()
  const stuck = new Map<string, unknown>()
  const watchers = new Set<(id: string, error: unknown) => void>()
  const waitingOn = new Map<string, unknown>()
  const doubted = new Set<string>()
  const touched = new Set<string>()
  const refusals = new Map<string, { [kind: string]: Refusal }>()
  let refusedCount = 0
  const wrote = new Map<string, { requestId: string; hold: number }>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const fn of [...listeners]) fn()
  }
  let stopped = false

  function pause(ms: number): { promise: Promise<unknown>; cancel(): void } {
    if (wait) return { promise: wait(ms), cancel() {} }
    let timer: unknown
    return {
      promise: new Promise<void>(resolve => {
        timer = setTimer(resolve, ms)
      }),
      cancel() {
        clearTimer(timer)
      },
    }
  }

  function cancel(id: string) {
    clearTimer(timers.get(id))
    if (timers.delete(id)) changed()
  }

  function schedule(id: string) {
    cancel(id)
    timers.set(id, setTimer(() => {
      timers.delete(id)
      void save(id).catch(() => {})
    }, delay))
    changed()
  }

  function store(id: string) {
    clearTimer(storing.get(id))
    storing.delete(id)
    const undone = client.undone(COLLECTION, id)
    const held = client.held(COLLECTION, id) ?? undone
    const draft = held && prepare(id, false, held)
    if (draft) keepDraft(id, held, undone ? { ...unsavedTitle(id), ...draft } : draft)
  }

  function unsavedTitle(id: string): { title?: unknown } {
    const own = wrote.get(id)
    const entry = own && left.all()[id]
    const title = entry?.requestId === own?.requestId ? entry?.content?.title : undefined
    return title === undefined || title === client.copy(COLLECTION, id)?.data?.['title'] ? {} : { title }
  }

  function storeSoon(id: string) {
    if (stopped || !storage || !account || storing.has(id)) return
    storing.set(id, setTimer(() => store(id), storeWithin))
  }

  function idFor(id: string, held: Held, content: Content) {
    const known = pinned.get(id)
    const { title } = content
    const kind = held.data!['kind'] ?? null
    const field = 'slides' in content ? 'slides' : 'body'
    if (known && known.baseRev === held.baseRev && known.title === title && known.kind === kind && known.field === field && same(known.fields, held.fields)) return known.requestId
    const next: Pin = { requestId: requestId(), baseRev: held.baseRev, fields: held.fields, title, kind, field }
    pinned.set(id, next)
    return next.requestId
  }

  function intended(id: string, data: Data): Content {
    const content: Content = data['kind'] === 'deck' ? { slides: data['slides'] ?? [] } : { body: data['body'] ?? [] }
    const title = titles.get(id) ?? client.parked(COLLECTION, id)['title']
    return typeof title === 'string' && title.trim() ? { ...content, title } : content
  }

  function sameEdit(id: string, a: Content | null | undefined, b: Content) {
    if (!a || !same(a.body, b.body) || !same(a.slides, b.slides)) return false
    if (a.title === b.title) return true
    const title = client.copy(COLLECTION, id)?.data?.['title']
    return (a.title ?? title) === (b.title ?? title)
  }

  function refusedAlready(id: string, content: Content, baseRev: number, kind = 'save') {
    const refusal = refusals.get(id)?.[kind]
    return !!refusal && (!!refusal.reason || refusal.baseRev === baseRev) && sameEdit(id, refusal.content, content)
  }

  function refuse(id: string, kind: string, error: unknown, content: Content, baseRev?: number, reason?: string) {
    refusals.get(id)?.[kind]?.notice?.abort()
    refusals.set(id, { ...refusals.get(id), [kind]: { error, content, baseRev, reason, at: ++refusedCount } })
    changed()
  }

  function notice(id: string, kind: string, request: unknown, held?: Held | null) {
    const refusal = refusals.get(id)![kind]!
    const { content } = refusal
    const controller = new AbortController()
    refusal.notice = controller
    const discard = () => {
      if (stopped || controller.signal.aborted || refusals.get(id)?.[kind] !== refusal) return
      if (held) {
        const current = client.held(COLLECTION, id)
        if (!current || current.hold !== held.hold || !sameEdit(id, intended(id, current.data!), content)) return
        cancel(id)
        titles.delete(id)
        pinned.delete(id)
        const own = wrote.get(id)
        if (own?.hold === current.hold && sameEdit(id, left.all()[id]?.content, content)) left.done(own.requestId)
        wrote.delete(id)
        client.release(COLLECTION, id, current.fields, undefined, current.hold)
      }
      if (!held && typeof request === 'string') left.done(request)
      delete refusals.get(id)![kind]
      controller.abort()
      changed()
    }
    const title = content.title ?? (held ? held.data : client.copy(COLLECTION, id)?.data)?.['title']
    const partial = 'slides' in content || (Array.isArray(content.body) && content.body.some(block => block?.type === 'picture'))
    emit({ id, status: 'error', title, error: new Error(refusal.reason), discard, copyText: held ? undefined : documentText(content), partial, signal: controller.signal })
  }

  function shownRefusal(id: string) {
    const all = refusals.get(id)
    if (!all) return null
    const held = client.held(COLLECTION, id) !== null
    const shown = Object.entries(all).filter(([kind]) => held || kind === 'kept' || kind.startsWith('replay:')).map(([, r]) => r)
    return shown.reduce<Refusal | null>((last, r) => (!last || r.at > last.at ? r : last), null)
  }

  function refusedHeld(id: string) {
    const held = client.held(COLLECTION, id)
    return !!held && refusedAlready(id, intended(id, held.data!), held.baseRev)
  }

  function prepare(id: string, newVersion: boolean, held: Held | null): SaveInput | null {
    const { data, rev } = held ? { data: held.data, rev: held.baseRev } : client.current(COLLECTION, id)
    if (!data) return null
    const content = intended(id, data)
    const ask = held && !newVersion ? idFor(id, held, content) : requestId()
    return { requestId: ask, baseRev: rev, ...content, ...(newVersion ? { newVersion: true as const } : {}) }
  }

  function giveUpOn(id: string, error: unknown) {
    stuck.set(id, error)
    for (const fn of [...watchers]) fn(id, error)
  }

  function textBefore(id: string, baseRev: number): Data | null {
    const held = client.held(COLLECTION, id)
    if (held?.baseRev === baseRev) return held.base
    const copy = client.copy(COLLECTION, id)
    return copy?.rev === baseRev ? copy.data : null
  }

  function withUndoes(id: string, input: SaveInput): SaveInput & { undoes?: Record<string, string> } {
    const before = takenOut && textBefore(id, input.baseRev)
    if (before) sentOver.set(input, before)
    const undoes = before && takenOut?.undoes(COLLECTION, id, before, textOf(input))
    return undoes ? { ...input, undoes } : input
  }

  async function send(id: string, input: SaveInput, { endless = true } = {}) {
    const whole = withUndoes(id, input)
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await api.documents.save(id, whole)
        } catch (error) {
          if (!refusedForNow(error) || !retries.length || stopped) throw error
          doubted.add(input.requestId)
          if (attempt === 0) {
            waitingOn.set(id, error)
            changed()
            emit({ id, status: 'waiting', error, newVersion: !endless })
          }
          if (attempt >= patience) {
            if (!endless) throw error
            if (!stuck.has(id)) giveUpOn(id, error)
          }
          await retry.until(pause(retries[Math.min(attempt, retries.length - 1)]!))
          if (stopped) throw error
        }
      }
    } finally {
      if (endless) stuck.delete(id)
      if (waitingOn.delete(id)) changed()
    }
  }

  function awaited<T>(id: string, run: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const hear = (which: string, error: unknown) => {
        if (which !== id) return
        watchers.delete(hear)
        reject(error)
      }
      watchers.add(hear)
      run.then(value => {
        watchers.delete(hear)
        resolve(value)
      }, error => {
        watchers.delete(hear)
        reject(error)
      })
      if (stuck.has(id)) hear(id, stuck.get(id))
    })
  }

  async function caughtUp(id: string, rev: number) {
    const settled = pause(settleWithin)
    try {
      await Promise.race([client.reached(COLLECTION, id, rev), settled.promise])
    } finally {
      settled.cancel()
    }
  }

  async function finish(id: string, input: SaveInput, held: Held | null | undefined, sending: Promise<unknown>, older: string | null = null): Promise<SaveAnswer> {
    const newVersion = !!input.newVersion
    let result: SaveAnswer
    const ask: Ask = { input, held, n: ++asks }
    asking.set(id, ask)
    const settle = client.sentText(COLLECTION, id, input, input.baseRev, held ? held.hold : null)
    try {
      result = (await sending) as SaveAnswer
    } catch (error) {
      if (asking.get(id) === ask) asking.delete(id)
      const forNow = refusedForNow(error)
      if (forNow) doubted.add(input.requestId)
      if (!forNow && pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
      const content = intentOf(input)
      const kind = newVersion ? 'version' : held ? 'save' : replayKey(input.requestId)
      const current = client.held(COLLECTION, id)
      const matches = held && current && current.hold === held.hold && sameEdit(id, intended(id, current.data!), content)
      const message = !stopped && (matches || (!held && !newVersion)) ? refusalReason(error) : undefined
      const signedOut = error instanceof ApiError && error.signedOut
      if (signedOut) waitingOn.set(id, error)
      else if (!forNow && !stopped) refuse(id, kind, error, content, input.baseRev, message)
      if (message && matches) {
        if (storage && account) store(id)
        if (!newVersion) notice(id, kind, input.requestId, current)
        else emit({ id, status: 'error', error, newVersion })
      } else if (message && !held) {
        for (const [slot, entry] of Object.entries(left.all())) {
          if (entry?.requestId === input.requestId && sameEdit(id, entry.content, content)) left.put(slot, { ...entry, refused: message })
        }
        notice(id, kind, input.requestId)
      } else emit({ id, status: forNow || signedOut ? 'waiting' : 'error', error, newVersion })
      settle(forNow || doubted.has(input.requestId) ? 'unknown' : 'refused')
      letGoOfDraft(id)
      if ((forNow || doubted.has(input.requestId)) && !stopped && client.held(COLLECTION, id)) schedule(id)
      throw error
    }
    if (result.status === 'conflict' && held) {
      const unsure = client.mayLand(COLLECTION, id).some(text => !same(text, textOf(input)))
      await caughtUp(id, result.rev)
      const ours = client.held(COLLECTION, id)
      const again = ours && ours.hold === held.hold && ours.baseRev > input.baseRev && !ours.passed && !stopped ? prepare(id, newVersion, ours) : null
      if (again) {
        settle('conflict')
        if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
        return finish(id, again, ours, send(id, again, { endless: !newVersion }), older)
      }
      if (ours && unsure && (client.copy(COLLECTION, id)?.rev ?? 0) < result.rev) {
        for (const hear of [...answers]) hear(id, ask, result)
        if (asking.get(id) === ask) asking.delete(id)
        settle('unknown')
        if (!stopped) schedule(id)
        return result
      }
    }
    for (const hear of [...answers]) hear(id, ask, result)
    if (asking.get(id) === ask) asking.delete(id)
    if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
    const open = !!held && result.status === 'saved' && client.mayLand(COLLECTION, id, { from: result.rev }).some(text => !same(text, textOf(input)))
    if (!open && left.forget(id, intentOf(input), result.status === 'saved' ? older : null)) wrote.delete(id)
    if (titles.get(id) === input.title) titles.delete(id)
    if (result.status === 'saved') {
      const before = sentOver.get(input)
      if (before) takenOut?.learn(COLLECTION, id, before, textOf(input), input.requestId)
      const answer = { fields: held?.fields ?? {}, rev: result.rev, hold: held ? held.hold : null, input }
      answered.set(id, answer)
      await caughtUp(id, result.rev)
      if (answered.get(id) === answer) answered.delete(id)
      client.release(COLLECTION, id, held?.fields ?? {}, result.rev, answer.hold)
      settle('landed', result.rev)
      letGoOfDraft(id)
    } else {
      client.release(COLLECTION, id, held?.fields, undefined, held ? held.hold : null)
      settle(doubted.has(input.requestId) ? 'unknown' : 'conflict')
    }
    doubted.delete(input.requestId)
    const all = refusals.get(id)
    if (all && !refusedHeld(id)) {
      for (const [kind, refusal] of Object.entries(all)) {
        if (kind.startsWith('replay:') && !sameEdit(id, refusal.content, intentOf(input))) continue
        refusal.notice?.abort()
        delete all[kind]
      }
      if (!Object.keys(all).length) refusals.delete(id)
      changed()
    }
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  async function once(id: string, newVersion: boolean): Promise<SaveAnswer | null> {
    if (client.busy()) await client.idle()
    if (stopped) return null
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const input = prepare(id, newVersion, held)
    if (!input) return null
    if (held && !newVersion && (storing.has(id) || (wrote.has(id) && left.stamp(id) !== input.requestId))) store(id)
    const own = wrote.get(id)
    const older = own && held && own.hold === held.hold && left.stamp(id) === own.requestId ? own.requestId : null
    if (!newVersion && refusedAlready(id, intentOf(input), input.baseRev)) return null
    return finish(id, input, held, send(id, input, { endless: !newVersion }), older)
  }

  function letGoOfDraft(id: string) {
    const own = wrote.get(id)
    const undone = client.undone(COLLECTION, id)
    const entry = left.all()[id]
    if (undone && entry?.requestId !== own?.requestId) wrote.delete(id)
    if (undone && !wrote.has(id)) return storeSoon(id)
    if (!own || client.held(COLLECTION, id)) return
    if (entry?.requestId !== own.requestId) return void wrote.delete(id)
    const copy = client.copy(COLLECTION, id)
    const { title, ...text } = entry.content ?? {}
    if (title === undefined || title === copy?.data?.['title']) {
      if (undone) return store(id)
      left.forget(id)
      return void wrote.delete(id)
    }
    const now = Object.fromEntries(Object.keys(text).map(field => [field, copy?.data?.[field]]))
    if (same(now, text)) return
    const next = requestId()
    left.put(id, { ...entry, requestId: next, baseRev: copy?.rev, content: { ...now, title }, base: [now] })
    wrote.set(id, { requestId: next, hold: own.hold })
  }

  function track(id: string, run: Promise<SaveAnswer | null>) {
    running.set(id, run)
    changed()
    const done = (answered: boolean) => {
      if (running.get(id) === run) {
        running.delete(id)
        if (answered && !stopped && !timers.has(id) && client.held(COLLECTION, id) && !refusedHeld(id)) schedule(id)
      }
      changed()
    }
    run.then(result => done(!!result), () => done(false))
    return run
  }

  function queue(id: string, work: () => Promise<SaveAnswer | null>) {
    const before = running.get(id)
    return track(id, before ? before.catch(() => null).then(work) : work())
  }

  function beside(id: string, run: Promise<SaveAnswer | null>) {
    const before = running.get(id)
    return track(id, before ? before.catch(() => null).then(() => run) : run)
  }

  function save(id: string, { newVersion = false } = {}) {
    cancel(id)
    return queue(id, () => once(id, newVersion))
  }

  function stored(id: string): Promise<SaveAnswer | null> | null {
    const drafts = afterDrafts(id)
    if (drafts) return drafts.then(() => stored(id))
    const held = client.held(COLLECTION, id)
    const holds = (sent: { hold: number | null; fields: Data } | null | undefined) => !held || (!!sent && sent.hold === held.hold && same(sent.fields, held.fields))
    const waiting = Object.entries(client.parked(COLLECTION, id)).filter(([field]) => RUN_READS[COLLECTION]!.includes(field))
    const carries = (input: Data) => waiting.every(([field, value]) => same(input[field], value))
    const leaving = client.landing(COLLECTION, id, { parked: false })
    const every = client.landing(COLLECTION, id)
    const landed = async <T>(landing: Promise<boolean> | null, result: T) => {
      if (landing && !(await landing)) throw Object.assign(new Error('The server refused a change to this document.'), { code: 'change_refused' })
      return result
    }
    const before = running.get(id)
    if (!held && !before) return leaving && landed(leaving, null)
    const answer = answered.get(id)
    if (answer && holds(answer) && carries(answer.input)) return leaving && landed(leaving, null)
    const refusal = () => (refusedHeld(id) ? refusals.get(id)!['save']!.error : null)
    if (refusal()) return Promise.reject(refusal())
    const sent = asks
    const covers = (ask: Ask) => (ask.n > sent ? !held || !!ask.held : holds(ask.held)) && carries(ask.input)
    const asked = asking.get(id)
    const run = before && (!held || (asked && covers(asked))) ? before : save(id)
    return awaited(id, new Promise<SaveAnswer | null>((resolve, reject) => {
      const hear = (which: string, ask: Ask, result: SaveAnswer) => {
        if (which !== id) return
        if (result.status === 'conflict') resolve(result)
        else if (covers(ask)) landed(leaving, result).then(resolve, reject)
      }
      const refused = () => { if (refusal()) reject(refusal()) }
      answers.add(hear)
      listeners.add(refused)
      run.then(result => {
        refused()
        return landed(leaving, result).then(() => landed(every, result))
      }).then(resolve, reject).finally(() => {
        answers.delete(hear)
        listeners.delete(refused)
      })
    }))
  }

  function undoneWhileOut(id: string, held: Held) {
    return same(held.fields, held.base) && client.mayLand(COLLECTION, id, { from: client.copy(COLLECTION, id)?.rev ?? 0 }).some(text => !same(text, held.fields))
  }

  function keepDraft(id: string, held: Held, draft: SaveInput) {
    const { requestId: ask, baseRev, ...content } = draft
    const unanswered = asking.get(id)?.input
    const typedOn = unanswered && unanswered.baseRev !== 0 && asking.get(id)?.held?.hold === held.hold
    const mine = textOf(draft)
    const others = client.mayLand(COLLECTION, id, { hold: held.hold }).filter((text, i, all) => !same(text, mine) && all.findIndex(one => same(one, text)) === i)
    const bases = [held.base, ...(typedOn && !others.some(text => same(text, textOf(unanswered))) ? [textOf(unanswered)] : []), ...others]
    const data = client.copy(COLLECTION, id)?.data
    const saved = ({ title, ...text }: Content) => (title === undefined || title === data?.['title']) && Object.entries(text).every(([field, value]) => same(data?.[field], value))
    const kind = ['save', 'version'].find(k => refusedAlready(id, content, baseRev, k))
    const refused = kind ? refusals.get(id)![kind]!.reason : undefined
    const done = left.keep(id, { requestId: ask, baseRev, content, base: bases, at: now(), refused }, wrote.get(id)?.requestId, saved)
    if (done === 'kept') wrote.set(id, { requestId: ask, hold: held.hold })
    else {
      wrote.delete(id)
      if (storage && account) emit({ id, status: done, title: content.title ?? held.data?.['title'] })
    }
    const waiting = waitingOn.get(id)
    return !!kind || (waiting instanceof ApiError && waiting.signedOut)
  }

  function hide(refused = false): Promise<unknown[]> {
    if (stopped) return Promise.resolve([])
    let budget = keepaliveBytes
    const ids = new Set([...timers.keys(), ...running.keys(), ...waitingOn.keys(), ...stuck.keys(), ...storing.keys(), ...(refused ? refusals.keys() : [])])
    const out: Promise<unknown>[] = []
    for (const id of ids) {
      const answer = answered.get(id)
      if (answer) {
        answered.delete(id)
        client.release(COLLECTION, id, answer.fields, answer.rev, answer.hold)
      }
      const held = client.held(COLLECTION, id)
      if (!held) {
        store(id)
        continue
      }
      const draft = prepare(id, false, held)
      if (!draft) continue
      const content = intentOf(draft)
      const unanswered = asking.get(id)?.input
      const turnedDown = keepDraft(id, held, draft)
      if (undoneWhileOut(id, held)) void client.moveOnNow(COLLECTION, id)
      const replay = unanswered && !asking.get(id)?.movedOn && Object.entries(textOf(unanswered)).every(([f, value]) => same(value, content[f as 'slides' | 'body']))
      if ((unanswered && !replay) || client.answering(COLLECTION, id) || turnedDown) continue
      const input = replay && unanswered ? unanswered : draft
      const from = replay ? asking.get(id)?.held : held
      cancel(id)
      const whole = withUndoes(id, input)
      const bytes = new TextEncoder().encode(JSON.stringify(whole)).length
      if (bytes > budget) {
        out.push(save(id).catch(() => null))
        continue
      }
      budget -= bytes
      const sending = api.documents.save(id, whole, { keepalive: true })
      const run = finish(id, input, from, sending)
      beside(id, run)
      out.push(run.catch(() => null))
    }
    return Promise.all(out)
  }

  let reopening: string | null = null
  function putBack(id: string, entry: KeptDocument, confirmed: boolean): boolean {
    const content = entry.content
    const field = content && ('slides' in content ? 'slides' : 'body' in content ? 'body' : null)
    const copy = client.copy(COLLECTION, id)
    const data = copy?.data
    if (!field || !data || !Array.isArray(entry.base) || !Number.isSafeInteger(entry.baseRev)) return false
    if (client.held(COLLECTION, id) || client.typing(COLLECTION, id) || touched.has(id)) return false
    const bases = entry.base.filter((b): b is Data => isData(b) && field in b)
    if (bases.length !== entry.base.length || !bases.some(b => same(b[field], data[field]))) return false
    const text = { [field]: content[field] }
    const sent = bases.slice(1)
    const undone = same(data[field], content[field])
    if (undone && ((entry.baseRev as number) < copy.rev || sent.every(b => same(b[field], content[field])))) return false
    const title = typeof content.title === 'string' ? content.title : data['title']
    const retitled = title !== data['title'] && typeof title === 'string' && title.trim()
    if (retitled) titles.set(id, title)
    if (!client.restore(COLLECTION, id, text, confirmed && !undone && (entry.baseRev as number) < copy.rev ? [] : [...sent, text], entry.baseRev as number)) {
      if (retitled && titles.get(id) === title) titles.delete(id)
      return false
    }
    const held = client.held(COLLECTION, id)
    if (held && typeof entry.requestId === 'string' && held.baseRev === entry.baseRev && same(intended(id, held.data!), content)) {
      pinned.set(id, { requestId: entry.requestId, baseRev: held.baseRev, fields: held.fields, title: content.title, kind: held.data!['kind'] ?? null, field })
    }
    if (held && typeof entry.requestId === 'string') wrote.set(id, { requestId: entry.requestId, hold: held.hold })
    else {
      wrote.delete(id)
      left.forget(id)
    }
    if (!marked(entry) && (!undone || retitled)) emit({ id, status: 'restored', title, at: entry.at })
    return true
  }

  let draftsWait: Promise<void> | null = null
  function afterDrafts(id: string): Promise<unknown> | null {
    if (!draftsWait || !left.everywhere().some(([slot, entry]) => slot === id && entry && wrote.get(id)?.requestId !== entry.requestId)) return null
    if (client.held(COLLECTION, id) || client.typing(COLLECTION, id) || touched.has(id)) return null
    const limit = pause(checkWithin)
    const late = limit.promise.then(() => {
      throw stillChecking()
    })
    return Promise.race([draftsWait, late]).finally(() => limit.cancel())
  }

  async function restore() {
    const out: string[] = []
    const mine = (id: string, entry: KeptDocument | null) => !!entry && wrote.get(id)?.requestId === entry.requestId
    const check = client.whenChecked()
    const brought = left.bring(mine, () => stopped)?.catch(() => {})
    if (brought) {
      draftsWait = brought.then(() => check).then(() => {})
      await brought
      if (stopped) return out
    }
    const reopen = (slot: string, entry: KeptDocument, confirmed: boolean) => {
      const message = marked(entry)
      if (!message || !entry.content || mine(slot, entry)) return false
      const id = slot.split(ASIDE)[0]!
      const data = client.copy(COLLECTION, id)?.data
      if (data && Object.entries(entry.content).every(([field, value]) => same(data[field], value))) {
        if (confirmed) left.forget(slot)
        return true
      }
      reopening = id
      const held = slot === id && putBack(id, entry, confirmed) ? client.held(COLLECTION, id) : null
      reopening = null
      if (!held && !confirmed) return true
      const kind = held ? 'save' : replayKey(entry.requestId)
      refuse(id, kind, new Error(message), entry.content, held?.baseRev ?? Number(entry.baseRev), message)
      notice(id, kind, entry.requestId, held)
      out.push(id)
      return true
    }
    if (check) {
      for (const [id, entry] of Object.entries(left.all())) if (!id.includes(ASIDE) && entry && !mine(id, entry) && !reopen(id, entry, false) && putBack(id, entry, false)) out.push(id)
      draftsWait = check
      await check
    }
    draftsWait = null
    if (stopped) return out
    const sending: Promise<unknown>[] = []
    const forget = (id: string) => {
      wrote.delete(id)
      left.forget(id)
    }
    const replay = (id: string, input: SaveInput) => sending.push(queue(id, async () => (stopped ? null : finish(id, input, null, send(id, input)))).then(answer => answer && left.done(input.requestId)).catch(() => null))
    const kept = Object.entries(left.all()).filter(([slot, entry]) => !entry || !reopen(slot, entry, true))
    for (const [slot, entry] of kept.filter(([slot]) => slot.includes(ASIDE))) {
      const id = slot.split(ASIDE)[0]!
      const content = entry?.content
      const field = content && ('slides' in content ? 'slides' : 'body' in content ? 'body' : null)
      const copy = client.copy(COLLECTION, id)
      if (!field || typeof entry?.requestId !== 'string' || (!copy && client.gone(COLLECTION, id)) || (copy && same(copy.data![field], content[field]))) {
        left.forget(slot)
        continue
      }
      if (!copy) continue
      out.push(id)
      replay(id, { requestId: entry.requestId, baseRev: 0, ...content })
    }
    for (const [id, entry] of kept.filter(([slot, entry]) => !slot.includes(ASIDE) && !mine(slot, entry))) {
      const content = entry?.content
      const field = content && ('slides' in content ? 'slides' : 'body' in content ? 'body' : null)
      if (!field || !entry || !Number.isSafeInteger(entry.baseRev) || typeof entry.requestId !== 'string') {
        forget(id)
        continue
      }
      const copy = client.copy(COLLECTION, id)
      if (!copy) {
        if (client.gone(COLLECTION, id)) forget(id)
        continue
      }
      if (entry.conflict === true && entry.baseRev === 0) {
        const input = { requestId: entry.requestId, baseRev: 0, ...content }
        out.push(id)
        replay(id, input)
        continue
      }
      const data = copy.data!
      const sameText = same(data[field], content[field])
      const sameTitle = typeof content.title !== 'string' || content.title === data['title']
      if (sameText && sameTitle) {
        if (!putBack(id, entry, true)) forget(id)
        continue
      }
      const title = typeof content.title === 'string' ? content.title : data['title']
      const bases: Data[] | null = Array.isArray(entry.base) && entry.base.every(b => b && typeof b === 'object' && field in b) ? entry.base : null
      const apart = client.held(COLLECTION, id) !== null || client.typing(COLLECTION, id) || touched.has(id)
      if (!apart && putBack(id, entry, true)) {
        out.push(id)
        continue
      }
      const fresh = !(bases && !apart)
      const input: SaveInput = fresh ? { requestId: requestId(), baseRev: 0, ...content } : { requestId: entry.requestId, baseRev: entry.baseRev as number, ...content }
      wrote.delete(id)
      if (fresh && !left.put(id, { requestId: input.requestId, baseRev: 0, content, conflict: true, at: entry.at })) {
        refuse(id, 'kept', Object.assign(new Error('This draft could not be kept on this device, so it was not sent.'), { code: 'draft_not_kept' }), content)
        continue
      }
      out.push(id)
      replay(id, input)
    }
    await Promise.all(sending)
    return out
  }

  const off = client.onHeld((collection, id, edited = true) => {
    if (collection !== COLLECTION) return
    const refusal = refusals.get(id)?.['save']
    if (refusal?.notice && !refusedHeld(id)) refusal.notice.abort()
    if (!edited) return letGoOfDraft(id)
    touched.add(id)
    letGoOfDraft(id)
    const held = client.held(COLLECTION, id)
    if (!same(pinned.get(id)?.fields, held?.fields)) pinned.delete(id)
    const ask = asking.get(id)
    if (ask && !Object.entries(textOf(ask.input)).every(([field, value]) => same(held?.fields[field], value))) ask.movedOn = true
    const own = wrote.get(id)
    if (own && held && left.stamp(id) !== own.requestId && undoneWhileOut(id, held)) void client.moveOnNow(COLLECTION, id)
    if (reopening === id) return
    schedule(id)
    storeSoon(id)
  })

  function state(id: string): DocumentSaveState {
    if (waitingOn.has(id)) return { state: 'waiting', error: waitingOn.get(id) }
    if (running.has(id) || (timers.has(id) && !refusedHeld(id))) return { state: 'saving', error: null }
    const refusal = shownRefusal(id)
    if (refusal) return { state: 'refused', error: refusal.error }
    return { state: 'saved', error: null }
  }

  const leftIds = () => left.everywhere().flatMap(([slot, entry]) => {
    const id = slot.split(ASIDE)[0]!
    const data = client.copy(COLLECTION, id)?.data
    return unsavedIds().has(id) || !entry?.content || !data || Object.entries(entry.content).every(([field, value]) => same(data[field], value)) ? [] : [id]
  })

  const unsavedIds = () => new Set([...timers.keys(), ...running.keys(), ...waitingOn.keys(), ...[...refusals.keys()].filter(id => shownRefusal(id))])

  return {
    save,
    stored,
    hide,
    restore,
    state,
    leftIds,
    unsaved: () => unsavedIds().size,
    unsavedIds,
    unreachable: () => [...waitingOn.values()].some(error => (error as { code?: unknown } | null | undefined)?.code === 'network'),
    onChange(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    flush(id: string): Promise<SaveAnswer | null> {
      const drafts = afterDrafts(id)
      if (drafts) return drafts.then(() => this.flush(id))
      const run = running.get(id)
      if (!timers.has(id) && !client.held(COLLECTION, id)) return run ? awaited(id, run) : Promise.resolve(null)
      return awaited(id, save(id))
    },
    flushAll() {
      const out = [...new Set([...timers.keys(), ...running.keys()])].filter(id => {
        const held = client.held(COLLECTION, id)
        return !!held && undoneWhileOut(id, held)
      })
      const moves = out.map(id => client.moveOnNow(COLLECTION, id))
      return Promise.allSettled([...moves, ...[...timers.keys()].map(id => save(id))])
    },
    stop() {
      stopped = true
      for (const all of refusals.values()) for (const refusal of Object.values(all)) refusal.notice?.abort()
      retry.stop()
      wrote.clear()
      off()
      for (const id of [...timers.keys()]) cancel(id)
      for (const timer of storing.values()) clearTimer(timer)
      storing.clear()
    },
  }
}

export type Saver = ReturnType<typeof createSaver>
