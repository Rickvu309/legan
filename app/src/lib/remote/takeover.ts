import { LEFT_PREFIX, ASIDE, MOST_ASIDE } from './documents.ts'
import { LEFT_MARK, LIMIT, PREFIX, TAKEN_PREFIX, UNSENT, VALID, read, write } from './drafts.ts'
import type { DraftStore, Slice } from './drafts.ts'
import { FORMAT, KEPT_PREFIX, isKept } from './kept.ts'
import type { Data } from './records.ts'
import { isData, same } from './records.ts'

type KeptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type Question = { type: 'list' | 'confirm' | 'forget'; account: string; app?: string; places?: string[] }

export type Ask = (question: Question) => Promise<unknown>

type Locks = { request<T>(name: string, work: () => Promise<T>): Promise<T> }

export type Taken = { came: number; left: string[]; busy: string[]; crowded: boolean }

export type TakeoverOptions = {
  account: string
  app?: string
  at?: string
  storage: KeptStorage
  ask: Ask
  running?: () => DraftStore | null
  locks?: Locks | null | undefined
  hash?: (text: string) => Promise<string>
  pause?: (ms: number) => Promise<unknown>
}

const PLAIN = /^(?:work|session:[^:]+|comment:[^:]+|reply:[^:]+|attempt:[^:]+:answer|factory:[^:]+|factory-chat:[^:]+|factory:(?:comment|reply|new:feedback|new:feedback-many):.+)$/
const READ_ONCE = /^factory-chat:|^factory:new:(?!feedback)/
const ANSWER_MS = 10_000
const STORED_MS = 3000
const LOOK_MS = 50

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

export function openKept(origin: string, { document = globalThis.document, window = globalThis.window, limit = ANSWER_MS }: { document?: Document; window?: Window; limit?: number } = {}): { ask: Ask; close: () => void } {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = `${origin}/kept`
  const asked = new Map<string, (answer: unknown) => void>()
  let ready = () => {}
  const opened = new Promise<void>(resolve => { ready = resolve })
  const hear = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin || !isData(event.data)) return
    if (event.data['type'] === 'ready') return ready()
    if (event.data['type'] === 'answer' && typeof event.data['id'] === 'string') asked.get(event.data['id'])?.(event.data['answer'])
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

