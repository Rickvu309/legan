import type { AppState } from '../store.ts'
import { ownerOf } from './drafts.ts'
import { NAMES, REST } from './owners.ts'
import { itemsOrOne, tabOf, unnamed } from './onDevice.ts'
import type { Data } from './records.ts'
import { isData } from './records.ts'
import { isStarted, joined } from './stored.ts'
import { openKept } from './takeover.ts'
import type { Kept } from './takeover.ts'
import { createTabs } from './tabs.ts'
import type { TabChannel, TabLocks, Tabs } from './tabs.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]
type Asks = (question: Data & { type: string }) => Promise<unknown>

export type NextDoorOptions = {
  app: string
  here?: string | undefined
  origin: string
  account: string
  tab: string
  session(): Promise<'over' | 'alive' | 'unknown'>
  named(stored: Pick<AppState, 'composerDrafts'>): Unsaved[]
  took(place: string, text: string): Promise<boolean>
  old?: boolean
  open?: typeof openKept
  pause?: (ms: number) => Promise<unknown>
}

export type NextDoor = ReturnType<typeof nextDoor>

type Stored = { place: string; tab: string | null; items: Unsaved[] }

const ANSWERS_MS = 1000
const FORGETS_MS = 5000

export function labelled(item: Unsaved, app: string, here?: string): Unsaved {
  const byKey = item.collection === 'unsent' || (item.collection === 'started' && isStarted('composerDrafts', item.id)) ? ownerOf(item.id) : REST
  const owner = byKey === REST ? app : byKey
  return owner === here ? item : { ...item, app: owner, where: NAMES[owner] ?? owner }
}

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

