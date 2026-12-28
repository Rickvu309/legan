import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { EXTRACT_LIMITS, READER_ARGS, READER_HOME, extract, inTurn } from './extract.ts'

const readers: ChildProcess[] = []
subscribe('child_process', message => readers.push((message as { process: ChildProcess }).process))
const read = async (text: string, ms?: number) => inTurn(keepPlace => extract('txt', Buffer.from(text), ms, keepPlace), { line: 'files', account: 'a' })
const readSoon = async (text: string, ms?: number) => inTurn(keepPlace => extract('txt', Buffer.from(text), ms, keepPlace), { line: 'files', account: 'a', until: performance.now() + 10_000 })
const ended = (reader: ChildProcess) => reader.exitCode !== null || reader.signalCode !== null

const endAll = async () => {
  for (const reader of readers) reader.kill('SIGKILL')
  await Promise.all(readers.filter(reader => reader.pid && !ended(reader)).map(reader => once(reader, 'exit')))
}

async function withReaders<T>(inReader: string, work: () => Promise<T>): Promise<T> {
  await endAll()
  const args = READER_ARGS as string[]
  args.unshift('--import', `data:text/javascript,${encodeURIComponent(inReader)}`)
  try {
    return await work()
  } finally {
    args.splice(0, 2)
    await endAll()
  }
}

async function countingReaders<T>(work: () => Promise<T>): Promise<{ mostAtOnce: number; answers: T }> {
  let mostAtOnce = 0
  const count = () => { mostAtOnce = Math.max(mostAtOnce, readers.filter(reader => !ended(reader)).length) }
  subscribe('child_process', count)
  const answers = await work().finally(() => unsubscribe('child_process', count))
  return { mostAtOnce, answers }
}

const said = async (inReader: string) => {
  const { status, lines } = await withReaders(`const make = JSON.stringify; JSON.stringify = answer => make({ ...answer, lines: [{ text: make(${inReader}) }] })`, () => read('a'))
  assert.equal(status, 'ok')
  return JSON.parse(lines[0]?.text ?? '') as unknown
}

test('each file is read in a process of its own, two at a time', async () => {
  const before = readers.length
  const texts = ['long '.repeat(300_000).trim(), ...Array.from({ length: 6 }, (_, at) => `file ${at}`)]
  const { mostAtOnce, answers } = await countingReaders(() => Promise.all(texts.map(text => read(text))))
  assert.deepEqual(answers.map(({ lines }) => lines), texts.map(text => [{ text }]))
  assert.equal(readers.length - before, texts.length)
  assert.equal(mostAtOnce, EXTRACT_LIMITS.concurrent)
  assert.equal((await read('after')).status, 'ok')
  assert.equal(readers.length - before, texts.length + 1)
})

test('a reader sees no variable of the server', async () => {
  assert.deepEqual(await said('Object.keys(process.env)'), [])
})

test('the system holds a reader to its limits, under which it reads', { skip: process.platform !== 'linux' }, async () => {
  const limits = await said(`(({ data_seg_size_bytes: data, core_file_size_blocks: core, cpu_time_seconds: time }) => [data, core, time].map(({ soft, hard }) => [soft, hard]))(process.report.getReport().userLimits)`)
  const data = EXTRACT_LIMITS.dataMb * 1024 * 1024
  assert.deepEqual(limits, [[data, data], [1, 1], [60, 61]])
})

test('a reader that needs too long is ended, that file has failed, and the next one is read', async () => {
  const answer = await withReaders('for (;;);', async () => {
    const reading = read('a', 500)
    await setImmediate()
    const reader = readers.at(-1)
    assert.ok(reader)
    const [[, signal], result] = await Promise.all([once(reader, 'exit', { signal: AbortSignal.timeout(10_000) }), reading])
    assert.equal(signal, 'SIGKILL')
    return result
  })
  assert.deepEqual(answer, { status: 'failed', lines: [], truncated: false, reason: 'timeout' })
  assert.equal((await read('b')).status, 'ok')
})

test('the server keeps answering while long files are read', async () => {
  const server = createServer((_request, response) => response.end('ok')).listen(0, '127.0.0.1')
  await new Promise(done => server.once('listening', done))
  const reading = Promise.all([read('one two\n'.repeat(2_000_000)), read('one two\n'.repeat(2_000_000))]).then(files => files.every(({ truncated }) => truncated))
  const over = reading.then(() => true)
  let slowest = 0
  while (!(await Promise.race([over, sleep(5, false)]))) {
    const from = performance.now()
    assert.equal(await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)).text(), 'ok')
    slowest = Math.max(slowest, performance.now() - from)
  }
  server.close()
  assert.equal(await reading, true)
  assert.ok(slowest < 1_000, `a request took ${Math.round(slowest)} ms`)
})

