import assert from 'node:assert/strict'
import { execFile, type ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { EXTRACT_LIMITS, READER_ARGS, extract } from './extract.ts'

const readers: ChildProcess[] = []
subscribe('child_process', message => readers.push((message as { process: ChildProcess }).process))
const read = async (text: string, ms?: number) => extract('txt', Buffer.from(text), ms)
const ended = (reader: ChildProcess) => reader.exitCode !== null || reader.signalCode !== null

test('files are read in at most two processes, which are used again', async () => {
  const texts = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(text => read(text)))
  assert.deepEqual(texts.map(({ lines }) => lines[0]?.text), ['a', 'b', 'c', 'd', 'e'])
  assert.equal(readers.length, EXTRACT_LIMITS.concurrent)
})

test('a reader sees no variable of the server', { skip: !existsSync('/proc/self/environ') }, async () => {
  await read('a')
  const names = readers.flatMap(({ pid }) => readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map(each => each.split('=')[0]).filter(Boolean))
  assert.deepEqual(names, [])
})

test('the system holds a reader to its limit, under which it reads', { skip: process.platform !== 'linux' }, async () => {
  assert.equal((await read('a')).status, 'ok')
  const limits = readers.filter(reader => !ended(reader)).map(({ pid }) => /Max data size\s+(\d+)/.exec(readFileSync(`/proc/${pid}/limits`, 'utf8'))?.[1])
  assert.ok(limits.length > 0)
  assert.deepEqual(limits, limits.map(() => String(EXTRACT_LIMITS.dataMb * 1024 * 1024)))
})

test('a reader that needs too long is ended, that file has failed, and the next one is read', async () => {
  const before = readers.length
  assert.deepEqual(await read('a\n'.repeat(1_000_000), 1), { status: 'failed', lines: [], truncated: false, reason: 'timeout' })
  assert.equal((await read('b')).status, 'ok')
  await sleep(200)
  assert.equal(readers.filter(ended).length, 1)
  await Promise.all(['c', 'd'].map(text => read(text)))
  assert.equal(readers.length, before + 1)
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
  await read('a')
  for (const reader of readers) reader.stdin?.destroy()
  await Promise.all(readers.filter(reader => !ended(reader)).map(reader => new Promise(done => reader.once('exit', done))))
  assert.ok(readers.every(ended))
  assert.equal((await read('b')).status, 'ok')
})

const endAll = async () => {
  for (const reader of readers) reader.kill('SIGKILL')
  await Promise.all(readers.filter(reader => !ended(reader)).map(reader => new Promise(done => reader.once('exit', done))))
}

async function withReaders<T>(inThread: string, work: () => Promise<T>): Promise<T> {
  await endAll()
  const args = READER_ARGS as string[]
  args.unshift('--import', `data:text/javascript,${encodeURIComponent(`import { isMainThread, parentPort } from 'node:worker_threads'\nif (!isMainThread) { ${inThread} }`)}`)
  try {
    return await work()
  } finally {
    args.splice(0, 2)
    await endAll()
  }
}

test('each file gets its own text', async () => {
  for (const wait of [1, 3]) {
    await withReaders(`const post = parentPort.postMessage.bind(parentPort); parentPort.postMessage = answer => { post(answer); setTimeout(() => { throw new Error('late') }, ${wait}) }`, async () => {
      const texts = ['long '.repeat(300_000), ...Array.from({ length: 8 }, (_, at) => `file ${at}${'\n'.repeat(4_000_000)}`)]
      const answers = await Promise.all(texts.map(text => read(text)))
      for (const [at, { status, lines }] of answers.entries()) if (status !== 'failed') assert.deepEqual(lines, [{ text: texts[at]?.trim() }])
    })
  }
  assert.deepEqual((await read('after')).lines, [{ text: 'after' }])
})

test('a reader that needs too much memory is ended, and the next file is read', { skip: !existsSync('/proc/self/status') }, async () => {
  const { memoryMb } = EXTRACT_LIMITS
  EXTRACT_LIMITS.memoryMb = 200
  const swell = 'const held = Array.from({ length: 40 }, () => Buffer.alloc(10_000_000, 1)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5_000); held.length = 0'
  const answer = await withReaders(swell, () => read('a')).finally(() => { EXTRACT_LIMITS.memoryMb = memoryMb })
  assert.deepEqual(answer, { status: 'failed', lines: [], truncated: false, reason: 'memory' })
  assert.equal((await read('b')).status, 'ok')
})

test('an answer over the limit is not taken in, and the next file is read', async () => {
  const long = `const post = parentPort.postMessage.bind(parentPort); parentPort.postMessage = () => post({ status: 'ok', lines: [{ text: 'x'.repeat(${EXTRACT_LIMITS.replyBytes}) }], truncated: false })`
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
