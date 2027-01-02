import { reconnectDelay } from './reconnect.ts'

const OVERDUE_MS = 500

export interface RunEvent {
  seq: number
  at?: string
  [field: string]: unknown
}

export interface RunEventsPage {
  events?: RunEvent[]
  lastSeq?: unknown
  live?: unknown
}

export interface FollowReadOptions {
  wait?: boolean
  signal?: AbortSignal
}

export interface FollowApi {
  runs: { events(runId: string, after: number, options?: FollowReadOptions): Promise<RunEventsPage> }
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
  random?: () => number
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

export function followRun({ api, runId, onEvents = () => {}, sleep, random, onError = () => {} }: FollowOptions): Follower {
  const wait = sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const events: RunEvent[] = []
  let have = 0
  let wanted = 0
  let fetching = false
  let stopped = false
  let held = false
  let failures = 0
  let tailing = false
  let controller: AbortController | null = null
  let caughtUp = false
  let rouse = () => {}

  function cut() {
    controller?.abort()
    controller = null
    rouse()
  }

  function rest(): Promise<unknown> {
    const roused = new Promise<void>(resolve => { rouse = resolve })
    return Promise.race([wait(reconnectDelay(failures++, random)), roused])
  }

  async function hurry(): Promise<void> {
    const asked = controller
    if (!asked || !caughtUp) return
    await wait(OVERDUE_MS)
    if (controller === asked && have < wanted) cut()
  }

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
      while (!stopped && !held && (tailing || have < wanted)) {
        let page: RunEventsPage
        const asked = new AbortController()
        controller = asked
        caughtUp = have >= wanted
        try {
          page = await api.runs.events(runId, have, { wait: true, signal: asked.signal })
        } catch (error) {
          if (asked.signal.aborted) continue
          const status = (error as { status?: unknown } | null | undefined)?.status
          if (status === 401 || status === 404) {
            onError(error)
            stopped = status === 401
            return
          }
          onError(error)
          await rest()
          continue
        }
        if (asked.signal.aborted) continue
        if (!page || typeof page !== 'object') {
          onError(new Error('The events page was empty.'))
          await rest()
          continue
        }
        failures = 0
        const sorted = [...(page.events ?? [])].sort((a, b) => a.seq - b.seq)
        const added = take(sorted)
        if (typeof page.lastSeq === 'number' && page.lastSeq > wanted) wanted = page.lastSeq
        tailing = page.live === true
        if (added && !stopped && !held) onEvents([...events])
        if (!added && !tailing) break
      }
    } finally {
      controller = null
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
      void hurry()
    },
    hold() {
      held = true
      cut()
    },
    resume() {
      if (!held) return
      held = false
      failures = 0
      rouse()
      if (events.length) onEvents([...events])
      void pull()
    },
    events: () => [...events],
    get lastSeq() {
      return have
    },
    stop() {
      stopped = true
      cut()
    },
    idle: async () => {
      while (fetching) await new Promise(resolve => setTimeout(resolve, 5))
    },
  }
}