export function nextDoor({ app, here, origin, account, tab, session, named, took, old = false, open = openKept, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }: NextDoorOptions) {
  const channel: TabChannel = { postMessage: message => void ask({ type: 'tell', message }).catch(() => {}), onmessage: null, close() {} }
  let frame: Kept | null = null
  const kept = () => (frame ??= open(origin, { asker: 'leaving', say: ({ type, lock, message }) => (type === 'heard' ? channel.onmessage?.({ data: message } as MessageEvent) : door.hear(type, lock)) }))
  const ask: Asks = question => kept().ask({ ...question, account })
  const door = locksThere(ask)
  const nothing = () => {}
  const tabs = createTabs({ account, tab, channel, locks: door.locks, session, commit: nothing, ready: async () => {}, left: () => [], watch: () => nothing, cover: nothing, ended: nothing, resume: nothing })
  const listeners = new Set<() => void>()
  let there = false
  let lies = false
  let answered = false
  let unread = false
  let behind = false
  let stored: Stored[] = []
  let version = ''
  let number: number | undefined
  let generation = 0
  let agreed: { look: number | undefined; places: string[] } | undefined
  const inTime = <T>(answer: Promise<T>, within = ANSWERS_MS): Promise<T | null> => Promise.race([answer.catch(() => null), pause(within).then(() => null)])
  const keyOf = ({ collection, id }: Unsaved) => `${collection}\n${id}`

  async function look(type: 'all' | 'list' = 'all'): Promise<void> {
    const current = ++generation
    number = undefined
    const answer = await inTime(ask({ type }))
    if (!isData(answer) || !Array.isArray(answer['drafts'])) return
    answered = true
    const unreadable = Array.isArray(answer['unreadable']) ? answer['unreadable'].filter(isData) : null
    unread = answer['unread'] === true && (!unreadable || answer['beyond'] === true)
    const found: Stored[] = []
    for (const item of answer['drafts']) {
      if (!isData(item)) continue
      const [place, text] = [String(item['place']), String(item['value'])]
      const items = await took(place, text) ? [] : itemsOrOne(named, place, JSON.parse(text)).items
      found.push({ place, tab: tabOf(account, JSON.parse(place) as string[]), items })
    }
    for (const item of unreadable ?? []) {
      const [place, print] = [String(item['place']), String(item['print'])]
      found.push({ place, tab: tabOf(account, JSON.parse(place) as string[]), items: [unnamed(place, print)] })
    }
    if (generation !== current) return
    number = typeof answer['look'] === 'number' ? answer['look'] : undefined
    version = JSON.stringify([answer['drafts'], unreadable])
    stored = found
    for (const fn of listeners) fn()
  }

  function split(): { left: Unsaved[]; places: string[] } {
    const told = tabs.left()
    const all = new Map<string, Unsaved>()
    for (const item of told) all.set(keyOf(item), joined(item, all.get(keyOf(item))))
    const places: string[] = []
    for (const { place, tab: owner, items } of stored) {
      const speaks = owner !== null && tabs.speaks(owner)
      if (speaks && !items.some(item => all.has(keyOf(item)))) continue
      places.push(place)
      for (const item of items) if (!all.has(keyOf(item))) all.set(keyOf(item), item)
    }
    return { left: [...all.values()].map(item => labelled(item.collection === 'started' ? { ...item, at: origin } : item, app, here)), places }
  }

  return {
    at: origin,
    review: (freeze: boolean) => {
      const { places } = split()
      if (freeze) agreed = { look: number, places }
      return [origin, version, places]
    },
    warm: () => void kept(),
    cameBack: () => void ask({ type: 'came-back' }).catch(() => {}),
    onChange(fn: () => void) {
      listeners.add(fn)
      const off = tabs.onChange(fn)
      return () => { listeners.delete(fn); off() }
    },
    async begin() {
      agreed = undefined
      answered = unread = behind = false
      kept().mustAnswer()
      there = !!(await inTime(ask({ type: 'visit', tab })))
      if (there) await Promise.all([tabs.begin(), look()])
      else if (old) await look('list')
      lies = !there && stored.length > 0
    },
    left(): Unsaved[] {
      return there || lies ? split().left : []
    },
    answers: () => there,
    async check() {
      if (!there || await inTime(ask({ type: 'held' }))) return
      there = answered = false
      for (const fn of listeners) fn()
    },
    leftBehind: () => !answered || unread || behind,
    alone: () => !there || tabs.alone(),
    leads: () => !there || tabs.leads(),
    async close() {
      if (!there) return lies && agreed ? look('list') : undefined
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
    mark: async (on: boolean) => { if (there) await inTime(ask({ type: 'mark', on, look: number, places: split().places })) },
    async forget(exact = false) {
      if (!there && !lies && !(old && answered)) return
      const { places, look } = exact && agreed ? agreed : { places: split().places, look: number }
      if (there) tabs.over()
      if (exact && (!agreed || look === undefined)) { behind = true; return }
      const said = await inTime(ask({ type: 'forget', places, look }).then(async gone => (there && !exact ? ask({ type: 'mark', on: null, look: number }) : gone)), FORGETS_MS)
      behind = !isData(said) || said['left'] !== false
    },
  }
}

type Side = Pick<Tabs, 'begin' | 'left' | 'alone' | 'leads' | 'close' | 'open' | 'stay' | 'onChange'>

export function withNextDoors(own: Side, here: string, others: NextDoor[]): Side & { add(door: NextDoor): Promise<void> } {
  const listeners = new Map<() => void, (() => unknown)[]>()
  const inOrder = () => [{ at: here, side: own }, ...others.map(side => ({ at: side.at, side }))].sort((a, b) => (a.at < b.at ? -1 : 1)).map(({ side }) => side)
  let sides = inOrder()
  return {
    async add(door) {
      others.push(door)
      sides = inOrder()
      for (const [fn, offs] of listeners) offs.push(door.onChange(fn))
      await door.begin()
    },
    begin: async () => { await Promise.all(sides.map(side => side.begin())) },
    left: () => [own, ...others].flatMap(side => side.left()),
    alone: () => sides.every(side => side.alone()),
    leads: () => sides.every(side => side.leads()),
    close: async () => { for (const side of sides) await side.close() },
    open: () => { for (const side of sides) side.open() },
    stay: () => { for (const side of sides) side.stay() },
    onChange: fn => {
      listeners.set(fn, sides.map(side => side.onChange(fn)))
      return () => {
        for (const off of listeners.get(fn) ?? []) off()
        return listeners.delete(fn)
      }
    },
  }
}
