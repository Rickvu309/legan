import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { createClient, type ClientOptions } from '../../lib/remote/testing/client.ts'
import { detachIssue } from './lifecycle.ts'

type Data = Record<string, unknown>
type Row = { data: Data | null; rev: number }
type Sent = { mutationId: string; op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Data }
type Change = { seq: number; collection: string; id: string; op: Sent['op']; data: Data | null; rev: number; deleted: boolean; mutationId: string; origin: string }

function place(issues: readonly Data[]) {
  const rows = new Map<string, Row>(issues.map(data => [`issues/${String(data['id'])}`, { data, rev: 1 }]))
  const log: Change[] = []
  const streams = new Set<(change: Change) => void>()
  let late: Change[] | null = null
  const write = ({ mutationId, op, collection, id, data }: Sent) => {
    const k = `${collection}/${id}`
    const was = rows.get(k)
    const next: Row = { data: op === 'delete' ? null : op === 'patch' ? { ...was?.data, ...data } : data ?? null, rev: (was?.rev ?? 0) + 1 }
    rows.set(k, next)
    const change = { seq: log.length + 1, collection, id, op, ...next, deleted: op === 'delete', mutationId, origin: 'browser' }
    log.push(change)
    if (late) late.push(change)
    else for (const tell of streams) queueMicrotask(() => tell(change))
    return { mutationId, status: 'applied', seq: change.seq, record: { collection, id, ...next, deleted: change.deleted } }
  }
  const answer = (body: unknown) => ({ status: 200, ok: true, json: async () => body })
  const fetch = (async (url: string, init: { body?: string } = {}) => {
    if (url.endsWith('/sync/snapshot')) return answer({ seq: log.length, records: [...rows].flatMap(([k, { data, rev }]) => data ? [{ collection: k.split('/')[0], id: k.split('/')[1], data, rev, deleted: false }] : []), numbers: {} })
    if (url.endsWith('/sync/mutations')) return answer({ results: (JSON.parse(init.body!) as { mutations: Sent[] }).mutations.map(write) })
    return answer({ account: { id: 'acct_1', email: 'a@b.co' } })
  }) as unknown as ClientOptions['fetch']
  class Stream {
    onerror = null
    handlers: Record<string, (event: { data: string; lastEventId?: string }) => void> = {}
    tell = (change: Change) => this.handlers['change']?.({ data: JSON.stringify(change), lastEventId: String(change.seq) })
    constructor() {
      streams.add(this.tell)
      queueMicrotask(() => this.handlers['ready']?.({ data: JSON.stringify({ seq: log.length }) }))
    }
    addEventListener(type: string, fn: (event: { data: string }) => void) { this.handlers[type] = fn }
    close() { streams.delete(this.tell) }
  }
  return {
    fetch, EventSource: Stream as unknown as ClientOptions['EventSource'],
    write: (id: string, data: Data) => write({ mutationId: `other-${log.length}`, op: 'patch', collection: 'issues', id, data }),
    hold: () => { late = [] },
    letGo: () => { for (const change of late ?? []) for (const tell of streams) tell(change); late = null },
    issue: (id: string) => log.filter(change => change.collection === 'issues' && change.id === id),
  }
}

async function page(server: ReturnType<typeof place>) {
  const starts = () => ({
    workspace: { isShared: true, role: 'Member' }, issues: [], favorites: [], activity: {}, inbox: [], runs: [], agentSessions: [], reviews: [], reviewsPending: 0,
  })
  let state = { ...starts(), session: { me: 'acct_1', workspace: 'a', signedIn: true }, retiredIssues: [], inboxUnread: 0 } as unknown as AppState
  const heard = new Set<() => void>()
  const update = (change: Partial<AppState> | ((s: AppState) => Partial<AppState>)) => {
    state = { ...state, ...(typeof change === 'function' ? change(state) : change) }
    for (const tell of heard) tell()
  }
  const store = { getState: () => state, update, subscribe: (tell: () => void) => { heard.add(tell); return () => heard.delete(tell) } }
  const client = createClient({ store: store as unknown as ClientOptions['store'], fetch: server.fetch, EventSource: server.EventSource, defaults: starts, sleep: async () => {}, random: () => 0.5 })
  await client.start()
  const settled = async () => { for (let i = 0; i < 5; i++) { await client.idle(); await setImmediate() } }
  await settled()
  const remove = (...ids: string[]) => {
    const gone = ids.map(id => {
      const { changes, restore } = detachIssue(state, state.issues.find(one => one.id === id)!)
      update(changes)
      return restore
    })
    return () => { for (const restore of gone.toReversed()) update(restore(state)!) }
  }
  return { settled, remove, update, issues: () => state.issues }
}

