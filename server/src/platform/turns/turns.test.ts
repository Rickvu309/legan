import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { createTurns, type TurnOptions } from './turns.ts'

const END = { timeout: 10_000 }
const MOST_LOOKS = 100_000

function endingTurns<Name extends string>(limits: Parameters<typeof createTurns<Name>>[0]) {
  let looks = 0
  return createTurns<Name>(() => {
    if (++looks > MOST_LOOKS) throw new Error('The lines never end.')
    return limits()
  })
}

type Line = 'results' | 'starts' | 'downloads' | 'background'
type Options = Partial<TurnOptions<Line>>

function turnsOf(waiting = 50) {
  const each = { waiting, waitingEach: 5, waitMs: 5_000 }
  const turns = endingTurns<Line>(() => ({ atOnce: 2, lines: { results: { waiting }, starts: { ...each, othersFirst: 2 }, downloads: { ...each, othersFirst: 4 }, background: { atOnce: 1 } } }))
  return <T>(work: () => Promise<T>, options: Options = {}) => turns(work, { line: 'downloads', account: 'a', ...options })
}

const why = (work: Promise<unknown>) => work.then(() => 'done', (error: Error) => error.message)
const soon = (ms: number) => performance.now() + ms

test('results come first, then starts, then downloads, each in the order it came, and work in the background goes last, one at a time', END, async () => {
  const turns = turnsOf()
  const order: string[] = []
  const gates = new Map<string, () => void>()
  const start = (name: string, line: Line) => turns(() => new Promise<void>(done => {
    order.push(name)
    gates.set(name, done)
  }), { line })
  const over = async (name: string) => {
    gates.get(name)?.()
    await sleep(1)
    return order.at(-1)
  }
  const work = [start('quiet 1', 'background'), start('quiet 2', 'background'), start('download 1', 'downloads'), start('download 2', 'downloads'), start('download 3', 'downloads'), start('start 1', 'starts'), start('start 2', 'starts'), start('result', 'results')]
  await sleep(1)
  assert.deepEqual(order, ['quiet 1', 'download 1'])
  assert.equal(await over('download 1'), 'result')
  assert.equal(await over('quiet 1'), 'start 1')
  assert.equal(await over('result'), 'start 2')
  work.push(start('late result', 'results'))
  assert.equal(await over('start 1'), 'late result')
  assert.equal(await over('start 2'), 'download 2')
  assert.equal(await over('late result'), 'download 3')
  assert.equal(await over('download 2'), 'quiet 2')
  assert.equal(order.length, 9)
  await over('download 3')
  await over('quiet 2')
  await Promise.all(work)
})

async function whileNeverEmpty(endless: Line[], work: (step: (times: number) => Promise<string[]>, add: (line: Line, options?: Options) => Promise<string>) => Promise<void>) {
  const turns = turnsOf()
  const order: string[] = []
  const running: (() => void)[] = []
  let isOver = false
  const add = (line: Line, options: Options = {}): Promise<string> => why(turns(() => new Promise<void>(done => {
    order.push(line)
    running.push(done)
    if (endless.includes(line) && !isOver) all.push(add(line))
  }), { ...options, line }))
  const all = [add('downloads'), add('downloads')]
  await setImmediate()
  all.push(...endless.flatMap(line => [add(line), add(line)]))
  const step = async (times: number) => {
    const from = order.length
    for (let time = 0; time < times; time++) {
      running.shift()?.()
      await setImmediate()
    }
    return order.slice(from)
  }
  await work(step, add)
  isOver = true
  for (let left = 1_000; left > 0 && running.length > 0; left--) await step(1)
  assert.equal(running.length, 0)
  assert.ok((await Promise.all(all)).every(each => each === 'done'))
}

const mostBetween = (order: string[], line: Line) => Math.max(...order.join(' ').split(line).map(between => between.split(' ').filter(Boolean).length))

test('while results never stop, a download goes after four others and a start after two', END, async () => {
  await whileNeverEmpty(['results', 'downloads'], async step => {
    assert.deepEqual(await step(10), ['results', 'results', 'results', 'results', 'downloads', 'results', 'results', 'results', 'results', 'downloads'])
  })
  await whileNeverEmpty(['results', 'starts'], async step => {
    assert.deepEqual(await step(6), ['results', 'results', 'starts', 'results', 'results', 'starts'])
  })
})

