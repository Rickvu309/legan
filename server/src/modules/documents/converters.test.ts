import assert from 'node:assert/strict'
import { execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { CONVERTER_ARGS, ConvertError, exportFile, inTurn, readReport, writeReport } from './convert.ts'
import { isReply, readReply, writeReply, type ConvertReply } from './convertFrame.ts'
import { createTurns, type TurnLine, type TurnOptions } from './convertTurns.ts'
import { CONVERT_LIMITS } from './limits.ts'
import type { DocumentBody } from './model.ts'

const converters: ChildProcess[] = []
subscribe('child_process', message => converters.push((message as { process: ChildProcess }).process))
const ended = (each: ChildProcess) => each.exitCode !== null || each.signalCode !== null
const write = async (text: string) => (await writeReport([{ type: 'p', id: 'b1', text }])).trim()
const reasonOf = (work: Promise<unknown>) => work.then(() => 'made', (error: unknown) => (error instanceof ConvertError ? error.reason : error))

const endAll = async () => {
  for (const each of converters) each.kill('SIGKILL')
  await Promise.all(converters.filter(each => !ended(each)).map(each => new Promise(done => each.once('exit', done))))
}

async function withConverters<T>(inThread: string, work: () => Promise<T>, limits: Partial<typeof CONVERT_LIMITS> = {}): Promise<T> {
  await endAll()
  const args = CONVERTER_ARGS as string[]
  const before = { ...CONVERT_LIMITS }
  Object.assign(CONVERT_LIMITS, limits)
  args.unshift('--import', `data:text/javascript,${encodeURIComponent(`import { isMainThread, parentPort } from 'node:worker_threads'\nif (!isMainThread) { ${inThread} }`)}`)
  try {
    return await work()
  } finally {
    args.splice(0, 2)
    Object.assign(CONVERT_LIMITS, before)
    await endAll()
  }
}

test('all work runs in at most two processes, which are used again', async () => {
  assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd', 'e'].map(write)), ['a', 'b', 'c', 'd', 'e'])
  assert.equal(converters.length, CONVERT_LIMITS.concurrent)
})

test('a new process starts only after the one before it has ended', async () => {
  await endAll()
  const before = converters.length
  let alive = 0
  const count = setInterval(() => { alive = Math.max(alive, converters.filter(each => !ended(each)).length) }, 1)
  for (let round = 0; round < 3; round++) {
    const work = Promise.all(['a', 'b', 'c', 'd'].map(text => reasonOf(write(text))))
    await sleep(20)
    for (const each of converters) each.kill('SIGKILL')
    await work
  }
  clearInterval(count)
  assert.ok(converters.length > before + CONVERT_LIMITS.concurrent)
  assert.equal(alive, CONVERT_LIMITS.concurrent)
})

test('a converter sees no variable of the server', { skip: !existsSync('/proc/self/environ') }, async () => {
  await write('a')
  const names = converters.filter(each => !ended(each)).flatMap(({ pid }) => readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map(each => each.split('=')[0]).filter(Boolean))
  assert.deepEqual(names, [])
})

test('a converter reaches no network, no program, no database and no file outside its list', async () => {
  const ways = `{
    read: async () => (await import('node:fs')).readFileSync(${JSON.stringify(join(import.meta.dirname, '../../main.ts'))}),
    write: async () => (await import('node:fs')).writeFileSync(${JSON.stringify(join(import.meta.dirname, 'written.txt'))}, 'a'),
    program: async () => (await import('node:child_process')).execFileSync('true'),
    database: async () => import('node:sqlite'),
    tcp: async () => (await import('node:net')).connect(9, '127.0.0.1'),
    listen: async () => (await import('node:net')).createServer().listen(0, '127.0.0.1'),
    fetch: async () => fetch('http://127.0.0.1:9'),
    name: async () => (await import('node:dns')).promises.lookup('localhost'),
  }`
  const code = `const post = parentPort.postMessage.bind(parentPort); parentPort.postMessage = async () => {
    const said = []
    for (const [way, open] of Object.entries(${ways})) said.push(way + ' ' + await open().then(() => 'reached', error => /no network/.test(error.message) || ['ERR_ACCESS_DENIED', 'ERR_UNKNOWN_BUILTIN_MODULE'].includes(error.code) ? 'refused' : 'tried ' + error.message))
    post({ op: 'writeReport', text: said.join(',') })
  }`
  const said = (await withConverters(code, () => write('a'))).split(',')
  assert.deepEqual(said, ['read', 'write', 'program', 'database', 'tcp', 'listen', 'fetch', 'name'].map(way => `${way} refused`))
})

test('work that needs too long is ended and says so, and the next work is done', async () => {
  const wait = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000)'
  assert.equal(await withConverters(wait, () => reasonOf(write('a')), { ms: 1_000 }), 'timeout')
  assert.equal(await write('b'), 'b')
})

