import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createClient, type ClientOptions } from '../remote/testing/client.ts'
import { savedBy } from './saved.ts'

type Data = Record<string, unknown>
type Sent = { mutationId: string; op: string; collection: string; id: string; data: Data }
const MESSAGE = 'Only a workspace owner or admin can change or delete labels.'
const turn = (n = 1): Promise<void> => new Promise(resolve => { setTimeout(resolve, 2 * n) })

async function openPage(t: TestContext) {
  const net = { online: true, refuses: [] as string[], whole: false }
  let state: Record<string, unknown> = { labels: [], labelMeta: {} }
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (next: Data) => { state = { ...state, ...next }; listeners.forEach(fn => fn()) },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  let rev = 1
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => ({ seq: 1, records: [] }) }
    if (!net.online) return { status: 503, ok: false, json: async () => ({}) }
    if (net.whole) return { status: 400, ok: false, json: async () => ({}) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Sent[] }
    const results = mutations.map(m => net.refuses.includes(m.collection)
      ? { mutationId: m.mutationId, status: 'refused' as const, reason: 'forbidden', message: MESSAGE }
      : { mutationId: m.mutationId, status: 'applied' as const, seq: ++rev, record: { collection: m.collection, id: m.id, data: m.data ?? null, rev, deleted: m.op === 'delete' } })
    return { status: 200, ok: true, json: async () => structuredClone({ results }) }
  }
  class Stream {
    onerror = null
    addEventListener(type: string, fn: (event: { data: string }) => void) { if (type === 'ready') setTimeout(() => fn({ data: '{}' }), 0) }
    close() {}
  }
  const client = createClient({ store, fetch, EventSource: Stream as unknown as ClientOptions['EventSource'], sleep: () => turn() })
  await client.start()
  t.after(() => client.stop())
  const said: string[] = []
  const add = (id: string) => () => {
    store.update({ labels: [...state['labels'] as Data[], { id, name: id }] })
    store.update({ labelMeta: { ...state['labelMeta'] as Data, [id]: { description: 'About ' + id } } })
  }
  const run = (id: string) => void savedBy(client, add(id)).then(taken => said.push(`${id} ${taken}`))
  return { net, client, said, run, store }
}

test('a change counts as saved after the server took all of it', async t => {
  const page = await openPage(t)
  page.run('tax')
  assert.deepEqual(page.said, [])
  await turn(5)
  assert.deepEqual(page.said, ['tax true'])
})

test('a change with one refused part does not count as saved', async t => {
  const page = await openPage(t)
  for (const [kind, id] of [['labels', 'a'], ['labelMeta', 'b']] as const) {
    page.net.refuses = [kind]
    page.run(id)
    await turn(5)
  }
  page.net.refuses = []
  page.net.whole = true
  page.run('c')
  await turn(10)
  assert.deepEqual(page.said, ['a false', 'b false', 'c false'])
})

test('nothing is said while the server can’t be reached', async t => {
  const page = await openPage(t)
  page.net.online = false
  page.run('tax')
  await turn(5)
  assert.deepEqual(page.said, [])
  page.net.online = true
  await turn(20)
  assert.deepEqual(page.said, ['tax true'])
})

test('a change that changes nothing, and one without a server, count as saved', async t => {
  const page = await openPage(t)
  assert.equal(await savedBy(page.client, () => {}), true)
  let ran = 0
  assert.equal(await savedBy(null, () => { ran++ }), true)
  assert.equal(ran, 1)
})

test('two changes at once get their own answer', async t => {
  const page = await openPage(t)
  page.net.refuses = ['labels']
  page.run('tax')
  void savedBy(page.client, () => page.store.update({ labelMeta: { old: { description: 'Old' } } })).then(taken => page.said.push(`old ${taken}`))
  await turn(10)
  assert.deepEqual(page.said.toSorted(), ['old true', 'tax false'])
})

test('a refusal hands on the server’s sentence, and says when Legan sent the change by itself', async t => {
  const page = await openPage(t)
  const heard: unknown[] = []
  page.client.onRefused((m, reason, info) => { heard.push([m.collection, reason, info.message, info.quiet ?? false, info.told ?? false]) })
  page.net.refuses = ['labels']
  page.run('tax')
  await turn(5)
  assert.deepEqual(heard, [['labels', 'forbidden', MESSAGE, false, false]])
})
