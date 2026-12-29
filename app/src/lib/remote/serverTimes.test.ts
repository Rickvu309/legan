import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createClient, type ClientOptions } from './client.ts'
import type { Data } from './records.ts'

const isClosed = (issue: Data) => issue['status'] === 'done' || issue['status'] === 'canceled'

type Answers = 'the answer is faster than the stream' | 'the stream is faster than the answer'

async function page(t: TestContext, order: Answers, more: Data[] = []) {
  let hour = 0
  let seq = 2
  const kept = new Map<string, { rev: number; data: Data }>([...['A', 'B'].map(id => ({ id, title: id, status: 'todo', labels: [] })), ...more].map(data => [data.id as string, { rev: 1, data }]))
  const sent: { collection: string; id: string; op: string; data: Data; mutationId: string }[] = []
  let hear: (change: Data) => void = () => {}
  class Stream {
    onerror = null
    addEventListener(name: string, take: (event: { data: string }) => void) {
      if (name === 'change') hear = change => take({ data: JSON.stringify(change) })
    }
    close() {}
  }
  const write = (id: string, data: Data, mutationId: string) => {
    const old = kept.get(id) ?? { rev: 0, data: {} }
    const { finishedAt: _finishedAt, ...next } = { ...old.data, ...data }
    const now = new Date(Date.UTC(2026, 0, 1, ++hour)).toISOString()
    const record = { rev: old.rev + 1, data: { ...next, changedAt: now, ...(isClosed(next) && { finishedAt: isClosed(old.data) ? old.data['finishedAt'] : now }) } as Data }
    kept.set(id, record)
    return { collection: 'issues', id, seq: ++seq, mutationId, deleted: false, ...record }
  }
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => structuredClone({ seq, records: [...kept].map(([id, record]) => ({ collection: 'issues', id, ...record })) }) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: typeof sent }
    sent.push(...mutations)
    const written = mutations.map(m => write(m.id, m.data, m.mutationId))
    if (order === 'the stream is faster than the answer') written.forEach(hear)
    else setTimeout(() => written.forEach(hear), 1)
    return { status: 200, ok: true, json: async () => structuredClone({ results: written.map(({ mutationId, seq: at, ...record }) => ({ mutationId, status: 'applied', seq: at, record })) }) }
  }
  let state: Data = {}
  const listeners = new Set<() => void>()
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
  const client = createClient({ store, fetch, EventSource: Stream as never })
  t.after(() => client.stop())
  assert.ok(await client.start())
  const issues = () => state['issues'] as Data[]
  return {
    sent, store, issues,
    shown: (id = 'A') => issues().find(issue => issue['id'] === id),
    saved: (id = 'A') => kept.get(id)!.data,
    edit: (fields: Data, id = 'A') => store.update({ issues: issues().map(issue => (issue['id'] === id ? { ...issue, ...fields } : issue)) }),
    other: (fields: Data, id: string) => hear(write(id, fields, `other:${seq}`)),
    async settled() {
      await client.idle()
      await new Promise(done => setTimeout(done, 5))
    },
  }
}

for (const order of ['the answer is faster than the stream', 'the stream is faster than the answer'] as const) {
  test(`after a person's own change the page shows the times the server keeps, when ${order}`, async t => {
    const tab = await page(t, order)
    const finished: unknown[] = []
    for (const status of ['done', 'todo', 'done']) {
      tab.edit({ status })
      await tab.settled()
      assert.deepEqual(tab.shown(), tab.saved())
      finished.push(tab.shown()!['finishedAt'])
    }
    assert.deepEqual(finished, ['2026-01-01T01:00:00.000Z', undefined, '2026-01-01T03:00:00.000Z'])
  })

  test(`changes made at once, and one by somebody else in between, leave every issue as the server keeps it, when ${order}`, async t => {
    const tab = await page(t, order)
    tab.edit({ status: 'done' })
    tab.edit({ priority: 'high' })
    tab.edit({ status: 'done' }, 'B')
    await tab.settled()
    tab.edit({ status: 'todo' })
    tab.other({ title: 'Named by somebody else' }, 'B')
    await tab.settled()
    tab.other({ priority: 'low' }, 'A')
    tab.edit({ status: 'canceled' }, 'B')
    await tab.settled()
    for (const id of ['A', 'B']) assert.deepEqual(tab.shown(id), tab.saved(id))
  })
}

test('an issue with more than 100 sub-issues is deleted before they are changed, and a new issue still goes out first', async t => {
  const tab = await page(t, 'the answer is faster than the stream', Array.from({ length: 120 }, (_, i) => ({ id: `S${i}`, title: `S${i}`, status: 'todo', labels: [], parent: 'A' })))
  tab.store.update({ issues: [{ id: 'N', title: 'New', status: 'todo', labels: [] }, ...tab.issues().filter(issue => issue['id'] !== 'A').map(issue => (issue['parent'] === 'A' ? { ...issue, parent: null } : issue))] })
  await tab.settled()
  const sent = tab.sent.filter(m => m.collection === 'issues')
  assert.deepEqual(sent.slice(0, 3).map(m => [m.op, m.id]), [['put', 'N'], ['delete', 'A'], ['patch', 'S0']])
  assert.equal(sent.length, 122)
})
