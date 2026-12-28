import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { test, type TestContext } from 'node:test'
import { setImmediate as turn, setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isFromEngine, isFromPainter } from './messages.ts'
import { startConfined } from './sandbox.ts'
import { createReader, framed, HEAD_BYTES, MOST_BYTES, MOST_PAINTED, MOST_TEXT } from './wire.ts'

const HELPER = fileURLToPath(new URL('./testing/rawHelper.ts', import.meta.url))
const deck = { format: 'airdesign-1', fold: { nodes: {} } }
const answer = { op: 'response', status: 200, headers: [['content-type', 'text/plain']], body: new Uint8Array([1, 2]), changed: null }

function started(t: TestContext, how: string, mostText = MOST_TEXT) {
  const helper = startConfined(HELPER, [how], { heapMb: 256, threads: false, mostText: () => mostText }, () => true)
  t.after(() => helper.kill('SIGKILL'))
  const heard: unknown[] = []
  helper.on('message', message => heard.push(message))
  return { helper, heard }
}

const MANY = 600
const MANY_TEXT = 30_000

function withStillClock(t: TestContext) {
  let now = 0
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(performance, 'now', () => now)
  const { pause } = Socket.prototype
  const resting = new Promise<Socket>(resolve => {
    t.mock.method(Socket.prototype, 'pause', function (this: Socket) {
      resolve(this)
      return pause.call(this)
    })
  })
  return {
    async untilMessagesWait() {
      const pipe = await resting
      while (pipe.readableLength < 2 * (MANY_TEXT + 100)) await turn()
      return pipe
    },
    pass(ms: number) {
      now += ms
      t.mock.timers.tick(ms)
    },
  }
}

const head = (size: number, text: number, place = 255) => {
  const made = Buffer.alloc(HEAD_BYTES)
  made.writeUInt32LE(size, 0)
  made.writeUInt32LE(text, 4)
  made.writeUInt8(place, 8)
  return made
}
const withText = (text: string, place?: number) => Buffer.concat([head(text.length, text.length, place), Buffer.from(text)])

const read = (frames: readonly Uint8Array[]) => {
  const heard: unknown[] = []
  const broken: string[] = []
  const { take, held } = createReader(message => heard.push(message), reason => broken.push(reason))
  for (const frame of frames) take(Buffer.from(frame))
  return { heard, broken, held: held() }
}

test('every message comes out as it went in, whole or a byte at a time', () => {
  const messages = [
    { n: 1, job: { op: 'request', id: 'run', request: { url: 'https://legan.app', method: 'POST', headers: [], body: new Uint8Array([0, 255, 7]) }, deck } },
    { n: 1, reply: answer },
    { n: 2, reply: { op: 'file', bytes: new Uint8Array([9]) } },
    { painter: 3, bytes: new Uint8Array([5, 6]) },
    { painter: 3, gone: null },
    new Uint8Array([1, 2, 3]),
    { n: 3, reply: { op: 'failed', reason: 'Chữ không đọc được \ud800' } },
  ]
  const all = Buffer.concat(messages.map(framed))
  assert.deepEqual(read([all]), { heard: messages, broken: [], held: 0 })
  assert.deepEqual(read([...all].map(byte => Uint8Array.of(byte))), { heard: messages, broken: [], held: 0 })
})

test('a frame past a limit is refused by its head, and nothing after it is heard', () => {
  const after = framed({ limit: true })
  for (const [bad, reason] of [
    [head(MOST_BYTES + 1, 1), 'over_message_20000001'],
    [head(MOST_TEXT + 1, MOST_TEXT + 1), 'over_text_8000001'],
    [head(2 ** 32 - 1, 2 ** 32 - 1), 'over_text_4294967295'],
    [head(0, 0), 'broken_message'],
    [head(4, 0), 'broken_message'],
    [head(4, 5), 'broken_message'],
  ] as const) assert.deepEqual(read([Buffer.concat([bad, after])]), { heard: [], broken: [reason], held: 0 })
})

test('a message that is only partly here counts with its whole size until it is heard', () => {
  const frame = framed(new Uint8Array(1_000))
  assert.deepEqual(read([frame.subarray(0, HEAD_BYTES), frame.subarray(HEAD_BYTES, 20)]), { heard: [], broken: [], held: frame.length - HEAD_BYTES })
  assert.deepEqual(read([frame]), { heard: [new Uint8Array(1_000)], broken: [], held: 0 })
})

