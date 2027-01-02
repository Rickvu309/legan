import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, keepChanges, standInSync } from '../../../lib/remote/testing/sync.ts'
import { SEND_AFTER_MS, createEdits, type Fields } from './edits.ts'
import type { DraftCollection } from './kinds.ts'

Object.defineProperty(globalThis, 'location', { value: { origin: 'http://page.test' }, configurable: true })

const COLLECTIONS: readonly DraftCollection[] = ['requirements', 'blueprints', 'workOrders', 'testCases', 'testRuns', 'feedback', 'feedbackThemes']
const words = (text: string) => [{ id: 'p1', type: 'p', text }]
const pause = async () => { for (let i = 0; i < 20; i++) await setImmediate() }

type State = Record<string, unknown>

async function person(sync: ReturnType<typeof standInSync>, collection: DraftCollection, { kept = {} as Record<string, string>, keeper = true } = {}) {
  const net = { online: true, cut: false, losesAnswers: false, streams: true }
  const serve = globalThis.fetch
  const waiting = new Set<() => void>()
  const open = new Set<Stream>()
  class Stream extends sync.EventSource {
    constructor(url: string) {
      super(url)
      open.add(this)
    }
    override emit(type: string, data: unknown, id?: string) { if (net.online && net.streams) super.emit(type, data, id) }
  }
  let state: State = Object.fromEntries(COLLECTIONS.map(name => [name, []]))
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (next: State) => { state = { ...state, ...next }; for (const fn of listeners) fn() },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const client = createClient({
    store, EventSource: Stream, every: () => () => {}, visible: () => () => {}, online: () => () => {},
    sleep: () => new Promise<void>(resolve => { waiting.add(resolve) }),
    fetch: async (url, init) => {
      if (!net.online || net.cut) throw new TypeError('no connection')
      const answer = await serve(url, init)
      if (net.losesAnswers) throw new TypeError('the answer was lost')
      return answer
    },
  })
  const questions: unknown[] = []
  const keepAll = () => client.keep(queue => keepChanges(queue, { storage: sync.storage, account: 'acct_1', tell: asks => { questions.push(...asks) }, watch: () => () => {}, later: () => () => {} }))
  await client.start()
  if (keeper) keepAll()
  await pause()
  const timers = new Set<() => void>()
  const edits = createEdits({
    server: (name, id) => client.copy(name, id)?.data ?? null,
    write: (name, id, fields) => store.update({ [name]: (state[name] as Fields[]).map(one => (one['id'] === id ? { ...one, ...fields, updatedAt: 'now' } : one)) }),
    settled: () => client.idle(),
    reachable: () => net.online && !['starting', 'offline', 'signed-out', 'stopped'].includes(client.status),
    keep: (key, text) => { if (text) kept[key] = text; else delete kept[key] },
    kept: () => kept,
    problem: () => null,
    later: (fn, ms) => {
      if (ms === SEND_AFTER_MS) timers.add(fn)
      return () => { timers.delete(fn) }
    },
  })
  return {
    edits, kept, net, client, questions, keepAll,
    type: (fields: Fields) => edits.edit(collection, 'r1', fields),
    send: async () => {
      for (const fn of Array.from(timers)) { timers.delete(fn); fn() }
      await pause()
    },
    drop: () => {
      net.online = false
      for (const stream of open) stream.onerror?.(new Event('error'))
      open.clear()
    },
    tryAgain: async () => {
      for (const go of Array.from(waiting)) { waiting.delete(go); go() }
      await pause()
    },
    view: () => edits.view(collection, 'r1'),
    shown: () => (state[collection] as Fields[])[0]!,
  }
}

function server(collection: DraftCollection) {
  const sync = standInSync({ records: [{ collection, id: 'r1', data: { id: 'r1', key: 'ONE-1', title: 'Stock', body: words('as first written') } }] })
  return { sync, record: () => sync.record(collection, 'r1')!.data!, ben: (fields: Fields) => sync.write(collection, 'r1', fields) }
}

for (const collection of COLLECTIONS) {
  test(`${collection}: words typed without a connection ask before they replace newer words, and both choices work`, async t => {
    const { sync, record, ben } = server(collection)
    t.after(sync.restore)
    for (const choice of ['keepMine', 'takeTheirs'] as const) {
      const ann = await person(sync, collection)
      const mine = words(`by Ann, then ${choice}`)
      const theirs = words(`by Ben, then ${choice}`)
      ann.drop()
      ann.type({ body: mine })
      await ann.send()
      assert.equal(ann.view().state, 'waiting')
      ben({ body: theirs })
      ann.net.online = true
      assert.equal(ann.client.status, 'connecting')
      ann.edits.flushAll()
      await pause()
      assert.deepEqual([record()['body'], ann.view().state, ann.view().clashes, ann.view().mine, Object.keys(ann.kept).length], [theirs, 'clash', ['body'], { body: mine }, 1])
      ann.edits[choice](collection, 'r1')
      await pause()
      const chosen = choice === 'keepMine' ? mine : theirs
      assert.deepEqual([record()['body'], ann.shown()['body'], ann.view().mine, ann.kept, ann.questions, ann.client.pendingCount()], [chosen, chosen, {}, {}, [], 0])
      ann.client.stop()
    }
  })
}

