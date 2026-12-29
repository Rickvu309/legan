import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createClient, type ClientOptions, type Mutation } from './client.ts'
import type { Data } from './records.ts'

class Stream {
  onerror = null
  addEventListener() {}
  close() {}
}

async function page(t: TestContext, collection: string, initial: Data, saved: Data) {
  const record = { collection, id: 'one', rev: 1, data: { id: 'one', ...initial } }
  const sent: Mutation[] = []
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => ({ seq: 1, records: [record] }) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Mutation[] }
    sent.push(...mutations)
    const results = mutations.map(({ mutationId }) => ({ mutationId, status: 'applied', seq: 2, record: { ...record, rev: 2, data: { id: 'one', ...saved } } }))
    return { status: 200, ok: true, json: async () => ({ results }) }
  }
  let state: Data = {}
  let reads = 0
  const listeners = new Set<() => void>()
  const store = {
    getState: () => new Proxy(state, {
      get(target, key: string) {
        if (key === collection) reads++
        return target[key]
      },
    }),
    update(patch: Data) {
      state = { ...state, ...patch }
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const client = createClient({ store, fetch, EventSource: Stream })
  t.after(() => client.stop())
  assert.ok(await client.start())
  const row = () => (state[collection] as Data[])[0]!
  const edit = (fields: Data) => store.update({ [collection]: [{ ...row(), ...fields }] })
  async function patch(fields: Data, later?: Data) {
    edit(fields)
    assert.equal(sent.length, 1)
    if (later) edit(later)
    reads = 0
    await client.idle()
    assert.deepEqual(sent.map(m => [m.collection, m.id, m.op, m.data]), [[collection, 'one', 'patch', fields]])
    assert.equal(client.revOf(collection, 'one'), 2)
    return row()
  }
  return { patch, reads: () => reads, client }
}

for (const [answer, saved] of [
  ['all fields match', { lead: 'second', name: 'One' }],
  ['a cleared field is null', { lead: null, name: 'One' }],
  ['a cleared field is absent', { name: 'One' }],
] as const) {
  test(`the page skips rebuilding the team list when ${answer}`, async t => {
    const tab = await page(t, 'teams', { lead: 'first', name: 'One' }, saved)
    const lead = 'lead' in saved ? saved.lead : null
    assert.deepEqual(await tab.patch({ lead }), { id: 'one', lead, name: 'One' })
    assert.equal(tab.reads(), 0)
  })
}

test('the page takes over a field the server changed on its own in the answer', async t => {
  const tab = await page(t, 'teams', { lead: 'first', name: 'One' }, { lead: 'second', name: 'Other' })
  assert.deepEqual(await tab.patch({ lead: 'second' }), { id: 'one', lead: 'second', name: 'Other' })
})