test('a reader ends when the server is gone', async () => {
  const reader = spawn(process.execPath, READER_ARGS, { ...READER_HOME, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] })
  reader.stdin?.end()
  const [code, signal] = await once(reader, 'exit') as [number | null, string | null]
  assert.deepEqual([code, signal], [null, 'SIGKILL'])
})

test('a file is answered five seconds after its reader was told to end, and no reader takes its place while it lives', async t => {
  const inReader = `const { decode } = TextDecoder.prototype
TextDecoder.prototype.decode = function (...given) {
  const text = decode.apply(this, given)
  if (text === 'stays') for (;;);
  return text
}`
  const write = process.stdout.write.bind(process.stdout)
  let stays = 0
  t.mock.method(process.stdout, 'write', (line: string) => (String(line).includes('files.reader_stays') ? ++stays > 0 : write(line)))
  await withReaders(inReader, async () => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let answer: Awaited<ReturnType<typeof read>> | undefined
    void read('stays', 1_000).then(each => (answer = each))
    await setImmediate()
    const staying = readers.at(-1)
    assert.ok(staying)
    const kill = t.mock.method(staying, 'kill', () => true)
    try {
      t.mock.timers.tick(1_000)
      assert.equal(kill.mock.callCount(), 1)
      t.mock.timers.tick(4_999)
      await setImmediate()
      assert.deepEqual([answer, stays], [undefined, 0])
      t.mock.timers.tick(1)
      await setImmediate()
      assert.deepEqual([answer, stays, ended(staying)], [{ status: 'failed', lines: [], truncated: false, reason: 'timeout' }, 1, false])
      t.mock.timers.reset()
      const { mostAtOnce, answers } = await countingReaders(() => Promise.all(['a', 'b', 'c'].map(text => read(text))))
      assert.deepEqual([mostAtOnce, answers.map(({ status }) => status)], [EXTRACT_LIMITS.concurrent, ['ok', 'ok', 'ok']])
    } finally {
      t.mock.timers.reset()
      const over = once(staying, 'exit')
      kill.mock.restore()
      staying.kill('SIGKILL')
      await over
    }
    const { mostAtOnce } = await countingReaders(() => Promise.all(['d', 'e'].map(text => read(text))))
    assert.equal(mostAtOnce, EXTRACT_LIMITS.concurrent)
  })
})

test('a reader that needs too much memory is ended, and the next file is read', { skip: !existsSync('/proc/self/status') }, async () => {
  const { memoryMb } = EXTRACT_LIMITS
  EXTRACT_LIMITS.memoryMb = 200
  const swell = 'const held = Array.from({ length: 40 }, () => Buffer.alloc(10_000_000, 1)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000); held.length = 0'
  const answer = await withReaders(swell, () => read('a')).finally(() => { EXTRACT_LIMITS.memoryMb = memoryMb })
  assert.deepEqual(answer, { status: 'failed', lines: [], truncated: false, reason: 'memory' })
  assert.equal((await read('b')).status, 'ok')
})

test('a reader whose own memory is full ends, and the next file is read', { skip: process.platform === 'win32' }, async () => {
  const answer = await withReaders('const held = []; for (;;) held.push({ at: held.length })', () => read('a'))
  assert.deepEqual(answer, { status: 'failed', lines: [], truncated: false, reason: 'exit_SIGABRT' })
  assert.equal((await read('b')).status, 'ok')
})

test('a reader that uses up its processor time ends by itself and says so', { skip: process.platform !== 'linux' }, async () => {
  const { ms } = EXTRACT_LIMITS
  EXTRACT_LIMITS.ms = 250
  const answer = await withReaders('for (;;);', () => read('a', 30_000)).finally(() => { EXTRACT_LIMITS.ms = ms })
  assert.deepEqual(answer, { status: 'failed', lines: [], truncated: false, reason: 'exit_SIGXCPU' })
})

const seen = ({ status, lines, truncated }: Awaited<ReturnType<typeof read>>) => ({ status, lines, truncated })

