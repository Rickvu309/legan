type Share = readonly [name: string, most: number]

export function createTurns(waitMs: number): (shares: readonly Share[], stopped: AbortSignal) => Promise<(() => void) | null> {
  const running = new Map<string, number>()
  const waiting = new Map<readonly Share[], () => void>()
  const isFree = (shares: readonly Share[]) => shares.every(([name, most]) => (running.get(name) ?? 0) < most)
  const count = (shares: readonly Share[], by: 1 | -1) => {
    for (const [name] of shares) {
      const now = (running.get(name) ?? 0) + by
      if (now) running.set(name, now)
      else running.delete(name)
    }
  }
  const startFor = (shares: readonly Share[]) => {
    count(shares, 1)
    let isLeft = false
    return () => {
      if (isLeft) return
      isLeft = true
      count(shares, -1)
      for (const [next, start] of waiting) if (isFree(next)) start()
    }
  }
  return async (asked, stopped) => {
    const shares = [...asked]
    if (stopped.aborted) return null
    if (isFree(shares)) return startFor(shares)
    const answer = Promise.withResolvers<(() => void) | null>()
    const giveUp = () => {
      waiting.delete(shares)
      answer.resolve(null)
    }
    const timer = setTimeout(giveUp, waitMs)
    stopped.addEventListener('abort', giveUp, { once: true })
    waiting.set(shares, () => {
      waiting.delete(shares)
      answer.resolve(startFor(shares))
    })
    try {
      return await answer.promise
    } finally {
      clearTimeout(timer)
      stopped.removeEventListener('abort', giveUp)
    }
  }
}
