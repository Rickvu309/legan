export function countsLater(ask: () => void, waitMs: number): { used: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let usedSince = false
  const wait = () => {
    timer = setTimeout(() => {
      timer = undefined
      ask()
      if (!usedSince) return
      usedSince = false
      wait()
    }, waitMs)
  }
  return {
    used: () => { if (timer === undefined) wait(); else usedSince = true },
    stop: () => clearTimeout(timer),
  }
}

export const newestOf = (times: readonly (string | null | undefined)[]): string => times.reduce<string>((newest, at) => at && at > newest ? at : newest, '')

type Used = readonly { lastUsedAt: string | null }[]

export const lastUse = (callers: Used, guests: Used = []): string => newestOf([...callers, ...guests].map(({ lastUsedAt }) => lastUsedAt))
