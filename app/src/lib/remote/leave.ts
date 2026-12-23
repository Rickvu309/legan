import type { AppState } from '../store.ts'
import type { Client } from './client.ts'
import type { Saver } from './documents.ts'

type Leaving = NonNullable<AppState['leaving']>

export type Unsaved = Leaving['left'][number]

export type Ended = boolean | 'unreachable'

type Known = Pick<AppState, 'askedChanges' | 'composerDrafts' | 'pendingWork' | 'pendingReplies'>

export type LeaveOptions = {
  flush(): Promise<unknown>
  unsaved(): Unsaved[]
  online(): boolean
  watch(fn: () => void): () => void
  show(next: Leaving | null): void
  end(): Promise<Ended>
  later?: (fn: () => void, ms: number) => () => void
  limit?: number
  settle?: number
}

export const ASK_AFTER_MS = 5000
const SETTLE_MS = 60
const SIGN_OUT_WITHIN_MS = 10_000
const SHOW_AFTER_MS = 100
const UNSENT = /^start:(.+)$|^session:([^:]+):unsent$/
const ATTACHED = /^(.+):(?:files|extras):unsent$/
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
    const going = start ? !!work && !work.error && !work.stoppedAt : /^(sending|stopping)$/.test(pendingReplies?.[reply!]?.state ?? '')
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
    if (UNSENT.test(key) || key.startsWith('factory:new:') || !saved.trim()) return []
    const owed = OWED.exec(key)?.[1]
    const attached = ATTACHED.exec(key)?.[1]
    const list = owed || attached ? parsed(saved) : null
    if (owed) return Array.isArray(list) && list.length ? [{ collection: 'stops', id: owed, stuck: false }] : []
    if (attached && (!list || (Array.isArray(list) && list.every(file => file?.state === 'failed')))) return []
    return [{ collection: 'unsent', id: attached ?? key, stuck: true }]
  })
}

export function unsavedIn(state: Known, client: Pick<Client, 'waiting'>, saver: Pick<Saver, 'unsavedIds' | 'state'> | null, elsewhere: boolean, sent: Iterable<Unsaved> = []): Unsaved[] {
  const all = new Map<string, Unsaved>()
  const add = (item: Unsaved) => {
    const key = `${item.collection}\n${item.id}`
    all.set(key, { ...item, stuck: item.stuck || !!all.get(key)?.stuck })
  }
  for (const change of client.waiting()) add({ ...change, stuck: false })
  for (const id of saver?.unsavedIds() ?? []) add({ collection: 'documents', id, stuck: saver!.state(id).state === 'refused' })
  for (const ask of state.askedChanges ?? []) add({ collection: ask.collection, id: ask.record, stuck: true })
  for (const message of [...messages(state), ...drafts(state)]) add(message)
  for (const item of sent) add(item)
  if (elsewhere) add({ collection: 'tabs', id: 'other', stuck: true })
  return [...all.values()]
}

export function createLeave({ flush, unsaved, online, watch, show, end, later = laterTimer, limit = ASK_AFTER_MS, settle = SETTLE_MS }: LeaveOptions) {
  let run: { done: Promise<boolean>; answer: (left: boolean) => void; off: (() => void)[]; asked: boolean; ending: boolean; halted: boolean; heard: boolean; calm: boolean; waited: boolean; ready: boolean } | null = null

  let shown = ''

  function close(left: boolean) {
    const ended = run
    run = null
    for (const off of ended?.off ?? []) off()
    if (!left) {
      shown = ''
      show(null)
    }
    ended?.answer(left)
  }

  async function finish() {
    if (!run || run.ending) return
    run.ending = true
    say({ state: 'saving', reachable: true, left: [] })
    const ended = await end()
    if (!run) return
    if (ended !== 'unreachable') return close(ended)
    run.ending = false
    run.halted = true
    say({ state: 'offline', reachable: false, left: unsaved() })
  }

  function say(next: Leaving) {
    const text = JSON.stringify(next)
    if (text === shown) return
    shown = text
    show(next)
  }

  function look() {
    if (!run || run.ending || run.halted) return
    const left = run.ready ? unsaved() : [...unsaved(), { collection: 'device', id: 'drafts', stuck: false }]
    if (!left.length) {
      if (!run.waited) return void finish()
      if (run.calm) return
      run.calm = true
      run.off.push(later(() => {
        if (!run) return
        run.calm = false
        if (unsaved().length) look()
        else void finish()
      }, settle))
      return
    }
    run.waited = true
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
      run = { done, answer, off: [], asked: false, ending: false, halted: false, heard: false, calm: false, waited: false, ready: false }
      const now = run
      void flush().catch(() => {}).then(() => {
        now.ready = true
        if (run === now) look()
      })
      run.off.push(watch(hear), later(() => {
        if (run) run.asked = true
        look()
      }, limit), later(look, SHOW_AFTER_MS))
      return done
    },
    stay(): Promise<boolean> {
      const done = run?.done ?? Promise.resolve(false)
      if (run && !run.ending) close(false)
      return done
    },
    lose(): Promise<boolean> {
      const done = run?.done ?? Promise.resolve(false)
      void finish()
      return done
    },
  }
}

export type EndOptions = {
  ask(signal: AbortSignal): Promise<{ ok: boolean; status: number }>
  hold(until: Promise<void> | null): void
  onSignedOut(fn: (() => void) | null): void
  out(): Promise<void>
  failed(): void
}

export async function endSession({ ask, hold, onSignedOut, out, failed }: EndOptions): Promise<Ended> {
  let goOn = () => {}
  hold(new Promise(resolve => { goOn = resolve }))
  const refused = new Promise<{ ok: boolean; status: number }>(resolve => onSignedOut(() => resolve({ ok: false, status: 401 })))
  const answer = await Promise.race([refused, ask(AbortSignal.timeout(SIGN_OUT_WITHIN_MS)).catch(() => null)])
  if (answer?.ok || answer?.status === 401) {
    await out()
    return true
  }
  hold(null)
  onSignedOut(answer ? null : () => void out())
  goOn()
  if (!answer) return 'unreachable'
  failed()
  return false
}
