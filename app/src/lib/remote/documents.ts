import { newRequestId, refusedForNow } from './api.ts'
import type { Data } from './records.ts'
import { isData, same } from './records.ts'
import { RUN_READS } from './runReads.ts'

type Content = { body?: unknown; slides?: unknown; title?: unknown }

export type SaveInput = { requestId: string; baseRev: number; newVersion?: true } & Content

type Held = { hold: number; fields: Data; baseRev: number; data: Data | null; base: Data }

type Kept = { requestId?: unknown; baseRev?: unknown; content?: Content | null; base?: unknown; conflict?: unknown; at?: unknown }

export type SaveAnswer = { status: string; rev: number; version?: { n: number } & Data }

type Refusal = { error: unknown; content: Content; baseRev: number | undefined; at: number }

type Ask = { input: SaveInput; held: Held | null | undefined; n: number }

type Pin = { requestId: string; baseRev: number; fields: Data; title: unknown; kind: unknown; field: 'slides' | 'body' }

type KeptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type SaverClient = {
  busy(): boolean
  landing(collection: string, id: string, options?: { parked?: boolean }): Promise<boolean> | null
  idle(): Promise<unknown>
  held(collection: string, id: string): Held | null
  parked(collection: string, id: string): Data
  answering(collection: string, id: string): boolean
  current(collection: string, id: string): { data: Data | null; rev: number }
  copy(collection: string, id: string): { data: Data | null; rev: number } | null
  gone(collection: string, id: string): boolean
  restore(collection: string, id: string, fields: Data): boolean
  reached(collection: string, id: string, rev: number): Promise<unknown>
  release(collection: string, id: string, sent?: Data, rev?: number, holdId?: number | null): void
  onHeld(fn: (collection: string, id: string) => void): () => void
}

export type SaverApi = { documents: { save(id: string, input: SaveInput, options?: { keepalive?: boolean }): Promise<unknown> } }

export type SaveEvent = { id: string; status: string; error?: unknown; newVersion?: boolean; version?: SaveAnswer['version']; rev?: number; title?: unknown; at?: unknown }

export type DocumentSaveState = { state: 'waiting' | 'saving' | 'refused' | 'saved'; error: unknown }

export type SaverOptions = {
  client: SaverClient
  api: SaverApi
  emit?: (event: SaveEvent) => void
  delay?: number
  settleWithin?: number
  retries?: number[]
  patience?: number
  wait?: ((ms: number) => Promise<unknown>) | undefined
  setTimer?(fn: () => void, ms: number): unknown
  clearTimer?(timer: unknown): void
  requestId?: () => string
  keepaliveBytes?: number
  storage?: KeptStorage | null
  account?: string | null
  now?: () => number
}

const COLLECTION = 'documents'
const intentOf = ({ requestId, baseRev, newVersion, ...content }: SaveInput): Content => content
const UNHELD = ['kept', 'replay']
export const KEEPALIVE_BYTES = 60_000
const LEFT_PREFIX = 'legan.drafts.documents.'