test('while results, starts and downloads never stop, each line keeps its share', END, async () => {
  await whileNeverEmpty(['results', 'starts', 'downloads'], async step => {
    const order = await step(200)
    assert.equal(mostBetween(order, 'downloads'), 4)
    assert.equal(mostBetween(order, 'starts'), 3)
    assert.equal(mostBetween(order, 'results'), 2)
    assert.ok(order.filter(line => line === 'results').length >= 90)
  })
})

test('a line lets more jobs go first only while the named line has work waiting', END, async () => {
  type Queue = 'priority' | 'regular' | 'retry'
  const turns = endingTurns<Queue>(() => ({
    atOnce: 1,
    lines: { priority: {}, regular: {}, retry: { othersFirst: 1, whenWaiting: { line: 'priority', othersFirst: 3 } } },
  }))
  const order: Queue[] = []
  const add = (line: Queue) => turns(async () => void order.push(line), { line, account: 'a' })
  await Promise.all([add('regular'), add('retry'), add('retry'), add('regular'), add('priority'), add('priority'), add('priority'), add('priority')])
  assert.deepEqual(order, ['regular', 'priority', 'priority', 'priority', 'retry', 'priority', 'retry', 'regular'])
})

test('turns are counted only while a download waits', END, async () => {
  await whileNeverEmpty(['results'], async (step, add) => {
    await step(9)
    const page = new AbortController()
    const left = add('downloads', { signal: page.signal })
    assert.deepEqual(await step(3), ['results', 'results', 'results'])
    page.abort()
    assert.equal(await left, 'left')
    const waits = add('downloads')
    assert.deepEqual(await step(6), ['results', 'results', 'results', 'results', 'downloads', 'results'])
    await step(2)
    assert.equal(await waits, 'done')
  })
})

test('one account holds a few places in a line, others still get theirs, and a place is free again when its wait ends', END, async () => {
  const turns = turnsOf()
  for (const line of ['downloads', 'starts'] as const) {
    const gate = Promise.withResolvers<void>()
    const held = [turns(() => gate.promise), turns(() => gate.promise)]
    const page = new AbortController()
    const waits = (account: string, more: Options = {}) => why(turns(async () => null, { line, account, ...more }))
    const [left, late, ...rest] = [waits('a', { signal: page.signal }), waits('a', { until: soon(30) }), waits('a'), waits('a'), waits('a')]
    assert.equal(await waits('a'), 'account_full')
    const other = waits('b')
    page.abort()
    assert.equal(await left, 'left')
    rest.push(waits('a'))
    assert.equal(await waits('a'), 'account_full')
    assert.equal(await late, 'waited')
    rest.push(waits('a'))
    assert.equal(await waits('a'), 'account_full')
    gate.resolve()
    assert.deepEqual(await Promise.all([other, ...rest]), Array.from({ length: 6 }, () => 'done'))
    await Promise.all(held)
    const again = Promise.withResolvers<void>()
    const taken = [turns(() => again.promise), turns(() => again.promise)]
    const next = Array.from({ length: 5 }, () => waits('a'))
    assert.equal(await waits('a'), 'account_full')
    again.resolve()
    assert.deepEqual(await Promise.all([...next, ...taken.map(why)]), Array.from({ length: 7 }, () => 'done'))
  }
})

test('work that waited its time, finds the line full, came after its time or has no reader left is turned away', END, async () => {
  const turns = turnsOf(2)
  const gate = Promise.withResolvers<void>()
  const held = [turns(() => gate.promise), turns(() => gate.promise)]
  const left = new AbortController()
  const refused = [why(turns(async () => null, { until: soon(0) })), why(turns(async () => null, { until: soon(5) })), why(turns(async () => null, { signal: left.signal })), why(turns(async () => null))]
  left.abort()
  assert.deepEqual(await Promise.all(refused), ['no_turn', 'waited', 'left', 'line_full'])
  const last = why(turns(async () => null))
  gate.resolve()
  assert.equal(await last, 'done')
  await Promise.all(held)
  assert.equal(await why(turns(() => Promise.reject(new Error('own')))), 'own')
  assert.equal(await why(turns(async () => null, { until: soon(0) })), 'done')
})

