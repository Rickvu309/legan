const MAX_BACKOFF = 30_000

export interface RunEvent {
  seq: number
  at?: string
  [field: string]: unknown
}

export interface RunEventsPage {
  events?: RunEvent[]
  lastSeq?: unknown
}

export interface FollowApi {
  runs: { events(runId: string, after: number): Promise<RunEventsPage> }
}

export interface FollowedRun {
  events?: unknown
  [field: string]: unknown
}

export interface FollowOptions {
  api: FollowApi
  runId: string
  onEvents?: (events: RunEvent[]) => void
  sleep?: (ms: number) => Promise<unknown>
  onError?: (error: unknown) => void
}

export interface Follower {
  update(record: FollowedRun | null | undefined): void
  hold(): void
  resume(): void
  events(): RunEvent[]
  readonly lastSeq: number
  stop(): void
  idle(): Promise<void>
}

export function followRun({ api, runId, onEvents = () => {}, sleep, onError = () => {} }: FollowOptions): Follower {
  const wait = sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const events: RunEvent[] = []
  let have = 0
  let wanted = 0
  let fetching = false
  let stopped = false
  let held = false
  let failures = 0

  function take(page: RunEvent[]): boolean {
    let added = false
    for (const event of page) {
      if (typeof event?.seq !== 'number' || event.seq <= have) continue
      events.push(event)
      have = event.seq
      added = true
    }
    return added
  }

  async function pull(): Promise<void> {
    if (fetching || stopped || held) return
    fetching = true
    try {
      while (!stopped && !held && have < wanted) {
        let page: RunEventsPage
        try {
          page = await api.runs.events(runId, have)
        } catch (error) {
          const status = (error as { status?: unknown } | null | undefined)?.status
          if (status === 401 || status === 404) {
            onError(error)
            stopped = status === 401
            return
          }
          onError(error)
          await wait(Math.min(MAX_BACKOFF, 500 * 2 ** failures++))
          continue
        }
        failures = 0
        const sorted = [...(page.events ?? [])].sort((a, b) => a.seq - b.seq)
        const added = take(sorted)
        if (typeof page.lastSeq === 'number' && page.lastSeq > wanted) wanted = page.lastSeq
        if (!added) break
        if (!stopped && !held) onEvents([...events])
      }
    } finally {
      fetching = false
    }
  }

  return {
    update(record) {
      if (stopped || !record) return
      const last = Number(record.events) || 0
      if (last <= wanted && have >= wanted) return
      if (last > wanted) wanted = last
      void pull()
    },
    hold() {
      held = true
    },
    resume() {
      if (!held) return
      held = false
      if (events.length) onEvents([...events])
      void pull()
    },
    events: () => [...events],
    get lastSeq() {
      return have
    },
    stop() {
      stopped = true
    },
    idle: async () => {
      while (fetching) await new Promise(resolve => setTimeout(resolve, 5))
    },
  }
}