test('a save on its way when the connection drops asks too, and keeps the words typed after it', async t => {
  const { sync, record, ben } = server('workOrders')
  t.after(sync.restore)
  const ann = await person(sync, 'workOrders')
  ann.net.cut = true
  ann.type({ body: words('by Ann') })
  await ann.send()
  assert.equal(ann.view().state, 'saving')
  ann.drop()
  ann.type({ body: words('by Ann, and more') })
  ben({ body: words('by Ben') })
  Object.assign(ann.net, { online: true, cut: false })
  await ann.tryAgain()
  assert.deepEqual([record()['body'], ann.view().state, ann.view().mine], [words('by Ben'), 'clash', { body: words('by Ann, and more') }])
})

test('two people who save the same words at once: the second is asked, also when a third change comes while they choose', async t => {
  const { sync, record, ben } = server('testCases')
  t.after(sync.restore)
  const ann = await person(sync, 'testCases')
  ann.net.streams = false
  ann.type({ body: words('by Ann'), title: 'Stock by Ann' })
  ben({ body: words('by Ben') })
  await ann.send()
  assert.deepEqual([record()['body'], record()['title'], ann.view().state, ann.view().clashes], [words('by Ben'), 'Stock', 'clash', ['body']])
  ben({ body: words('by Ben again') })
  ann.edits.keepMine('testCases', 'r1')
  await pause()
  assert.deepEqual([record()['body'], ann.view().state, ann.view().mine['body']], [words('by Ben again'), 'clash', words('by Ann')])
  ann.edits.keepMine('testCases', 'r1')
  await pause()
  assert.deepEqual([record()['body'], record()['title'], ann.view().mine], [words('by Ann'), 'Stock by Ann', {}])
})

test('two people who change different parts of a record are not asked', async t => {
  const { sync, record, ben } = server('requirements')
  t.after(sync.restore)
  const ann = await person(sync, 'requirements')
  ann.net.streams = false
  ann.type({ body: words('by Ann') })
  ben({ title: 'Stock by Ben' })
  await ann.send()
  assert.deepEqual([record()['body'], record()['title'], ann.view().state], [words('by Ann'), 'Stock by Ben', 'saved'])
})

test('a place in the list is not asked about', async t => {
  const { sync, record, ben } = server('workOrders')
  t.after(sync.restore)
  const ann = await person(sync, 'workOrders')
  ann.net.streams = false
  ann.type({ order: 2 })
  ben({ order: 3 })
  await ann.send()
  assert.deepEqual([record()['order'], ann.view().state], [2, 'saved'])
})

test('a save whose answer was lost is not asked about', async t => {
  const { sync, record } = server('testRuns')
  t.after(sync.restore)
  const ann = await person(sync, 'testRuns')
  ann.net.losesAnswers = true
  ann.type({ title: 'By Ann' })
  await ann.send()
  ann.net.losesAnswers = false
  await ann.tryAgain()
  assert.deepEqual([record()['title'], ann.view().mine, ann.view().state], ['By Ann', {}, 'saved'])
})

test('a page that closes before its save arrives asks when it opens again', async t => {
  const { sync, record, ben } = server('blueprints')
  t.after(sync.restore)
  const ann = await person(sync, 'blueprints')
  ann.net.cut = true
  ann.type({ body: words('by Ann') })
  await ann.send()
  ann.client.stop()
  ben({ body: words('by Ben') })
  const again = await person(sync, 'blueprints', { kept: ann.kept })
  again.edits.resume()
  await pause()
  assert.deepEqual([record()['body'], again.view().state, again.view().mine], [words('by Ben'), 'clash', { body: words('by Ann') }])
})

test('a save refused before the kept changes of the page are read is asked about once', async t => {
  const { sync, record, ben } = server('requirements')
  t.after(sync.restore)
  const ann = await person(sync, 'requirements', { keeper: false })
  ann.net.streams = false
  ann.type({ body: words('by Ann') })
  ben({ body: words('by Ben') })
  await ann.send()
  ann.keepAll()
  await pause()
  assert.deepEqual([record()['body'], ann.view().state, ann.questions, ann.client.pendingCount()], [words('by Ben'), 'clash', [], 0])
})
