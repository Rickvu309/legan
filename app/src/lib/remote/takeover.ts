import { LEFT_PREFIX, ASIDE, MOST_ASIDE, documentPlaces, readPlace } from './documents.ts'
import { LEFT_MARK, ONE_WRITER, keysOf, whenAlone } from './device.ts'
import { keptAt } from './doors.ts'
import { TAKEN_PREFIX, VALID, readDraft, writeDraft } from './drafts.ts'
import type { DraftStorage, DraftStore, Slice } from './drafts.ts'
import { FORMAT, KEPT_PREFIX, SLICES, asideOf, isKept, isOwn, isUnread, putText } from './stored.ts'
import type { Data } from './records.ts'
import type { TabLocks } from './tabs.ts'
import { isData, same } from './records.ts'

type Question = { type: 'list' | 'confirm' | 'forget'; account: string; app?: string; places?: string[]; look?: unknown }

export type Ask = (question: Question) => Promise<unknown>

type Locks = { request<T>(name: string, work: () => Promise<T>): Promise<T> }

export type Taken = { came: number; left: string[]; busy: string[]; settle: () => Promise<void> }

export type TakeoverOptions = {
  account: string
  app?: string
  at?: string
  storage: DraftStorage
  ask: Ask
  running?: () => DraftStore | null
  locks?: Locks | null | undefined
  hash?: (text: string) => Promise<string>
  pause?: (ms: number) => Promise<unknown>
}

const PLAIN = /^(?:work|bot|session:[^:]+|comment:[^:]+|activity:comment:(?:project|initiative):[^:]+|reply:[^:]+|attempt:[^:]+:answer|factory:[^:]+|factory-chat:[^:]+|factory:(?:comment|reply|new:feedback|new:feedback-many):.+)$/
const READ_ONCE = /^(?:factory:new:(?!feedback)|activity:update:)/
const ANSWER_MS = 10_000
const STORED_MS = 3000
const LOOK_MS = 50
const SETTLED_MS = 400

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

const sha = async (text: string): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('')

const paragraphs = (text: string): string[] => text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)

const goesOn = (longer: string, shorter: string): boolean => longer.startsWith(shorter) && !/^[\p{L}\p{N}\p{M}]/u.test(longer.slice(shorter.length))

export function joined(here: string, came: string): string {
  const [mine, theirs] = [paragraphs(here), paragraphs(came)]
  if (goesOn(here, came) || theirs.every(part => mine.includes(part))) return here
  if (goesOn(came, here) || mine.every(part => theirs.includes(part))) return came
  return `${here}\n\n${came}`
}

const partsOf = (place: unknown): string[] | null => {
  const parts = typeof place === 'string' ? parsed(place) : null
  return Array.isArray(parts) && parts.every(part => typeof part === 'string') ? parts : null
}

function takenNotes(storage: DraftStorage, account: string, at: string) {
  const before = TAKEN_PREFIX + account + (at && `@${at}`)
  const older = (): Data => {
    const saved = parsed(storage.getItem(before) ?? storage.getItem(TAKEN_PREFIX + account))
    return isData(saved) ? saved : {}
  }
  const keyOf = (place: string) => `${before}\n${place}`
  const print = (place: string): unknown => {
    const own = storage.getItem(keyOf(place))
    return own === null ? older()[place] : parsed(own) ?? undefined
  }
  return {
    print,
    all: () => [...new Set([...Object.keys(older()), ...keysOf(storage).filter(key => key.startsWith(keyOf(''))).map(key => key.slice(keyOf('').length))])].filter(place => print(place) !== undefined),
    note(place: string, value: string) {
      try {
        storage.setItem(keyOf(place), JSON.stringify(value))
      } catch {}
    },
    drop(place: string) {
      if (older()[place] === undefined) storage.removeItem(keyOf(place))
      else storage.setItem(keyOf(place), 'null')
    },
  }
}

type Said = (said: Data) => void
type Frame = { opened: Promise<{ apart: boolean }>; isReady(): boolean; post(question: object): void; hears: Set<Said>; free(hear: Said): void }

const shared = new WeakMap<Document, Map<string, Frame>>()

