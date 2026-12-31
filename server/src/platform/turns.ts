type Share = readonly [name: string, most: number]
type Waiter = { line: string; shares: readonly Share[]; start: () => void; at: string }
type Leave = (...names: string[]) => void

const LONGEST_QUEUE = { ofLine: 100, all: 1000 }

function count(counts: Map<string, number>, name: string, by: 1 | -1) {
  const now = (counts.get(name) ?? 0) + by
  if (now) counts.set(name, now)
  else counts.delete(name)
}

export function createTurns(waitMs: number): (line: string, shares: readonly Share[], stopped: AbortSignal) => Promise<Leave | null> {
  const running = new Map<string, number>()
  const queues = new Map<string, Map<string, Set<Waiter>>>()
  const waitingOf = new Map<string, number>()
  let waiting = 0
  const isFull = ([name, most]: Share) => (running.get(name) ?? 0) >= most
  const add = (waiter: Waiter, at: string) => {
    const lines = queues.get(at) ?? new Map<string, Set<Waiter>>()
    const line = lines.get(waiter.line) ?? new Set()
    waiter.at = at
    queues.set(at, lines.set(waiter.line, line.add(waiter)))
  }
  const remove = (waiter: Waiter) => {
    const lines = queues.get(waiter.at)
    const line = lines?.get(waiter.line)
    line?.delete(waiter)
    if (line?.size === 0) lines?.delete(waiter.line)
    if (lines?.size === 0) queues.delete(waiter.at)
  }
  const takeNext = (at: string): Waiter | undefined => {
    const lines = queues.get(at)
    const [first] = lines ?? []
    if (!lines || !first) return undefined
    const [name, line] = first
    const [waiter] = line
    if (waiter) remove(waiter)
    if (lines.delete(name)) lines.set(name, line)
    return waiter
  }
  const startFor = (shares: readonly Share[]): Leave => {
    for (const [name] of shares) count(running, name, 1)
    const held = new Map(shares)
    return (...names) => {
      const left = [...held].filter(([name]) => !names.length || names.includes(name))
      for (const [name] of left) {
        held.delete(name)
        count(running, name, -1)
      }
      for (const share of left) {
        while (!isFull(share)) {
          const next = takeNext(share[0])
          if (!next) break
          const full = next.shares.find(isFull)
          if (full) add(next, full[0])
          else next.start()
        }
      }
    }
  }
  return async (line, asked, stopped) => {
    const shares = [...asked]
    if (stopped.aborted) return null
    const full = shares.find(isFull)
    if (!full) return startFor(shares)
    if (waiting >= LONGEST_QUEUE.all || (waitingOf.get(line) ?? 0) >= LONGEST_QUEUE.ofLine) return null
    const answer = Promise.withResolvers<Leave | null>()
    const waiter: Waiter = { line, shares, at: full[0], start: () => answer.resolve(startFor(shares)) }
    const giveUp = () => {
      remove(waiter)
      answer.resolve(null)
    }
    add(waiter, full[0])
    waiting++
    count(waitingOf, line, 1)
    const timer = setTimeout(giveUp, waitMs)
    stopped.addEventListener('abort', giveUp, { once: true })
    try {
      return await answer.promise
    } finally {
      waiting--
      count(waitingOf, line, -1)
      clearTimeout(timer)
      stopped.removeEventListener('abort', giveUp)
    }
  }
}
