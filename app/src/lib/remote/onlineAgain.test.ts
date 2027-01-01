import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, type StreamEvent } from './client.ts'
import { createSaver, LEFT_PREFIX, type SaveInput } from './documents.ts'
import type { Data } from './records.ts'

async function openOffline(t: TestContext, signedOut = false) {
  const streams: Stream[] = []
  class Stream {
    onerror: ((event: Event) => void) | null = null
    handlers = new Map<string, (event: StreamEvent) => void>()
    constructor(url: string) {
      this.url = url
      streams.push(this)
    }
    url: string
    addEventListener(type: string, fn: (event: StreamEvent) => void) { this.handlers.set(type, fn) }
    ready() { this.handlers.get('ready')!({ data: '{}' }) }
    fail() { this.onerror!(new Event('error')) }
    close() { this.handlers.clear() }
  }
  const record = { collection: 'documents', id: 'd', data: { id: 'd', title: 'Plan', body: ['updated'] }, rev: 2, deleted: false }
  const waits: number[] = []
  const timers: (() => void)[] = []
  const listeners = new Set<() => void>()
  const looks = new Set<() => void>()
  const state: Data = { documents: [] }
  let at = 1_000_000
  let asked: Promise<void> | null = null
  const client = createClient({
    store: { getState: () => state, update: patch => Object.assign(state, patch), subscribe: () => () => {} },
    cache: { read: async () => ({ seq: 7, records: [record], numbers: {} }), write() {} },
    fetch: async url => {
      if (asked && url.endsWith('/auth/session')) await asked
      if (signedOut && url.endsWith('/auth/session')) return { status: 401, ok: false, json: async () => ({}) }
      throw new TypeError('offline')
    },
    EventSource: Stream,
    every: () => () => {},
    visible(fn) {
      looks.add(fn)
      return () => { looks.delete(fn) }
    },
    random: () => 0.5,
    now: () => at,
    sleep(ms) {
      waits.push(ms)
      return new Promise<void>(resolve => { timers.push(resolve) })
    },
    online(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  })
  t.after(() => client.stop())
  await client.start()
  const draft = { requestId: 'kept', baseRev: 1, base: [{ body: ['original'] }], content: { body: ['my edit'] } }
  const entries = new Map([[LEFT_PREFIX + 'account', JSON.stringify({ d: draft })]])
  const sent: SaveInput[] = []
  const saver = createSaver({
    client, account: 'account',
    storage: {
      get length() { return entries.size },
      key: i => [...entries.keys()][i] ?? null,
      getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => { entries.set(key, value) },
      removeItem: key => { entries.delete(key) },
    },
    api: { documents: { save: async (_, input) => {
      sent.push(input)
      return { status: 'conflict', rev: 2, version: { n: 1 } }
    } } },
    setTimer: () => 0,
    clearTimer: () => {},
  })
  t.after(() => saver.stop())
  const restored = saver.restore()
  await setImmediate()
  assert.deepEqual(waits, [500])
  assert.equal(streams.length, 0)
  assert.equal(client.pendingCount(), 0)
  assert.deepEqual(sent, [])
  const online = () => { for (const fn of listeners) fn() }
  const show = () => { for (const fn of looks) fn() }
  const pass = (ms: number) => { at += ms }
  const holdSession = () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    asked = promise
    return resolve
  }
  const expire = () => { for (const resolve of timers.splice(0)) resolve() }
  const finish = async () => {
    assert.deepEqual(sent, [])
    assert.equal(streams.at(-1)?.url, '/api/sync/stream?after=7&closed=')
    streams.at(-1)!.ready()
    await setImmediate()
    assert.deepEqual(sent, [{ requestId: 'kept', baseRev: 1, body: ['my edit'] }])
    assert.deepEqual(await restored, ['d'])
    assert.equal(entries.size, 0)
    assert.equal(listeners.size, 0)
  }
  return { client, streams, waits, listeners, online, show, pass, holdSession, expire, finish, sent }
}

test('a page opened offline sends its kept text once as soon as the stream catches up', async t => {
  const page = await openOffline(t)
  page.online()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  await page.finish()
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  assert.equal(page.sent.length, 1)
})

test('repeated online reports open one stream and send the kept text once', async t => {
  const page = await openOffline(t)
  page.online()
  page.online()
  await setImmediate()
  page.online()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  await page.finish()
})

test('five online reports while the server is down open at most five streams and the wait keeps growing', async t => {
  const page = await openOffline(t)
  for (let i = 0; i < 5; i++) {
    page.online()
    await setImmediate()
    assert.equal(page.streams.length, i + 1)
    page.streams[i]!.fail()
    await setImmediate()
    assert.equal(page.streams.length, i + 1)
    assert.equal(page.listeners.size, 1)
    assert.deepEqual(page.sent, [])
  }
  assert.deepEqual(page.waits, [500, 1000, 2000, 4000, 8000, 16000])
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 6)
  await page.finish()
})

