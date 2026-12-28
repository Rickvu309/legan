import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { test, type TestContext } from 'node:test'
import { setImmediate as turn, setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isFromEngine, isFromPainter } from './messages.ts'
import { startConfined, type Helper } from './sandbox.ts'
import { createReader, framed, HEAD_BYTES, MOST_BYTES, MOST_PAINTED, MOST_TEXT } from './wire.ts'

const HELPER = fileURLToPath(new URL('./testing/rawHelper.ts', import.meta.url))
const deck = { format: 'airdesign-1', fold: { nodes: {} } }
const answer = { op: 'response', status: 200, headers: [['content-type', 'text/plain']], body: new Uint8Array([1, 2]), changed: null }

function started(t: TestContext, how: string, given: Uint8Array | string = '', isKnown: (message: unknown) => boolean = isFromEngine, mostText = MOST_TEXT) {
  const helper = startConfined(HELPER, [how, typeof given === 'string' ? given : Buffer.from(given).toString('hex')], { heapMb: 256, threads: false, mostText: () => mostText }, isKnown)
  t.after(() => helper.kill('SIGKILL'))
  const heard: unknown[] = []
  helper.on('message', message => heard.push(message))
  return { helper, heard, ended: endOf(helper) }
}

async function endOf(helper: Helper): Promise<{ reason: string; signal: unknown }> {
  const reason = new Promise<string>(resolve => helper.once('error', error => resolve(error.message)))
  const [, signal] = (await new Promise<unknown[]>(resolve => helper.once('exit', (...given) => resolve(given))))
  return { reason: await reason, signal }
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
  const unknown = [
    null, 1, 'text', [], {},
    { n: 1 },
    { n: 'one', reply: { op: 'unopened' } },
    { n: 1, reply: null },
    { n: 1, reply: { op: 'other' } },
    { n: 1, reply: { op: 'deck', deck: {} } },
    { n: 1, reply: { op: 'outline', outline: [null] } },
    { n: 1, reply: { op: 'painted', painted: { slides: [] } } },
    { n: 1, reply: { op: 'file', bytes: 'text' } },
    { n: 1, reply: { ...answer, status: 99 } },
    { n: 1, reply: { ...answer, status: 204 } },
    { n: 1, reply: { ...answer, headers: [['a b', 'c']] } },
    { n: 1, reply: { ...answer, body: [1] } },
    { n: 1, reply: { op: 'failed', reason: 'x'.repeat(301) } },
    { painter: 1, ask: 'other' },
    { painter: null, ask: 'start' },
    { painter: 1, bytes: 'text' },
  ]
  assert.deepEqual(unknown.filter(isFromEngine), [])
  assert.deepEqual([new Uint8Array(1), null, {}, [1]].map(isFromPainter), [true, false, false, false])
})

test('a short message with a key of its own beside the known ones is not known', () => {
  for (const message of [{ limit: true }, { painter: 1, ask: 'end' }, { painter: 1, bytes: new Uint8Array() }]) assert.deepEqual([message, { ...message, more: 1 }].map(isFromEngine), [true, false])
})

const BROKEN = {
  'a text longer than its message': ['write', head(4, 5)],
  'text that cannot be read': ['write', withText('{{{{')],
  'a shape nobody expects': ['write', framed({ n: 1, reply: { op: 'other' } })],
  'a pipe that closes in the middle of a message': ['close', framed({ limit: true }).subarray(0, 12)],
  'a pipe that closes between messages': ['close', new Uint8Array()],
} as const

for (const [what, [how, bytes]] of Object.entries(BROKEN)) {
  test(`a helper is ended for ${what}`, { timeout: 20_000 }, async t => {
    const { heard, ended } = started(t, how, bytes)
    assert.deepEqual(await ended, { reason: 'broken_message', signal: 'SIGKILL' })
    assert.ok(heard.length <= 1_000)
  })
}

const LONG = { text: (length: number) => 'x'.repeat(length), bytes: (length: number) => new Uint8Array(length) }

for (const [how, most, spare, reason] of [['bytes', MOST_BYTES, 'null'.length, 'over_message'], ['text', MOST_TEXT, '""'.length, 'over_text']] as const) {
  test(`a helper may send ${most} bytes as ${how}, and is ended for one more`, { timeout: 20_000 }, async t => {
    const below = started(t, how, String(most - spare), () => true)
    await once(below.helper, 'message')
    assert.equal((below.heard[0] as { length: number }).length, most - spare)
    const above = started(t, how, String(most - spare + 1), () => true)
    assert.deepEqual([await above.ended, above.heard], [{ reason: `${reason}_${most + 1}`, signal: 'SIGKILL' }, []])
  })

  test(`the server sends a helper ${most} bytes as ${how}, and refuses one more alone`, { timeout: 20_000 }, async t => {
    const { helper, heard } = started(t, 'echo', undefined, () => true)
    helper.send(LONG[how](most - spare), () => {})
    await once(helper, 'message')
    assert.equal((heard[0] as { length: number }).length, most - spare)
    const refused = await new Promise<Error | null | undefined>(resolve => helper.send(LONG[how](most - spare + 1), resolve))
    assert.equal(refused?.message, `${reason}_${most + 1}`)
    helper.send({ limit: true }, () => {})
    await once(helper, 'message')
    assert.equal(heard.length, 2)
  })
}

test('a helper that may send painted text is ended for one byte more than that', { timeout: 20_000 }, async t => {
  const above = started(t, 'text', String(MOST_PAINTED - 1), () => true, MOST_PAINTED)
  assert.deepEqual([await above.ended, above.heard], [{ reason: `over_text_${MOST_PAINTED + 1}`, signal: 'SIGKILL' }, []])
})

