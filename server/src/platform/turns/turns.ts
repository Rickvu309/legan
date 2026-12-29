type Room = { isThere: () => boolean; take: () => void; ask: () => void }
export type TurnOptions<Line extends string> = { line: Line; account: string; until?: number; signal?: AbortSignal; room?: Room }

type LineRules<Line extends string> = { atOnce?: number; othersFirst?: number; whenWaiting?: { line: Line; othersFirst: number }; waiting?: number; waitingEach?: number; waitMs?: number }
type Limits<Line extends string> = { atOnce: number; lines: Record<Line, LineRules<NoInfer<Line>>> }
type Entrant = { go: () => void; room: Room | undefined }
type Waiting = Map<string, { own: Entrant[]; passedOver: number }>
type InTurn<Line extends string> = <T>(work: (keepPlace: (until: Promise<unknown>) => void) => Promise<T>, options: TurnOptions<Line>) => Promise<T>
type Turns<Line extends string> = InTurn<Line> & { lookAgain: () => void }

const MOST_PASSED_OVER = 4

export function createTurns<Line extends string>(limits: () => Limits<Line>, refused: (why: string) => Error = why => new Error(why)): Turns<Line> {
  const lines = (Object.keys(limits().lines) as Line[]).map(name => ({ name, waiting: new Map() as Waiting, running: new Map<string, number>(), working: 0, passed: 0 }))
  type Entry = (typeof lines)[number]
  let working = 0

  const rulesOf = ({ name }: Entry): LineRules<Line> => limits().lines[name]
  const isFree = (line: Entry) => working < limits().atOnce && line.working < (rulesOf(line).atOnce ?? Infinity)
  const inLine = ({ waiting }: Entry) => [...waiting.values()].reduce((sum, { own }) => sum + own.length, 0)

  const runningOf = ({ running }: Entry, account: string) => running.get(account) ?? 0

  function begin(line: Entry, account: string, room: Room | undefined) {
    room?.take()
    working++
    line.working++
    line.running.set(account, runningOf(line, account) + 1)
    for (const each of lines) each.passed = each === line ? 0 : each.passed + 1
  }

  function nextIn(line: Entry): string | undefined {
    const { waiting } = line
    const accounts = [...waiting.keys()]
    const fewest = Math.min(...accounts.map(account => runningOf(line, account)))
    return accounts.find(account => (waiting.get(account)?.passedOver ?? 0) >= MOST_PASSED_OVER) ?? accounts.find(account => runningOf(line, account) === fewest)
  }

  function goFirst({ waiting }: Entry, next: string) {
    for (const [account, each] of waiting) {
      if (account === next) break
      each.passedOver++
    }
    const own = waiting.get(next)?.own ?? []
    waiting.delete(next)
    const entrant = own.shift()
    if (own.length > 0) waiting.set(next, { own, passedOver: 0 })
    entrant?.go()
  }

  function goOn() {
    for (let line = first(); line; line = first()) {
      const next = nextIn(line)
      if (next === undefined) return
      const room = line.waiting.get(next)?.own[0]?.room
      if (room && !room.isThere()) return room.ask()
      goFirst(line, next)
    }
  }

  function first(): Entry | undefined {
    const ready = lines.filter(line => line.waiting.size > 0 && isFree(line))
    return ready.findLast(line => {
      const { othersFirst, whenWaiting } = rulesOf(line)
      const longer = whenWaiting && lines.some(each => each.name === whenWaiting.line && each.waiting.size > 0)
      return line.passed >= (longer ? whenWaiting.othersFirst : othersFirst ?? Infinity)
    }) ?? ready[0]
  }

  function over(line: Entry, account: string) {
    working--
    line.working--
    const left = runningOf(line, account) - 1
    if (left > 0) line.running.set(account, left)
    else line.running.delete(account)
    goOn()
  }

  function whyNoPlace(line: Entry, account: string, waitMs: number): string | null {
    const { waiting = Infinity, waitingEach = Infinity } = rulesOf(line)
    if (waitMs <= 0) return 'no_turn'
    if (inLine(line) >= waiting) return 'line_full'
    return (line.waiting.get(account)?.own.length ?? 0) >= waitingEach ? 'account_full' : null
  }

  function turn(line: Entry, { account, until, signal, room }: TurnOptions<Line>): Promise<void> {
    if (signal?.aborted) return Promise.reject(refused('left'))
    if (isFree(line) && line.waiting.size === 0 && (!room || room.isThere())) {
      begin(line, account, room)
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
        const own = waiting.get(account)
        if (own) own.own = own.own.filter(each => each !== mine)
        if (!own?.own.length) waiting.delete(account)
        leave()
        reject(refused(why))
        goOn()
      }
      const left = () => drop('left')
      const go = () => {
        leave()
        begin(line, account, room)
        resolve()
      }
      const mine: Entrant = { go, room }
      if (Number.isFinite(waitMs)) timer = setTimeout(() => drop('waited'), waitMs)
      signal?.addEventListener('abort', left, { once: true })
      if (waiting.size === 0) line.passed = 0
      const others = waiting.get(account)
      if (others) others.own.push(mine)
      else waiting.set(account, { own: [mine], passedOver: 0 })
      goOn()
    })
  }

  const inTurn: InTurn<Line> = async (work, options) => {
    const line = lines.find(({ name }) => name === options.line)
    if (!line) throw new Error(`There is no line ${options.line}.`)
    await turn(line, options)
    const kept: Promise<unknown>[] = []
    try {
      return await work(until => kept.push(until))
    } finally {
      if (kept.length > 0) void Promise.allSettled(kept).then(() => over(line, options.account))
      else over(line, options.account)
    }
  }
  return Object.assign(inTurn, { lookAgain: goOn })
}