const isLinux = process.platform === 'linux'

test('work that needs too much memory is ended and says so, and the next work is done', { skip: !isLinux }, async () => {
  const swell = 'const held = Array.from({ length: 40 }, () => Buffer.alloc(10_000_000, 1)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000); held.length = 0'
  assert.equal(await withConverters(swell, () => reasonOf(write('a')), { memoryMb: 200 }), 'over_limit')
  assert.equal(await write('b'), 'b')
})

test('the system refuses memory over the limit of one converter, which says so and goes on', { skip: !isLinux }, async () => {
  const large = `const parse = JSON.parse; JSON.parse = text => { if (text.includes('large')) Buffer.alloc(${CONVERT_LIMITS.memoryMb} * 1024 * 1024); return parse(text) }`
  await withConverters(large, async () => {
    assert.equal(await reasonOf(write('large')), 'over_limit')
    const [first] = converters.filter(each => !ended(each))
    assert.equal(await write('b'), 'b')
    assert.deepEqual(converters.filter(each => !ended(each)), [first])
  }, { dataMb: 1_400 })
})

test('an answer over the limit is not taken in, and the next work is done', async () => {
  await withConverters('', async () => {
    assert.equal(await reasonOf(write('long '.repeat(1_000))), 'over_limit')
    assert.equal(await write('b'), 'b')
  }, { replyBytes: 2_000 })
})

test('a converter that is lost or does not start costs its own work only', async () => {
  const stop = `const parse = JSON.parse; JSON.parse = text => { if (text.includes('lost')) process.exit(1); return parse(text) }`
  await withConverters(stop, async () => {
    assert.deepEqual(await Promise.all([reasonOf(write('lost')), write('b')]), ['lost', 'b'])
  })
  const node = process.execPath
  process.execPath = '/nowhere/node'
  const detail = await write('a').then(() => 'made', (error: unknown) => (error instanceof ConvertError ? [error.reason, error.detail] : error)).finally(() => { process.execPath = node })
  assert.deepEqual(detail, ['lost', 'not_started'])
  const closed = `const parse = JSON.parse; JSON.parse = text => { if (text.includes('closed')) throw Object.assign(new Error('Access'), { code: 'ERR_ACCESS_DENIED' }); return parse(text) }`
  assert.equal(await withConverters(closed, () => reasonOf(write('closed'))), 'lost')
  assert.equal(await write('b'), 'b')
})

test('a converter that cannot be given its memory limit does not start', { skip: process.platform !== 'linux' || process.getuid?.() === 0 }, async () => {
  const code = `import { writeReport } from ${JSON.stringify(new URL('./convert.ts', import.meta.url).href)}
console.log(JSON.stringify(await writeReport([{ type: 'p', id: 'b1', text: 'a' }]).then(() => 'made', error => [error.reason, error.detail])))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -d 2000000 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.deepEqual(JSON.parse(stdout), ['lost', 'not_started'])
})

test('a document is converted on a machine that allows no core file', { skip: process.platform !== 'linux' }, async () => {
  const code = `import { writeReport } from ${JSON.stringify(new URL('./convert.ts', import.meta.url).href)}
console.log(await writeReport([{ type: 'p', id: 'b1', text: 'a' }]).catch(error => error.detail))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -c 0 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.equal(stdout.trim(), 'a')
})

test('a converter ends when the server is gone', async () => {
  await write('a')
  for (const each of converters) each.stdin?.destroy()
  await Promise.all(converters.filter(each => !ended(each)).map(each => new Promise(done => each.once('exit', done))))
  assert.equal(await write('b'), 'b')
})

test('what goes in and what comes out are whole', async () => {
  const text = '\uFEFFCộng hoà 😀 \u2028 "quoted" \\ and \u0001'
  const at = new Date(0).toISOString()
  const read = await readReport(`# One\n\n${text}`, [], 'agent')
  assert.ok(read.ok)
  assert.equal(read.value.length, 2)
  const file = await exportFile({ op: 'docx', title: 'Tờ trình', body: read.value, template: null, at })
  assert.equal(file.fileName, 'Tờ trình.docx')
  assert.equal(Buffer.from(file.bytes.subarray(0, 2)).toString(), 'PK')
  const replies: ConvertReply[] = [{ op: 'writeReport', text }, { op: 'readReport', result: read }, { op: 'file', file }, { op: 'failed', reason: 'lost', detail: 'gone' }]
  for (const reply of replies) assert.deepEqual(readReply(writeReply(reply)), reply)
  for (const other of [null, {}, { 'watch:import': ['file:///convert-worker.ts'] }, { op: 'writeReport' }, { op: 'failed', reason: 'other', detail: '' }, { op: 'file', file: { fileName: 'a', contentType: 'b' } }]) assert.equal(isReply(other), false)
})

