import { LEFT_PREFIX, ASIDE, MOST_ASIDE } from './documents.ts'
import { LEFT_MARK, PREFIX, TAKEN_PREFIX, VALID, read, write } from './drafts.ts'
import type { DraftStore, Slice } from './drafts.ts'
import { ONE_WRITER } from './device.ts'
import { FORMAT, KEPT_PREFIX, isKept } from './kept.ts'
import type { Data } from './records.ts'
import { isData, same } from './records.ts'

type KeptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type Question = { type: 'list' | 'confirm' | 'forget'; account: string; app?: string; places?: string[] }

export type Ask = (question: Question) => Promise<unknown>

type Locks = { request<T>(name: string, work: () => Promise<T>): Promise<T> }

export type Taken = { came: number; left: string[]; busy: string[]; settle: () => Promise<void> }

type Waiting = { print: string; stored?: { slice: Slice; key: string; text: unknown; was: unknown } }

export type TakeoverOptions = {
  account: string
  app?: string
  at?: string
  storage: KeptStorage
  ask: Ask
  running?: () => DraftStore | null
  waits?: Map<string, Waiting>
  locks?: Locks | null | undefined
  hash?: (text: string) => Promise<string>
  pause?: (ms: number) => Promise<unknown>
}

const PLAIN = /^(?:work|session:[^:]+|comment:[^:]+|reply:[^:]+|attempt:[^:]+:answer|factory:[^:]+|factory-chat:[^:]+|factory:(?:comment|reply|new:feedback|new:feedback-many):.+)$/
const READ_ONCE = /^factory:new:(?!feedback)/
const ANSWER_MS = 10_000
const STORED_MS = 3000
const LOOK_MS = 50
const SETTLED_MS = 400
const LOOKS = 12
const GOOD_LOOKS = 2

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

const wholeChange = (value: unknown): boolean => isKept(value) && (value.follow === undefined || (Array.isArray(value.follow) && value.follow.every(wholeChange)))

export function openKept(origin: string, { document = globalThis.document, window = globalThis.window, limit = ANSWER_MS, say = () => {} }: { document?: Document; window?: Window; limit?: number; say?: (said: Data) => void } = {}): { ask: (question: object) => Promise<unknown>; close: () => void } {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = `${origin}/kept`
  const asked = new Map<string, (answer: unknown) => void>()
  let ready = () => {}
  const opened = new Promise<void>(resolve => { ready = resolve })
  const hear = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin || !isData(event.data)) return
    if (event.data['type'] === 'ready') return ready()
    if (event.data['type'] === 'answer' && typeof event.data['id'] === 'string') return asked.get(event.data['id'])?.(event.data['answer'])
    say(event.data)
  }
  window.addEventListener('message', hear)
  document.documentElement.append(frame)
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
      void opened.then(() => frame.contentWindow?.postMessage({ ...question, id }, origin))
    }),
    close() {
      window.removeEventListener('message', hear)
      frame.remove()
    },
  }
}

