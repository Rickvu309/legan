import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { EXTRACT_LIMITS, extract } from './extract.ts'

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