test('one account with many entries does not hold up another, and each account keeps its order', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 1, lines: { files: {} } }))
  const order: string[] = []
  const gate = Promise.withResolvers<void>()
  const enter = (account: string, n: number) => turns(async () => void order.push(`${account}${n}`), { line: 'files', account })
  const all = [turns(() => gate.promise, { line: 'files', account: 'a' }), ...Array.from({ length: 100 }, (_, n) => enter('a', n)), enter('b', 0), enter('b', 1), enter('c', 0)]
  gate.resolve()
  await Promise.all(all)
  assert.deepEqual(order.slice(0, 6), ['a0', 'b0', 'c0', 'a1', 'b1', 'a2'])
  assert.deepEqual(order.filter(each => each.startsWith('a')), Array.from({ length: 100 }, (_, n) => `a${n}`))
})

test('an account that comes back again and again gets one turn for each turn of the others', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
  const order: string[] = []
  const reader = async (account: string, times: number) => {
    for (let n = 0; n < times; n++) await turns(async () => {
      order.push(account)
      await setImmediate()
    }, { line: 'files', account })
  }
  await Promise.all([...Array.from({ length: 20 }, () => reader('a', 5)), reader('b', 5), reader('c', 5)])
  assert.ok(order.lastIndexOf('b') < 25 && order.lastIndexOf('c') < 25, order.join(''))
})

test('a line that is full in itself does not stop the lines after it', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { first: { atOnce: 1 }, second: {} } }))
  const gate = Promise.withResolvers<void>()
  const held = [1, 2].map(() => turns(() => gate.promise, { line: 'first', account: 'a' }))
  assert.equal(await turns(async () => 'done', { line: 'second', account: 'a' }), 'done')
  assert.deepEqual(await Promise.all([1, 2, 3].map(async n => turns(async () => n, { line: 'second', account: 'a' }))), [1, 2, 3])
  gate.resolve()
  await Promise.all(held)
})

test('a free place goes to the account with the least work running, before an account with work running that asked first', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
  const order: string[] = []
  const gates = [1, 2].map(() => Promise.withResolvers<void>())
  const held = gates.map(({ promise }) => turns(() => promise, { line: 'files', account: 'a' }))
  const behind = ['a', 'a', 'b'].map(account => turns(async () => {
    order.push(account)
    await setImmediate()
  }, { line: 'files', account }))
  gates[0]?.resolve()
  await Promise.all(behind)
  assert.deepEqual(order, ['b', 'a', 'a'])
  gates[1]?.resolve()
  await Promise.all(held)
})

test('work that keeps its place is answered at once, and its place is free when what it waits for ends, also by an error', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 1, lines: { files: {} } }))
  const { promise: gone, reject } = Promise.withResolvers<void>()
  assert.equal(await turns(async keepPlace => {
    keepPlace(gone)
    return 'answer'
  }, { line: 'files', account: 'a' }), 'answer')
  let isBegun = false
  const next = turns(async () => { isBegun = true }, { line: 'files', account: 'b' })
  await setImmediate()
  assert.equal(isBegun, false)
  reject(new Error('gone'))
  await next
  assert.equal(isBegun, true)
})

test('accounts with as much work running go in the order they came, however many wait', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 1, lines: { files: {} } }))
  const accounts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const order: string[] = []
  const gate = Promise.withResolvers<void>()
  const held = turns(() => gate.promise, { line: 'files', account: 'z' })
  const all = [1, 2, 3].flatMap(() => accounts.map(account => turns(async () => void order.push(account), { line: 'files', account })))
  gate.resolve()
  await Promise.all([held, ...all])
  assert.deepEqual(order, [...accounts, ...accounts, ...accounts])
})