test('a frame whose inside cannot be read is refused', () => {
  for (const bad of [withText('{"n":'), withText('{}', 9), withText('null', 1), withText('{"reply":1}', 2), Buffer.concat([head(5, 4), Buffer.from('null!')])]) assert.deepEqual(read([bad]), { heard: [], broken: ['broken_message'], held: 0 })
})

test('only a message of the engine’s own shapes is known', () => {
  const known = [
    { limit: true },
    { painter: 1, ask: 'start' },
    { painter: 1, bytes: new Uint8Array() },
    { n: 1, reply: answer },
    { n: 1, reply: { op: 'deck', deck } },
    { n: 1, reply: { op: 'edited', outcome: { status: 'saved', deck } } },
    { n: 1, reply: { op: 'unopened' } },
  ]
  assert.deepEqual(known.filter(message => !isFromEngine(message)), [])
  assert.equal(isFromPainter(new Uint8Array(1)), true)
})

test('a short message with a key of its own beside the known ones is not known', () => {
  for (const message of [{ limit: true }, { painter: 1, ask: 'end' }, { painter: 1, bytes: new Uint8Array() }]) assert.deepEqual([message, { ...message, more: 1 }].map(isFromEngine), [true, false])
})

test('more text than a second may hold is taken in over more than one, whole and in order', { timeout: 20_000 }, async t => {
  const clock = withStillClock(t)
  const { helper, heard } = started(t, 'many')
  await clock.untilMessagesWait()
  const first = heard.length
  assert.ok(first > 0 && first < MANY)
  clock.pass(999)
  for (let i = 0; i < 100; i++) await turn()
  assert.equal(heard.length, first)
  clock.pass(1)
  while (heard.length < MANY) await once(helper, 'message')
  assert.deepEqual(heard.map(message => (message as { n: number }).n), Array.from({ length: MANY }, (_, n) => n))
  assert.ok(heard.every(message => (message as { text: string }).text.length === MANY_TEXT))
})

test('a message as large as one may be always gets through, and so do the next ones', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'largest')
  while (heard.length < 3) await once(helper, 'message')
  assert.deepEqual(heard.map(message => (message as string).length), [MOST_TEXT - 2, MOST_TEXT - 2, MOST_TEXT - 2])
})

test('painted text as large as it may be waits for the next second with what stands beside it, and all of it arrives in order', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'painted', MOST_PAINTED)
  while (heard.length < 5) await once(helper, 'message')
  assert.deepEqual(heard.map(message => (message as string).length), [30, MOST_PAINTED - 2, 40, MOST_PAINTED - 2, 50])
})

test('a helper that ends while its messages wait for the next second is over at once, and nothing more of it is heard', { timeout: 20_000 }, async t => {
  const clock = withStillClock(t)
  const { helper, heard } = started(t, 'many')
  const pipe = await clock.untilMessagesWait()
  let before = 0
  helper.once('exit', () => { before = heard.length })
  helper.kill('SIGKILL')
  await once(helper, 'exit')
  let waited = 0
  pipe.on('data', (chunk: Buffer) => { waited += chunk.length })
  const closed = once(pipe, 'close')
  clock.pass(1_200)
  pipe.resume()
  await closed
  assert.ok(waited > 2 * MANY_TEXT)
  assert.ok(before > 0 && before < MANY)
  assert.equal(heard.length, before)
})

test('a helper has no channel of Node’s own, and holds two pipes', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'tell')
  await once(helper, 'message')
  assert.deepEqual(heard, [{ send: 'undefined', channel: 'undefined', connected: 'undefined', sockets: [0, 3] }])
  assert.doesNotMatch(await readFile(`/proc/${helper.pid}/environ`, 'utf8'), /NODE_CHANNEL/)
})

test('a helper ends by itself when the server lets go of its pipe', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'echo')
  helper.send({ limit: true }, () => {})
  while (!heard.length) await sleep(10)
  const exited = once(helper, 'exit')
  helper.letGo()
  assert.deepEqual(await exited, [0, null])
})
