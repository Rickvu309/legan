import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { CONVERTER_ARGS, CONVERTER_HOME, ConvertError, exportFile, inTurn, readReport, writeReport } from './convert.ts'
import { isReply, readJob, readReply, writeJob, writeReply, type ConvertReply } from './convertFrame.ts'
import { CONVERT_LIMITS } from './limits.ts'
import type { DocumentBody } from './model.ts'
import type { DrawnPicture } from './pictures.ts'
import { png } from './pictures.testkit.ts'

const converters: ChildProcess[] = []
subscribe('child_process', message => converters.push((message as { process: ChildProcess }).process))
const ended = (each: ChildProcess) => each.exitCode !== null || each.signalCode !== null
const TURN = { line: 'downloads', account: 'a' } as const
const write = async (text: string) => (await writeReport([{ type: 'p', id: 'b1', text }], TURN)).trim()
const reasonOf = (work: Promise<unknown>) => work.then(() => 'made', (error: unknown) => (error instanceof ConvertError ? error.reason : error))

const endAll = async () => {
  for (const each of converters) each.kill('SIGKILL')
  await Promise.all(converters.filter(each => !ended(each)).map(each => new Promise(done => each.once('exit', done))))
}

async function withConverters<T>(inConverter: string, work: () => Promise<T>, limits: Partial<typeof CONVERT_LIMITS> = {}): Promise<T> {
  await endAll()
  const args = CONVERTER_ARGS as string[]
  const before = { ...CONVERT_LIMITS }
  Object.assign(CONVERT_LIMITS, limits)
  args.unshift('--import', `data:text/javascript,${encodeURIComponent(inConverter)}`)
  try {
    return await work()
  } finally {
    args.splice(0, 2)
    Object.assign(CONVERT_LIMITS, before)
    await endAll()
  }
}

const said = (inConverter: string) => withConverters(`${inConverter}
const parse = JSON.parse; JSON.parse = text => ({ ...parse(text), bodies: [[{ type: 'p', id: 'b1', text: say() }]] })`, () => write('a'))

test('each piece of work has a process of its own, two at a time', async () => {
  const before = converters.length
  let alive = 0
  const count = () => { alive = Math.max(alive, converters.filter(each => !ended(each)).length) }
  subscribe('child_process', count)
  const done = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(write)).finally(() => unsubscribe('child_process', count))
  assert.deepEqual(done, ['a', 'b', 'c', 'd', 'e'])
  assert.equal(converters.length - before, 6, 'one for each document and one that waits for the next')
  assert.equal(alive, CONVERT_LIMITS.concurrent)
  assert.equal(converters.filter(each => !ended(each)).length, 1)
})

const living = () => converters.filter(each => !ended(each))

test('one converter waits for the next document, takes only that one, and is started like every other', async () => {
  await endAll()
  assert.equal(await write('a'), 'a')
  const [first, waits] = converters.slice(-2)
  assert.ok(first && waits && ended(first))
  assert.deepEqual(living(), [waits])
  assert.deepEqual(waits.spawnargs, first.spawnargs)
  assert.equal(await write('b'), 'b')
  assert.ok(ended(waits))
  assert.equal(living().length, 1)
  assert.notEqual(living()[0], waits)
})

test('a converter that ended while it waited costs a new start and no document', async () => {
  assert.equal(await write('a'), 'a')
  const [waits] = living()
  assert.ok(waits)
  waits.kill('SIGKILL')
  assert.equal(await write('b'), 'b')
  const [next] = living()
  assert.ok(next)
  next.kill('SIGKILL')
  await once(next, 'exit')
  assert.equal(await write('c'), 'c')
})

const killAtStart = (message: unknown) => process.nextTick(() => (message as { process: ChildProcess }).process.kill('SIGKILL'))

test('a document whose waiting converter was killed is tried in one new process, and in no third', async () => {
  assert.equal(await write('a'), 'a')
  const [waits] = living()
  assert.ok(waits)
  const before = converters.length
  waits.kill('SIGKILL')
  subscribe('child_process', killAtStart)
  assert.equal(await reasonOf(write('b')).finally(() => unsubscribe('child_process', killAtStart)), 'lost')
  assert.equal(converters.length - before, 1)
  assert.equal(await write('c'), 'c')
})

