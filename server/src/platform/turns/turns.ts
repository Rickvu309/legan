export type TurnOptions<Line extends string> = { line: Line; account: string; until?: number; signal?: AbortSignal }

type LineRules = { atOnce?: number; othersFirst?: number; waiting?: number; waitingEach?: number; waitMs?: number }
type Limits<Line extends string> = { atOnce: number; lines: Record<Line, LineRules> }
type Waiting = Map<string, (() => void)[]>

export function createTurns<Line extends string>(limits: () => Limits<Line>, refused: (why: string) => Error = why => new Error(why)): <T>(work: () => Promise<T>, options: TurnOptions<Line>) => Promise<T> {
  const lines = (Object.keys(limits().lines) as Line[]).map(name => ({ name, waiting: new Map() as Waiting, working: 0, passed: 0 }))
  type Entry = (typeof lines)[number]
  let working = 0

  const rulesOf = ({ name }: Entry): LineRules => limits().lines[name]
  const isFree = (line: Entry) => working < limits().atOnce && line.working < (rulesOf(line).atOnce ?? Infinity)
  const inLine = ({ waiting }: Entry) => [...waiting.values()].reduce((sum, own) => sum + own.length, 0)

  function begin(line: Entry) {
    working++
    line.working++
    for (const each of lines) each.passed = each === line ? 0 : each.passed + 1
  }

  function goFirst({ waiting }: Entry) {
    for (const [account, own] of waiting) {
      waiting.delete(account)
      const go = own.shift()
      if (own.length > 0) waiting.set(account, own)
      go?.()
      return
    }
  }

  function first(): Entry | undefined {
    const ready = lines.filter(line => line.waiting.size > 0 && isFree(line))
    return ready.findLast(line => line.passed >= (rulesOf(line).othersFirst ?? Infinity)) ?? ready[0]
  }

  function over(line: Entry) {
    working--
    line.working--
    for (let next = first(); next; next = first()) goFirst(next)
  }

  function whyNoPlace(line: Entry, account: string, waitMs: number): string | null {
    const { waiting = Infinity, waitingEach = Infinity } = rulesOf(line)
    if (waitMs <= 0) return 'no_turn'
    if (inLine(line) >= waiting) return 'line_full'
    return (line.waiting.get(account)?.length ?? 0) >= waitingEach ? 'account_full' : null
  }

  function turn(line: Entry, { account, until, signal }: TurnOptions<Line>): Promise<void> {
    if (signal?.aborted) return Promise.reject(refused('left'))
    if (isFree(line)) {
      begin(line)
      return Promise.resolve()
    }
    const waitMs = until === undefined ? rulesOf(line).waitMs ?? Infinity : until - performance.now()
    const none = whyNoPlace(line, account, waitMs)
    if (none) return Promise.reject(refused(none))
    const { waiting } = line
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      const leave = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', left)
      }
      const drop = (why: string) => {
        const others = waiting.get(account)?.filter(each => each !== go) ?? []
        if (others.length > 0) waiting.set(account, others)
        else waiting.delete(account)
        leave()
        reject(refused(why))
      }
      const left = () => drop('left')
      const go = () => {
        leave()
        begin(line)
        resolve()
      }
      if (Number.isFinite(waitMs)) timer = setTimeout(() => drop('waited'), waitMs)
      signal?.addEventListener('abort', left, { once: true })
      if (waiting.size === 0) line.passed = 0
      waiting.set(account, [...(waiting.get(account) ?? []), go])
    })
  }

  return async (work, options) => {
    const line = lines.find(({ name }) => name === options.line)
    if (!line) throw new Error(`There is no line ${options.line}.`)
    await turn(line, options)
    try {
      return await work()
    } finally {
      over(line)
    }
  }
}
