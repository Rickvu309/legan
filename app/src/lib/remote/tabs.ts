import type { AppState } from '../store.ts'
import { LEADS_FOR_MS, PREFIX, leadOf } from './device.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]

export type TabChannel = { postMessage(message: unknown): void; onmessage: ((event: MessageEvent) => void) | null; close(): void; unref?: () => void }

export type TabLocks = {
  request(name: string, options: { mode?: 'shared' | 'exclusive'; signal?: AbortSignal; steal?: boolean }, work: () => unknown): Promise<unknown>
  query(): Promise<{ held?: { name?: string }[] }>
}

type Message = { from: string } & (
  | { type: 'leaving'; run: string }
  | { type: 'closing'; run: string; round: number }
  | { type: 'left'; to: string; run: string; round: number; left: Unsaved[] }
  | { type: 'open' }
  | { type: 'stay' }
  | { type: 'over' }
)

export type TabsOptions = {
  account: string
  tab: string
  channel: TabChannel | null
  locks: TabLocks | null
  commit(): void
  ready(): Promise<unknown>
  left(): Unsaved[]
  watch(fn: () => void): () => void
  cover(on: boolean): void
  session(): Promise<'over' | 'alive' | 'unknown'>
  ended(): void
  resume(unmark: boolean): void
  now?: () => number
  later?: (fn: () => void, ms: number) => () => void
}

type Other = { round: number; left: Unsaved[]; silent: boolean }

export type Tabs = ReturnType<typeof createTabs>

export const SILENT_MS = 1000
const COVER_MS = LEADS_FOR_MS
const UNCOUNTED_MS = 100
const BEAT_MS = 1000
const ASLEEP_MS = 4000
const NOT_READY: Unsaved = { collection: 'device', id: 'drafts', stuck: false }

const laterTimer = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms)
  return () => clearTimeout(timer)
}