test('a converter that waits for nothing ends by itself, and none waits after a document that was not made', async () => {
  await withConverters('', async () => {
    assert.equal(await write('a'), 'a')
    const [waits] = living()
    assert.ok(waits)
    await once(waits, 'exit')
    assert.deepEqual(living(), [])
  }, { spareMs: 300 })
  await withConverters('', async () => {
    assert.equal(await reasonOf(write('long '.repeat(1_000))), 'over_limit')
    assert.deepEqual(living(), [])
  }, { replyBytes: 2_000 })
})

test('a converter that waits holds no place in the line', async () => {
  assert.equal(await write('a'), 'a')
  assert.equal(living().length, 1)
  const gate = Promise.withResolvers<void>()
  let begun = 0
  const held = Array.from({ length: CONVERT_LIMITS.concurrent }, () => inTurn(() => {
    begun++
    return gate.promise
  }, TURN))
  await sleep(0)
  assert.deepEqual([begun, living().length], [CONVERT_LIMITS.concurrent, 1])
  gate.resolve()
  await Promise.all(held)
})

const serverThat = (does: string) => ['--input-type=module', '--eval', `import { subscribe } from 'node:diagnostics_channel'
import { writeReport } from ${JSON.stringify(new URL('./convert.ts', import.meta.url).href)}
let waits
subscribe('child_process', message => { waits = message.process })
const write = async text => (await writeReport([{ type: 'p', id: 'b1', text }], ${JSON.stringify(TURN)})).trim()
${does}`]

test('a converter that ended while it waited is no word in the log', async () => {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, serverThat(`const first = await write('a')
waits.kill('SIGKILL')
console.log(first, await write('b'))`), { timeout: 20_000 })
  assert.deepEqual([stdout, stderr], ['a b\n', ''])
})