test('online reconnects live updates from the last cursor without repeating the save', async t => {
  const page = await openOffline(t)
  page.expire()
  await setImmediate()
  await page.finish()
  page.streams[0]!.fail()
  page.online()
  await setImmediate()
  assert.equal(page.streams.length, 2)
  assert.equal(page.streams[1]!.url, '/api/sync/stream?after=7&closed=')
  page.streams[1]!.ready()
  await setImmediate()
  assert.equal(page.client.status, 'live')
  assert.equal(page.sent.length, 1)
})

test('stopping a cached page removes the online listener and prevents a reconnect', async t => {
  const page = await openOffline(t)
  assert.equal(page.listeners.size, 1)
  page.client.stop()
  assert.equal(page.listeners.size, 0)
  page.online()
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 0)
  assert.deepEqual(page.sent, [])
})

test('stopping just after an online report prevents the stream from opening', async t => {
  const page = await openOffline(t)
  page.online()
  page.client.stop()
  await setImmediate()
  assert.equal(page.streams.length, 0)
  assert.equal(page.listeners.size, 0)
  assert.deepEqual(page.sent, [])
})

test('online leaves a signed out page disconnected', async t => {
  const page = await openOffline(t, true)
  for (let i = 0; i < 3; i++) {
    page.expire()
    await setImmediate()
    page.streams[i]!.fail()
    await setImmediate()
  }
  assert.equal(page.client.status, 'signed-out')
  page.online()
  page.expire()
  await setImmediate()
  assert.equal(page.client.status, 'signed-out')
  assert.equal(page.streams.length, 3)
  assert.equal(page.listeners.size, 0)
  assert.deepEqual(page.sent, [])
})

test('a tab shown again asks for what it missed at once, also after tries that failed', async t => {
  const page = await openOffline(t)
  for (let i = 0; i < 5; i++) {
    page.show()
    await setImmediate()
    assert.equal(page.streams.length, i + 1)
    assert.equal(page.streams[i]!.url, '/api/sync/stream?after=7&closed=')
    page.streams[i]!.fail()
    await setImmediate()
    assert.equal(page.streams.length, i + 1)
    assert.equal(page.listeners.size, 1)
  }
  assert.deepEqual(page.waits, [500, 1000, 2000, 4000, 8000, 16000])
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 6)
  await page.finish()
})

test('a tab shown again after its connection went quiet opens a new one at once', async t => {
  const page = await openOffline(t)
  page.show()
  await setImmediate()
  await page.finish()
  page.pass(44_000)
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  page.pass(1_000)
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 2)
  assert.equal(page.streams[1]!.url, '/api/sync/stream?after=7&closed=')
  page.streams[1]!.ready()
  assert.equal(page.client.status, 'live')
})

test('a tab shown again while it is connected, or while it is connecting, opens nothing more', async t => {
  const page = await openOffline(t)
  page.show()
  page.show()
  page.online()
  await setImmediate()
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  await page.finish()
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  assert.equal(page.client.status, 'live')
})

test('a tab that was shown while it was connected still waits when the connection ends later', async t => {
  const page = await openOffline(t)
  page.show()
  await setImmediate()
  await page.finish()
  page.show()
  page.streams[0]!.fail()
  await setImmediate()
  assert.equal(page.streams.length, 1)
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 2)
})

test('a tab shown just before its page is closed opens nothing', async t => {
  const page = await openOffline(t)
  page.show()
  page.client.stop()
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 0)
  assert.equal(page.listeners.size, 0)
})

test('a tab shown while the page asks whether it is still logged in makes one try as soon as the answer is there', async t => {
  const page = await openOffline(t)
  const answer = page.holdSession()
  for (let i = 0; i < 3; i++) {
    page.show()
    await setImmediate()
    page.streams[i]!.fail()
    await setImmediate()
  }
  assert.deepEqual(page.waits, [500, 1000, 2000], 'the fourth wait has not begun')
  page.show()
  page.show()
  await setImmediate()
  assert.equal(page.streams.length, 3)
  answer()
  await setImmediate()
  assert.deepEqual(page.waits, [500, 1000, 2000, 4000])
  assert.equal(page.streams.length, 4)
  page.streams[3]!.fail()
  await setImmediate()
  assert.deepEqual(page.waits, [500, 1000, 2000, 4000, 8000])
  assert.equal(page.streams.length, 4, 'the next wait is not cut short')
  page.expire()
  await setImmediate()
  assert.equal(page.streams.length, 5)
  await page.finish()
})
