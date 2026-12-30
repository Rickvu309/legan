import type { BotChange, BotDay, BotEntry, BotClosedFact, BotFact, BotFacts, BotFound, BotNews, BotNotices, BotNoticesChange, BotPage, BotState, Need } from '../../../../shared/index.ts'

export type Reply = { to: string; is: string }

export type Message = { id: string; text: string; files: string[]; seen: string | null; answer?: Reply }

export type Source = {
  page(before: string | null): Promise<BotPage>
  around(entry: string): Promise<BotPage>
  newer(after: string): Promise<BotPage>
  search(words: string, before: string | null): Promise<BotFound>
  day(day: string, zone: string): Promise<BotDay>
  removeDay(shown: BotDay): Promise<unknown>
  state(): Promise<BotState>
  needs(): Promise<Need[]>
  follow(account: string, hear: { read(): void; news(news: BotNews): void }): () => void
  write(run: string, hear: (text: string) => void): () => void
  send(message: Message): Promise<{ stored: boolean }>
  stop(turn: string): Promise<void>
  remove(entry: string): Promise<string[]>
  removeAll(): Promise<void>
  facts(): Promise<BotFacts>
  correctFact(id: string, wanted: { id: string; text: string }): Promise<{ fact: BotFact; closed: BotClosedFact }>
  pauseFacts(on: boolean): Promise<Pick<BotFacts, 'pausedSince'>>
  forgetFact(id: string): Promise<unknown>
  notices(): Promise<BotNotices>
  changeNotices(wanted: BotNoticesChange): Promise<BotNotices>
  less(entry: string): Promise<unknown>
  again(entry: string): Promise<{ said: string }>
  undo(entry: string): Promise<{ said: string }>
}

type Loading = 'idle' | 'loading' | 'failed'

export type Conversation = {
  status: 'loading' | 'failed' | 'ready'
  entries: BotEntry[]
  more: boolean
  older: Loading
  after: string | null
  newer: Loading
  found: { id: string } | null
  state: BotState | null
}

const FIRST: Conversation = { status: 'loading', entries: [], more: false, older: 'idle', after: null, newer: 'idle', found: null, state: null }

export const isGone = (error: unknown): boolean => (error as { status?: number } | null)?.status === 404

const inOrder = (a: BotEntry, b: BotEntry): number => a.at.localeCompare(b.at) || a.seq - b.seq

export function withChanges(entries: readonly BotEntry[], more: boolean, changes: readonly BotChange[], after = false): BotEntry[] {
  const now = new Map(entries.map(entry => [entry.id, entry]))
  const [oldest] = entries
  const newest = entries.at(-1)
  for (const { id, entry } of changes) {
    if (!entry) now.delete(id)
    else if (now.has(id) || ((!more || !oldest || inOrder(entry, oldest) > 0) && (!after || (newest && inOrder(entry, newest) < 0)))) now.set(id, entry)
  }
  return [...now.values()].sort(inOrder)
}

type Read = { entries: BotEntry[]; before: string | null; after: string | null }