const stored = (id: string, more: Data = {}): Data => ({
  id, title: `Issue ${id}`, status: 'todo', priority: 'none', team: 'mkt', creator: 'mv', assignee: null, labels: ['b', 'a'], parent: null,
  createdAt: '2027-01-02T03:04:05.000Z', updatedAt: '2027-01-03T03:04:05.000Z', dueDate: '2027-02-01', due: 'Feb 1', laterField: { deep: [1, null, ''] }, emptyWords: '', ...more,
})

function comesBack(server: ReturnType<typeof place>, id: string, first: Data) {
  const lines = server.issue(id)
  const gone = lines.findIndex(line => line.deleted)
  const last = lines.slice(0, gone).at(-1)?.data ?? first
  const next = lines.slice(gone + 1).find(line => line.data)
  assert.deepEqual([lines[gone]?.op, next?.op], ['delete', 'put'])
  assert.deepEqual(next!.data, last)
  return next!.data!
}

test('Undo sends a deleted issue back exactly as it was stored, with every field this page doesn’t know', async () => {
  const before = stored('A-1')
  const server = place([before, stored('A-2', { parent: 'A-1' })])
  const { remove, settled, issues } = await page(server)
  const undo = remove('A-1')
  await settled()
  undo()
  await settled()
  comesBack(server, 'A-1', before)
  assert.deepEqual(issues().map(one => [one.id, one.parent ?? null]).toSorted(), [['A-1', null], ['A-2', 'A-1']])
})

test('Undo leaves out what this page never got of an issue from a mail', async () => {
  const { due: _due, dueDate: _date, ...before } = stored('A-1', { outside: true })
  const server = place([before])
  const { remove, settled } = await page(server)
  const undo = remove('A-1')
  await settled()
  undo()
  await settled()
  const sent = comesBack(server, 'A-1', before)
  assert.deepEqual(['source', 'files', 'due', 'dueDate'].filter(field => field in sent), [])
})

test('Undo of an issue and its sub-issue sends each one first as it was stored', async () => {
  for (const order of [['A-1', 'A-2'], ['A-2', 'A-1']]) {
    for (const waits of [true, false]) {
      const [parent, child] = [stored('A-1'), stored('A-2', { parent: 'A-1' })]
      const server = place([parent, child])
      const { remove, settled, issues } = await page(server)
      const undo = remove(...order)
      if (waits) await settled()
      undo()
      await settled()
      if (server.issue('A-1').some(line => line.deleted)) comesBack(server, 'A-1', parent)
      if (server.issue('A-2').some(line => line.deleted)) comesBack(server, 'A-2', child)
      assert.deepEqual(issues().map(one => [one.id, one.parent ?? null]).toSorted(), [['A-1', null], ['A-2', 'A-1']])
    }
  }
})

test('Undo keeps the last words of a colleague that were stored just before the deletion', async () => {
  const before = stored('A-1')
  const server = place([before])
  const { remove, settled, issues } = await page(server)
  server.hold()
  server.write('A-1', { title: 'A better title' })
  const undo = remove('A-1')
  await settled()
  server.letGo()
  await settled()
  undo()
  await settled()
  assert.equal(comesBack(server, 'A-1', before)['title'], 'A better title')
  assert.deepEqual(issues().map(one => one.title), ['A better title'])
})

test('Undo sends the stored form also when this page still had a change of its own on the way', async () => {
  const before = stored('A-1')
  const server = place([before])
  const { remove, update, settled, issues } = await page(server)
  server.hold()
  server.write('A-1', { title: 'A better title' })
  update(s => ({ issues: s.issues.map(one => ({ ...one, priority: 'high' })) }))
  const undo = remove('A-1')
  await settled()
  server.letGo()
  await settled()
  undo()
  await settled()
  const sent = comesBack(server, 'A-1', before)
  assert.deepEqual([sent['title'], sent['priority']], ['A better title', 'high'])
  assert.deepEqual(issues().map(one => [one.title, one.priority]), [['A better title', 'high']])
})
