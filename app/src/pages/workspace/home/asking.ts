type Asking<T> = { read: () => Promise<T>; got: (value: T) => void; failed: () => void }

export const REST_MS = 1000

export function createAsking<T>({ read, got, failed }: Asking<T>) {
  let running = false
  let changed = false
  let left = false
  let rest: ReturnType<typeof setTimeout> | undefined

  const askNow = async (): Promise<void> => {
    left = false
    if (running) return
    clearTimeout(rest)
    rest = undefined
    running = true
    changed = false
    try {
      got(await read())
    } catch {
      if (!changed) failed()
    }
    running = false
    if (left) return
    rest = setTimeout(() => {
      rest = undefined
      if (changed) void askNow()
    }, REST_MS)
  }

  const askSoon = (): void => {
    if (running || rest) changed = true
    else void askNow()
  }

  const leave = (): void => {
    left = true
    clearTimeout(rest)
    rest = undefined
  }

  return { askNow, askSoon, leave }
}
