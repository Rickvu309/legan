export type TurnOptions = { waitMs?: number; signal?: AbortSignal; background?: boolean }
export type TurnLimits = { concurrent: number; waiting: number; waitMs: number }
export type Turns = <T>(work: () => Promise<T>, options?: TurnOptions) => Promise<T>

type Waiter = { go: () => void }

export function createTurns(limits: () => TurnLimits, refused: (why: string) => Error): Turns {
  const line: Waiter[] = []
  const behind: Waiter[] = []
  let working = 0
  let workingBehind = 0

  const isFree = (background: boolean) => working < limits().concurrent && (!background || (workingBehind === 0 && line.length === 0))

  function begin(background: boolean) {
    working++
    if (background) workingBehind++
  }

  function next() {
    while (line.length > 0 && isFree(false)) line.shift()?.go()
    while (behind.length > 0 && isFree(true)) behind.shift()?.go()
  }

  function over(background: boolean) {
    working--
    if (background) workingBehind--
    next()
  }

  function turn({ waitMs = limits().waitMs, signal, background = false }: TurnOptions): Promise<void> {
    if (signal?.aborted) return Promise.reject(refused('left'))
    if (isFree(background)) {
      begin(background)
      return Promise.resolve()
    }
    const queue = background ? behind : line
    if (waitMs <= 0) return Promise.reject(refused('no_turn'))
    if (queue.length >= limits().waiting && !background) return Promise.reject(refused('line_full'))
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      const leave = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', left)
      }
      const drop = (why: string) => {
        const at = queue.indexOf(waiter)
        if (at >= 0) queue.splice(at, 1)
        leave()
        reject(refused(why))
      }
      const left = () => drop('left')
      const waiter: Waiter = {
        go() {
          leave()
          begin(background)
          resolve()
        },
      }
      if (Number.isFinite(waitMs)) timer = setTimeout(() => drop('waited'), waitMs)
      signal?.addEventListener('abort', left, { once: true })
      queue.push(waiter)
    })
  }

  return async (work, options = {}) => {
    await turn(options)
    try {
      return await work()
    } finally {
      over(options.background === true)
    }
  }
}