test('a helper that says more small things than a second may hold is ended', { timeout: 20_000 }, async t => {
  const { heard, ended } = started(t, 'flood')
  assert.deepEqual(await ended, { reason: 'too_fast', signal: 'SIGKILL' })
  assert.ok(heard.length <= 1_000)
})

test('a message that its listener cannot take ends that helper alone', { timeout: 20_000 }, async t => {
  const { helper, ended } = started(t, 'echo')
  const other = started(t, 'echo')
  helper.on('message', () => { throw new Error('nobody expected this') })
  helper.send({ limit: true }, () => {})
  assert.deepEqual(await ended, { reason: 'unexpected', signal: 'SIGKILL' })
  other.helper.send({ limit: true }, () => {})
  await once(other.helper, 'message')
  assert.deepEqual(other.heard, [{ limit: true }])
})

for (const [who, isKnown] of [['process', () => true], ['painter', isFromPainter]] as const) {
  test(`a ${who} that keeps saying long things is heard slowly, and the server and other helpers go on meanwhile`, { timeout: 20_000 }, async t => {
    const { heard, helper } = started(t, `wordy ${who}`, undefined, isKnown)
    const other = started(t, 'echo', undefined, () => true)
    await once(helper, 'message')
    let last = performance.now()
    let longest = 0
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last)
      last = performance.now()
    }, 5)
    t.after(() => clearInterval(beat))
    await sleep(3_000)
    assert.ok(heard.length >= 6 && heard.length <= 18, `${heard.length} heard`)
    other.helper.send({ limit: true }, () => {})
    await once(other.helper, 'message')
    assert.ok(longest < 500, `${longest} ms`)
  })
}

test('too many small messages end a helper also just after it waited', { timeout: 20_000 }, async t => {
  const { heard, ended } = started(t, 'tired', undefined, () => true)
  assert.deepEqual(await ended, { reason: 'too_fast', signal: 'SIGKILL' })
  assert.ok(heard.length > 3 && heard.length <= 1_004, `${heard.length} heard`)
})

test('a painter that says something other than bytes is ended', { timeout: 20_000 }, async t => {
  const { heard, ended } = started(t, 'write', framed({ limit: true }), isFromPainter)
  assert.deepEqual([await ended, heard], [{ reason: 'broken_message', signal: 'SIGKILL' }, []])
})

test('24000000 bytes may wait for a helper that does not read, and it is ended for one more', { timeout: 20_000 }, async t => {
  const { helper, ended } = started(t, 'deaf')
  await once(helper, 'message')
  const sent: string[] = []
  const send = (size: number) => helper.send(new Uint8Array(size - HEAD_BYTES - 'null'.length), error => sent.push(error ? 'not sent' : 'sent'))
  send(12_000_000)
  send(12_000_000)
  assert.equal(await Promise.race([ended, sleep(200, 'still there')]), 'still there')
  assert.deepEqual(sent, [])
  send(HEAD_BYTES + 'null'.length)
  assert.deepEqual(await ended, { reason: 'over_waiting_24000013', signal: 'SIGKILL' })
  while (sent.length < 3) await sleep(10)
  assert.deepEqual(new Set(sent), new Set(['not sent']))
})

test('a message that never ends is held only up to its own size, and other helpers go on', { timeout: 20_000 }, async t => {
  const slow = started(t, 'write', Buffer.concat([head(1_000, 1_000), Buffer.alloc(10, 0x20)]))
  const other = started(t, 'echo', undefined, () => true)
  const message = { painter: 1, bytes: new Uint8Array(19_000_000).fill(7) }
  other.helper.send(message, () => {})
  await once(other.helper, 'message')
  assert.deepEqual([slow.heard, other.heard], [[], [message]])
})

test('more text than a second may hold is taken in over more than one, whole and in order', { timeout: 20_000 }, async t => {
  const clock = withStillClock(t)
  const { helper, heard } = started(t, 'many', undefined, () => true)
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
  const { helper, heard } = started(t, 'largest', undefined, () => true)
  while (heard.length < 3) await once(helper, 'message')
  assert.deepEqual(heard.map(message => (message as string).length), [MOST_TEXT - 2, MOST_TEXT - 2, MOST_TEXT - 2])
})

test('painted text as large as it may be waits for the next second with what stands beside it, and all of it arrives in order', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'painted', undefined, () => true, MOST_PAINTED)
  while (heard.length < 5) await once(helper, 'message')
  assert.deepEqual(heard.map(message => (message as string).length), [30, MOST_PAINTED - 2, 40, MOST_PAINTED - 2, 50])
})

test('a helper that ends while its messages wait for the next second is over at once, and nothing more of it is heard', { timeout: 20_000 }, async t => {
  const clock = withStillClock(t)
  const { helper, heard } = started(t, 'many', undefined, () => true)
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
  const { helper, heard } = started(t, 'tell', undefined, () => true)
  await once(helper, 'message')
  assert.deepEqual(heard, [{ send: 'undefined', channel: 'undefined', connected: 'undefined', sockets: [0, 3] }])
  assert.doesNotMatch(await readFile(`/proc/${helper.pid}/environ`, 'utf8'), /NODE_CHANNEL/)
})

test('a helper ends by itself when the server lets go of its pipe', { timeout: 20_000 }, async t => {
  const { helper, heard } = started(t, 'echo', undefined, () => true)
  helper.send({ limit: true }, () => {})
  while (!heard.length) await sleep(10)
  const exited = once(helper, 'exit')
  helper.letGo()
  assert.deepEqual(await exited, [0, null])
})