test('a converter that waits ends with the server, and does not keep it from ending', { skip: process.platform !== 'linux' }, async () => {
  for (const isKilled of [false, true]) {
    const server = spawn(process.execPath, serverThat(`await write('a')
console.log(String(waits.pid))
${isKilled ? 'setInterval(() => undefined, 1_000)' : ''}`), { stdio: ['ignore', 'pipe', 'inherit'], timeout: 20_000 })
    const gone = once(server, 'exit')
    const [data] = await once(server.stdout, 'data')
    const pid = String(data).trim()
    assert.match(pid, /^\d+$/)
    const isThere = () => readFile(`/proc/${pid}/cmdline`, 'utf8').then(line => line.includes('convert-process.'), () => false)
    if (isKilled) {
      let isSeen = await isThere()
      for (const until = performance.now() + 5_000; performance.now() < until && !isSeen; isSeen = await isThere()) await sleep(20)
      assert.equal(isSeen, true)
      server.kill('SIGKILL')
    }
    assert.deepEqual(await gone, isKilled ? [null, 'SIGKILL'] : [0, null])
    for (const until = performance.now() + 5_000; performance.now() < until && await isThere();) await sleep(20)
    assert.equal(await isThere(), false)
  }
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

test('a converter sees no variable of the server', async () => {
  assert.equal(await said(`const say = () => 'It has ' + Object.keys(process.env).length`), 'It has 0')
})

test('a converter reaches no network, no program, no database and no file outside its list', async () => {
  const ways = `{
    read: () => fs.readFileSync(${JSON.stringify(join(import.meta.dirname, '../../main.ts'))}),
    write: () => fs.writeFileSync(${JSON.stringify(join(import.meta.dirname, 'written.txt'))}, 'a'),
    program: () => execFileSync('true'),
    database: () => process.getBuiltinModule('node:sqlite'),
    tcp: () => net.connect(9, '127.0.0.1'),
    listen: () => net.createServer().listen(0, '127.0.0.1'),
    fetch: () => void fetch('http://127.0.0.1:9').catch(() => null),
    name: () => void dns.promises.lookup('localhost').catch(() => null),
  }`
  const tries = await said(`import { execFileSync } from 'node:child_process'
import dns from 'node:dns'
import fs from 'node:fs'
import net from 'node:net'
const tried = open => { try { open(); return 'reached' } catch (error) { return /^This process /.test(error.message) || error.code === 'ERR_ACCESS_DENIED' ? 'refused' : 'tried' } }
const say = () => Object.entries(${ways}).map(([way, open]) => way + ' ' + tried(open)).join(',')`)
  assert.deepEqual(tries.split(','), ['read', 'write', 'program', 'database', 'tcp', 'listen', 'fetch', 'name'].map(way => `${way} refused`))
})

const picturesInPdf = async () => (Buffer.from((await exportFile({ op: 'pdf', title: 'a', body: [{ type: 'p', id: 'b1', text: 'a' }], template: null, at: new Date(0).toISOString() })).bytes).toString('latin1').match(/\/Subtype \/Image/g) ?? []).length

test('a PDF with a picture is drawn with the modules a converter has', async () => {
  const drawing = `import ${JSON.stringify(import.meta.resolve('./drawnPicture.testkit.ts'))}`
  assert.ok(await withConverters(drawing, picturesInPdf) > 0)
  assert.equal(await picturesInPdf(), 0)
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

test('the system refuses memory over the limit of one converter, which says so, and the next work is done in another', { skip: !isLinux }, async () => {
  const large = `const parse = JSON.parse; JSON.parse = text => { if (text.includes('large')) Buffer.alloc(${CONVERT_LIMITS.memoryMb} * 1024 * 1024); return parse(text) }`
  await withConverters(large, async () => {
    const before = converters.length
    await assert.rejects(write('large'), error => error instanceof ConvertError && error.reason === 'over_limit' && /allocation/i.test(error.detail))
    const refused = converters[before]
    assert.ok(refused && ended(refused))
    assert.equal(await write('b'), 'b')
    assert.ok(converters.length > before + 1)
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
console.log(JSON.stringify(await writeReport([{ type: 'p', id: 'b1', text: 'a' }], ${JSON.stringify(TURN)}).then(() => 'made', error => [error.reason, error.detail])))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -d 2000000 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.deepEqual(JSON.parse(stdout), ['lost', 'not_started'])
})

test('a document is converted on a machine that allows no core file', { skip: process.platform !== 'linux' }, async () => {
  const code = `import { writeReport } from ${JSON.stringify(new URL('./convert.ts', import.meta.url).href)}
console.log(await writeReport([{ type: 'p', id: 'b1', text: 'a' }], ${JSON.stringify(TURN)}).catch(error => error.detail))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -c 0 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.equal(stdout.trim(), 'a')
})

test('a converter whose own memory is full ends, the document counts as too large, and the next work is done', { skip: process.platform !== 'linux' }, async () => {
  const fill = `const parse = JSON.parse; JSON.parse = text => { if (!text.includes('full')) return parse(text); const held = []; for (;;) held.push(new Array(8192).fill(held.length)) }`
  await withConverters(fill, async () => {
    assert.deepEqual(await Promise.all([reasonOf(write('full')), write('b')]), ['over_limit', 'b'])
  })
})

test('a converter ends when the server is gone', async () => {
  const converter = spawn(process.execPath, CONVERTER_ARGS, { ...CONVERTER_HOME, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] })
  converter.stdin?.end()
  const [code, signal] = await once(converter, 'exit') as [number | null, string | null]
  assert.deepEqual([code, signal], [null, 'SIGKILL'])
})

test('what goes in and what comes out are whole', async () => {
  const text = '\uFEFFCộng hoà 😀 \u2028 "quoted" \\ and \u0001'
  const at = new Date(0).toISOString()
  const read = await readReport(`# One\n\n${text}`, [], 'agent', TURN)
  assert.ok(read.ok)
  assert.equal(read.value.length, 2)
  const file = await exportFile({ op: 'docx', title: 'Tờ trình', body: read.value, template: null, at })
  assert.equal(file.fileName, 'Tờ trình.docx')
  assert.equal(Buffer.from(file.bytes.subarray(0, 2)).toString(), 'PK')
  const pdf = await exportFile({ op: 'pdf', title: 'Tờ trình', body: [{ type: 'p', id: 'b1', text: 'Tăng đều 😀' }], template: null, at })
  assert.equal(pdf.fileName, 'Tờ trình.pdf')
  assert.equal(Buffer.from(pdf.bytes.subarray(0, 4)).toString(), '%PDF')
  const replies: ConvertReply[] = [{ op: 'writeReports', texts: [text, ''] }, { op: 'readReport', result: read }, { op: 'file', file }, { op: 'pages', pages: 2 }, { op: 'failed', reason: 'lost', detail: 'gone' }]
  for (const reply of replies) assert.deepEqual(readReply(writeReply(reply)), reply)
  for (const other of [null, {}, { op: 'other' }, { op: 'writeReports' }, { op: 'writeReports', texts: [1] }, { op: 'pages' }, { op: 'pages', pages: 0 }, { op: 'pages', pages: 1.5 }, { op: 'failed', reason: 'other', detail: '' }, { op: 'file', file: { fileName: 'a', contentType: 'b' } }]) assert.equal(isReply(other), false)
})

const pictureOf = (id: string, file: string, image: NonNullable<DrawnPicture['image']>): DrawnPicture => ({ type: 'picture', id, file, alt: '', width: 1, height: 1, image })

test('a picture used at several places goes to the converter once, and each place has it whole', () => {
  const [one, two] = [png(4, 3), png(5, 3)].map(bytes => ({ type: 'png' as const, bytes: new Uint8Array(bytes) }))
  assert.ok(one && two)
  const body: DocumentBody = [pictureOf('a', 'one', one), { type: 'p', id: 'b', text: 'Giữa' }, pictureOf('c', 'two', two), pictureOf('d', 'one', one), pictureOf('e', 'two', two)]
  const { text, bytes } = writeJob({ op: 'docx', title: 'Ảnh', body, template: null, at: '' })
  assert.equal(bytes.length, one.bytes.length + two.bytes.length)
  const read = readJob(text, new Uint8Array(bytes))
  assert.ok(read.op === 'docx')
  assert.deepEqual(read.body, body)
  const [first, , , again] = read.body as DrawnPicture[]
  assert.ok(first?.image && first.image.bytes === again?.image?.bytes)
})

const EVERY_BLOCK: DocumentBody = [
  { type: 'h', id: 'a', level: 1, text: 'Báo cáo thuê văn phòng' }, { type: 'p', id: 'b', text: 'Giá * và _ và [x]', html: 'Giá <b>*</b> và _ và [x]' },
  { type: 'li', id: 'c', text: 'Một' }, { type: 'ol', id: 'd', text: 'Hai' }, { type: 'check', id: 'e', done: true, text: 'Ba' }, { type: 'quote', id: 'f', text: 'Trích\ndẫn' }, { type: 'callout', id: 'g', text: 'Lưu ý' },
  { type: 'code', id: 'h', text: 'a = 1\n  b' }, { type: 'table', id: 'i', rows: [['Quý', 'Số | tiền'], ['Q1', '1.250']], cellHtml: [[null, null], ['<i>Q1</i>', null]] }, { type: 'issue', id: 'j', ref: 'MKT-1' }, { type: 'doc', id: 'k', ref: 'doc-1' },
]

test('a document is handed to a run as the same bytes as before', async () => {
  assert.equal(createHash('sha256').update(await writeReport(EVERY_BLOCK, TURN)).digest('hex'), '4e37fa85b7c3bcaa70b29f1fc4cdafe0a8dac13939f3d7a7ec09fbfcf8cbd4b2')
})

test('work that finds both converters taken when its time is over hears that they are busy', async () => {
  const gate = Promise.withResolvers<void>()
  const held = [inTurn(() => gate.promise, TURN), inTurn(() => gate.promise, TURN)]
  assert.equal(await reasonOf(writeReport([], { ...TURN, until: performance.now() })), 'busy')
  gate.resolve()
  await Promise.all(held)
  assert.equal(await write('b'), 'b')
})