test('a file whose reader meets the system limit gives a person the same as one whose reader meets the memory limit', { skip: process.platform !== 'linux' }, async () => {
  const before = { ...EXTRACT_LIMITS }
  const swell = 'const held = Array.from({ length: 40 }, () => Buffer.alloc(10_000_000, 1)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000); held.length = 0'
  EXTRACT_LIMITS.memoryMb = 200
  const watched = await withReaders(swell, () => read('a')).finally(() => Object.assign(EXTRACT_LIMITS, before))
  const large = `const decode = TextDecoder.prototype.decode; TextDecoder.prototype.decode = function (...given) { const text = decode.apply(this, given); if (text === 'large') Buffer.alloc(${EXTRACT_LIMITS.memoryMb} * 1024 * 1024); return text }`
  EXTRACT_LIMITS.dataMb = 1_400
  await withReaders(large, async () => {
    const refused = await read('large')
    assert.equal(watched.reason, 'memory')
    assert.match(refused.reason ?? '', /allocation/i)
    assert.deepEqual(seen(refused), seen(watched))
    assert.equal((await read('b')).status, 'ok')
  }).finally(() => Object.assign(EXTRACT_LIMITS, before))
})

test('an answer over the limit is not taken in, and the next file is read', async () => {
  const long = `const make = JSON.stringify; JSON.stringify = answer => make({ ...answer, lines: [{ text: 'x'.repeat(${EXTRACT_LIMITS.replyBytes}) }] })`
  assert.deepEqual(await withReaders(long, () => read('a')), { status: 'failed', lines: [], truncated: false, reason: 'too_long' })
  assert.equal((await read('b')).status, 'ok')
})

test('a reader that does not start costs that file only', async () => {
  await endAll()
  const args = READER_ARGS as string[]
  const node = process.execPath
  const kinds: [() => void, () => void][] = [
    [() => { process.execPath = '/nowhere/node' }, () => { process.execPath = node }],
    [() => { args.push('\0') }, () => { args.pop() }],
  ]
  for (const [spoil, mend] of kinds) {
    spoil()
    const answers = await Promise.all(['a', 'b', 'c'].map(text => read(text))).finally(mend)
    assert.deepEqual(answers.map(({ status, reason }) => [status, reason]), Array.from({ length: 3 }, () => ['failed', 'not_started']))
    assert.deepEqual((await Promise.all(['a', 'b', 'c'].map(text => read(text)))).map(({ status }) => status), ['ok', 'ok', 'ok'])
    await endAll()
  }
})

test('more readers that are ended than there are places leave every place free for the next files', async () => {
  const tooLong = await withReaders('for (;;);', () => Promise.all(['a', 'b', 'c', 'd'].map(text => readSoon(text, 500))))
  assert.deepEqual(tooLong.map(({ status, reason }) => [status, reason]), Array.from({ length: 4 }, () => ['failed', 'timeout']))
  const { mostAtOnce, answers } = await countingReaders(() => Promise.all(['e', 'f', 'g'].map(text => readSoon(text))))
  assert.deepEqual([mostAtOnce, answers.map(({ status }) => status)], [EXTRACT_LIMITS.concurrent, ['ok', 'ok', 'ok']])
})

test('a server without free file handles goes on, and reads files again later', { skip: process.platform === 'win32' }, async () => {
  const code = `import { closeSync, openSync } from 'node:fs'
import { extract } from ${JSON.stringify(new URL('./extract.ts', import.meta.url).href)}
const read = async () => (await extract('txt', Buffer.from('a'))).status
const held = []
try { while (held.length < 10_000) held.push(openSync('/dev/null')) } catch {}
const without = [await read(), await read(), await read()]
for (const each of held) closeSync(each)
console.log(JSON.stringify([held.length < 10_000, ...without, await read(), await read()]))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -n 100 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.deepEqual(JSON.parse(stdout), [true, 'failed', 'failed', 'failed', 'ok', 'ok'])
})

test('a file is read on a machine that allows no core file', { skip: process.platform !== 'linux' }, async () => {
  const code = `import { extract } from ${JSON.stringify(new URL('./extract.ts', import.meta.url).href)}
console.log(JSON.stringify(await extract('txt', Buffer.from('a'))))
process.exit(0)`
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -c 0 && exec "$0" "$@"', process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
  assert.deepEqual(JSON.parse(stdout), { status: 'ok', lines: [{ text: 'a' }], truncated: false })
})

for (const [limit, lower] of [['time', '-t 30'], ['memory', '-d 2000000']] as const) {
  test(`a reader that cannot be given its ${limit} limit does not start`, { skip: process.platform !== 'linux' || process.getuid?.() === 0 }, async () => {
    const code = `import { extract } from ${JSON.stringify(new URL('./extract.ts', import.meta.url).href)}
console.log(JSON.stringify(await extract('txt', Buffer.from('a'))))
process.exit(0)`
    const { stdout } = await promisify(execFile)('/bin/sh', ['-c', `ulimit ${lower} && exec "$0" "$@"`, process.execPath, '--input-type=module', '--eval', code], { timeout: 30_000 })
    assert.deepEqual(JSON.parse(stdout), { status: 'failed', lines: [], truncated: false, reason: 'not_started' })
  })
}