export function createTabs({ account, tab, channel, locks, commit, ready, left, watch, cover, session, ended, resume, now: clock = Date.now, later = laterTimer }: TabsOptions) {
  const held = `${PREFIX}changes.${account}.`
  const lead = leadOf(account)
  const counts = !!channel && !!locks
  const others = new Map<string, Other>()
  const askers = new Map<string, { run: string; round: number; told: string }>()
  const listeners = new Set<() => void>()
  const gone = new Set<string>()
  let run = ''
  let round = 0
  let letLeadGo: (() => void) | null = null
  let leading: Promise<void> | null = null
  let ledSince = 0
  let beat = { at: 0, slept: false }
  let unwatch: (() => void) | null = null
  let isReady = false
  let heard = false
  let covered: { by: string | null; off(): void } | null = null
  let stopped = false

  const post = (message: Omit<Message, 'from'> & Record<string, unknown>) => {
    if (!stopped) channel?.postMessage({ ...message, from: tab })
  }
  const tell = () => {
    for (const fn of [...listeners]) fn()
  }

  function whenGone(id: string) {
    if (!locks || gone.has(id)) return
    gone.add(id)
    void locks.request(held + id, { mode: 'shared' }, () => {
      gone.delete(id)
      others.delete(id)
      forgetAsker(id)
      tell()
    }).catch(() => {})
  }

  function answer() {
    if (!askers.size) return
    const mine = isReady ? left() : [...left(), NOT_READY]
    const text = JSON.stringify(mine)
    for (const [to, asker] of askers) {
      const told = `${asker.run} ${asker.round} ${text}`
      if (told === asker.told) continue
      asker.told = told
      post({ type: 'left', to, run: asker.run, round: asker.round, left: mine })
    }
  }

  function hear() {
    if (heard) return
    heard = true
    queueMicrotask(() => {
      heard = false
      answer()
    })
  }

  function forgetAsker(id: string) {
    if (!askers.delete(id) || askers.size) return
    unwatch?.()
    unwatch = null
  }

  function asked(by: string, next: string, at: number) {
    const known = askers.get(by)
    if (known?.run === next) known.round = at
    else {
      askers.set(by, { run: next, round: at, told: '' })
      isReady = false
      whenGone(by)
    }
    unwatch ??= watch(hear)
    commit()
    if (known?.run === next) return
    void ready().catch(() => {}).then(() => {
      isReady = true
      answer()
    })
  }

  function uncover() {
    covered?.off()
    covered = null
    cover(false)
  }

  async function check(alone: boolean) {
    const now = covered
    const state = await session()
    if (stopped || covered !== now) return
    if (state === 'over') return ended()
    if (alone && !letLeadGo && !leading) void locks?.request(lead, { steal: true }, () => {}).catch(() => {})
    if (now) uncover()
    resume(!!now && !letLeadGo)
  }

  function coverFor(by: string | null) {
    covered?.off()
    const control = new AbortController()
    const now = { by, off() { control.abort(); limit() } }
    const limit = later(() => { if (covered === now) void check(true) }, COVER_MS)
    covered = now
    cover(true)
    void locks?.request(lead, { mode: 'shared', signal: control.signal }, () => (covered === now ? check(false) : undefined)).catch(() => {})
  }

  function on(message: Message) {
    if (!message || typeof message !== 'object' || message.from === tab) return
    const { from } = message
    if (message.type === 'leaving') {
      asked(from, message.run, 0)
      answer()
    } else if (message.type === 'closing') {
      asked(from, message.run, message.round)
      coverFor(from)
      answer()
    } else if (message.type === 'left') {
      if (message.to !== tab || message.run !== run) return
      if (!others.has(from)) whenGone(from)
      others.set(from, { round: message.round, left: message.left, silent: false })
      tell()
    } else if (message.type === 'over') {
      void check(false)
    } else {
      if (message.type === 'stay') forgetAsker(from)
      if (covered?.by !== from) return
      uncover()
      resume(false)
    }
  }

  async function count(): Promise<void> {
    if (!counts) return
    const now = run
    const { held: all = [] } = await locks.query()
    if (run !== now) return
    for (const { name } of all) {
      const id = name?.startsWith(held) ? name.slice(held.length) : tab
      if (id === tab || others.has(id)) continue
      others.set(id, { round: -1, left: [], silent: false })
      whenGone(id)
      later(() => {
        const other = others.get(id)
        if (run !== now || !other || other.round >= 0) return
        other.silent = true
        tell()
      }, SILENT_MS)
    }
  }

  const awake = () => !beat.slept && clock() - beat.at < ASLEEP_MS

  function watchSleep(): void {
    const mine: typeof beat = { at: clock(), slept: false }
    beat = mine
    const next = () => void later(() => {
      if (beat !== mine || !run || stopped) return
      if (!awake()) mine.slept = true
      mine.at = clock()
      next()
    }, BEAT_MS)
    next()
  }

  function takeLead(): Promise<void> {
    if (!locks || letLeadGo) return Promise.resolve()
    if (leading) return leading
    const now = run
    const taken = new Promise<void>(resolve => {
      const waiting = new AbortController()
      const request = (options: { signal?: AbortSignal; steal?: boolean }) => {
        let mine: (() => void) | null = null
        void locks.request(lead, options, () => new Promise<void>(release => {
          overdue()
          if (run !== now || stopped) return release()
          mine = letLeadGo = release
          ledSince = clock()
          leading = null
          resolve()
        })).catch(() => {}).finally(() => {
          if (mine && letLeadGo === mine) letLeadGo = null
        })
      }
      const overdue = later(() => {
        void session().then(state => {
          if (run !== now || stopped || letLeadGo) return
          if (state === 'over') return ended()
          waiting.abort()
          request({ steal: true })
        })
      }, COVER_MS)
      request({ signal: waiting.signal })
    })
    leading = taken
    return taken
  }

  function open() {
    if (!run) return
    post({ type: 'open' })
    letLeadGo?.()
    letLeadGo = null
  }

  if (channel) {
    channel.onmessage = event => on(event.data as Message)
    channel.unref?.()
  }

  return {
    onChange(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    begin(): Promise<void> {
      run = crypto.randomUUID()
      leading = null
      round = 0
      others.clear()
      post({ type: 'leaving', run })
      return count().catch(() => {})
    },
    left: (): Unsaved[] => [...others.values()].flatMap(other => (other.silent ? [] : other.round < 0 ? [{ collection: 'tabs', id: 'asking', stuck: false }] : other.left)),
    answered: (): string[] => [...others].filter(([, other]) => other.round >= 0).map(([id]) => id),
    alone: () => !others.size,
    speaks: (id: string) => (id ? others.has(id) && !others.get(id)!.silent : others.size > 0 && [...others.values()].every(other => !other.silent)),
    covered: () => !!covered,
    agreed: () => !!covered?.by,
    leads: () => awake() && (!counts || (!!letLeadGo && clock() - ledSince < COVER_MS)),
    coverSelf() {
      if (covered || letLeadGo) return
      commit()
      coverFor(null)
    },
    async close(): Promise<void> {
      watchSleep()
      await takeLead()
      const now = run
      const at = ++round
      await count().catch(() => {})
      if (run !== now) return
      post({ type: 'closing', run, round: at })
      if (!counts) return new Promise(resolve => void later(resolve, UNCOUNTED_MS))
      const quiet = () => [...others.values()].every(other => other.silent || other.round >= at)
      if (quiet()) return
      await new Promise<void>(resolve => {
        const done = () => {
          listeners.delete(look)
          stop()
          resolve()
        }
        const look = () => { if (quiet() || run !== now) done() }
        const stop = later(done, SILENT_MS)
        listeners.add(look)
      })
    },
    open,
    stay() {
      if (!run) return
      open()
      post({ type: 'stay' })
      run = ''
      others.clear()
    },
    over: () => post({ type: 'over' }),
    stop() {
      if (stopped) return
      covered?.off()
      covered = null
      unwatch?.()
      unwatch = null
      askers.clear()
      letLeadGo?.()
      letLeadGo = null
      run = ''
      stopped = true
      channel?.close()
    },
  }
}