export async function takeOver({ account, app = '', at = '', storage, ask, running = () => null, locks = globalThis.navigator?.locks, hash = sha, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }: TakeoverOptions): Promise<Taken> {
  const takenKey = TAKEN_PREFIX + account + (at && `@${at}`)
  const full = new Set<string>()
  let crowded = false
  const nothing = (came = 0): Taken => ({ came, left: [], busy: [], crowded: false })
  const has = (slice: Slice, key: string, value: unknown) => same(read(storage, PREFIX + account)[slice]?.[key], value)

  async function draft(place: string, slice: Slice, key: string, value: unknown, replaces: (here: unknown) => Promise<boolean>): Promise<boolean> {
    if (!Object.hasOwn(VALID, slice) || !VALID[slice](value)) return false
    const before = read(storage, PREFIX + account)[slice]?.[key]
    const replace = before !== undefined && await replaces(before)
    const stored = read(storage, PREFIX + account)
    const drafts: Data = stored[slice] ?? {}
    const store = running()
    const here = store?.getState()[slice]?.[key] ?? drafts[key]
    if (same(here, value) && has(slice, key, value)) return true
    if (here === undefined && !UNSENT.test(key) && Object.keys({ ...drafts, ...store?.getState()[slice] }).filter(id => !UNSENT.test(id)).length >= LIMIT) {
      crowded = true
      return false
    }
    if (store) {
      if (store.getState()[slice]?.[key] !== undefined) full.add(place)
      if (here !== undefined || slice === 'issueDrafts' || READ_ONCE.test(key)) return false
      store.update({ [slice]: { ...store.getState()[slice], [key]: value } })
      for (let waited = 0; waited < STORED_MS && !has(slice, key, value); waited += LOOK_MS) await pause(LOOK_MS)
      return has(slice, key, value)
    }
    const plain = slice === 'composerDrafts' && PLAIN.test(key) && !isData(parsed(String(value))) && !isData(parsed(String(here)))
    if (here !== undefined && !plain && !(replace && same(here, before))) return !full.add(place)
    const next = here === undefined || (replace && same(here, before)) ? value : joined(String(here), String(value))
    write(storage, PREFIX + account, { ...stored, [slice]: { ...drafts, [key]: next } })
    return has(slice, key, next)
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

  async function work(): Promise<Taken> {
    if (loggedOut()) return nothing()
    const answer = await ask({ type: 'list', account, app })
    if (!isData(answer) || !Array.isArray(answer['drafts'])) return nothing()
    const known = parsed(storage.getItem(takenKey) ?? storage.getItem(TAKEN_PREFIX + account))
    const taken: Data = isData(known) ? known : {}
    const note = () => {
      if (Object.keys(taken).length) keep(takenKey, taken)
      else storage.removeItem(takenKey)
      if (at) storage.removeItem(TAKEN_PREFIX + account)
    }
    const listed = new Set<string>()
    const confirmed: string[] = []
    let came = 0
    for (const item of answer['drafts']) {
      const parts = isData(item) ? partsOf(item['place']) : null
      const text = isData(item) && typeof item['value'] === 'string' ? item['value'] : null
      if (!parts || text === null) continue
      const place = JSON.stringify(parts)
      listed.add(place)
      const print = await hash(text)
      if (loggedOut()) return nothing(came)
      if (taken[place] !== print) {
        const [kind, a = '', b = ''] = parts
        const value = parsed(text)
        const last = taken[place]
        const done = kind === 'drafts' ? await draft(place, a as Slice, b, value, async here => last !== undefined && last === await hash(JSON.stringify(here))) : kind === 'documents' ? document(a, value) : kind === 'changes' && change(a, value)
        if (!done) continue
        came++
        taken[place] = print
        note()
      }
      confirmed.push(place)
    }
    for (const place of Object.keys(taken)) if (!listed.has(place)) delete taken[place]
    const reply = await ask({ type: 'confirm', account, app, places: confirmed })
    if (isData(reply) && Array.isArray(reply['gone'])) for (const place of reply['gone']) if (typeof place === 'string') delete taken[place]
    note()
    const held = Array.isArray(answer['held']) ? answer['held'].filter(place => typeof place === 'string') : []
    return { came, left: [...listed].filter(place => !confirmed.includes(place)).concat(held), busy: [...full], crowded }
  }

  return locks ? locks.request('legan.takeover', work) : work()
}

export type Handover = {
  left(): { collection: string; id: string; stuck: boolean }[]
  bring(options: Pick<TakeoverOptions, 'account' | 'storage' | 'running'>): Promise<void>
  freed(state: { composerDrafts?: Data; issueDrafts?: Data }): boolean
  forget(account: string, storage: KeptStorage | null): Promise<void>
}

export type Place = { at: string; ask: Ask }

export function handover(others: readonly Place[], app = ''): Handover {
  const left = new Map<string, string[]>()
  const busy = new Set<string>()
  let crowded = false
  return {
    left: () => [...left.values()].flat().map(id => ({ collection: 'other-address', id, stuck: true })),
    async bring(options) {
      crowded = false
      for (const { at, ask } of others) {
        await takeOver({ ...options, app, at, ask }).then(taken => {
          left.set(at, taken.left)
          for (const place of taken.busy) busy.add(place)
          crowded ||= taken.crowded
        }, () => console.warn('takeover.failed'))
      }
    },
    freed(state) {
      let any = crowded && Object.keys(state.composerDrafts ?? {}).filter(id => !UNSENT.test(id)).length < LIMIT
      if (any) crowded = false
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
        const answer = await ask({ type: 'forget', account, app, places: (left.get(at) ?? []).filter(place => partsOf(place)) })
        const key = `${TAKEN_PREFIX}${account}@${at}`
        const taken = parsed(storage?.getItem(key) ?? null)
        if (!isData(answer) || !Array.isArray(answer['gone']) || !isData(taken)) return
        for (const place of answer['gone']) delete taken[String(place)]
        if (Object.keys(taken).length) storage!.setItem(key, JSON.stringify(taken))
        else storage!.removeItem(key)
      }))
    },
  }
}
