import assert from 'node:assert/strict'
import childProcess, { type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'
import { createPainters, type FromPainter } from './painter.ts'
import { CHANNEL_FD, framed } from './wire.ts'

function asked(perJob: number) {
  const told: FromPainter[] = []
  const run = { send: (message: FromPainter, done: () => void) => (told.push(message), done(), true) } as unknown as ChildProcess
  const broke: string[] = []
  const painters = createPainters(run, perJob, reason => assert.fail(reason), reason => broke.push(reason))
  painters.renew()
  return { painters, told, broke, gone: async () => {
    for (let i = 0; i < 100 && !told.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
    return told
  } }
}

test('a deck process gets one painter at a time, and only as many in one call as its limit', () => {
  const { painters, told } = asked(2)
  painters.heard({ painter: 1, ask: 'start' })
  painters.heard({ painter: 2, ask: 'start' })
  assert.deepEqual(told, [{ painter: 2, gone: null }])
  painters.heard({ painter: 1, ask: 'end' })
  painters.heard({ painter: 3, ask: 'start' })
  assert.ok(painters.pid())
  painters.heard({ painter: 3, ask: 'end' })
  painters.heard({ painter: 4, ask: 'start' })
  assert.deepEqual([painters.pid(), told.at(-1)], [undefined, { painter: 4, gone: null }])
  painters.renew()
  painters.heard({ painter: 5, ask: 'start' })
  assert.ok(painters.pid())
  painters.end()
})

test('a deck process whose limit is none gets no painter', () => {
  const { painters, told } = asked(0)
  painters.heard({ painter: 1, ask: 'start' })
  assert.deepEqual([painters.pid(), told], [undefined, [{ painter: 1, gone: null }]])
})

test('16000000 bytes may wait for a painter, and it is ended for more, once', async () => {
  const { painters, told, broke, gone } = asked(1)
  painters.heard({ painter: 1, ask: 'start' })
  for (let i = 0; i < 2; i++) painters.heard({ painter: 1, bytes: new Uint8Array(7_999_000) })
  assert.deepEqual([told, broke], [[], []])
  for (let i = 0; i < 3; i++) painters.heard({ painter: 1, bytes: new Uint8Array(1) })
  assert.deepEqual(broke, ['over_to_painter_16001001'])
  assert.deepEqual(await gone(), [{ painter: 1, gone: 'SIGKILL' }])
  assert.equal(painters.pid(), undefined)
})

test('a message for a painter that is not there, or that is no bytes, changes nothing', () => {
  const { painters, told } = asked(1)
  painters.heard({ painter: 7, bytes: new Uint8Array(1) })
  painters.heard({ painter: 7, ask: 'end' })
  painters.heard({ painter: 1, ask: 'start' })
  painters.heard({ painter: 1, bytes: 'text' as unknown as Uint8Array })
  assert.deepEqual([told, typeof painters.pid()], [[], 'number'])
  painters.end()
})

function startsWith(t: TestContext, spawn: () => ChildProcess) {
  t.mock.method(childProcess, 'spawn', spawn)
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
}

test('a painter that cannot be started is answered as gone, whether the start fails at once or a moment later', async t => {
  const { spawn } = childProcess
  const starts = [
    () => { throw new Error('No memory for another process.') },
    () => spawn('/no/such/program'),
  ]
  startsWith(t, () => starts.shift()!())
  const { painters, told, gone } = asked(2)
  painters.heard({ painter: 1, ask: 'start' })
  assert.deepEqual([painters.pid(), told.splice(0)], [undefined, [{ painter: 1, gone: null }]])
  painters.heard({ painter: 2, ask: 'start' })
  assert.deepEqual(await gone(), [{ painter: 2, gone: null }])
  assert.equal(painters.pid(), undefined)
})

function waiting(t: TestContext, perJob: number) {
  const started: EventEmitter[] = []
  startsWith(t, () => {
    const output = Object.assign(new EventEmitter(), { unref: () => {}, destroy: () => {} })
    const stdio = Array.from({ length: CHANNEL_FD + 1 }, (_, fd) => (fd === CHANNEL_FD ? output : null))
    const painter = Object.assign(new EventEmitter(), { stdio, unref: () => {}, kill: () => true })
    started.push(output)
    return painter as unknown as ChildProcess
  })
  const ended: string[] = []
  const painters = createPainters({ send: () => true } as unknown as ChildProcess, perJob, reason => void ended.push(reason), reason => assert.fail(reason))
  painters.renew()
  return { painters, started, ended }
}

test('16000000 bytes of all its painters may wait for a run, and it is ended for more', t => {
  const { painters, started, ended } = waiting(t, 12)
  const picture = (id: number, size: number) => {
    painters.heard({ painter: id, ask: 'start' })
    started.at(-1)?.emit('data', framed(new Uint8Array(size)))
    painters.heard({ painter: id, ask: 'end' })
  }
  for (const id of [1, 2]) picture(id, 7_999_000)
  assert.deepEqual(ended, [])
  picture(3, 1)
  assert.equal(ended[0], 'over_from_painter_16001001')
})

test('a run that asks for more painters than it may, and leaves the answers waiting, is ended', t => {
  const { painters, ended } = waiting(t, 0)
  for (let id = 1; id <= 100_000 && !ended.length; id++) painters.heard({ painter: id, ask: 'start' })
  assert.deepEqual(ended, ['over_from_painter_16001000'])
})

test('the name of a painter is a small whole number, and any other ends the run', t => {
  const { painters, started, ended } = waiting(t, 12)
  painters.heard({ painter: 1, ask: 'start' })
  assert.deepEqual([started.length, ended], [1, []])
  painters.heard({ painter: 1, ask: 'end' })
  const names: unknown[] = [0, -1, 1.5, 1e9, 'one', null]
  for (const name of names) painters.heard({ painter: name as number, ask: 'start' })
  assert.deepEqual([started.length, ended], [1, names.map(() => 'painter_name')])
})