function leftBehind(storage: KeptStorage | null, account: string | null) {
  const key = LEFT_PREFIX + account
  const read = (): Record<string, Kept | null> => {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
      return isData(saved) ? (saved as Record<string, Kept | null>) : {}
    } catch {
      return {}
    }
  }
  const write = (all: Record<string, Kept | null>) => {
    try {
      if (Object.keys(all).length) storage!.setItem(key, JSON.stringify(all))
      else storage!.removeItem(key)
      return true
    } catch {
      return false
    }
  }
  return {
    all: read,
    keep(id: string, entry: Kept) {
      if (!storage || !account) return false
      const all = read()
      return write({ ...all, [id]: entry }) || write({ ...all, [id]: { ...entry, base: null } })
    },
    put(id: string, entry: Kept) {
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
  settleWithin = 10_000,
  retries = [1000, 3000, 8000, 15_000, 30_000],
  patience = 3,
  wait,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  requestId = () => newRequestId('save'),
  keepaliveBytes = KEEPALIVE_BYTES,
  storage = null,
  account = null,
  now = () => Date.now(),
}: SaverOptions) {
  const left = leftBehind(storage, account)
  const timers = new Map<string, unknown>()
  const running = new Map<string, Promise<SaveAnswer | null>>()
  const pinned = new Map<string, Pin>()
  const titles = new Map<string, string>()
  const asking = new Map<string, Ask>()
  const answers = new Set<(id: string, ask: Ask, result: SaveAnswer) => void>()
  let asks = 0
  const answered = new Map<string, { fields: Data; rev: number; hold: number | null; input: SaveInput }>()
  const stuck = new Map<string, unknown>()
  const watchers = new Set<(id: string, error: unknown) => void>()
  const waitingOn = new Map<string, unknown>()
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

  function refusedAlready(id: string, content: Content, baseRev: number) {
    const refusal = refusals.get(id)?.['save']
    return !!refusal && refusal.baseRev === baseRev && same(refusal.content, content)
  }

  function refuse(id: string, kind: string, error: unknown, content: Content, baseRev?: number) {
    refusals.set(id, { ...refusals.get(id), [kind]: { error, content, baseRev, at: ++refusedCount } })
    changed()
  }

  function shownRefusal(id: string) {
    const all = refusals.get(id)
    if (!all) return null
    const held = client.held(COLLECTION, id) !== null
    const shown = Object.entries(all).filter(([kind]) => held || UNHELD.includes(kind)).map(([, r]) => r)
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

  async function send(id: string, input: SaveInput, { endless = true } = {}) {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await api.documents.save(id, input)
        } catch (error) {
          if (!refusedForNow(error) || !retries.length || stopped) throw error
          if (attempt === 0) {
            waitingOn.set(id, error)
            changed()
            emit({ id, status: 'waiting', error, newVersion: !endless })
          }
          if (attempt >= patience) {
            if (!endless) throw error
            if (!stuck.has(id)) giveUpOn(id, error)
          }
          await pause(retries[Math.min(attempt, retries.length - 1)]!).promise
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

  async function finish(id: string, input: SaveInput, held: Held | null | undefined, sending: Promise<unknown>, older: string | null = null): Promise<SaveAnswer> {
    const newVersion = !!input.newVersion
    let result: SaveAnswer
    const ask = { input, held, n: ++asks }
    asking.set(id, ask)
    try {
      result = (await sending) as SaveAnswer
    } catch (error) {
      if (asking.get(id) === ask) asking.delete(id)
      const forNow = refusedForNow(error)
      if (!forNow && pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
      if (!forNow) refuse(id, newVersion ? 'version' : held ? 'save' : 'replay', error, intentOf(input), input.baseRev)
      emit({ id, status: forNow ? 'waiting' : 'error', error, newVersion })
      if (forNow && !stopped && client.held(COLLECTION, id)) schedule(id)
      throw error
    }
    for (const hear of [...answers]) hear(id, ask, result)
    if (asking.get(id) === ask) asking.delete(id)
    if (pinned.get(id)?.requestId === input.requestId) pinned.delete(id)
    if (left.forget(id, intentOf(input), result.status === 'saved' ? older : null)) wrote.delete(id)
    if (titles.get(id) === input.title) titles.delete(id)
    if (result.status === 'saved') {
      const answer = { fields: held?.fields ?? {}, rev: result.rev, hold: held ? held.hold : null, input }
      answered.set(id, answer)
      const settled = pause(settleWithin)
      try {
        await Promise.race([client.reached(COLLECTION, id, result.rev), settled.promise])
      } finally {
        settled.cancel()
        if (answered.get(id) === answer) answered.delete(id)
      }
      client.release(COLLECTION, id, held?.fields ?? {}, result.rev, answer.hold)
    } else {
      client.release(COLLECTION, id, held?.fields, undefined, held ? held.hold : null)
    }
    if (refusals.has(id) && !refusedHeld(id)) {
      refusals.delete(id)
      changed()
    }
    emit({ id, status: result.status, version: result.version, rev: result.rev, newVersion })
    return result
  }

  async function once(id: string, newVersion: boolean): Promise<SaveAnswer | null> {
    if (client.busy()) await client.idle()
    const held = client.held(COLLECTION, id)
    if (!held && !newVersion) return null
    const own = wrote.get(id)
    const older = own && held && own.hold === held.hold && left.stamp(id) === own.requestId ? own.requestId : null
    const input = prepare(id, newVersion, held)
    if (!input) return null
    if (!newVersion && refusedAlready(id, intentOf(input), input.baseRev)) return null
    return finish(id, input, held, send(id, input, { endless: !newVersion }), older)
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

  function hide() {
    let budget = keepaliveBytes
    const ids = new Set([...timers.keys(), ...running.keys(), ...stuck.keys()])
    const out: Promise<unknown>[] = []
    for (const id of ids) {
      const answer = answered.get(id)
      if (answer) {
        answered.delete(id)
        client.release(COLLECTION, id, answer.fields, answer.rev, answer.hold)
      }
      const held = client.held(COLLECTION, id)
      if (!held) continue
      const draft = prepare(id, false, held)
      if (!draft) continue
      const { requestId: ask, baseRev, ...content } = draft
      const unanswered = asking.get(id)?.input
      const strict = (input: SaveInput) => ('slides' in input ? { slides: input.slides } : { body: input.body })
      const typedOn = unanswered && unanswered.baseRev !== 0 && asking.get(id)?.held?.hold === held.hold
      const bases = [held.base, ...(typedOn ? [strict(unanswered)] : [])]
      const refused = refusedAlready(id, content, baseRev)
      if (left.keep(id, { requestId: ask, baseRev, content, base: bases, at: now() })) wrote.set(id, { requestId: ask, hold: held.hold })
      else wrote.delete(id)
      const replay = unanswered && Object.entries(strict(unanswered)).every(([f, value]) => same(value, content[f as 'slides' | 'body']))
      if ((unanswered && !replay) || client.answering(COLLECTION, id) || refused) continue
      const input = replay && unanswered ? unanswered : draft
      const from = replay ? asking.get(id)?.held : held
      cancel(id)
      const bytes = new TextEncoder().encode(JSON.stringify(input)).length
      if (bytes > budget) {
        out.push(save(id).catch(() => null))
        continue
      }
      budget -= bytes
      const sending = api.documents.save(id, input, { keepalive: true })
      const run = finish(id, input, from, sending)
      beside(id, run)
      out.push(run.catch(() => null))
    }
    return Promise.all(out)
  }

  async function restore() {
    const out: string[] = []
    const sending: Promise<unknown>[] = []
    const forget = (id: string) => {
      wrote.delete(id)
      left.forget(id)
    }
    for (const [id, entry] of Object.entries(left.all())) {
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
        sending.push(queue(id, () => finish(id, input, null, send(id, input))).catch(() => null))
        continue
      }
      const data = copy.data!
      const sameText = same(data[field], content[field])
      const sameTitle = typeof content.title !== 'string' || content.title === data['title']
      if (sameText && sameTitle) {
        forget(id)
        continue
      }
      const title = typeof content.title === 'string' ? content.title : data['title']
      const bases: Data[] | null = Array.isArray(entry.base) && entry.base.every(b => b && typeof b === 'object' && field in b) ? entry.base : null
      const apart = client.held(COLLECTION, id) !== null
      if (!sameText && !apart && bases && bases.some(b => same(b[field], data[field]))) {
        const retitled = title !== data['title'] && typeof title === 'string' && title.trim()
        if (retitled) titles.set(id, title)
        if (!client.restore(COLLECTION, id, { [field]: content[field] })) {
          if (retitled && titles.get(id) === title) titles.delete(id)
          continue
        }
        forget(id)
        emit({ id, status: 'restored', title, at: entry.at })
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
      sending.push(queue(id, () => finish(id, input, null, send(id, input))).catch(() => null))
    }
    await Promise.all(sending)
    return out
  }

  const off = client.onHeld((collection, id) => {
    if (collection === COLLECTION) schedule(id)
  })

  function state(id: string): DocumentSaveState {
    if (waitingOn.has(id)) return { state: 'waiting', error: waitingOn.get(id) }
    if (running.has(id) || (timers.has(id) && !refusedHeld(id))) return { state: 'saving', error: null }
    const refusal = shownRefusal(id)
    if (refusal) return { state: 'refused', error: refusal.error }
    return { state: 'saved', error: null }
  }

  return {
    save,
    stored,
    hide,
    restore,
    state,
    unsaved: () => new Set([...timers.keys(), ...running.keys(), ...waitingOn.keys(), ...[...refusals.keys()].filter(id => shownRefusal(id))]).size,
    unreachable: () => [...waitingOn.values()].some(error => (error as { code?: unknown } | null | undefined)?.code === 'network'),
    onChange(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    flush(id: string): Promise<SaveAnswer | null> {
      const run = running.get(id)
      if (!timers.has(id) && !client.held(COLLECTION, id)) return run ? awaited(id, run) : Promise.resolve(null)
      return awaited(id, save(id))
    },
    flushAll() {
      return Promise.allSettled([...timers.keys()].map(id => save(id)))
    },
    stop() {
      stopped = true
      wrote.clear()
      off()
      for (const id of [...timers.keys()]) cancel(id)
    },
  }
}

export type Saver = ReturnType<typeof createSaver>