export async function takeOver({ account, app = '', at = '', storage, ask, running = () => null, waits = new Map(), locks = globalThis.navigator?.locks, hash = sha, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }: TakeoverOptions): Promise<Taken> {
  const takenKey = TAKEN_PREFIX + account + (at && `@${at}`)
  const full = new Set<string>()
  const nothing = (came = 0): Taken => ({ came, left: [], busy: [], settle: async () => {} })
  const mine = new Map<string, number>()
  const known: string[] = []
  const writing = <T>(work: () => T | Promise<T>): Promise<T> | T => (locks ? locks.request(ONE_WRITER, async () => {
    await pause(0)
    const done = await work()
    await pause(0)
    return done
  }) : work())
  const has = (slice: Slice, key: string, value: unknown) => same(read(storage, PREFIX + account)[slice]?.[key], value)

  async function draft(place: string, slice: Slice, key: string, value: unknown, replaces: (here: unknown) => Promise<boolean>): Promise<{ text: unknown; was: unknown } | null> {
    if (!Object.hasOwn(VALID, slice) || !VALID[slice](value)) return null
    const before = read(storage, PREFIX + account)[slice]?.[key]
    const replace = before !== undefined && await replaces(before)
    const stored = read(storage, PREFIX + account)
    const drafts: Data = stored[slice] ?? {}
    const store = running()
    const here = store?.getState()[slice]?.[key] ?? drafts[key]
    if (same(here, value) && has(slice, key, value)) return { text: value, was: undefined }
    if (store) {
      if (store.getState()[slice]?.[key] !== undefined) full.add(place)
      if (here !== undefined || slice === 'issueDrafts' || READ_ONCE.test(key)) return null
      store.update({ [slice]: { ...store.getState()[slice], [key]: value } })
      for (let waited = 0; waited < STORED_MS && !has(slice, key, value); waited += LOOK_MS) await pause(LOOK_MS)
      return has(slice, key, value) ? { text: value, was: undefined } : null
    }
    const plain = slice === 'composerDrafts' && PLAIN.test(key) && !isData(parsed(String(value))) && !isData(parsed(String(here)))
    if (here !== undefined && !plain && !(replace && same(here, before))) {
      full.add(place)
      return null
    }
    const next = here === undefined || (replace && same(here, before)) ? value : joined(String(here), String(value))
    write(storage, PREFIX + account, { ...stored, [slice]: { ...drafts, [key]: next } })
    return has(slice, key, next) ? { text: next, was: drafts[key] } : null
  }

  function stays({ stored: put }: Waiting): boolean {
    if (!put) return true
    const { slice, key, text, was } = put
    const store = running()
    const now = store ? store.getState()[slice]?.[key] : text
    if (!VALID[slice](now) || has(slice, key, now)) return true
    const stored = read(storage, PREFIX + account)
    const there = stored[slice]?.[key]
    if (there !== undefined && !same(there, was)) return true
    write(storage, PREFIX + account, { ...stored, [slice]: { ...stored[slice], [key]: now } })
    return false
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
    const saved = parsed(storage.getItem(LEFT_PREFIX + account))
    const all: Data = isData(saved) ? saved : {}
    const id = slot.split(ASIDE)[0]!
    const slots = Object.keys(all).filter(other => other.split(ASIDE)[0] === id)
    if (slots.some(other => same((all[other] as Data | null)?.['content'], value['content']))) return true
    const to = slot in all ? id + ASIDE + value['requestId'] : slot
    if (to in all || (to.includes(ASIDE) && slots.filter(other => other.includes(ASIDE)).length >= MOST_ASIDE)) return false
    return keep(LEFT_PREFIX + account, { ...all, [to]: value })
  }

  function change(tab: string, value: unknown): boolean {
    if (running() || !wholeChange(value)) return false
    const key = `${KEPT_PREFIX}${account}.${tab}`
    const saved = parsed(storage.getItem(key))
    const changes: unknown[] = isData(saved) && Array.isArray(saved['changes']) ? saved['changes'] : []
    if (changes.some(one => isData(one) && one['id'] === (value as Data)['id'])) return true
    return keep(key, { format: FORMAT, changes: [...changes, value] })
  }

  const loggedOut = () => storage.getItem(LEFT_MARK + account) !== null

  function openTaken(): { taken: Data; note: () => void } {
    const known = parsed(storage.getItem(takenKey) ?? storage.getItem(TAKEN_PREFIX + account))
    const taken: Data = isData(known) ? known : {}
    return { taken, note() {
      if (Object.keys(taken).length) keep(takenKey, taken)
      else storage.removeItem(takenKey)
      if (at) storage.removeItem(TAKEN_PREFIX + account)
    } }
  }

  async function confirm(places: string[]): Promise<void> {
    const reply = await ask({ type: 'confirm', account, app, places })
    await writing(() => {
      if (loggedOut()) return
      const { taken, note } = openTaken()
      if (isData(reply) && Array.isArray(reply['gone'])) for (const place of reply['gone']) if (typeof place === 'string') delete taken[place]
      note()
    })
    for (const place of places) waits.delete(place)
  }

  async function look(): Promise<void> {
    for (const place of mine.keys()) if (loggedOut() || !waits.has(place)) mine.delete(place)
    if (!mine.size) return
    const sure = await writing(() => {
      for (const [place, good] of mine) mine.set(place, stays(waits.get(place)!) ? good + 1 : 0)
      const safe = [...mine].filter(([, good]) => good >= GOOD_LOOKS).map(([place]) => place)
      const { taken, note } = openTaken()
      for (const place of safe) taken[place] = waits.get(place)!.print
      if (safe.length) note()
      return safe
    })
    for (const place of sure) mine.delete(place)
    if (!sure.length) return
    await confirm(sure)
  }

  async function settle(): Promise<void> {
    if (known.length || !mine.size) await inTurn(() => confirm(known))
    for (let looks = 0; mine.size && looks < LOOKS; looks++) {
      await pause(SETTLED_MS)
      await inTurn(look)
    }
  }

  async function work(): Promise<Taken> {
    if (loggedOut()) return nothing()
    const answer = await ask({ type: 'list', account, app })
    if (!isData(answer) || !Array.isArray(answer['drafts'])) return nothing()
    const { taken, note } = openTaken()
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
        if (waits.get(place)?.print === print) continue
        if (taken[place] === print) {
          known.push(place)
          waits.set(place, { print })
          continue
        }
        const [kind, a = '', b = ''] = parts
        const value = parsed(text)
        if (kind === 'drafts') {
          const last = taken[place]
          const stored = await draft(place, a as Slice, b, value, async here => last !== undefined && typeof value === 'string' && value.startsWith(String(here)) && last === await hash(JSON.stringify(here)))
          if (!stored) continue
          waits.set(place, { print, stored: { slice: a as Slice, key: b, ...stored } })
          mine.set(place, 0)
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
      taken[place] = print
      known.push(place)
      waits.set(place, { print })
    }
    for (const place of Object.keys(taken)) if (!listed.has(place)) delete taken[place]
    note()
    const held = Array.isArray(answer['held']) ? answer['held'].filter(place => typeof place === 'string') : []
    return { came, left: [...listed].filter(place => !waits.has(place)).concat(held), busy: [...full], settle }
  }

  const inTurn = <T>(turn: () => Promise<T>): Promise<T> => (locks ? locks.request('legan.takeover', turn) : turn())
  return inTurn(work)
}