export function createConversation({ page, around, newer, state, follow }: Pick<Source, 'page' | 'around' | 'newer' | 'state' | 'follow'>) {
  let now = FIRST
  let before: string | null = null
  let reading: Promise<void> | null = null
  let again = false
  let missed: BotNews[] = []
  let run = 0
  let checks = 0
  let applied = 0
  let turns = 0
  let looks = 0
  let leave = () => {}
  const watchers = new Set<() => void>()

  function set(next: Partial<Conversation>): void {
    now = { ...now, ...next }
    for (const watcher of watchers) watcher()
  }

  function take({ changes, answering }: BotNews): void {
    if (answering !== undefined) turns++
    set({ entries: withChanges(now.entries, now.more, changes, now.after !== null), ...(answering !== undefined && now.state && { state: { ...now.state, answering } }) })
  }

  async function readFrom(oldest: BotEntry | undefined): Promise<Read> {
    const read = new Map<string, BotEntry>()
    let place: string | null = null
    for (;;) {
      const next: BotPage = await page(place)
      for (const entry of next.entries) read.set(entry.id, entry)
      place = next.before
      const last = next.entries.at(-1)
      if (!place || !last || !oldest || inOrder(last, oldest) <= 0) return { entries: [...read.values()].sort(inOrder), before: place, after: null }
    }
  }

  async function readPlace(): Promise<Read> {
    const { entries, found, after } = now
    const [oldest] = entries
    const newest = entries.at(-1)
    if (after === null || !oldest || !newest) return readFrom(oldest)
    for (const id of new Set([found?.id ?? newest.id, newest.id, oldest.id])) {
      const first = await around(id).catch(error => {
        if (isGone(error)) return null
        throw error
      })
      if (!first) continue
      const read = new Map(first.entries.map(entry => [entry.id, entry]))
      let older = first.before
      let later = first.after ?? null
      for (let last = first.entries.at(-1); older && last && inOrder(last, oldest) > 0;) {
        const next = await page(older)
        for (const entry of next.entries) read.set(entry.id, entry)
        older = next.before
        last = next.entries.at(-1)
      }
      for (let last = first.entries[0]; later && last && inOrder(last, newest) < 0;) {
        const next = await newer(later)
        for (const entry of next.entries) read.set(entry.id, entry)
        later = next.after ?? null
        last = next.entries[0]
      }
      return { entries: [...read.values()].sort(inOrder), before: older, after: later }
    }
    return readFrom(undefined)
  }

  const shown = (read: Read) => {
    before = read.before
    return { entries: read.entries, more: read.before !== null, older: 'idle' as const, after: read.after, newer: 'idle' as const }
  }

  function alone(work: (current: () => boolean) => Promise<void>): Promise<void> {
    const mine = run
    const current = () => mine === run
    const done = work(current).finally(() => {
      if (!current()) return
      reading = null
      const late = missed
      missed = []
      for (const news of late) take(news)
      if (again) void readAll()
    })
    reading = done
    return done
  }

  async function next(work: (current: () => boolean) => Promise<void>): Promise<void> {
    const mine = run
    while (reading && mine === run) await reading
    if (mine === run) await alone(work)
  }

  function checkState() {
    const check = ++checks
    const heard = turns
    return (said: BotState) => {
      if (check < applied) return now.state
      applied = check
      return heard === turns ? said : { ...said, answering: now.state?.answering ?? null }
    }
  }

  function readAll(): Promise<void> {
    if (reading) {
      again = true
      return reading
    }
    again = false
    return alone(async current => {
      try {
        const accept = checkState()
        const [read, said] = await Promise.all([readPlace(), state()])
        if (!current()) return
        set({ status: 'ready', ...shown(read), state: accept(said) })
      } catch {
        if (current() && now.status !== 'ready') set({ status: 'failed' })
      }
    })
  }

  async function open(): Promise<void> {
    const mine = run
    await readAll()
    if (mine !== run || now.status !== 'ready' || !now.state) return
    leave()
    leave = follow(now.state.account, {
      read: () => { if (mine === run) void readAll() },
      news: news => {
        if (mine !== run) return
        if (reading) missed.push(news)
        else take(news)
      },
    })
  }

  return {
    get: () => now,
    subscribe(watcher: () => void) {
      watchers.add(watcher)
      return () => void watchers.delete(watcher)
    },
    start() {
      void open()
      return () => {
        run++
        reading = null
        again = false
        missed = []
        now = { ...now, older: 'idle', newer: 'idle' }
        leave()
        leave = () => {}
      }
    },
    retry() {
      set({ status: 'loading' })
      return open()
    },
    refresh: readAll,
    forget(ids: readonly string[]): void {
      set({ entries: withChanges(now.entries, now.more, ids.map(id => ({ id, entry: null })), now.after !== null) })
    },
    async readState(): Promise<void> {
      const mine = run
      const accept = checkState()
      const said = await state().catch(() => null)
      if (said && mine === run && now.status === 'ready') set({ state: accept(said) })
    },
    async find(id: string): Promise<'shown' | 'gone' | 'failed'> {
      let done: 'shown' | 'gone' | 'failed' = 'shown'
      const mine = ++looks
      if (now.entries.some(entry => entry.id === id)) {
        set({ found: { id } })
        return done
      }
      await next(async current => {
        if (mine !== looks) return
        try {
          const read = await around(id)
          if (current() && mine === looks) set({ ...shown({ entries: read.entries.toSorted(inOrder), before: read.before, after: read.after ?? null }), found: { id } })
        } catch (error) {
          done = isGone(error) ? 'gone' : 'failed'
        }
      })
      return done
    },
    async latest(): Promise<void> {
      looks++
      if (now.after === null) return
      set({ newer: 'loading' })
      await next(async current => {
        if (now.after === null) return
        try {
          const read = await readFrom(undefined)
          if (current()) set({ ...shown(read), found: null })
        } catch {
          if (current()) set({ newer: 'failed' })
        }
      })
    },
    async loadNewer(): Promise<void> {
      if (now.after === null || now.newer === 'loading') return
      set({ newer: 'loading' })
      await next(async current => {
        if (now.after === null) return set({ newer: 'idle' })
        try {
          const read = await newer(now.after)
          if (current()) set({ entries: withChanges(now.entries, now.more, read.entries.map(entry => ({ id: entry.id, entry }))), after: read.after ?? null, newer: 'idle' })
        } catch {
          if (current()) set({ newer: 'failed' })
        }
      })
    },
    async loadOlder(show: (change: () => void) => void = change => change()): Promise<void> {
      if (now.older === 'loading' || !before) return
      set({ older: 'loading' })
      await next(async current => {
        if (!before) return set({ older: 'idle' })
        try {
          const read = await page(before)
          if (!current()) return
          before = read.before
          const changes = read.entries.map(entry => ({ id: entry.id, entry }))
          show(() => set({ entries: withChanges(now.entries, false, changes, now.after !== null), more: read.before !== null, older: 'idle' }))
        } catch {
          if (current()) set({ older: 'failed' })
        }
      })
    },
  }
}

export type ConversationStore = ReturnType<typeof createConversation>