test('an account with long work running is passed over four times at the most, while others keep sending', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
  const [long, short] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const order: string[] = []
  const over = new AbortController()
  const held = [long, short].map(({ promise }) => turns(() => promise, { line: 'files', account: 'a' }))
  const ask = () => turns(async () => void order.push('a'), { line: 'files', account: 'a' })
  const keepSending = async (account: string) => {
    while (!over.signal.aborted) await turns(async () => {
      order.push(account)
      await setImmediate()
    }, { line: 'files', account })
  }
  const first = ask()
  const others = ['b', 'c', 'd', 'e', 'f', 'g'].map(keepSending)
  short.resolve()
  await first
  assert.deepEqual(order.slice(0, 5), ['b', 'c', 'd', 'e', 'a'])
  for (let round = 0; round < 3; round++) {
    const from = order.length
    await ask()
    assert.ok(order.indexOf('a', from) - from <= 6 + 4, order.slice(from).join(' '))
  }
  over.abort()
  long.resolve()
  await Promise.all([...held, ...others])
})

test('a place that is never given back stays counted, and one kept twice is given back once', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
  const keeps = (...until: Promise<unknown>[]) => turns(async keepPlace => until.forEach(each => keepPlace(each)), { line: 'files', account: 'a' })
  const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let running = 0
  const mostAtOnce = async () => {
    let most = 0
    await Promise.all(Array.from({ length: 6 }, (_, n) => turns(async () => {
      most = Math.max(most, ++running)
      await setImmediate()
      running--
    }, { line: 'files', account: `${n}` })))
    return most
  }
  await keeps(new Promise(() => undefined))
  assert.equal(await mostAtOnce(), 1)
  await keeps(first.promise, second.promise)
  const waits = mostAtOnce()
  first.resolve()
  await setImmediate()
  assert.equal(running, 0)
  second.resolve()
  assert.equal(await waits, 1)
  assert.equal(await mostAtOnce(), 1)
})

function roomFor(most: number) {
  const seen = { used: 0, asked: 0, most: 0 }
  const room = { isThere: () => seen.used < most, take: () => { seen.most = Math.max(seen.most, ++seen.used) }, ask: () => void seen.asked++ }
  return { seen, room, give: () => void seen.used-- }
}

test('room is taken together with the place, so work that comes at once never takes more than there is', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 4, lines: { files: {} } }))
  const { seen, room, give } = roomFor(2)
  await Promise.all(Array.from({ length: 8 }, () => turns(async () => {
    await setImmediate()
    give()
  }, { line: 'files', account: 'a', room })))
  assert.deepEqual([seen.most, seen.used], [2, 0])
})

test('work that waits for room keeps its turn, asks for room, and goes when the line looks again', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 4, lines: { files: {} } }))
  const { seen, room, give } = roomFor(0)
  const order: string[] = []
  const enter = (name: string, more: object = {}) => turns(async () => void order.push(name), { line: 'files', account: name, ...more })
  const all = [enter('a', { room }), ...['b', 'c', 'd', 'e', 'f', 'g'].map(name => enter(name))]
  await setImmediate()
  assert.deepEqual(order, [])
  assert.ok(seen.asked > 0)
  const before = seen.asked
  turns.lookAgain()
  assert.deepEqual([seen.asked, seen.used], [before + 1, 0])
  give()
  turns.lookAgain()
  await Promise.all(all)
  assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
})

test('work that waits for room and leaves or waited its time has taken nothing, and the next goes at once', END, async () => {
  for (const reason of ['left', 'waited'] as const) {
    const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
    const { seen, room } = roomFor(0)
    const page = new AbortController()
    const first = why(turns(async () => null, { line: 'files', account: 'a', room, ...(reason === 'left' ? { signal: page.signal } : { until: soon(50) }) }))
    const next = turns(async () => 'next', { line: 'files', account: 'b' })
    page.abort()
    assert.deepEqual(await Promise.all([first, next]), [reason, 'next'])
    assert.equal(seen.used, 0)
  }
})

test('room that comes back when the last work ends is seen without new work coming in', END, async () => {
  const turns = endingTurns(() => ({ atOnce: 2, lines: { files: {} } }))
  const { room, give } = roomFor(1)
  const gate = Promise.withResolvers<void>()
  const held = turns(() => gate.promise.then(give), { line: 'files', account: 'a', room })
  const next = turns(async () => 'done', { line: 'files', account: 'b', room })
  gate.resolve()
  assert.equal(await next, 'done')
  await held
})