function loadKept(origin: string, isAgain: boolean, document: Document, window: Window, gone: () => void): Frame {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = keptAt(origin, isAgain)
  const hears = new Set<Said>()
  let isReady = false
  let ready = (_said: { apart: boolean }) => {}
  const opened = new Promise<{ apart: boolean }>(resolve => { ready = resolve })
  const hear = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin || !isData(event.data)) return
    if (event.data['type'] !== 'ready') return hears.forEach(fn => fn(event.data))
    isReady = true
    ready({ apart: event.data['apart'] === true })
  }
  window.addEventListener('message', hear)
  document.documentElement.append(frame)
  return {
    opened, hears,
    isReady: () => isReady,
    post: question => frame.contentWindow?.postMessage(question, origin),
    free(fn) {
      hears.delete(fn)
      if (hears.size) return
      window.removeEventListener('message', hear)
      frame.remove()
      gone()
    },
  }
}

export type Kept = { ask: (question: object) => Promise<unknown>; mustAnswer: () => void; close: () => void }

export function openKept(origin: string, { asker, document = globalThis.document, window = globalThis.window, limit = ANSWER_MS, say = () => {} }: { asker: 'taking' | 'leaving'; document?: Document; window?: Window; limit?: number; say?: Said }): Kept {
  const asked = new Map<string, (answer: unknown) => void>()
  const hear: Said = said => {
    if (said['type'] !== 'answer') return say(said)
    if (typeof said['id'] === 'string') asked.get(said['id'])?.(said['answer'])
  }
  const frames = shared.get(document) ?? new Map<string, Frame>()
  shared.set(document, frames)
  const mine = new Set<Frame>()
  const join = (frame: Frame) => {
    mine.add(frame)
    frame.hears.add(hear)
    return frame.opened.then(({ apart }) => ({ frame, apart }))
  }
  const load = (isAgain = false) => {
    const frame = loadKept(origin, isAgain, document, window, () => { if (frames.get(origin) === frame) frames.delete(origin) })
    if (!frames.has(origin)) frames.set(origin, frame)
    return join(frame)
  }
  const leave = (frame: Frame) => {
    mine.delete(frame)
    frame.free(hear)
  }
  const known = frames.get(origin)
  let chosen = known ? join(known).then(one => {
    if (one.apart || !mine.has(known)) return one
    const own = load()
    leave(known)
    return own
  }) : load()
  let isAgain = false
  return {
    ask: question => new Promise((resolve, reject) => {
      const id = crypto.randomUUID()
      const timer = setTimeout(() => {
        asked.delete(id)
        reject(new Error('no answer'))
      }, limit)
      asked.set(id, answer => {
        clearTimeout(timer)
        asked.delete(id)
        resolve(answer)
      })
      void chosen.then(({ frame }) => { if (asked.has(id) && mine.has(frame)) frame.post({ ...question, asker, id }) })
    }),
    mustAnswer() {
      if (isAgain || [...mine].some(frame => frame.isReady())) return
      isAgain = true
      chosen = Promise.race([chosen, load(true)]).then(first => {
        for (const frame of mine) if (frame !== first.frame) leave(frame)
        return first
      })
    },
    close: () => { for (const frame of mine) leave(frame) },
  }
}