const EVERY_BLOCK: DocumentBody = [
  { type: 'h', id: 'a', level: 1, text: 'Báo cáo thuê văn phòng' }, { type: 'p', id: 'b', text: 'Giá * và _ và [x]', html: 'Giá <b>*</b> và _ và [x]' },
  { type: 'li', id: 'c', text: 'Một' }, { type: 'ol', id: 'd', text: 'Hai' }, { type: 'check', id: 'e', done: true, text: 'Ba' }, { type: 'quote', id: 'f', text: 'Trích\ndẫn' }, { type: 'callout', id: 'g', text: 'Lưu ý' },
  { type: 'code', id: 'h', text: 'a = 1\n  b' }, { type: 'table', id: 'i', rows: [['Quý', 'Số | tiền'], ['Q1', '1.250']], cellHtml: [[null, null], ['<i>Q1</i>', null]] }, { type: 'issue', id: 'j', ref: 'MKT-1' }, { type: 'doc', id: 'k', ref: 'doc-1' },
]

test('a document is handed to a run as the same bytes as before', async () => {
  assert.equal(createHash('sha256').update(await writeReport(EVERY_BLOCK)).digest('hex'), '4e37fa85b7c3bcaa70b29f1fc4cdafe0a8dac13939f3d7a7ec09fbfcf8cbd4b2')
})

const turnsOf = (waiting = 50) => createTurns(() => ({ concurrent: 2, waiting, waitingEach: 5, waitMs: 5_000 }), why => new Error(why))
const why = (work: Promise<unknown>) => work.then(() => 'done', (error: Error) => error.message)
const soon = (ms: number) => performance.now() + ms

test('results come first, then starts, then downloads, each in the order it came, and work in the background goes last, one at a time', async () => {
  const turns = turnsOf()
  const order: string[] = []
  const gates = new Map<string, () => void>()
  const start = (name: string, line: TurnLine) => turns(() => new Promise<void>(done => {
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

async function whileNeverEmpty(endless: TurnLine[], work: (step: (times: number) => Promise<string[]>, add: (line: TurnLine, options?: TurnOptions) => Promise<string>) => Promise<void>) {
  const turns = turnsOf()
  const order: string[] = []
  const running: (() => void)[] = []
  let isOver = false
  const add = (line: TurnLine, options: TurnOptions = {}): Promise<string> => why(turns(() => new Promise<void>(done => {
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
  while (running.length > 0) await step(1)
  assert.ok((await Promise.all(all)).every(each => each === 'done'))
}

const mostBetween = (order: string[], line: TurnLine) => Math.max(...order.join(' ').split(line).map(between => between.split(' ').filter(Boolean).length))

test('while results never stop, a download goes after four others and a start after two', async () => {
  await whileNeverEmpty(['results', 'downloads'], async step => {
    assert.deepEqual(await step(10), ['results', 'results', 'results', 'results', 'downloads', 'results', 'results', 'results', 'results', 'downloads'])
  })
  await whileNeverEmpty(['results', 'starts'], async step => {
    assert.deepEqual(await step(6), ['results', 'results', 'starts', 'results', 'results', 'starts'])
  })
})

test('while results, starts and downloads never stop, each line keeps its share', async () => {
  await whileNeverEmpty(['results', 'starts', 'downloads'], async step => {
    const order = await step(200)
    assert.equal(mostBetween(order, 'downloads'), 4)
    assert.equal(mostBetween(order, 'starts'), 3)
    assert.equal(mostBetween(order, 'results'), 2)
    assert.ok(order.filter(line => line === 'results').length >= 90)
  })
})

test('turns are counted only while a download waits', async () => {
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

test('one account holds a few places in a line, others still get theirs, and a place is free again when its wait ends', async () => {
  const turns = turnsOf()
  for (const line of ['downloads', 'starts'] as const) {
    const gate = Promise.withResolvers<void>()
    const held = [turns(() => gate.promise), turns(() => gate.promise)]
    const page = new AbortController()
    const waits = (account: string, more: TurnOptions = {}) => why(turns(async () => null, { line, account, ...more }))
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

test('work that waited its time, finds the line full, came after its time or has no reader left is turned away', async () => {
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

test('work that finds both converters taken when its time is over hears that they are busy', async () => {
  const gate = Promise.withResolvers<void>()
  const held = [inTurn(() => gate.promise), inTurn(() => gate.promise)]
  assert.equal(await reasonOf(writeReport([], { until: soon(0) })), 'busy')
  gate.resolve()
  await Promise.all(held)
  assert.equal(await write('b'), 'b')
})