export type Handover = {
  left(except?: string): { collection: string; id: string; stuck: boolean }[]
  took(at: string, place: string, text: string): Promise<boolean>
  bring(options: Pick<TakeoverOptions, 'account' | 'storage' | 'running' | 'pause' | 'locks'>): Promise<{ settled: Promise<unknown> }>
  landed(store: DraftStore): void
  freed(state: { composerDrafts?: Data; issueDrafts?: Data }): boolean
  forget(account: string, storage: KeptStorage | null): Promise<void>
}

export type Place = { at: string; ask: Ask }

export function handover(others: readonly Place[], app = ''): Handover {
  const left = new Map<string, string[]>()
  const busy = new Set<string>()
  const waits = new Map(others.map(({ at }) => [at, new Map<string, Waiting>()]))
  let takenAt = (_at: string): unknown => null
  return {
    async took(at, place, text) {
      const taken = takenAt(at)
      const known = waits.get(at)?.get(place)?.print ?? (isData(taken) ? taken[place] : undefined)
      return known !== undefined && known === await sha(text)
    },
    left: (except = '') => [...left].flatMap(([at, ids]) => (at === except ? [] : ids)).map(id => ({ collection: 'other-address', id, stuck: true })),
    async bring(options) {
      takenAt = at => parsed(options.storage.getItem(`${TAKEN_PREFIX}${options.account}@${at}`))
      const failed = () => console.warn('takeover.failed')
      const settling: Promise<void>[] = []
      for (const { at, ask } of others) {
        await takeOver({ ...options, app, at, ask, waits: waits.get(at)! }).then(taken => {
          left.set(at, taken.left)
          for (const place of taken.busy) busy.add(place)
          settling.push(taken.settle().catch(failed))
        }, failed)
      }
      return { settled: Promise.all(settling) }
    },
    landed(store) {
      for (const { stored } of [...waits.values()].flatMap(at => [...at.values()])) {
        if (!stored) continue
        const { slice, key, text } = stored
        const drafts = store.getState()[slice]
        if (drafts?.[key] === undefined) store.update({ [slice]: { ...drafts, [key]: text } })
      }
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
        const key = `${TAKEN_PREFIX}${account}@${at}`
        const taken = parsed(storage?.getItem(key) ?? null)
        const places = [...new Set([...(left.get(at) ?? []), ...waits.get(at)!.keys(), ...(isData(taken) ? Object.keys(taken) : [])])].filter(place => partsOf(place))
        const answer = await ask({ type: 'forget', account, app, places })
        if (!isData(answer) || !Array.isArray(answer['gone']) || !isData(taken)) return
        for (const place of answer['gone']) delete taken[String(place)]
        if (Object.keys(taken).length) storage!.setItem(key, JSON.stringify(taken))
        else storage!.removeItem(key)
      }))
    },
  }
}