export async function takeOver({ account, app = '', at = '', storage, ask, running = () => null, locks = globalThis.navigator?.locks, hash = sha, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }: TakeoverOptions): Promise<Taken> {
  const taken = takenNotes(storage, account, at)
  const full = new Set<string>()
  const nothing = (came = 0): Taken => ({ came, left: [], busy: [], settle: async () => {} })
  const known: string[] = []
  let look: unknown
  const writing = <T>(work: () => T | Promise<T>): Promise<T> | T => (locks ? locks.request(ONE_WRITER, async () => {
    await pause(0)
    const done = await work()
    await pause(0)
    return done
  }) : work())
  const has = (slice: Slice, key: string, value: unknown) => same(readDraft(storage, account, slice, key), value)

  async function draft(place: string, slice: Slice, key: string, value: unknown, replaces: (here: unknown) => Promise<boolean>): Promise<boolean> {
    if (!Object.hasOwn(VALID, slice) || !VALID[slice](value)) return false
    const before = readDraft(storage, account, slice, key)
    const replace = before !== undefined && await replaces(before)
    const store = running()
    const here = store?.getState()[slice]?.[key] ?? readDraft(storage, account, slice, key)
    if (same(here, value) && has(slice, key, value)) return true
    if (store) {
      if (store.getState()[slice]?.[key] !== undefined) full.add(place)
      if (here !== undefined || slice === 'issueDrafts' || READ_ONCE.test(key)) return false
      store.update({ [slice]: { ...store.getState()[slice], [key]: value } })
      for (let waited = 0; waited < STORED_MS && !has(slice, key, value); waited += LOOK_MS) await pause(LOOK_MS)
      return has(slice, key, value)
    }
    const plain = slice === 'composerDrafts' && PLAIN.test(key) && !isData(parsed(String(value))) && !isData(parsed(String(here)))
    if (here !== undefined && !plain && !(replace && same(here, before))) {
      full.add(place)
      return false
    }
    const next = here === undefined || (replace && same(here, before)) ? value : joined(String(here), String(value))
    return writeDraft(storage, account, slice, key, next) === true
  }

  const keep = (key: string, value: unknown): boolean => {
    const text = JSON.stringify(value)
    try {
      storage.setItem(key, text)
    } catch {
      return false
    }
    return storage.getItem(key) === text
  }

  function document(slot: string, value: unknown): boolean {
    if (running() || !isData(value) || !isData(value['content']) || typeof value['requestId'] !== 'string' || !Number.isSafeInteger(value['baseRev'])) return false
    if (!('slides' in value['content']) && !('body' in value['content'])) return false
    const id = slot.split(ASIDE)[0]!
    const here = documentPlaces(storage, account).flatMap(key => Object.entries(readPlace(storage, key))).filter(([other]) => other.split(ASIDE)[0] === id)
    if (here.some(([, kept]) => same(kept?.content, value['content']))) return true
    if (here.some(([, kept]) => kept?.requestId === value['requestId']) || here.length > MOST_ASIDE) return false
    return keep(`${LEFT_PREFIX}${account}.${value['requestId']}`, { [slot]: value })
  }

  function change(tab: string, value: unknown): boolean {
    if (running() || !isKept(value)) return false
    const key = `${KEPT_PREFIX}${account}.${tab}`
    const saved = parsed(storage.getItem(key))
    if (storage.getItem(key) !== null && !(isData(saved) && saved['format'] === FORMAT && Array.isArray(saved['changes']))) return false
    const changes: unknown[] = isData(saved) ? (saved['changes'] as unknown[]) : []
    if (changes.some(one => isData(one) && one['id'] === (value as Data)['id'])) return true
    return keep(key, { format: FORMAT, changes: [...changes, value] })
  }

  const loggedOut = () => storage.getItem(LEFT_MARK + account) !== null

  async function confirm(): Promise<void> {
    const reply = await ask({ type: 'confirm', account, app, places: known, ...(look !== undefined && { look }) })
    if (loggedOut() || !isData(reply) || !Array.isArray(reply['gone'])) return
    for (const place of reply['gone']) if (typeof place === 'string') taken.drop(place)
  }

  async function work(): Promise<Taken> {
    if (loggedOut()) return nothing()
    const answer = await ask({ type: 'list', account, app })
    if (!isData(answer) || !Array.isArray(answer['drafts'])) return nothing()
    look = answer['look']
    const listed = new Set<string>()
    const again: { place: string; print: string; store: () => boolean }[] = []
    let came = 0
    const store = async (): Promise<boolean> => {
      for (const item of answer['drafts'] as unknown[]) {
        const parts = isData(item) ? partsOf(item['place']) : null
        const text = isData(item) && typeof item['value'] === 'string' ? item['value'] : null
        if (!parts || text === null) continue
        const place = JSON.stringify(parts)
        listed.add(place)
        const print = await hash(text)
        if (loggedOut()) return false
        const last = taken.print(place)
        if (last === print) {
          known.push(place)
          continue
        }
        const [kind, a = '', b = ''] = parts
        const value = parsed(text)
        if (kind === 'drafts') {
          const stored = await draft(place, a as Slice, b, value, async here => last !== undefined && typeof value === 'string' && value.startsWith(String(here)) && last === await hash(JSON.stringify(here)))
          if (!stored) continue
          taken.note(place, print)
          known.push(place)
        } else {
          const put = () => (kind === 'documents' ? document(a, value) : kind === 'changes' && change(a, value))
          if (!put()) continue
          again.push({ place, print, store: put })
        }
        came++
      }
      return true
    }
    if (!(await (running() ? store() : writing(store)))) return nothing(came)
    if (again.length) await pause(LOOK_MS)
    for (const { place, print, store } of again) if (store()) {
      taken.note(place, print)
      known.push(place)
    }
    for (const place of taken.all()) if (!listed.has(place)) taken.drop(place)
    const held = Array.isArray(answer['held']) ? answer['held'].filter(place => typeof place === 'string') : []
    return { came, left: [...listed].filter(place => !known.includes(place)).concat(held), busy: [...full], settle: () => pause(SETTLED_MS).then(() => inTurn(confirm)) }
  }

  const inTurn = <T>(turn: () => Promise<T>): Promise<T> => (locks ? locks.request('legan.takeover', turn) : turn())
  return inTurn(work)
}

