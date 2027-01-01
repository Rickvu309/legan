import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, type Mutation, type StreamChange, type StreamEvent, type SyncResponse } from './client.ts'
import { createSaver, type SaveEvent, type SaveInput } from './documents.ts'
import type { Data } from './records.ts'

const body = (text: string) => [{ type: 'p', text }]
const response = (data: unknown): SyncResponse => ({ status: 200, ok: true, json: async () => data })

function server() {
  const log: StreamChange[] = []
  let row = { collection: 'documents', id: 'd', rev: 1, data: { id: 'd', body: body('Start'), title: 'Plan', touched: 1 } as Data }
  function write(mutationId: string, fields: Data, baseRev?: number) {
    if (baseRev !== undefined && baseRev !== row.rev) return { status: 'conflict', record: row, mutationId }
    row = { ...row, rev: row.rev + 1, data: { ...row.data, ...fields } }
    log.push({ ...row, mutationId, seq: row.rev })
    return { status: 'applied', record: row, mutationId, seq: row.rev }
  }
  return { log, write, current: () => row }
}

async function open(t: TestContext, db: ReturnType<typeof server>) {
  const listeners = new Set<() => void>()
  let state: Data = { documents: [] }
  const store = {
    getState: () => state,
    update(patch: Data) {
      state = { ...state, ...patch }
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const handlers = new Map<string, (event: StreamEvent) => void>()
  const emit = (name: string, data: unknown) => handlers.get(name)!({ data: JSON.stringify(data) })
  let cursor = 0
  let snapshots = 0
  class Stream {
    onerror = null
    addEventListener(name: string, handler: (event: StreamEvent) => void) {
      handlers.set(name, handler)
    }
    close() {
      handlers.clear()
    }
  }
  const requests: { mutation: Mutation; answer: (result: ReturnType<typeof db.write>) => void }[] = []
  const client = createClient({
    store,
    EventSource: Stream,
    now: () => 1,
    every: () => () => {},
    later: () => () => {},
    async fetch(url, init) {
      if (url.endsWith('/sync/snapshot')) {
        snapshots++
        cursor = db.current().rev
        return response({ records: [db.current()], seq: cursor })
      }
      const { mutations } = JSON.parse(String(init.body)) as { mutations: Mutation[] }
      const results = await Promise.all(mutations.map(mutation => new Promise<ReturnType<typeof db.write>>(answer => requests.push({ mutation, answer }))))
      return response({ results })
    },
  })
  const events: SaveEvent[] = []
  const saves: SaveInput[] = []
  const saver = createSaver({
    client,
    now: () => 1,
    setTimer: () => 0,
    clearTimer: () => {},
    emit: event => events.push(event),
    api: { documents: { async save(_id, input) {
      saves.push(input)
      const result = db.write(input.requestId, { body: input.body }, input.baseRev)
      return { status: result.status === 'applied' ? 'saved' : 'conflict', rev: result.record.rev }
    } } },
  })
  t.after(() => {
    saver.stop()
    client.stop()
  })
  await client.start()
  emit('ready', { seq: cursor })
  const row = () => (state['documents'] as Data[])[0]!
  const edit = (fields: Data) => store.update({ documents: [{ ...row(), ...fields }] })
  async function live() {
    for (const change of db.log) {
      if (change.seq <= cursor) continue
      emit('change', change)
      cursor = change.seq
    }
    await setImmediate()
  }
  return {
    row, edit, live, saves, events,
    type() {
      client.pin('documents', 'd', { body: row()['body'] })
    },
    flush(text: string, touch?: number) {
      const fields = { body: body(text) }
      client.arm('documents', 'd', fields)
      try {
        edit(touch ? { ...fields, touched: touch } : fields)
      } finally {
        client.unpin('documents', 'd')
      }
    },
    async save() {
      const result = saver.save('d')
      await setImmediate()
      await live()
      return (await result)?.status
    },
    async snapshot() {
      emit('resync', {})
      await setImmediate()
      assert.equal(snapshots, 2)
      emit('ready', { seq: cursor })
    },
    pending(expected: Data = { touched: 2 }) {
      assert.equal(requests.length, 1)
      const { mutation, answer } = requests.shift()!
      assert.equal(mutation.op, 'patch')
      assert.equal(mutation.collection, 'documents')
      assert.equal(mutation.id, 'd')
      assert.ok(mutation.data)
      assert.deepEqual(mutation.data, expected)
      return () => {
        const result = db.write(mutation.mutationId, mutation.data, mutation.baseRev)
        assert.equal(result.status, 'applied')
        return async () => {
          answer(result)
          await client.idle()
          await setImmediate()
        }
      }
    },
  }
}

test('a row shows the other title as soon as the answer includes it', async t => {
  const db = server()
  const tab = await open(t, db)
  tab.edit({ touched: 2 })
  const apply = tab.pending()
  db.write('rename', { title: 'New plan' })
  const answer = apply()
  await answer()
  assert.deepEqual(tab.row(), db.current().data)
  await tab.live()
  assert.deepEqual(tab.row(), db.current().data)
})

test('a newer live value shows once the older save is answered', async t => {
  const db = server()
  const tab = await open(t, db)
  tab.edit({ touched: 2 })
  const answer = tab.pending()()
  db.write('later', { touched: 3 })
  await tab.live()
  assert.equal(tab.row()['touched'], 2)
  await answer()
  assert.equal(tab.row()['touched'], 3)
})

for (const order of ['before the follow-up answer', 'between the answer and the stream', 'after the stream', 'after a snapshot']) {
  for (const otherBody of [false, true]) {
    const outcome = otherBody ? 'reports a conflict with the other tab’s text' : 'saves alongside the other tab’s title'
    test(`typing that reaches the store ${order} ${outcome}`, async t => {
      const db = server()
      const mine = await open(t, db)
      const other = await open(t, db)
      mine.type()
      mine.flush('First', 2)
      assert.equal(await mine.save(), 'saved')
      const apply = mine.pending()
      mine.type()
      await other.live()
      assert.deepEqual(other.row()['body'], body('First'))
      if (otherBody) {
        other.type()
        other.flush('Theirs')
        assert.equal(await other.save(), 'saved')
      } else {
        const rename = { title: 'New plan' }
        other.edit(rename)
        const renamed = other.pending(rename)()
        await renamed()
      }
      if (order === 'before the follow-up answer') mine.flush('Continued')
      const answer = apply()
      await answer()
      assert.equal(db.current().rev, 4)
      if (order === 'after a snapshot') await mine.snapshot()
      if (order === 'after the stream') await mine.live()
      if (order !== 'before the follow-up answer') mine.flush('Continued')
      if (order === 'before the follow-up answer' || order === 'between the answer and the stream') await mine.live()
      assert.deepEqual(mine.row()['body'], body('Continued'))
      const status = await mine.save()
      assert.deepEqual(mine.saves.map(input => [input.baseRev, input.body]), [[1, body('First')], [otherBody ? 2 : 4, body('Continued')]])
      assert.equal(status, otherBody ? 'conflict' : 'saved')
      assert.deepEqual(mine.events.map(event => event.status), ['saved', status])
      assert.deepEqual(db.current().data['body'], body(otherBody ? 'Theirs' : 'Continued'))
      assert.equal(db.current().data['title'], otherBody ? 'Plan' : 'New plan')
    })
  }
}
