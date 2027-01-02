import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, type StreamEvent } from './client.ts'
import { followRun, type FollowReadOptions } from './follow.ts'
import { reconnectDelay } from './reconnect.ts'
import type { Data } from './records.ts'

async function openLive(t: TestContext, { beatMs }: { beatMs?: number } = {}) {
  const streams: Stream[] = []
  class Stream {
    onerror: ((event: Event) => void) | null = null
    handlers = new Map<string, (event: StreamEvent) => void>()
    constructor() { streams.push(this) }
    addEventListener(type: string, fn: (event: StreamEvent) => void) { this.handlers.set(type, fn) }
    ready() { this.handlers.get('ready')!({ data: JSON.stringify({ seq: 7, beatMs }) }) }
    ping() { this.handlers.get('ping')!({ data: '{}' }) }
    fail() { this.onerror!(new Event('error')) }
    close() { this.handlers.clear() }
  }
  let at = 1_000_000
  let down = false
  let tick = () => {}
  let act = () => {}
  const posts: { answered: boolean; ids: string[] }[] = []
  const state: Data = {}
  let changed = () => {}
  const client = createClient({
    store: { getState: () => state, update: patch => Object.assign(state, patch), subscribe: fn => { changed = fn; return () => {} } },
    cache: { read: async () => ({ seq: 7, records: [{ collection: 'documents', id: 'd', data: { id: 'd', title: 'Plan', body: [] }, rev: 2, deleted: false }], numbers: {} }), write() {} },
    fetch: async (url, init) => {
      if (url.includes('/sync/snapshot')) return { status: 304, ok: false, json: async () => ({}) }
      if (!url.endsWith('/sync/mutations')) throw new TypeError('offline')
      const { mutations } = JSON.parse(String(init!.body)) as { mutations: { mutationId: string }[] }
      posts.push({ answered: !down, ids: mutations.map(m => m.mutationId) })
      if (down) throw new TypeError('offline')
      return { status: 200, ok: true, json: async () => ({ results: mutations.map(m => ({ mutationId: m.mutationId, status: 'applied', rev: 3 })) }) }
    },
    EventSource: Stream,
    every: fn => { tick = fn; return () => {} },
    visible: () => () => {},
    online: () => () => {},
    acted: fn => { act = fn; return () => {} },
    random: () => 0.5,
    now: () => at,
    sleep: () => new Promise<void>(() => {}),
  })
  t.after(() => client.stop())
  await client.start()
  await setImmediate()
  streams[0]!.ready()
  await setImmediate()
  return {
    client, streams, posts,
    pass(ms: number) { at += ms; tick() },
    act: () => act(),
    server(up: boolean) { down = !up },
    rename(title: string) {
      state['documents'] = (state['documents'] as Data[]).map(document => ({ ...document, title }))
      changed()
    },
  }
}

test('a stream goes silent after two missed beats of the server, and no sooner', async t => {
  const page = await openLive(t, { beatMs: 5000 })
  page.pass(11_000)
  page.streams[0]!.ping()
  page.pass(11_000)
  assert.equal(page.client.status, 'live')
  assert.equal(page.streams.length, 1)
  page.pass(1_000)
  assert.equal(page.client.status, 'connecting')
})

test('a connection that went silent is followed by one with twice the patience, so a slow answer still arrives', async t => {
  const page = await openLive(t, { beatMs: 5000 })
  page.pass(12_000)
  await setImmediate()
  page.act()
  await setImmediate()
  assert.equal(page.streams.length, 2)
  page.pass(23_000)
  assert.equal(page.streams.length, 2)
  assert.equal(page.client.status, 'connecting')
  page.streams[1]!.ready()
  page.pass(12_000)
  assert.equal(page.client.status, 'connecting')
})

test('a server that names no beat is given the long patience', async t => {
  const page = await openLive(t)
  page.pass(44_000)
  assert.equal(page.client.status, 'live')
})

test('an edit made while the server was down goes out as soon as the stream is live again, once', async t => {
  const page = await openLive(t)
  page.server(false)
  page.rename('Offline')
  await setImmediate()
  page.streams[0]!.fail()
  page.act()
  await setImmediate()
  const tries = page.posts.length
  page.server(true)
  page.streams.at(-1)!.ready()
  await setImmediate()
  await setImmediate()
  assert.equal(page.posts.length, tries + 1)
  assert.deepEqual(page.posts.map(p => p.answered), [...Array<boolean>(tries).fill(false), true])
  assert.equal(new Set(page.posts.flatMap(p => p.ids)).size, 1)
  assert.equal(page.client.status, 'live')
})

test('a person who acts makes the page try at once, but not with every key', async t => {
  const page = await openLive(t)
  page.streams[0]!.fail()
  await setImmediate()
  page.act()
  await setImmediate()
  assert.equal(page.streams.length, 2)
  page.streams[1]!.fail()
  await setImmediate()
  page.act()
  await setImmediate()
  assert.equal(page.streams.length, 2)
  page.pass(1000)
  page.act()
  await setImmediate()
  assert.equal(page.streams.length, 3)
})

test('the wait between tries is short in a tab in view, longer after a long outage and longest in a hidden tab', () => {
  const waits = (attempt: number, hidden: boolean) => reconnectDelay(attempt, () => 0.5, hidden)
  assert.deepEqual([0, 1, 2, 3, 29].map(n => waits(n, false)), [500, 1000, 2000, 2000, 2000])
  assert.equal(waits(30, false), 10_000)
  assert.equal(waits(10, true), 30_000)
  assert.deepEqual([reconnectDelay(5, () => 0, false), reconnectDelay(5, () => 1, false)], [1500, 2500])
})

test('a follower that was waiting to try again reads on as soon as it is resumed, with each line once', async () => {
  let down = false
  const asked: number[] = []
  const lines: number[][] = []
  let stored = 2
  const follower = followRun({
    runId: 'run_1',
    sleep: () => new Promise<void>(() => {}),
    onEvents: events => lines.push(events.map(e => e.seq)),
    api: { runs: { events: async (_: string, after: number, { signal }: FollowReadOptions = {}) => {
      asked.push(after)
      if (down) throw new Error('offline')
      if (after >= stored) await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      return { events: Array.from({ length: stored }, (_, i) => ({ seq: i + 1 })).slice(after), lastSeq: stored, live: true }
    } } },
  })
  down = true
  follower.update({ events: 2 })
  await setImmediate()
  assert.deepEqual(asked, [0])
  follower.hold()
  down = false
  follower.resume()
  await setImmediate()
  await setImmediate()
  assert.deepEqual(asked, [0, 0, 2])
  assert.deepEqual(lines, [[1, 2]])
  follower.stop()
  await follower.idle()
})
