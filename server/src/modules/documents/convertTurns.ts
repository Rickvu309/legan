const ORDER = ['results', 'starts', 'downloads', 'background'] as const
const OTHERS_FIRST = { results: Infinity, starts: 2, downloads: 4, background: Infinity }

export type TurnLine = (typeof ORDER)[number]
export type TurnOptions = { line?: TurnLine; until?: number; account?: string; signal?: AbortSignal }
export type TurnLimits = { concurrent: number; waiting: number; waitingEach: number; waitMs: number }
export type Turns = <T>(work: () => Promise<T>, options?: TurnOptions) => Promise<T>

type Waiter = { account: string | undefined; go: () => void }

export function createTurns(limits: () => TurnLimits, refused: (why: string) => Error): Turns {
  const lines: Record<TurnLine, Waiter[]> = { results: [], starts: [], downloads: [], background: [] }
  const passed: Record<TurnLine, number> = { results: 0, starts: 0, downloads: 0, background: 0 }
  let working = 0
  let inBackground = 0

  const isFree = (line: TurnLine) => working < limits().concurrent && (line !== 'background' || (inBackground === 0 && ORDER.every(each => each === 'background' || lines[each].length === 0)))

  function begin(line: TurnLine) {
    working++
    for (const each of ORDER) passed[each] = each === line || lines[each].length === 0 ? 0 : passed[each] + 1
    if (line === 'background') inBackground++
  }

  function first(): TurnLine | undefined {
    const waiting = ORDER.filter(line => lines[line].length > 0)
    return waiting.findLast(line => passed[line] >= OTHERS_FIRST[line]) ?? waiting[0]
  }

  function next() {
    for (let line = first(); line && isFree(line); line = first()) lines[line].shift()?.go()
  }

  function over(line: TurnLine) {
    working--
    if (line === 'background') inBackground--
    next()
  }

  function whyNoPlace(line: TurnLine, account: string | undefined, waitMs: number): string | null {
    const { waiting, waitingEach } = limits()
    if (waitMs <= 0) return 'no_turn'
    if (line === 'background') return null
    if (lines[line].length >= waiting) return 'line_full'
    return account !== undefined && lines[line].filter(each => each.account === account).length >= waitingEach ? 'account_full' : null
  }

  function turn({ line = 'downloads', until, account, signal }: TurnOptions): Promise<void> {
    if (signal?.aborted) return Promise.reject(refused('left'))
    if (isFree(line)) {
      begin(line)
      return Promise.resolve()
    }
    const queue = lines[line]
    const waitMs = until !== undefined ? until - performance.now() : line === 'background' ? Infinity : limits().waitMs
    const none = whyNoPlace(line, account, waitMs)
    if (none) return Promise.reject(refused(none))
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
        account,
        go() {
          leave()
          begin(line)
          resolve()
        },
      }
      if (Number.isFinite(waitMs)) timer = setTimeout(() => drop('waited'), waitMs)
      signal?.addEventListener('abort', left, { once: true })
      if (queue.length === 0) passed[line] = 0
      queue.push(waiter)
    })
  }

  return async (work, options = {}) => {
    await turn(options)
    try {
      return await work()
    } finally {
      over(options.line ?? 'downloads')
    }
  }
}
