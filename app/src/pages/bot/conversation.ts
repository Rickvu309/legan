import type { BotChange, BotEntry, BotFact, BotNews, BotNotices, BotNoticesChange, BotPage, BotState, Need } from '../../../../shared/index.ts'

export type Reply = { to: string; is: string }

export type Message = { id: string; text: string; files: string[]; seen: string | null; answer?: Reply }

export type Source = {
  page(before: string | null): Promise<BotPage>
  state(): Promise<BotState>
  needs(): Promise<Need[]>
  follow(account: string, hear: { read(): void; news(news: BotNews): void }): () => void
  write(run: string, hear: (text: string) => void): () => void
  send(message: Message): Promise<{ stored: boolean }>
  stop(turn: string): Promise<void>
  remove(entry: string): Promise<string[]>
  removeAll(): Promise<void>
  facts(): Promise<BotFact[]>
  forgetFact(id: string): Promise<unknown>
  notices(): Promise<BotNotices>
  changeNotices(wanted: BotNoticesChange): Promise<BotNotices>
  less(entry: string): Promise<unknown>
}

export type Conversation = {
  status: 'loading' | 'failed' | 'ready'
  entries: BotEntry[]
  more: boolean
  older: 'idle' | 'loading' | 'failed'
  state: BotState | null
}

const FIRST: Conversation = { status: 'loading', entries: [], more: false, older: 'idle', state: null }

const inOrder = (a: BotEntry, b: BotEntry): number => a.at.localeCompare(b.at) || a.seq - b.seq

export function withChanges(entries: readonly BotEntry[], more: boolean, changes: readonly BotChange[]): BotEntry[] {
  const now = new Map(entries.map(entry => [entry.id, entry]))
  const [oldest] = entries
  for (const { id, entry } of changes) {
    if (!entry) now.delete(id)
    else if (now.has(id) || !more || !oldest || inOrder(entry, oldest) > 0) now.set(id, entry)
  }
  return [...now.values()].sort(inOrder)
}

export function createConversation({ page, state, follow }: Pick<Source, 'page' | 'state' | 'follow'>) {
  let now = FIRST
  let before: string | null = null
  let reading: Promise<void> | null = null
  let again = false
  let missed: BotNews[] = []
  let run = 0
  let turns = 0
  let leave = () => {}
  const watchers = new Set<() => void>()

  function set(next: Partial<Conversation>): void {
    now = { ...now, ...next }
    for (const watcher of watchers) watcher()
  }

  function take({ changes, answering }: BotNews): void {
    if (answering !== undefined) turns++
    set({ entries: withChanges(now.entries, now.more, changes), ...(answering !== undefined && now.state && { state: { ...now.state, answering } }) })
  }

  async function readFrom(oldest: BotEntry | undefined): Promise<{ entries: BotEntry[]; before: string | null }> {
    const read = new Map<string, BotEntry>()
    let place: string | null = null
    for (;;) {
      const next: BotPage = await page(place)
      for (const entry of next.entries) read.set(entry.id, entry)
      place = next.before
      const last = next.entries.at(-1)
      if (!place || !last || !oldest || inOrder(last, oldest) <= 0) return { entries: [...read.values()].sort(inOrder), before: place }
    }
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

  function readAll(): Promise<void> {
    if (reading) {
      again = true
      return reading
    }
    again = false
    return alone(async current => {
      try {
        const [read, said] = await Promise.all([readFrom(now.entries[0]), state()])
        if (!current()) return
        before = read.before
        set({ status: 'ready', entries: read.entries, more: read.before !== null, state: said })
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
        now = { ...now, older: 'idle' }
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
      set({ entries: withChanges(now.entries, now.more, ids.map(id => ({ id, entry: null }))) })
    },
    async readState(): Promise<void> {
      const mine = run
      const heard = turns
      const said = await state().catch(() => null)
      if (said && mine === run && now.status === 'ready') set({ state: heard === turns ? said : { ...said, answering: now.state?.answering ?? null } })
    },
    async loadOlder(show: (change: () => void) => void = change => change()): Promise<void> {
      if (now.older === 'loading' || !before) return
      const mine = run
      set({ older: 'loading' })
      while (reading && mine === run) await reading
      if (mine !== run) return
      if (!before) return set({ older: 'idle' })
      await alone(async current => {
        try {
          const next = await page(before)
          if (!current()) return
          before = next.before
          const changes = next.entries.map(entry => ({ id: entry.id, entry }))
          show(() => set({ entries: withChanges(now.entries, false, changes), more: next.before !== null, older: 'idle' }))
        } catch {
          if (current()) set({ older: 'failed' })
        }
      })
    },
  }
}

export type ConversationStore = ReturnType<typeof createConversation>