const PRINT = /^(?:\d+\.){3}/

export function putBack(storage: DraftStorage, account: string): void {
  const beside = asideOf(account)
  for (const key of keysOf(storage)) {
    const place = key.startsWith(beside) ? key.slice(beside.length).replace(PRINT, '') : ''
    const slice = SLICES.find(slice => place.startsWith(`${slice}.`))
    const saved = parsed(storage.getItem(key))
    if (!slice || !isOwn(saved, slice)) continue
    const id = place.slice(slice.length + 1)
    const value = saved[slice]?.[id]
    if (isUnread(slice, value)) continue
    const here = readDraft(storage, account, slice, id)
    const all = !VALID[slice](value) || same(here, value) ? here : here === undefined ? value : slice === 'composerDrafts' && PLAIN.test(id) && !isData(parsed(String(value))) && !isData(parsed(String(here))) ? joined(String(value), String(here)) : null
    if (all === null || (all !== here && writeDraft(storage, account, slice, id, all, undefined, key) !== true)) continue
    storage.removeItem(key)
  }
}

const BACK_WITHIN_MS = 1000

export const putBackAlone = (storage: DraftStorage, account: string, tab: string, locks: TabLocks | null) => whenAlone(account, tab, locks, () => putBack(storage, account), AbortSignal.timeout(BACK_WITHIN_MS))

export type Handover = {
  left(except?: readonly string[]): { collection: string; id: string; stuck: boolean; at: string }[]
  took(at: string, place: string, text: string): Promise<boolean>
  bring(options: Pick<TakeoverOptions, 'account' | 'storage' | 'running' | 'pause' | 'locks'> & { only?: 'late' }): Promise<{ settled: Promise<unknown> }>
  freed(state: { composerDrafts?: Data; issueDrafts?: Data }): boolean
  forget(account: string, storage: DraftStorage | null): Promise<void>
}

export type Place = { at: string; ask: Ask; late?: boolean; closed?: boolean }

const ASK_FIRST = 'legan.askFirst.'

function askFirst(storage: DraftStorage, at: string, on: boolean): void {
  try {
    if (on) storage.setItem(ASK_FIRST + at, '1')
    else storage.removeItem(ASK_FIRST + at)
  } catch {}
}

export function handover(others: readonly Place[], app = ''): Handover {
  const left = new Map<string, string[]>()
  const busy = new Set<string>()
  let takenAt = (_at: string): ReturnType<typeof takenNotes> | null => null
  return {
    async took(at, place, text) {
      const known = takenAt(at)?.print(place)
      return known !== undefined && known === await sha(text)
    },
    left: (except = []) => [...left].flatMap(([at, ids]) => (except.includes(at) ? [] : ids.map(id => ({ collection: 'other-address', id, stuck: true, at })))),
    async bring(options) {
      takenAt = at => takenNotes(options.storage, options.account, at)
      const failed = () => console.warn('takeover.failed')
      const settling: Promise<void>[] = []
      for (const { at, ask, late = false, closed = false } of others) {
        const isFirst = closed && options.storage.getItem(ASK_FIRST + at) !== null
        if (late ? !options.running?.() && !isFirst : options.only === 'late') continue
        await takeOver({ ...options, app, at, ask }).then(taken => {
          left.set(at, taken.left)
          if (closed) askFirst(options.storage, at, taken.left.length > 0)
          for (const place of taken.busy) busy.add(place)
          settling.push(taken.settle().catch(failed))
        }, failed)
      }
      return { settled: Promise.all(settling) }
    },
    freed(state) {
      let any = false
      for (const place of busy) {
        const [, slice = '', key = ''] = partsOf(place) ?? []
        if (state[slice as Slice]?.[key] !== undefined) continue
        busy.delete(place)
        any = true
      }
      return any
    },
    async forget(account, storage) {
      await Promise.all(others.map(async ({ at, ask }) => {
        const taken = storage && takenNotes(storage, account, at)
        const places = [...new Set([...(left.get(at) ?? []), ...(taken?.all() ?? [])])].filter(place => partsOf(place))
        const answer = await ask({ type: 'forget', account, app, places })
        if (!isData(answer) || !Array.isArray(answer['gone'])) return
        for (const place of answer['gone']) taken?.drop(String(place))
      }))
    },
  }
}
