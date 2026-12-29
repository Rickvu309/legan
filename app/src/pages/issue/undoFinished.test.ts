import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test, type TestContext } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { createClient, type ClientOptions } from '../../lib/remote/testing/sync.ts'

let undo = () => {}
Object.assign(globalThis, { undoOffered: (press: () => void) => { undo = press } })
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: 'export const STATUSES = [], PRIORITIES = [], LABEL_COLORS = [], toast = (_, { onAction }) => globalThis.undoOffered(onAction)' }
    if (url.endsWith('/lib/mode.ts')) return { format: 'module', shortCircuit: true, source: 'export const remoteMode = () => true, shownHost = () => ""' }
    return next(url, context)
  },
})
const { setStatus } = await import('./lib.ts')
const { getState, subscribe, update } = await import('../../lib/store.ts')
const { seed } = await import('../../data/seed.ts')
hooks.deregister()

type Sent = { mutationId: string; collection: string; id: string; op: string; data: Record<string, unknown> }
type Kept = { rev: number; data: Record<string, unknown> }

const MONDAY = { A: '2026-12-07T09:00:00.000Z', B: '2026-12-07T10:00:00.000Z' }
const ORDERS = ['the answer is faster than the stream', 'the stream is faster than the answer'] as const
const isClosed = (data: Record<string, unknown>) => data['status'] === 'done' || data['status'] === 'canceled'

async function page(t: TestContext, order: typeof ORDERS[number]) {
  const issue = (id: 'A' | 'B') => ({ id, team: 'fin', title: id, status: 'done', priority: 'none', assignee: null, creator: null, labels: [], finishedAt: MONDAY[id] } satisfies Issue)
  const kept = new Map<string, Kept>([['A', { rev: 1, data: issue('A') }], ['B', { rev: 1, data: issue('B') }]])
  const last = new Map<string, unknown>(Object.entries(MONDAY))
  const sent: Record<string, unknown>[] = []
  let redraws = 0
  const untouched = { collection: 'issues', id: 'C', rev: 1, data: { status: 'todo', labels: [], get title() { redraws++; return 'C' } } }
  let seq = 2
  let hour = 0
  let hear: (change: object) => void = () => {}
  class Stream {
    onerror = null
    addEventListener(name: string, take: (event: { data: string }) => void) {
      if (name === 'change') hear = change => take({ data: JSON.stringify(change) })
    }
    close() {}
  }
  const write = (m: Sent) => {
    if (m.collection !== 'issues') {
      const rev = (kept.get(`${m.collection}/${m.id}`)?.rev ?? 0) + 1
      kept.set(`${m.collection}/${m.id}`, { rev, data: m.data })
      return { collection: m.collection, id: m.id, rev, data: m.data, deleted: false }
    }
    sent.push({ id: m.id, ...m.data })
    const old = kept.get(m.id)!
    const { finishedAt: asked, ...data } = { ...old.data, ...m.data }
    const time = !isClosed(data) ? undefined : isClosed(old.data) ? old.data['finishedAt'] : asked === last.get(m.id) ? asked : `2026-12-11T0${++hour}:00:00.000Z`
    if (time) last.set(m.id, time)
    const record = { rev: old.rev + 1, data: { ...data, ...(time !== undefined && { finishedAt: time }) } }
    kept.set(m.id, record)
    return { collection: 'issues', id: m.id, deleted: false, ...record }
  }
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => ({ seq, records: [...structuredClone([...kept].map(([id, record]) => ({ collection: 'issues', id, ...record }))), untouched] }) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Sent[] }
    const results = mutations.map(m => ({ mutationId: m.mutationId, status: 'applied', seq: ++seq, record: write(m) }))
    const tell = () => results.forEach(({ record, ...change }) => hear({ ...change, ...record }))
    if (order === 'the stream is faster than the answer') tell()
    else setTimeout(tell, 1)
    return { status: 200, ok: true, json: async () => structuredClone({ results }) }
  }
  update({ ...seed(), issues: [], activity: {} })
  const client = createClient({ store: { getState, update, subscribe } as unknown as ClientOptions['store'], fetch, EventSource: Stream as never })
  t.after(() => client.stop())
  assert.ok(await client.start())
  const times = (id: string) => [getState().issues.find(i => i.id === id)!.finishedAt ?? undefined, kept.get(id)!.data['finishedAt']]
  return {
    sent, times,
    redraws: () => redraws,
    async settled() {
      await client.idle()
      await new Promise(done => setTimeout(done, 5))
    },
  }
}

for (const order of ORDERS) {
  test(`changing the status of an issue, with the entry it leaves in the activity, does not redraw the whole list, when ${order}`, async t => {
    const tab = await page(t, order)
    const before = tab.redraws()
    for (const status of ['todo', 'done', 'canceled', 'todo']) {
      setStatus(['A'], status)
      await tab.settled()
      const [shown, saved] = tab.times('A')
      assert.equal(shown, saved)
    }
    assert.equal(getState().activity['A']!.length, 4)
    assert.ok(before > 0)
    assert.equal(tab.redraws(), before)
  })

  for (const when of ['before', 'after'] as const) {
    test(`Undo of two reopened issues ${when} the server answered gives each the time it was finished, when ${order}`, async t => {
      const tab = await page(t, order)
      setStatus(['A', 'B'], 'todo')
      if (when === 'after') await tab.settled()
      undo()
      await tab.settled()
      for (const id of ['A', 'B'] as const) {
        assert.deepEqual(tab.times(id), [MONDAY[id], MONDAY[id]])
        assert.deepEqual(tab.sent.filter(m => m['id'] === id), [{ id, status: 'todo', finishedAt: null }, { id, status: 'done', finishedAt: MONDAY[id] }])
      }
    })
  }

  test(`two issues finished and reopened at once are open and have no time, and their next finish gets its own, when ${order}`, async t => {
    const tab = await page(t, order)
    setStatus(['A', 'B'], 'todo')
    setStatus(['A', 'B'], 'done')
    setStatus(['A', 'B'], 'todo')
    await tab.settled()
    for (const id of ['A', 'B']) assert.deepEqual(tab.times(id), [undefined, undefined])
    setStatus(['A', 'B'], 'done')
    await tab.settled()
    for (const id of ['A', 'B'] as const) {
      const [shown, saved] = tab.times(id)
      assert.equal(shown, saved)
      assert.match(String(saved), /^2026-12-11/)
    }
  })
}
