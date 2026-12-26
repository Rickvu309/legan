import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { addAbortSignal, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Secret } from './config.ts'
import { s3FileStore } from './files.ts'

const AT_ONCE_MS = 1_000

async function serving(answer: (res: ServerResponse) => void) {
  const asked = Promise.withResolvers<void>()
  const left = Promise.withResolvers<void>()
  const sockets = new Set<unknown>()
  const own = createServer((req, res) => {
    sockets.add(req.socket)
    res.once('close', () => left.resolve())
    answer(res)
    asked.resolve()
  })
  await new Promise<void>(resolve => own.listen(0, '127.0.0.1', resolve))
  after(() => {
    own.closeAllConnections()
    own.close()
  })
  const store = s3FileStore({ endpoint: `http://127.0.0.1:${(own.address() as AddressInfo).port}`, bucket: 'legan-test', accessKeyId: new Secret('id'), secretAccessKey: new Secret('key'), region: 'auto' })
  return { open: () => store.open('acct_1/file_one'), asked: asked.promise, left: left.promise, sockets }
}

const inTime = async (work: Promise<unknown>): Promise<string> => Promise.race([work.then(() => 'in time'), sleep(AT_ONCE_MS, 'too late', { ref: false })])
const closed = (stream: Readable) => new Promise<void>(resolve => stream.once('close', () => resolve()))

const silent = () => {}
const partly = (res: ServerResponse) => {
  res.writeHead(200, { 'content-length': 1_000 })
  res.write(Buffer.alloc(100))
}
const large = (res: ServerResponse) => {
  res.writeHead(200, { 'content-length': 50_000_000 })
  res.write(Buffer.alloc(50_000_000 - 1))
}

for (const [what, answer] of [['before the first bytes', silent], ['between two parts', partly], ['while nobody reads on', large]] as const) {
  test(`a stream from the file store closes its request when it is stopped ${what}`, async () => {
    const on = await serving(answer)
    const stream = on.open()
    stream.on('error', () => {})
    if (answer === silent) {
      stream.resume()
      await on.asked
    } else await new Promise(resolve => stream.once('data', resolve))
    if (answer === large) stream.pause()
    await sleep(50)
    const ended = [inTime(closed(stream)), inTime(on.left)]
    stream.destroy()
    assert.deepEqual(await Promise.all(ended), ['in time', 'in time'])
  })
}

test('a time limit ends a read and its request at the limit', async () => {
  for (const answer of [silent, partly]) {
    const on = await serving(answer)
    const read = assert.rejects(buffer(addAbortSignal(AbortSignal.timeout(200), on.open())), { name: 'AbortError' })
    assert.deepEqual(await Promise.all([inTime(read), inTime(on.left)]), ['in time', 'in time'])
  }
})

test('a download that a person breaks off closes its request', async () => {
  const on = await serving(partly)
  const reader = (Readable.toWeb(on.open()) as ReadableStream<Uint8Array>).getReader()
  assert.equal((await reader.read()).value?.length, 100)
  const waiting = reader.read().catch(() => null)
  void reader.cancel().catch(() => {})
  assert.deepEqual(await Promise.all([inTime(waiting), inTime(on.left)]), ['in time', 'in time'])
})

test('a stream that is stopped before anyone reads asks the store for nothing', async () => {
  let asked = 0
  const on = await serving(() => asked++)
  const stream = on.open()
  const ended = inTime(closed(stream))
  stream.destroy()
  assert.equal(await ended, 'in time')
  await sleep(50)
  assert.equal(asked, 0)
})

test('whole reads one after the other use one connection', async () => {
  const on = await serving(res => res.writeHead(200, { 'content-length': 4 }).end('four'))
  for (let n = 0; n < 5; n++) {
    assert.equal((await buffer(on.open())).toString(), 'four')
    await sleep(10)
  }
  assert.equal(on.sockets.size, 1)
})
