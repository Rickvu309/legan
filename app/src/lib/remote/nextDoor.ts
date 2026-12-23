import type { AppState } from '../store.ts'
import type { Data } from './records.ts'
import { isData } from './records.ts'
import { openKept } from './takeover.ts'
import { createTabs } from './tabs.ts'
import type { TabChannel, TabLocks, Tabs } from './tabs.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]
type App = NonNullable<Unsaved['app']>
type Asks = (question: Data & { type: string }) => Promise<unknown>

export type NextDoorOptions = {
  app: App
  origin: string
  account: string
  tab: string
  session(): Promise<'over' | 'alive' | 'unknown'>
  named(stored: Pick<AppState, 'composerDrafts'>): Unsaved[]
  open?: typeof openKept
  pause?: (ms: number) => Promise<unknown>
}

export type NextDoor = ReturnType<typeof nextDoor>

const ANSWERS_MS = 1000

function locksThere(ask: Asks) {
  const asked = new Map<string, { granted(): void; lost(): void }>()
  let n = 0
  const locks: TabLocks = {
    request: (name, { mode, steal, signal }, work) => new Promise((resolve, reject) => {
      const lock = `l${++n}`
      const free = () => {
        asked.delete(lock)
        void ask({ type: 'unlock', lock }).catch(() => {})
      }
      const lost = () => {
        asked.delete(lock)
        reject(new Error('lock lost'))
      }
      asked.set(lock, { lost, granted: () => void Promise.resolve().then(work).then(resolve, reject).finally(free) })
      signal?.addEventListener('abort', () => {
        if (!asked.has(lock)) return
        free()
        lost()
      })
      void ask({ type: 'lock', lock, name, mode, steal }).then(answer => { if (!answer) lost() }, lost)
    }),
    query: async () => {
      const answer = await ask({ type: 'held' })
      return { held: isData(answer) && Array.isArray(answer['held']) ? answer['held'].map(name => ({ name: String(name) })) : [] }
    },
  }
  return { locks, hear: (type: unknown, lock: unknown) => asked.get(String(lock))?.[type === 'locked' ? 'granted' : 'lost']() }
}

export function nextDoor({ app, origin, account, tab, session, named, open = openKept, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }: NextDoorOptions) {
  const channel: TabChannel = { postMessage: message => void ask({ type: 'tell', message }).catch(() => {}), onmessage: null, close() {} }
  const kept = open(origin, { say: ({ type, lock, message }) => (type === 'heard' ? channel.onmessage?.({ data: message } as MessageEvent) : door.hear(type, lock)) })
  const ask: Asks = question => kept.ask({ ...question, account })
  const door = locksThere(ask)
  const nothing = () => {}
  const tabs = createTabs({ account, tab, channel, locks: door.locks, session, commit: nothing, ready: async () => {}, left: () => [], watch: () => nothing, cover: nothing, ended: nothing, resume: nothing })
  const listeners = new Set<() => void>()
  let there = false
  let stored: Unsaved[] = []
  let places: string[] = []
  const inTime = <T>(answer: Promise<T>): Promise<T | null> => Promise.race([answer.catch(() => null), pause(ANSWERS_MS).then(() => null)])
  const keyOf = ({ collection, id }: Unsaved) => `${collection}\n${id}`

  async function look(): Promise<void> {
    const answer = await inTime(ask({ type: 'list', app }))
    if (!isData(answer) || !Array.isArray(answer['drafts'])) return
    const composerDrafts = {} as Record<string, string>
    const found: Unsaved[] = []
    places = []
    for (const item of answer['drafts']) {
      const [place, value] = isData(item) ? [String(item['place']), JSON.parse(String(item['value'])) as unknown] : []
      if (place === undefined) continue
      const [store, a = '', b = ''] = JSON.parse(place) as string[]
      places.push(place)
      if (store === 'documents') found.push({ collection: 'documents', id: a.split('\n')[0]!, stuck: true })
      else if (store === 'changes') found.push(isData(value) ? { collection: String(value['collection']), id: String(value['record']), stuck: true } : { collection: 'tabs', id: 'other', stuck: true })
      else if (a === 'issueDrafts' || b.startsWith('factory:new:')) found.push({ collection: 'started', id: b, stuck: true })
      else composerDrafts[b] = String(value)
    }
    stored = [...found, ...named({ composerDrafts })]
    for (const fn of listeners) fn()
  }

  return {
    at: origin,
    onChange(fn: () => void) {
      listeners.add(fn)
      const off = tabs.onChange(fn)
      return () => { listeners.delete(fn); off() }
    },
    async begin() {
      there = !!(await inTime(ask({ type: 'visit', tab })))
      if (there) await Promise.all([tabs.begin(), look()])
    },
    left(): Unsaved[] {
      if (!there) return []
      const told = tabs.left()
      const known = new Set(told.map(keyOf))
      return [...told, ...stored.filter(item => !known.has(keyOf(item)))].map(item => ({ ...item, app }))
    },
    alone: () => !there || tabs.alone(),
    leads: () => !there || tabs.leads(),
    async close() {
      if (!there) return
      await tabs.close()
      await look()
    },
    open: () => { if (there) tabs.open() },
    stay() {
      if (!there) return
      tabs.stay()
      void ask({ type: 'leave' }).catch(() => {})
      there = false
    },
    mark: async (on: boolean) => { if (there) await inTime(ask({ type: 'mark', on })) },
    async forget() {
      if (!there) return
      tabs.over()
      await inTime(ask({ type: 'forget', app, places }).then(() => ask({ type: 'mark', on: null })))
    },
  }
}

export function withNextDoor(own: Tabs, here: string, other: NextDoor | null): Pick<Tabs, 'begin' | 'left' | 'alone' | 'leads' | 'close' | 'open' | 'stay' | 'onChange'> {
  if (!other) return own
  const inOrder = here < other.at ? [own, other] : [other, own]
  return {
    begin: async () => { await Promise.all([own.begin(), other.begin()]) },
    left: () => [...own.left(), ...other.left()],
    alone: () => own.alone() && other.alone(),
    leads: () => own.leads() && other.leads(),
    close: async () => { for (const side of inOrder) await side.close() },
    open: () => { for (const side of inOrder) side.open() },
    stay: () => { for (const side of inOrder) side.stay() },
    onChange: fn => {
      const offs = [own.onChange(fn), other.onChange(fn)]
      return () => offs.every(off => (off(), true))
    },
  }
}
