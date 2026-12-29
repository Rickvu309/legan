import assert from 'node:assert/strict'
import process from 'node:process'
import { setImmediate } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { SyncedKey } from '../../../../shared/index.ts'
import type { Client, ClientOptions, Conflict, Outcome, SyncResponse, SyncStatus } from './client.ts'
import { createClient } from './client.ts'
import { ApiError } from './api.ts'
import type { SaveEvent } from './documents.ts'
import { createSaver } from './documents.ts'
import type { Data } from './records.ts'
import { MIRRORS } from './keys.ts'
import { changes, project, same } from './records.ts'
import { wipeText } from './device.ts'
import { issueIdSource } from '../issueFields.ts'

type Row = {
  id?: string
  name?: string
  title?: string
  body?: unknown[]
  slides?: unknown[]
  kind?: string
  lead?: string
  pinned?: boolean
  project?: string | null
  text?: unknown
  reactions?: unknown
  replies?: unknown
  outcome?: unknown
  line?: unknown
  read?: unknown
  snoozed?: unknown
  touched?: unknown
  flag?: unknown
  updatedAt?: unknown
}

type Sent = { mutationId: string; op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Data; baseRev?: number }

type SentMutation = Omit<Sent, 'data'> & { data: Row }

type StoredRow = { data: Row; rev: number; deleted: boolean }

type ServerRow = StoredRow & { collection: string; id: string }

type LogEntry = ServerRow & { seq: number; op: Sent['op']; origin: string; mutationId: string }

type RowMap = Omit<Map<string, StoredRow>, 'get'> & { get(key: string): StoredRow }

type Init = RequestInit

type Fetch = (url: string, init?: Init) => Promise<SyncResponse>

type Handler = (event: { data: string; lastEventId?: string | undefined }) => void

type State = {
  session: { me: string; signedIn: boolean }
  route: string
  projects: Row[]
  issues: Row[]
  retiredIssues?: string[]
  documents: Row[]
  teams: Row[]
  activity: Record<string, Row[]>
  settings: { theme: string }
  inbox: Row[]
  inboxUnread: number
  computer: { agent: string; models: Record<string, string>; name?: string; machine?: string; routes?: Data }
  documentTemplates: Row[]
  documentVersions?: Row[]
  remote: { status: SyncStatus }
}

type Patch = Partial<State> | ((state: State) => Partial<State>)

function fakeServer({ strict = { documents: ['body'] }, stamp, counts = true, since = false }: { strict?: Record<string, string[]>; stamp?: string; counts?: boolean; since?: boolean } = {}) {
  const records = new Map<string, StoredRow>()
  const done = new Map<string, Outcome>()
  const log: LogEntry[] = []
  const sources = new Set<FakeEventSource>()
  let seq = 0
  let marked = 0
  const inPlace = new Map<string, number>()
  const calls: { mutations: SentMutation[][]; failNext: number; status: number; signedIn: boolean; applyThenFail?: boolean } = { mutations: [], failNext: 0, status: 200, signedIn: true }

  function mutateOne(m: Sent): Outcome {
    const k = `${m.collection}/${m.id}`
    const row = records.get(k)
    const rev = row?.rev ?? 0
    const live = row && !row.deleted
    const record = () => (row ? { collection: m.collection, id: m.id, ...row } : null)
    if (m.baseRev !== undefined && m.baseRev !== rev) return { status: 'conflict', record: record() }
    if (m.op === 'delete') {
      if (!row) return { status: 'refused', reason: 'not_found' }
      if (!live) return { status: 'refused', reason: 'deleted' }
    }
    if (m.op === 'patch' && !live) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    const data = (m.op === 'delete' ? null : m.op === 'patch' ? { ...row!.data, ...m.data } : stamp && !live ? { ...m.data, [stamp]: 'server time' } : m.data) as Row
    const fields = strict[m.collection] ?? []
    if (live && m.op !== 'delete' && m.baseRev === undefined && fields.some(f => JSON.stringify(row.data[f as keyof Row]) !== JSON.stringify(data[f as keyof Row]))) return { status: 'conflict', record: record() }
    const next = { data, rev: rev + 1, deleted: m.op === 'delete' }
    records.set(k, next)
    const change: LogEntry = { seq: ++seq, collection: m.collection, id: m.id, op: m.op, data, rev: next.rev, deleted: next.deleted, origin: 'browser', mutationId: m.mutationId }
    log.push(change)
    return { status: 'applied', seq: change.seq, record: { collection: m.collection, id: m.id, ...next } }
  }

  function mutate(mutations: Sent[]) {
    const results = mutations.map(m => {
      if (done.has(m.mutationId)) {
        const first = done.get(m.mutationId)!
        const row = records.get(`${m.collection}/${m.id}`)
        const now = first.status === 'conflict' ? { ...first, record: row ? { collection: m.collection, id: m.id, ...row } : null } : first
        return { mutationId: m.mutationId, status: 'duplicate' as const, first: now }
      }
      const outcome = mutateOne(m)
      done.set(m.mutationId, outcome)
      return { mutationId: m.mutationId, ...outcome }
    })
    for (const source of sources) source.follow()
    return results
  }

  const response = (status: number, body: unknown): SyncResponse => ({ status, ok: status >= 200 && status < 300, json: async () => body })

  async function fetch(url: string, init: Init = {}): Promise<SyncResponse> {
    if (url.endsWith('/auth/session')) return response(calls.signedIn ? 200 : 401, { account: { id: 'acct_1', email: 'a@b.co' } })
    if (!calls.signedIn) return response(401, {})
    const asked = new URL(url, 'http://x')
    if (asked.pathname.endsWith('/sync/snapshot')) {
      const sent = ([k, r]: [string, StoredRow]) => {
        const [collection, ...id] = k.split('/')
        return { collection, id: id.join('/'), data: r.deleted ? null : r.data, rev: r.rev, deleted: r.deleted }
      }
      const numbersOf = (keys: Iterable<string>) => {
        const numbers: Record<string, number> = {}
        for (const k of keys) {
          const [, key, n] = /^issues\/(.+)-(\d+)$/.exec(k) ?? []
          if (key) numbers[key] = Math.max(numbers[key] ?? 0, Number(n))
        }
        return numbers
      }
      const [after, held] = [Number(asked.searchParams.get('after')), Number(asked.searchParams.get('marks'))]
      if (since && asked.searchParams.has('marks') && log.some(change => change.seq === after) && held <= marked) {
        if (after === seq && held === marked) return response(304, null)
        const touched = new Set([...log.filter(change => change.seq > after).map(change => `${change.collection}/${change.id}`), ...[...inPlace].filter(([, n]) => n > held).map(([k]) => k)])
        return response(200, { seq, marks: marked, since: { seq: after, marks: held }, records: [...touched].map(k => sent([k, records.get(k)!])), numbers: numbersOf(touched) })
      }
      return response(200, { seq, ...(since && { marks: marked }), records: [...records].filter(([, r]) => !r.deleted).map(sent), ...(counts && { numbers: numbersOf(records.keys()) }) })
    }
    if (url.endsWith('/sync/mutations')) {
      const { mutations } = JSON.parse(init.body as string) as { mutations: SentMutation[] }
      calls.mutations.push(mutations)
      if (calls.failNext > 0) {
        calls.failNext--
        const applied = calls.applyThenFail ? mutate(mutations) : null
        if (applied) throw new TypeError('connection reset after commit')
        throw new TypeError('network down')
      }
      if (calls.status !== 200) return response(calls.status, { error: { code: 'x' } })
      return response(200, { results: mutate(mutations) })
    }
    throw new Error(`unexpected ${url}`)
  }

  class FakeEventSource {
    declare static opened: FakeEventSource[]
    declare url: string
    declare after: number
    declare handlers: Record<string, Handler>
    declare closed: boolean
    declare sent: number
    declare onerror: ((event: Event) => void) | null
    declare onmessage?: Handler
    constructor(url: string) {
      this.url = url
      this.after = Number(new URL(url, 'http://x').searchParams.get('after'))
      this.handlers = {}
      this.closed = false
      this.sent = this.after
      sources.add(this)
      FakeEventSource.opened.push(this)
      queueMicrotask(() => {
        if (this.closed) return
        if (this.after > seq) return this.emit('resync', {})
        this.follow()
        this.emit('ready', { seq })
      })
    }
    addEventListener(type: string, fn: Handler) {
      this.handlers[type] = fn
    }
    emit(type: string, data: unknown, id?: string) {
      if (!this.closed) this.handlers[type]?.({ data: JSON.stringify(data), lastEventId: id })
    }
    follow() {
      for (const change of log) {
        if (change.seq <= this.sent) continue
        this.sent = change.seq
        queueMicrotask(() => this.emit('change', change, String(change.seq)))
      }
    }
    fail() {
      sources.delete(this)
      this.onerror?.(new Event('error'))
    }
    close() {
      this.closed = true
      sources.delete(this)
    }
  }
  FakeEventSource.opened = []

  function markInPlace(collection: string, id: string, fields: Data) {
    const k = `${collection}/${id}`
    const row = records.get(k)!
    records.set(k, { ...row, data: { ...row.data, ...fields } as Row })
    for (const change of log) if (change.collection === collection && change.id === id && change.data) change.data = { ...change.data, ...fields } as Row
    inPlace.set(k, ++marked)
  }

  return { fetch, EventSource: FakeEventSource, records: records as unknown as RowMap, log, calls, sources, mutate, markInPlace, reset: () => { records.clear(); log.length = 0; seq = 0 } }
}

type Wire = { fetch: Fetch; EventSource: ClientOptions['EventSource'] }

function fakeStore(initial: Partial<State> & Data) {
  let state = initial as State
  const listeners = new Set<() => void>()
  const updates: Partial<State>[] = []
  return {
    updates,
    getState: () => state,
    update(fn: Patch) {
      const next = typeof fn === 'function' ? fn(state) : fn
      updates.push(next)
      state = { ...state, ...next }
      for (const l of listeners) l()
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
}

type Store = ReturnType<typeof fakeStore>

type FakeServer = ReturnType<typeof fakeServer>

type Source = InstanceType<FakeServer['EventSource']>

type Seed = { collection: string; id: string; data: Data }

type MutationsBody = { mutations: SentMutation[] }

const tick = () => setImmediate()
async function settled(client: Client) {
  for (let i = 0; i < 5; i++) {
    await client.idle()
    await tick()
  }
}

const base = (): Partial<State> => ({ session: { me: 'mv', signedIn: true }, route: '/x', projects: [], issues: [], activity: {}, settings: { theme: 'light' }, documents: [] })
const defaults = (): Data => ({ projects: [], issues: [], activity: {}, documents: [], settings: { theme: 'light' }, teams: [{ id: 'cl', name: 'Client work' }] })

function open(server: Wire, store = fakeStore(base()), extra: Partial<ClientOptions> = {}) {
  const sleeps: number[] = []
  const client = createClient({ store, fetch: server.fetch, EventSource: server.EventSource, defaults, sleep: ms => (sleeps.push(ms), Promise.resolve()), random: () => 0.5, ...extra })
  return { client, store, sleeps }
}

test('diff turns array, map and value keys into put, patch and delete, and only sends changed top-level fields', () => {
  const a = { id: 'p1', name: 'A', lead: 'ln' }
  const b = { id: 'p2', name: 'B' }
  assert.deepEqual(changes('projects', [a], [{ ...a, name: 'A2' }, b]).map(c => [c.op, c.collection, c.id, c.data]), [
    ['patch', 'projects', 'p1', { name: 'A2' }],
    ['put', 'projects', 'p2', b],
    ['put', 'storeOrder', 'projects', { ids: ['p1', 'p2'] }],
  ])
  assert.deepEqual(changes('projects', [a, b], [b]).map(c => [c.op, c.id]), [['put', 'projects'], ['delete', 'p1']])
  assert.deepEqual(changes('projects', [a], [{ id: 'p1', name: 'A' }]).map(c => [c.op, c.data]), [['put', { id: 'p1', name: 'A' }]])
  assert.deepEqual(changes('projects', [a], [{ ...a }]), [])
  assert.deepEqual(changes('activity', { 'ADV-1': [1] }, { 'ADV-1': [1, 2], 'Q1 brief': [] }).map(c => [c.op, c.collection, c.id, c.data]), [
    ['put', 'activity', 'ADV-1', { value: [1, 2] }],
    ['put', 'activity', 'Q1 brief', { value: [] }],
  ])
  assert.deepEqual(changes('settings', { theme: 'light' }, { theme: 'dark' }).map(c => [c.op, c.collection, c.id, c.data]), [['put', 'storeValues', 'settings', { value: { theme: 'dark' } }]])
  assert.deepEqual(changes('settings', { theme: 'dark' }, undefined).map(c => [c.op, c.id]), [['delete', 'settings']])
  assert.equal(project('route' as SyncedKey, '/x').size, 0)
})

test('start loads the snapshot into synced keys only, and makes the defaults exactly once across two tabs', async () => {
  const server = fakeServer()
  server.mutate([{ mutationId: 'seed-1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Kept' } }])
  const one = open(server)
  assert.equal(await one.client.start(), true)
  const two = open(server)
  await two.client.start()
  await settled(one.client)
  await settled(two.client)

  for (const tab of [one, two]) {
    const s = tab.store.getState()
    assert.deepEqual(s.projects, [{ id: 'p1', name: 'Kept' }])
    assert.deepEqual(s.teams, [{ id: 'cl', name: 'Client work' }])
    assert.equal(s.route, '/x')
    assert.deepEqual(s.session, { me: 'mv', signedIn: true })
  }
  const teamPuts = server.log.filter(c => c.collection === 'teams')
  assert.equal(teamPuts.length, 1, 'the default team was created once')
  const sent = server.calls.mutations.flat().filter(m => m.collection === 'teams')
  assert.ok(sent.every(m => m.baseRev === 0))
  assert.deepEqual(one.client.unresolvedConflicts(), [])
  assert.deepEqual(two.client.unresolvedConflicts(), [])
})

test('a built-in document template the server holds without an outline gets it back, and an edited outline is kept', async () => {
  const outline = [{ id: 'bk1', type: 'h', text: 'I. Tóm tắt' }, { id: 'bk2', type: 'p', text: '' }]
  const builtIn = [
    { id: 'legal-memo', name: 'Legal memo', blocks: outline },
    { id: 'consulting-memo', name: 'Consulting memo', blocks: outline },
    { id: 'cong-van', name: 'Công văn', blocks: outline },
  ]
  const server = fakeServer()
  server.mutate([
    { mutationId: 'old-1', op: 'put', collection: 'documentTemplates', id: 'legal-memo', data: { id: 'legal-memo', name: 'Our legal memo' } },
    { mutationId: 'old-2', op: 'put', collection: 'documentTemplates', id: 'consulting-memo', data: { id: 'consulting-memo', name: 'Consulting memo', blocks: [{ id: 'x', type: 'p', text: 'Mine' }] } },
    { mutationId: 'old-3', op: 'put', collection: 'documentTemplates', id: 'cong-van', data: { id: 'cong-van', name: 'Công văn' } },
    { mutationId: 'old-4', op: 'delete', collection: 'documentTemplates', id: 'cong-van' },
  ])
  const { client, store } = open(server, fakeStore(base()), { defaults: () => ({ documentTemplates: builtIn }) })
  await client.start()
  await settled(client)

  const byId = Object.fromEntries(store.getState().documentTemplates.map(t => [t.id, t]))
  assert.deepEqual(byId['legal-memo'], { id: 'legal-memo', name: 'Our legal memo', blocks: outline })
  assert.deepEqual(byId['consulting-memo'].blocks, [{ id: 'x', type: 'p', text: 'Mine' }])
  assert.equal(byId['cong-van'], undefined)
  const patches = () => server.calls.mutations.flat().filter(m => m.collection === 'documentTemplates' && m.op === 'patch')
  assert.deepEqual(patches().map(m => [m.id, Object.keys(m.data)]), [['legal-memo', ['blocks']]])

  const again = open(server, fakeStore(base()), { defaults: () => ({ documentTemplates: builtIn }) })
  await again.client.start()
  await settled(again.client)
  assert.equal(patches().length, 1)
})

test('a cached snapshot fills the store before the server answers, then the server copy replaces it', async () => {
  const server = fakeServer()
  server.mutate([{ mutationId: 'seed-1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Fresh' } }])
  let release!: () => void
  const gate = new Promise<void>(resolve => (release = resolve))
  const asked: unknown[] = []
  const fetch = async (url: string, init: Init = {}) => {
    if (url.endsWith('/sync/snapshot')) {
      asked.push((init.headers as Record<string, string> | undefined)?.['if-none-match'])
      await gate
    }
    return server.fetch(url, init)
  }
  const written: unknown[] = []
  const cache = {
    read: async () => ({ seq: 1, records: [{ collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Cached' }, rev: 1, deleted: false }], numbers: {} }),
    write: async (snap: unknown) => void written.push(snap),
  }
  const tab = open({ ...server, fetch }, fakeStore(base()), { cache })
  assert.equal(await tab.client.start(), true)
  assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'Cached' }])
  assert.deepEqual(asked, ['W/"1"'])
  release()
  await settled(tab.client)
  assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'Fresh' }])
  tab.client.stop()
})

test('a prefetched snapshot is used instead of asking again, and an unreadable cache falls back to the server', async () => {
  const server = fakeServer()
  server.mutate([{ mutationId: 'seed-1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Kept' } }])
  let asked = 0
  const fetch = (url: string, init?: Init) => {
    if (url.endsWith('/sync/snapshot')) asked++
    return server.fetch(url, init)
  }
  const snapshot = server.fetch('/api/sync/snapshot').then(res => ({ res, seq: 0 }))
  const cache = { read: async () => { throw new Error('broken') }, write: async () => {} }
  const tab = open({ ...server, fetch }, fakeStore(base()), { snapshot, cache })
  assert.equal(await tab.client.start(), true)
  assert.equal(asked, 0)
  assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'Kept' }])
  tab.client.stop()
})

test('a prefetched 304 keeps the cached records only when the cache is at the seq it asked about', async () => {
  for (const [asked, expectRefetch] of [[1, false], [7, true]] as const) {
    const server = fakeServer()
    server.mutate([{ mutationId: 'seed-1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Server' } }])
    let refetched = 0
    const fetch = (url: string, init?: Init) => {
      if (url.endsWith('/sync/snapshot')) refetched++
      return server.fetch(url, init)
    }
    const snapshot = Promise.resolve({ res: { status: 304, ok: false, json: async () => ({}) }, seq: asked })
    const cache = { read: async () => ({ seq: 1, records: [{ collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Server' }, rev: 1, deleted: false }], numbers: {} }), write: async () => {} }
    const tab = open({ ...server, fetch }, fakeStore(base()), { snapshot, cache })
    assert.equal(await tab.client.start(), true)
    await settled(tab.client)
    assert.equal(refetched > 0, expectRefetch)
    assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'Server' }])
    tab.client.stop()
  }
})

const TEAMS = [{ id: 'mkt', name: 'Marketing', key: 'ADV' }]
const nextNumber = (store: Store) => issueIdSource(store.getState() as unknown as Parameters<typeof issueIdSource>[0])('mkt')
const deleteIssue = (store: Store, id: string) => {
  const issue = store.getState().issues.find(i => i.id === id)!
  store.update(s => ({ issues: s.issues.filter(i => i !== issue), retiredIssues: [...(s.retiredIssues ?? []), id] }))
  return () => store.update(s => ({ issues: [issue, ...s.issues], retiredIssues: s.retiredIssues!.filter(x => x !== id) }))
}
const withIssues = (server: FakeServer, ...ids: string[]) => server.mutate([
  { mutationId: 'team', op: 'put', collection: 'teams', id: 'mkt', data: TEAMS[0]! },
  ...ids.map(id => ({ mutationId: `seed-${id}`, op: 'put' as const, collection: 'issues', id, data: { id, title: id, team: 'mkt' } })),
])
const issueTab = async (server: FakeServer, extra: Partial<ClientOptions> = {}) => {
  const tab = open(server, fakeStore(base()), { defaults: () => ({}), ...extra })
  await tab.client.start()
  await settled(tab.client)
  return tab
}

test('a 304 reuses cached issues without reading them again unless the local list changed', async () => {
  for (const changed of [false, true]) {
    const server = fakeServer()
    withIssues(server, 'ADV-1')
    let reads = 0
    const data = { get id() { reads++; return 'ADV-1' }, title: 'One' }
    const cache = { read: async () => ({ seq: 2, numbers: { ADV: 1 }, records: [{ collection: 'issues', id: 'ADV-1', data, rev: 1 }] }), write() {} }
    const gate = deferred()
    const snapshot = gate.promise.then(() => ({ seq: 2, res: { status: 304, ok: false, json: async () => null } }))
    const { client, store } = open(server, undefined, { cache, snapshot, defaults: () => ({}) })
    await client.start()
    const issues = store.getState().issues
    if (changed) store.update({ issues: [...issues, ...issues] })
    assert.equal(client.pendingCount(), 0)
    reads = 0
    gate.resolve()
    await settled(client)
    assert.equal(client.status, 'live')
    if (!changed) {
      assert.equal(reads, 0)
      assert.equal(store.getState().issues, issues)
    }
    assert.deepEqual(store.getState().issues, [data])
    client.stop()
  }
})

test('a 304 still adds issue defaults that arrived while checking the cache', async () => {
  const server = fakeServer()
  withIssues(server)
  const cache = { read: async () => ({ seq: 1, numbers: {}, records: [] }), write() {} }
  const snapshot = Promise.resolve({ seq: 1, res: { status: 304, ok: false, json: async () => null } })
  const issue = { id: 'ADV-1', title: 'One' }
  let calls = 0
  const { client, store } = await issueTab(server, { cache, snapshot, defaults: () => ++calls === 1 ? {} : { issues: [issue] } })
  assert.deepEqual(store.getState().issues, [issue])
  assert.deepEqual(server.records.get('issues/ADV-1').data, issue)
  client.stop()
})

test('a full snapshot at the cached sequence can remove the last issue', async () => {
  const server = fakeServer()
  withIssues(server)
  const cache = { read: async () => ({ seq: 1, numbers: { ADV: 1 }, records: [{ collection: 'issues', id: 'ADV-1', data: { id: 'ADV-1' }, rev: 1 }] }), write() {} }
  const { client, store } = await issueTab(server, { cache })
  assert.deepEqual(store.getState().issues, [])
  client.stop()
})

test('a number is used once: after a deletion the next issue gets a new number in the same tab, after a reload and on another device', async () => {
  const server = fakeServer()
  withIssues(server, 'ADV-1', 'ADV-2')
  const [here, there] = [await issueTab(server), await issueTab(server)]
  assert.deepEqual([nextNumber(here.store), nextNumber(there.store)], ['ADV-3', 'ADV-3'])
  deleteIssue(here.store, 'ADV-2')
  assert.equal(nextNumber(here.store), 'ADV-3')
  await settled(here.client)
  await settled(there.client)
  assert.deepEqual(there.store.getState().issues.map(i => i.id), ['ADV-1'])
  assert.equal(nextNumber(there.store), 'ADV-3', 'a tab that hears of the deletion')
  assert.equal(nextNumber((await issueTab(server)).store), 'ADV-3', 'a page that opens after it')
})

test('a number is used once: the copy on the device keeps the numbers, also when the server says nothing has changed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const server = fakeServer()
  withIssues(server, 'ADV-1', 'ADV-2')
  let copy: Data | null = null
  const cache = { read: async () => copy as never, write: async (snap: unknown) => void (copy = structuredClone(snap) as Data) }
  const first = await issueTab(server, { cache })
  deleteIssue(first.store, 'ADV-2')
  await settled(first.client)
  t.mock.timers.tick(1600)
  assert.deepEqual(copy!['numbers'], { ADV: 2 })
  first.client.stop()
  const asked: unknown[] = []
  const fetch = async (url: string, init: Init = {}) => {
    if (!url.endsWith('/sync/snapshot')) return server.fetch(url, init)
    asked.push((init.headers as Record<string, string> | undefined)?.['if-none-match'])
    return asked.at(-1) ? { status: 304, ok: false, json: async () => ({}) } : server.fetch(url, init)
  }
  const next = await issueTab(server, { cache, fetch })
  assert.deepEqual([asked, nextNumber(next.store)], [[`W/"${copy!['seq']}"`], 'ADV-3'])
  for (const [title, again] of [['One more change', false], ['And one after loading everything again', true]] as const) {
    if (again) for (const source of [...server.sources]) source.emit('resync', {})
    await settled(next.client)
    next.store.update(s => ({ issues: s.issues.map(i => ({ ...i, title })) }))
    await settled(next.client)
    t.mock.timers.tick(1600)
    assert.deepEqual([(copy!['records'] as Data[]).some(r => (r['data'] as Data | null)?.['title'] === title), copy!['numbers']], [true, { ADV: 2 }], title)
  }
  next.client.stop()
  asked.length = 0
  delete copy!['numbers']
  const older = await issueTab(server, { cache, fetch })
  assert.deepEqual([asked, nextNumber(older.store)], [[undefined], 'ADV-3'], 'a copy from before the numbers is loaded in full once')
  older.client.stop()
})

test('a number is used once, and Undo brings the issue back under its own number, also after the deletion is saved', async () => {
  for (const saved of [false, true]) {
    const server = fakeServer()
    withIssues(server, 'ADV-1', 'ADV-2')
    const tab = await issueTab(server)
    const undo = deleteIssue(tab.store, 'ADV-2')
    if (saved) await settled(tab.client)
    undo()
    await settled(tab.client)
    assert.deepEqual([saved, server.records.get('issues/ADV-2').data.title, server.records.get('issues/ADV-2').deleted], [saved, 'ADV-2', false])
    assert.equal(nextNumber(tab.store), 'ADV-3')
  }
})

test('with a server that sends no numbers, the app counts the issues it sees and the deletions it hears of', async () => {
  const server = fakeServer({ counts: false })
  withIssues(server, 'ADV-1', 'ADV-2')
  const [here, there] = [await issueTab(server), await issueTab(server)]
  deleteIssue(here.store, 'ADV-2')
  await settled(here.client)
  await settled(there.client)
  assert.deepEqual([nextNumber(here.store), nextNumber(there.store)], ['ADV-3', 'ADV-3'])
})

test('a deleted default stays deleted when a new tab opens', async () => {
  const server = fakeServer()
  const one = open(server)
  await one.client.start()
  await settled(one.client)
  one.store.update(s => ({ teams: s.teams.filter(t => t.id !== 'cl') }))
  await settled(one.client)
  const two = open(server)
  await two.client.start()
  await settled(two.client)
  assert.deepEqual(two.store.getState().teams, [])
})

test('the queue sends store changes in order and resends a failed batch with the same mutation ids', async () => {
  const server = fakeServer()
  const { client, store, sleeps } = open(server)
  await client.start()
  await settled(client)
  server.calls.mutations.length = 0
  server.calls.failNext = 2
  server.calls.applyThenFail = true
  store.update(s => ({ projects: [...s.projects, { id: 'p-new', name: 'New' }] }))
  store.update(s => ({ projects: s.projects.map(p => (p.id === 'p-new' ? { ...p, name: 'Renamed' } : p)) }))
  await settled(client)

  const [first, ...again] = server.calls.mutations
  assert.ok(again.length >= 2)
  assert.deepEqual(again[0]!.map(m => m.mutationId), first!.map(m => m.mutationId), 'the resend reuses every mutation id')
  assert.deepEqual(first!.map(m => m.op), ['put', 'put'])
  assert.ok(sleeps.length >= 2 && sleeps[1]! > sleeps[0]!, 'backs off')
  assert.equal(server.log.filter(c => c.id === 'p-new' && c.op === 'put').length, 1, 'applied once although sent three times')
  assert.equal(server.records.get('projects/p-new').data.name, 'Renamed')
  assert.equal(client.pendingCount(), 0)
})

test('the echo of its own mutation does not touch the store, and a change from another tab does', async () => {
  const server = fakeServer()
  const one = open(server)
  const two = open(server)
  await one.client.start()
  await two.client.start()
  await settled(one.client)
  await settled(two.client)
  const before = one.store.updates.length
  one.store.update(s => ({ issues: [...s.issues, { id: 'i-1', title: 'From one' }] }))
  await settled(one.client)
  assert.equal(one.store.updates.length, before + 1, 'only the local update, no echo rebuild')

  await waitFor(() => two.store.getState().issues.length === 1)
  assert.deepEqual(two.store.getState().issues, [{ id: 'i-1', title: 'From one' }])

  two.store.update(s => ({ issues: s.issues.map(i => ({ ...i, title: 'Edited in two' })) }))
  await settled(two.client)
  await waitFor(() => one.store.getState().issues[0]!.title === 'Edited in two')
})

test('a local edit still waiting to be sent survives a remote change to the same record', async () => {
  const server = fakeServer()
  const one = open(server)
  await one.client.start()
  await settled(one.client)
  one.store.update(() => ({ projects: [{ id: 'p', name: 'A', lead: 'x' }] }))
  await settled(one.client)

  server.calls.failNext = 1
  one.store.update(s => ({ projects: s.projects.map(p => ({ ...p, name: 'Mine' })) }))
  server.mutate([{ mutationId: 'other-tab', op: 'patch', collection: 'projects', id: 'p', data: { lead: 'y' } }])
  await settled(one.client)
  assert.deepEqual(one.store.getState().projects, [{ id: 'p', name: 'Mine', lead: 'y' }])
  assert.deepEqual(server.records.get('projects/p').data, { id: 'p', name: 'Mine', lead: 'y' })
})

for (const [collection, replay] of [['projects', true], ['issues', true], ['issues', false]] as const) {
  test(`removing a field from ${collection} ${replay ? 'during replay' : 'after the stream goes live'} keeps the lead another person just set`, async () => {
    const server = fakeServer()
    server.mutate([{ mutationId: 'seed', op: 'put', collection, id: 'p', data: { id: 'p', name: 'A', lead: 'x', pinned: true } }])
    const EventSource = heldReady(server)
    EventSource.hold = replay
    const clock = fakeLater()
    const { client, store } = open({ ...server, EventSource }, fakeStore(base()), { defaults: () => ({}), later: clock.later })
    await client.start()
    server.mutate([{ mutationId: 'edit', op: 'patch', collection, id: 'p', data: { lead: 'y' } }])
    await tick()
    const { pinned, ...unpinned } = store.getState()[collection][0]!
    assert.equal(pinned, true)
    store.update({ [collection]: [unpinned] })
    EventSource.release()
    await settled(client)
    assert.deepEqual(server.calls.mutations.flat().map(m => [m.op, m.data.lead]), [['put', 'y']])
    assert.deepEqual(server.records.get(`${collection}/p`).data, { id: 'p', name: 'A', lead: 'y' })
    assert.deepEqual(store.getState()[collection], [{ id: 'p', name: 'A', lead: 'y' }])
    client.stop()
  })
}

for (const [collection, replay] of [['issues', true], ['issues', false], ['documents', true], ['documents', false]] as const) test(`${collection} ${replay ? 'replay keeps' : 'live changes keep'} order and untouched rows, including multiple events in the same turn`, async () => {
  const server = fakeServer()
  let orderReads = 0
  server.mutate([
    { mutationId: 'a', op: 'put', collection, id: 'a', data: { id: 'a', title: 'First' } },
    { mutationId: 'b', op: 'put', collection, id: 'b', data: { id: 'b', title: 'Second' } },
    { mutationId: 'order', op: 'put', collection: 'storeOrder', id: collection, data: { get ids() { orderReads++; return ['b', 'a'] } } },
  ])
  const EventSource = heldReady(server)
  EventSource.hold = replay
  const { client, store } = open({ ...server, EventSource }, fakeStore(base()), { defaults: () => ({}) })
  await client.start()
  assert.equal(client.status, replay ? 'connecting' : 'live')
  const original = store.getState()[collection]
  const initialReads = orderReads
  const patch = (id: string, title: string): Sent => ({ mutationId: title, op: 'patch', collection, id, data: { title } })
  const reached = client.reached(collection, 'a', 2)
  server.mutate([patch('a', 'A')])
  await reached
  assert.equal(orderReads, initialReads)
  const edited = store.getState()[collection]
  assert.equal(original[1]?.title, 'First')
  assert.equal(edited[0], original[0])
  assert.equal(edited[1]?.title, 'A')
  server.mutate([{ ...patch('a', 'A'), mutationId: 'same' }])
  await tick()
  assert.equal(store.getState()[collection], edited)
  server.mutate([patch('b', 'B'), patch('a', 'A2')])
  await tick()
  assert.deepEqual(store.getState()[collection].map(row => row.title), ['B', 'A2'])
  server.mutate([patch('a', 'A3'), { mutationId: 'again', op: 'put', collection: 'storeOrder', id: collection, data: { ids: ['a', 'b', 'a'] } }])
  await tick()
  server.mutate([patch('a', 'A4')])
  await tick()
  assert.deepEqual(store.getState()[collection].map(row => row.title), ['A4', 'B', 'A4'])
  server.mutate([{ mutationId: 'missing', op: 'put', collection, id: 'b', data: { title: 'Without id' } }])
  await tick()
  assert.deepEqual(store.getState()[collection][1], { id: 'b', title: 'Without id' })
  server.mutate([{ mutationId: 'wrong', op: 'put', collection, id: 'b', data: { id: 'other', title: 'Mismatched' } }])
  await tick()
  assert.equal(store.getState()[collection][1]?.id, 'other')
  assert.equal(client.cursor, 12)
  assert.equal(server.calls.mutations.length, 0)
  client.stop()
})

test('a live issue change preserves a pending edit and held document text', async () => {
  const server = fakeServer()
  withIssues(server, 'a')
  server.mutate([{ mutationId: 'doc', op: 'put', collection: 'documents', id: 'd', data: { id: 'd', body: ['Saved'] } }])
  const { fetch, gate } = slowSync(server)
  const { client, store } = await issueTab(server, { fetch })
  const pending = deferred()
  gate.before = () => pending.promise
  store.update(s => ({ issues: s.issues.map(i => ({ ...i, pinned: true })), documents: [{ id: 'd', body: ['Typing'] }] }))
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'issues', id: 'a', data: { title: 'New' } }])
  await tick()
  server.mutate([{ mutationId: 'rename', op: 'patch', collection: 'documents', id: 'd', data: { title: 'Renamed' } }])
  await tick()
  assert.deepEqual(store.getState().documents, [{ id: 'd', title: 'Renamed', body: ['Typing'] }])
  assert.equal(client.pendingCount(), 1)
  assert.equal(store.getState().issues[0]?.pinned, true)
  assert.equal(store.getState().issues[0]?.title, 'New')
  assert.deepEqual(client.held('documents', 'd')?.fields, { body: ['Typing'] })
  pending.resolve()
  await settled(client)
  assert.deepEqual(store.getState().issues[0], server.records.get('issues/a').data)
  assert.deepEqual(server.calls.mutations.flat().map(m => m.data), [{ pinned: true }])
  client.stop()
})

test('a dropped stream reconnects from its cursor with backoff, and a resync reloads the snapshot', async () => {
  const server = fakeServer()
  const { client, store, sleeps } = open(server)
  await client.start()
  await settled(client)
  server.mutate([{ mutationId: 'o1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'one' } }])
  await waitFor(() => store.getState().projects.length === 1)
  const cursor = client.cursor
  const first = server.EventSource.opened.at(-1)!
  first.fail()
  server.mutate([{ mutationId: 'o2', op: 'put', collection: 'projects', id: 'p2', data: { id: 'p2', name: 'two' } }])
  await waitFor(() => store.getState().projects.length === 2)
  const second = server.EventSource.opened.at(-1)!
  assert.notEqual(second, first)
  assert.equal(second.after, cursor)
  assert.ok(sleeps.length >= 1)
  assert.equal(client.status, 'live')

  server.reset()
  server.mutate([{ mutationId: 'n1', op: 'put', collection: 'projects', id: 'fresh', data: { id: 'fresh', name: 'after restore' } }])
  second.fail()
  await waitFor(() => store.getState().projects.map(p => p.id).join() === 'fresh')
  assert.equal(client.status, 'live')
})

test('a conflict reaches the hook with the server record and the losing content, and is kept when nobody listens', async () => {
  const server = fakeServer()
  const one = open(server)
  const two = open(server)
  await one.client.start()
  await two.client.start()
  await settled(one.client)
  await settled(two.client)

  const got: Conflict[] = []
  one.client.onConflict('projects', c => got.push(c))
  server.calls.failNext = 1
  one.store.update(s => ({ projects: [...s.projects, { id: 'p', name: 'mine' }] }))
  two.store.update(s => ({ projects: [...s.projects, { id: 'p', name: 'theirs' }] }))
  await settled(two.client)
  await settled(one.client)
  await waitFor(() => got.length === 1)
  assert.equal(got[0]!.mine.data!['name'], 'mine')
  assert.equal(got[0]!.server!.data!['name'], 'theirs')
  await waitFor(() => one.store.getState().projects.find(p => p.id === 'p')?.name === 'theirs')

  server.calls.failNext = 1
  two.store.update(s => ({ projects: [...s.projects, { id: 'q', name: 'from two' }] }))
  one.store.update(s => ({ projects: [...s.projects, { id: 'q', name: 'from one' }] }))
  await settled(one.client)
  await settled(two.client)
  await waitFor(() => two.client.unresolvedConflicts().length === 1)
  assert.equal(two.client.unresolvedConflicts()[0]!.mine.data!['name'], 'from two')
  const late = []
  two.client.onConflict('projects', c => late.push(c))
  assert.equal(late.length, 1)
  assert.deepEqual(two.client.unresolvedConflicts(), [])
})

test('body and slides edits are held for the save route, never sent by sync, and other fields of that document wait until the content is released', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const tab = open(server)
  await tab.client.start()
  tab.store.update(s => ({ documents: [{ id: 'd', title: 'Plan', body: ['v1'] }, { id: 'k', kind: 'deck', title: 'Deck', slides: ['s1'] }] }))
  await settled(tab.client)
  assert.deepEqual(server.records.get('documents/d').data.body, ['v1'], 'a new document is created with its body')
  const heard: string[] = []
  tab.client.onHeld((collection, id) => heard.push(`${collection}/${id}`))

  tab.store.update(s => ({ documents: s.documents.map(d => d.id === 'd' ? { ...d, body: ['mine'], title: 'Plan 2' } : d) }))
  await settled(tab.client)
  const sent = server.calls.mutations.flat().filter(m => m.collection === 'documents' && m.id === 'd')
  assert.ok(sent.every(m => !('body' in m.data) || m.op === 'put' && m.baseRev === 0), 'no body patch went through sync')
  assert.equal(server.records.get('documents/d').data.title, 'Plan', 'the title waits while the body is held')
  assert.deepEqual(tab.client.parked('documents', 'd'), { title: 'Plan 2' })
  assert.deepEqual(server.records.get('documents/d').data.body, ['v1'])
  assert.deepEqual(tab.store.getState().documents.find(d => d.id === 'd')!.body, ['mine'], 'the store keeps showing the edit')
  assert.equal(tab.store.getState().documents.find(d => d.id === 'd')!.title, 'Plan 2', 'the store shows the waiting title')
  assert.deepEqual(heard, ['documents/d'])
  assert.deepEqual(tab.client.held('documents', 'd')!.fields, { body: ['mine'] })
  assert.deepEqual(tab.client.held('documents', 'd')!.base, { body: ['v1'] })
  assert.equal(tab.client.held('documents', 'd')!.baseRev, 1)

  server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'documents', id: 'd', data: { pinned: true } }])
  await waitFor(() => tab.store.getState().documents.find(d => d.id === 'd')!.pinned === true)
  assert.equal(tab.client.held('documents', 'd')!.baseRev, 2, 'a change elsewhere to other fields moves the base')
  assert.deepEqual(tab.store.getState().documents.find(d => d.id === 'd')!.body, ['mine'])

  server.mutate([{ mutationId: 'save-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['mine'] } }])
  await tab.client.reached('documents', 'd', 3)
  assert.equal(tab.client.held('documents', 'd')!.baseRev, 1, 'a content change elsewhere keeps the base, so a save from it is a conflict')
  tab.client.release('documents', 'd', { body: ['mine'] }, 3)
  assert.equal(tab.client.held('documents', 'd'), null)
  await settled(tab.client)
  assert.equal(server.records.get('documents/d').data.title, 'Plan 2', 'the waiting title is sent once the content is released')
  assert.equal(tab.client.revOf('documents', 'd'), 4)

  tab.store.update(s => ({ documents: s.documents.map(d => d.id === 'k' ? { ...d, slides: ['s2'] } : d) }))
  tab.store.update(s => ({ documents: s.documents.map(d => d.id === 'k' ? { ...d, slides: ['s1'] } : d) }))
  assert.equal(tab.client.held('documents', 'k'), null, 'undoing back to the saved content holds nothing')

  tab.store.update(s => ({ documents: s.documents.map(d => d.id === 'k' ? { ...d, slides: ['s3'] } : d) }))
  server.mutate([{ mutationId: 'theirs-1', op: 'patch', collection: 'documents', id: 'k', baseRev: 1, data: { slides: ['theirs'] } }])
  await waitFor(() => server.records.get('documents/k').rev === 2)
  await settled(tab.client)
  assert.deepEqual(tab.store.getState().documents.find(d => d.id === 'k')!.slides, ['s3'])
  tab.client.release('documents', 'k')
  await waitFor(() => tab.store.getState().documents.find(d => d.id === 'k')!.slides![0] === 'theirs')
  tab.store.update(s => ({ documents: s.documents.filter(d => d.id !== 'k') }))
  await settled(tab.client)
  assert.equal(server.records.get('documents/k').deleted, true)
  tab.client.stop()
})

test('two tabs creating the same id: the later one is neither sent over the other nor lost', async () => {
  const server = fakeServer()
  const one = open(server)
  const two = open(server)
  await one.client.start()
  await two.client.start()
  await settled(one.client)
  await settled(two.client)
  server.calls.failNext = 1
  one.store.update(s => ({ issues: [...s.issues, { id: 'ADV-2', title: 'one' }] }))
  two.store.update(s => ({ issues: [...s.issues, { id: 'ADV-2', title: 'two' }] }))
  await settled(two.client)
  await settled(one.client)
  assert.equal(server.records.get('issues/ADV-2').data.title, 'two')
  assert.deepEqual([one.store.getState().issues.find(i => i.id === 'ADV-2')?.title, one.client.pendingCount()], ['one', 1])
})

test('without a session the client stops at start and sends nothing', async () => {
  const server = fakeServer()
  server.calls.signedIn = false
  const { client, store } = open(server)
  assert.equal(await client.start(), false)
  assert.equal(client.status, 'signed-out')
  store.update({ projects: [{ id: 'x' }] })
  await tick()
  assert.deepEqual(server.calls.mutations, [])
})

async function waitFor(check: () => unknown, ms = 2000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('the computer choice is also written to settings/computer, the record channel runs read', async () => {
  assert.deepEqual(changes('computer', { agent: 'claude', models: {}, name: 'Mac' }, { agent: 'codex', models: { codex: 'gpt-5-codex' }, name: 'Mac' }).map(c => [c.op, c.collection, c.id, c.data]), [
    ['put', 'storeValues', 'computer', { value: { agent: 'codex', models: { codex: 'gpt-5-codex' }, name: 'Mac' } }],
    ['patch', 'settings', 'computer', { agent: 'codex', models: { codex: 'gpt-5-codex' } }],
  ])
  assert.deepEqual(changes('computer', { agent: 'codex', name: 'Mac' }, { agent: 'codex', name: 'Mini' }).map(c => c.collection), ['storeValues'])

  const server = fakeServer()
  server.mutate([{ mutationId: 'old-1', op: 'put', collection: 'storeValues', id: 'computer', data: { value: { agent: 'codex', models: { codex: 'gpt-5-codex-mini' } } } }])
  const withDefaults = { ...defaults(), computer: { agent: 'claude', models: {} } }
  const { client, store } = open(server, fakeStore(base()), { defaults: () => withDefaults })
  await client.start()
  await settled(client)
  assert.deepEqual(server.records.get('settings/computer').data, { agent: 'codex', models: { codex: 'gpt-5-codex-mini' } }, 'an existing choice is kept, not the default')

  store.update(s => ({ computer: { ...s.computer, agent: 'claude', models: { ...s.computer.models, claude: 'sonnet' } } }))
  await settled(client)
  assert.deepEqual(server.records.get('settings/computer').data, { agent: 'claude', models: { codex: 'gpt-5-codex-mini', claude: 'sonnet' } })
  assert.equal(store.getState().computer.agent, 'claude')
  client.stop()

  const fresh = fakeServer()
  const second = open(fresh, fakeStore(base()), { defaults: () => withDefaults })
  await second.client.start()
  await settled(second.client)
  assert.deepEqual(fresh.records.get('settings/computer').data, { agent: 'claude', models: {} })
  second.client.stop()
})

test('a page from before the settings per kind of work keeps them on the server when it saves another agent', async t => {
  const mirror = MIRRORS.computer!
  const { fields } = mirror
  t.after(() => Object.assign(mirror, { fields }))
  const routes = { build: { agent: 'codex', source: 'codex/mark/1', model: null } }
  const first = { agent: 'claude', models: { claude: 'sonnet' } }
  const server = fakeServer()
  const put = (mutationId: string, collection: string, data: Data) => server.mutate([{ mutationId, op: 'put', collection, id: 'computer', data }])
  put('v-1', 'storeValues', { value: first })
  put('s-1', 'settings', first)
  const read = () => [server.records.get('settings/computer').data, (server.records.get('storeValues/computer').data as { value: Data }).value]

  Object.assign(mirror, { fields: ['agent', 'models'] })
  const old = open(server)
  await old.client.start()
  await settled(old.client)
  Object.assign(mirror, { fields })
  const fresh = open(server)
  await fresh.client.start()
  await settled(fresh.client)
  fresh.store.update(s => ({ computer: { ...s.computer, machine: 'mach_1', routes } }))
  await settled(fresh.client)
  assert.deepEqual(read(), [{ ...first, machine: 'mach_1', routes }, { ...first, machine: 'mach_1', routes }])
  await waitFor(() => old.store.getState().computer.machine === 'mach_1')

  Object.assign(mirror, { fields: ['agent', 'models'] })
  old.store.update(s => ({ computer: { ...s.computer, agent: 'codex' } }))
  await settled(old.client)
  const kept = { agent: 'codex', models: { claude: 'sonnet' }, machine: 'mach_1', routes }
  assert.deepEqual(read(), [kept, kept])
  old.client.stop()

  const late = open(server)
  await late.client.start()
  await settled(late.client)
  assert.deepEqual(read(), [kept, kept], 'a page that starts late fills nothing in over them')
  late.client.stop()
  fresh.client.stop()
})

test('server-owned versions reach the store with no echo, and reached waits until the store shows the record at that rev', async () => {
  const server = fakeServer()
  server.mutate([{ mutationId: 'doc-1', op: 'put', collection: 'documents', id: 'd1', data: { id: 'd1', kind: 'deck', slides: [] } }])
  const tab = open(server)
  await tab.client.start()
  await settled(tab.client)
  assert.equal(tab.client.revOf('documents', 'd1'), 1)
  assert.equal(tab.client.revOf('documents', 'nope'), 0)
  assert.equal(tab.store.getState().documentVersions, undefined)

  const sent = server.calls.mutations.flat().length
  const later = tab.client.reached('documents', 'd1', 2)
  let done = false
  void later.then(() => { done = true })
  server.mutate([
    { mutationId: 'ver-1', op: 'put', collection: 'documentVersions', id: 'ver_abc_1', data: { document: 'd1', n: 1, reason: 'saved', applied: true, rev: 1 } },
    { mutationId: 'srv-1', op: 'patch', collection: 'documents', id: 'd1', data: { slides: [{ id: 's1' }] } },
  ])
  await later
  assert.equal(done, true)
  assert.deepEqual(tab.store.getState().documents[0]!.slides, [{ id: 's1' }])
  await settled(tab.client)
  assert.deepEqual(tab.store.getState().documentVersions, [{ id: 'ver_abc_1', document: 'd1', n: 1, reason: 'saved', applied: true, rev: 1 }])
  assert.equal(tab.client.revOf('documents', 'd1'), 2)
  assert.equal(server.calls.mutations.flat().length, sent, 'nothing was sent back for server-owned records')
  await tab.client.reached('documents', 'd1', 1)
  tab.client.stop()
})

test('a field the server adds to a new record shows in the tab that made it, and is not sent back', async () => {
  const server = fakeServer({ stamp: 'at' })
  const tab = open(server)
  await tab.client.start()
  await settled(tab.client)
  tab.store.update(s => ({ projects: [...s.projects, { id: 'p1', name: 'One' }] }))
  await settled(tab.client)
  assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'One', at: 'server time' }])
  tab.store.update(s => ({ projects: s.projects.map(p => ({ ...p, name: 'Two' })) }))
  await settled(tab.client)
  assert.deepEqual(server.calls.mutations.flat().filter(m => m.collection === 'projects').map(m => [m.op, m.data]), [['put', { id: 'p1', name: 'One' }], ['patch', { name: 'Two' }]])
  tab.client.stop()
})

const channelRecords = () => [
  { collection: 'activity', id: 'act-in1', data: { issue: 'ADV-7', kind: 'event', who: null, text: 'created the issue from an email', at: '2026-12-17T09:00:00.000Z', attach: [{ fileId: 'f1', path: 'brief.pdf', name: 'brief.pdf' }], source: { kind: 'email', from: 'ana@client.co', name: 'Ana Ruiz' } } },
  { collection: 'activity', id: 'act-run1', data: { issue: 'ADV-7', kind: 'comment', who: 'legan', text: 'The brief is ready.', at: '2026-12-17T09:05:00.000Z', replies: [], attach: [], session: 'ch-in1', run: 'run1' } },
  { collection: 'activity', id: 'act-run1-document', data: { issue: 'ADV-7', kind: 'comment', who: 'legan', text: 'Saved the document.', at: '2026-12-17T09:05:01.000Z', replies: [], attach: [], session: 'ch-in1', run: 'run1', document: 'doc-run1', version: 1 } },
  { collection: 'activity', id: 'act-in2', data: { issue: 'ADV-7', kind: 'comment', who: null, text: 'Can you add the budget?', at: '2026-12-17T09:20:00.000Z', replies: [], attach: [], source: { kind: 'telegram', from: '@ana', name: 'Ana Ruiz' } } },
  { collection: 'activity', id: 'ADV-7', data: { value: [{ id: 'act-me1', kind: 'comment', who: 'mv', text: 'Looks good', at: '2026-12-17T09:10:00.000Z', replies: [] }] } },
  { collection: 'activity', id: 'act-in3', data: { issue: 'ADV-8', kind: 'event', who: null, text: 'created the issue from a Telegram message', at: '2026-12-17T08:00:00.000Z', attach: [], source: { kind: 'telegram', from: '@ana', name: 'Ana Ruiz' } } },
]

const seedRecords = (server: FakeServer, list: Seed[]) => server.mutate(list.map((r, i) => ({ mutationId: `seed-${i}`, op: 'put' as const, ...r })))
const ids = (list: readonly Row[] | undefined) => list!.map(a => a.id)

test('server activity records fold onto their work item by time, and loading them sends nothing back', async () => {
  const server = fakeServer()
  seedRecords(server, channelRecords())
  const { client, store } = open(server, fakeStore(base()), { defaults: () => ({}) })
  await client.start()
  await settled(client)

  const activity = store.getState().activity
  assert.deepEqual(Object.keys(activity).sort(), ['ADV-7', 'ADV-8'], 'no act- record becomes a key of its own')
  assert.deepEqual(ids(activity['ADV-7']), ['act-in1', 'act-run1', 'act-run1-document', 'act-me1', 'act-in2'])
  assert.deepEqual(ids(activity['ADV-8']), ['act-in3'])
  assert.deepEqual(activity['ADV-7']![2], { id: 'act-run1-document', ...channelRecords()[2]!.data })

  server.mutate([{ mutationId: 'srv-run2', op: 'put', collection: 'activity', id: 'act-run2', data: { issue: 'ADV-7', kind: 'comment', who: 'legan', text: 'Added the budget.', at: '2026-12-17T09:25:00.000Z', replies: [], attach: [], session: 'ch-in1', run: 'run2' } }])
  await settled(client)
  assert.deepEqual(ids(store.getState().activity['ADV-7']), ['act-in1', 'act-run1', 'act-run1-document', 'act-me1', 'act-in2', 'act-run2'])
  assert.equal(server.calls.mutations.flat().length, 0, 'the fold never writes')
  client.stop()
})

const lineOf = (id: string, kind: string, text: string): Row => ({ id, kind, text, replies: [] })
const onMine = (change: Row) => (list: Row[]) => list.map(row => (row.id === 'act-me1' ? { ...row, ...change } : row))
const WAITS: Record<string, [(list: Row[]) => Row[], Record<string, unknown>[]]> = {
  'only a history line': [list => list, [{ collection: 'activity', history: true }]],
  'a reply to a saved comment': [onMine({ replies: [{ id: 'r', text: 'Yes' }] }), [{ collection: 'comments' }]],
  'an edit of a saved comment': [onMine({ text: 'Looks better' }), [{ collection: 'comments' }]],
  'a reaction on a saved comment': [onMine({ reactions: { '👍': ['mv'] } }), [{ collection: 'reactions' }]],
  'a saved comment deleted': [list => list.filter(row => row.id !== 'act-me1'), [{ collection: 'deletedComments' }]],
  'a saved comment deleted and a new one': [list => [...list.filter(row => row.id !== 'act-me1'), lineOf('act-n', 'comment', 'Two more cups')], [{ collection: 'comments' }, { collection: 'deletedComments' }]],
  'a new comment': [list => [...list, lineOf('act-n', 'comment', 'Two more cups')], [{ collection: 'comments' }]],
  'a new comment and a reply to a saved one': [list => [...onMine({ replies: [{ id: 'r', text: 'Yes' }] })(list), lineOf('act-n', 'comment', 'Two more cups')], [{ collection: 'comments' }]],
}
for (const [name, [change, expected]] of Object.entries(WAITS)) test(`what waits beside a changed status: ${name}`, async () => {
  const server = fakeServer()
  seedRecords(server, channelRecords())
  const { client, store } = open(server, fakeStore(base()), { defaults: () => ({}) })
  await client.start()
  await settled(client)
  store.update(s => ({ activity: { ...s.activity, 'ADV-7': change([...s.activity['ADV-7']!, lineOf('act-h', 'event', 'changed the status')]) } }))
  assert.deepEqual(client.waiting(), expected.map(item => ({ id: 'ADV-7', ...item })))
  await settled(client)
  assert.deepEqual(client.waiting(), [])
  client.stop()
})

test('an edit to a server comment patches only that record, and an own comment writes only the work item record', async () => {
  const server = fakeServer()
  seedRecords(server, channelRecords())
  const { client, store } = open(server, fakeStore(base()), { defaults: () => ({}) })
  await client.start()
  await settled(client)
  const edit = (issue: string, fn: (list: Row[]) => Row[]) => store.update(s => ({ activity: { ...s.activity, [issue]: fn(s.activity[issue]!) } }))
  const sent = () => server.calls.mutations.flat().map(m => [m.op, m.collection, m.id, m.data])

  edit('ADV-7', list => list.map(a => (a.id === 'act-run1' ? { ...a, reactions: { '👍': ['mv'] } } : a)))
  await settled(client)
  assert.deepEqual(sent(), [['patch', 'activity', 'act-run1', { reactions: { '👍': ['mv'] } }]])
  assert.equal(server.records.get('activity/act-run1').data.text, 'The brief is ready.')

  server.calls.mutations.length = 0
  const reply = { id: 'act-r1', who: 'mv', text: 'Thanks Ana', at: '2026-12-17T09:21:00.000Z', attach: [] }
  edit('ADV-7', list => list.map(a => (a.id === 'act-in2' ? { ...a, replies: [reply] } : a)))
  await settled(client)
  assert.deepEqual(sent(), [['patch', 'activity', 'act-in2', { replies: [reply] }]])

  server.calls.mutations.length = 0
  const mine = { id: 'act-me2', kind: 'comment', who: 'mv', text: 'Sending it now', at: '2026-12-17T09:30:00.000Z', replies: [] }
  edit('ADV-7', list => [...list, mine])
  await settled(client)
  assert.deepEqual(sent(), [['put', 'activity', 'ADV-7', { value: [channelRecords()[4]!.data.value![0], mine] }]])

  server.calls.mutations.length = 0
  const first = { id: 'act-me3', kind: 'comment', who: 'mv', text: 'On it', at: '2026-12-17T08:30:00.000Z', replies: [] }
  edit('ADV-8', list => [...list, first])
  await settled(client)
  assert.deepEqual(sent(), [['put', 'activity', 'ADV-8', { value: [first] }]])
  assert.deepEqual(ids(store.getState().activity['ADV-8']), ['act-in3', 'act-me3'])
  client.stop()

  const again = open(server, fakeStore(base()), { defaults: () => ({}) })
  await again.client.start()
  await settled(again.client)
  const reloaded = again.store.getState().activity
  assert.deepEqual(ids(reloaded['ADV-7']), ['act-in1', 'act-run1', 'act-run1-document', 'act-me1', 'act-in2', 'act-me2'])
  assert.deepEqual(reloaded['ADV-7']![1]!.reactions, { '👍': ['mv'] })
  assert.deepEqual(reloaded['ADV-7']![4]!.replies, [reply])
  assert.deepEqual(ids(reloaded['ADV-8']), ['act-in3', 'act-me3'])
  again.client.stop()
})

test('project splits a work item feed into its own record and one record per server item', () => {
  const server = { id: 'act-run1', issue: 'ADV-7', kind: 'comment', who: 'legan', text: 'Done', at: '2026-12-17T09:05:00.000Z' }
  const mine = { id: 'act-me1', kind: 'comment', who: 'mv', text: 'Hi', at: '2026-12-17T09:10:00.000Z' }
  const out = [...project('activity', { 'ADV-7': [server, mine] }).values()].map(e => [e.collection, e.id, e.data])
  assert.deepEqual(out, [
    ['activity', 'act-run1', { issue: 'ADV-7', kind: 'comment', who: 'legan', text: 'Done', at: '2026-12-17T09:05:00.000Z' }],
    ['activity', 'ADV-7', { value: [mine] }],
  ])
  assert.deepEqual(changes('activity', { 'ADV-7': [server] }, { 'ADV-7': [{ ...server, text: 'Done, edited' }] }).map(c => [c.op, c.id, c.data]), [['patch', 'act-run1', { text: 'Done, edited' }]])
  assert.deepEqual(changes('activity', { 'ADV-7': [] }, { 'ADV-7': [] }), [])
})

const notice = (id: string, at: string, extra: Data = {}) => ({ collection: 'inbox', id, data: { issue: null, session: id, run: `run-${id}`, who: 'legan', kind: 'agent', line: 'Legan finished working on this', at, read: false, archived: false, snoozed: null, ...extra } })

test('Inbox rows the server writes show newest first with the unread count, and the count is never sent', async () => {
  const server = fakeServer()
  seedRecords(server, [
    notice('ses-old', '2026-12-18T08:00:00.000Z', { read: true }),
    notice('ses-mid', '2026-12-18T09:00:00.000Z'),
    { collection: 'storeOrder', id: 'inbox', data: { ids: ['ses-old', 'ses-mid'] } },
  ])
  const { client, store } = open(server, fakeStore({ ...base(), inbox: [], inboxUnread: 0 }), { defaults: () => ({}) })
  await client.start()
  await settled(client)
  assert.deepEqual(ids(store.getState().inbox), ['ses-mid', 'ses-old'])
  assert.equal(store.getState().inboxUnread, 1)

  server.mutate([{ mutationId: 'srv-old', ...notice('ses-old', '2026-12-18T10:00:00.000Z', { line: 'Legan needs your input' }), op: 'put' }])
  await settled(client)
  assert.deepEqual(ids(store.getState().inbox), ['ses-old', 'ses-mid'])
  assert.equal(store.getState().inboxUnread, 2)

  store.update(s => ({ inbox: s.inbox.map(n => n.id === 'ses-old' ? { ...n, read: true } : n), inboxUnread: 1 }))
  await settled(client)
  const sent = server.calls.mutations.flat()
  assert.deepEqual(sent.filter(m => m.collection === 'inbox').map(m => [m.op, m.id, m.data]), [['patch', 'ses-old', { read: true }]])
  assert.equal(sent.some(m => m.id === 'inboxUnread'), false)
  assert.equal(store.getState().inboxUnread, 1)
  client.stop()
})

test('a server change landing between an Inbox edit and its answer shows in the row whichever of the answer and the stream comes first, and an edit made meanwhile stays', async () => {
  for (const streamFirst of [false, true]) {
    const server = fakeServer()
    seedRecords(server, [
      notice('ses-a', '2026-12-18T08:00:00.000Z', { outcome: 'waiting_input', line: 'Legan needs your input' }),
      { collection: 'storeOrder', id: 'inbox', data: { ids: ['ses-a'] } },
    ])
    const store = fakeStore({ ...base(), inbox: [], inboxUnread: 0 })
    const quiet: Source[] = []
    const fetch = async (url: string, init?: Init) => {
      if (url.endsWith('/sync/mutations') && (JSON.parse(init!.body as string) as MutationsBody).mutations.some(m => m.collection === 'inbox' && m.data?.read) && !quiet.length) {
        quiet.push(...server.sources)
        server.sources.clear()
        server.mutate([{ mutationId: 'srv-working', op: 'patch', collection: 'inbox', id: 'ses-a', data: { outcome: 'working', line: 'Legan is working on this' } }])
        if (streamFirst) for (const source of quiet.splice(0)) {
          server.sources.add(source)
          source.follow()
        }
        await tick()
        store.update(s => ({ inbox: s.inbox.map(n => n.id === 'ses-a' ? { ...n, snoozed: '2026-12-19T09:00:00.000Z' } : n) }))
      }
      return server.fetch(url, init)
    }
    const { client } = open(server, store, { defaults: () => ({}), fetch })
    await client.start()
    await settled(client)
    store.update(s => ({ inbox: s.inbox.map(n => n.id === 'ses-a' ? { ...n, read: true } : n) }))
    await settled(client)
    const row = () => { const { outcome, line, read, snoozed } = store.getState().inbox[0]!; return { outcome, line, read, snoozed } }
    const shown = { outcome: 'working', line: 'Legan is working on this', read: true, snoozed: '2026-12-19T09:00:00.000Z' }
    assert.deepEqual(row(), shown, `answer ${streamFirst ? 'after' : 'before'} the stream`)
    for (const source of quiet.splice(0)) {
      server.sources.add(source)
      source.follow()
    }
    await settled(client)
    assert.deepEqual(row(), shown)
    assert.deepEqual(server.records.get('inbox/ses-a').data, { ...notice('ses-a', '2026-12-18T08:00:00.000Z').data, ...shown })
    client.stop()
  }
})

type SaveInput = { requestId: string; baseRev?: number; title?: unknown; body?: unknown; slides?: unknown; newVersion?: boolean }

type SaveAnswer = { status: string; rev: number; version: { n: number } }

type SaveOptions = { keepalive?: boolean }

function saveRoute(server: FakeServer) {
  const versions: { id: string; reason: string; rev: number | undefined; content: unknown }[] = []
  const answers = new Map<string, SaveAnswer>()
  const saves: { id: string; baseRev: number | undefined; keepalive: boolean; title: unknown }[] = []
  const gate: { hold: Promise<unknown> | null; offline?: boolean } = { hold: null }
  const save = async (id: string, input: SaveInput, options: SaveOptions = {}): Promise<SaveAnswer> => {
    saves.push({ id, baseRev: input.baseRev, keepalive: !!options.keepalive, title: input.title })
    if (gate.hold) await gate.hold
    if (gate.offline) throw Object.assign(new TypeError('offline'), { code: 'network' })
    if (answers.has(input.requestId)) return answers.get(input.requestId)!
    const row = server.records.get(`documents/${id}`)
    const field = 'slides' in input ? 'slides' : 'body'
    let answer: SaveAnswer
    if (input.baseRev !== row.rev) {
      versions.push({ id, reason: 'conflict', rev: input.baseRev, content: input[field] })
      answer = { status: 'conflict', rev: row.rev, version: { n: versions.length } }
    } else {
      const [done] = server.mutate([{ mutationId: `documents:${input.requestId}`, op: 'patch', collection: 'documents', id, baseRev: row.rev, data: { [field]: input[field], ...(input.title ? { title: input.title } : {}) } }]) as unknown as [{ record: { rev: number } }]
      versions.push({ id, reason: 'saved', rev: done.record.rev, content: input[field] })
      answer = { status: 'saved', rev: done.record.rev, version: { n: versions.length } }
    }
    answers.set(input.requestId, answer)
    return answer
  }
  return { api: { documents: { save } }, versions, saves, gate }
}

function memoryStorage() {
  const map = new Map<string, string>()
  return { map, get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => (map.has(k) ? map.get(k)! : null), setItem: (k: string, v: unknown) => map.set(k, String(v)), removeItem: (k: string) => map.delete(k) }
}

type Route = ReturnType<typeof saveRoute>

type MemoryStorage = ReturnType<typeof memoryStorage>

async function documentTab(server: FakeServer, route: Route, { storage = memoryStorage(), docs }: { storage?: MemoryStorage; docs?: Row[] } = {}) {
  const tab = open(server, undefined, { fetch: (url: string, init?: Init) => server.fetch(url, init) })
  await tab.client.start()
  if (docs) {
    tab.store.update(() => ({ documents: docs }))
    await settled(tab.client)
  }
  const events: SaveEvent[] = []
  const saver = createSaver({ client: tab.client, api: route.api, emit: e => events.push(e), setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  const edit = (id: string, changes: Row) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  return { ...tab, saver, events, storage, edit }
}

const realConflicts = (route: Route) => route.versions.filter(v => v.reason === 'conflict')

test('a document typed in bursts, with its metadata and title changing between them, saves with no conflict', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const tab = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['one'], touched: 1 })
  await settled(tab.client)
  tab.edit('d', { body: ['one', 'two'], touched: 2 })
  await settled(tab.client)
  tab.edit('d', { title: 'Plan 2' })
  await settled(tab.client)
  tab.edit('d', { body: ['one', 'two', 'three'], touched: 3 })
  await settled(tab.client)
  const answer = await tab.saver.save('d')
  await settled(tab.client)
  assert.equal(answer!.status, 'saved')
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/d').data.body, ['one', 'two', 'three'])
  assert.equal(server.records.get('documents/d').data.title, 'Plan 2')
  assert.equal(server.records.get('documents/d').data.touched, 3, 'the waiting metadata is sent after the save')
  tab.saver.stop()
  tab.client.stop()
})

test('a deck edited twice, each edit writing updatedAt, saves with no conflict', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const tab = await documentTab(server, route, { docs: [{ id: 'k', kind: 'deck', title: 'Deck', slides: ['s1'] }] })
  tab.edit('k', { slides: ['s1', 's2'], updatedAt: 'a' })
  await settled(tab.client)
  tab.edit('k', { slides: ['s1', 's2', 's3'], updatedAt: 'b' })
  await settled(tab.client)
  assert.equal((await tab.saver.save('k'))!.status, 'saved')
  await settled(tab.client)
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/k').data.slides, ['s1', 's2', 's3'])
  tab.saver.stop()
  tab.client.stop()
})

test('typing while a save is slow keeps the next save on the right base', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const tab = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['one'], touched: 1 })
  await settled(tab.client)
  let open!: () => void
  route.gate.hold = new Promise<void>(resolve => { open = resolve })
  const first = tab.saver.save('d')
  await tick()
  tab.edit('d', { body: ['one', 'two'], touched: 2 })
  await settled(tab.client)
  route.gate.hold = null
  open()
  assert.equal((await first)!.status, 'saved')
  assert.equal((await tab.saver.save('d'))!.status, 'saved')
  await settled(tab.client)
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/d').data.body, ['one', 'two'])
  tab.saver.stop()
  tab.client.stop()
})

test('leaving the page right after typing sends one keepalive save on the server’s own base', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const tab = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['one'], touched: 1 })
  await settled(tab.client)
  tab.edit('d', { title: 'Plan 2' })
  tab.edit('d', { body: ['one', 'two'] })
  await tab.saver.hide()
  assert.deepEqual(route.saves.map(s => [s.keepalive, s.baseRev, s.title]), [[true, 1, 'Plan 2']], 'the metadata patch waited, so the base is the rev the server holds')
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/d').data.body, ['one', 'two'])
  assert.equal(server.records.get('documents/d').data.title, 'Plan 2', 'the waiting title rides with the save')
  tab.saver.stop()
  tab.client.stop()
})

test('leaving while a change to that document is still unanswered keeps the text in the browser, and the next load saves it', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const tab = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: [] }] })
  const fetch = server.fetch
  let lost = null
  server.fetch = async (url: string, init?: Init) => {
    if (url.endsWith('/sync/mutations')) return new Promise(() => { lost = init })
    return fetch(url, init)
  }
  tab.edit('d', { pinned: true })
  await tick()
  tab.edit('d', { body: ['typed'] })
  await tab.saver.hide()
  assert.ok(lost, 'the pin is in flight when the page goes')
  assert.deepEqual(route.saves, [], 'no save races the unanswered change')
  assert.equal([...storage.map.keys()].length, 1)
  tab.saver.stop()
  tab.client.stop()
  server.fetch = fetch

  const next = await documentTab(server, route, { storage })
  const restored = await next.saver.restore()
  assert.deepEqual(restored, ['d'])
  assert.deepEqual(next.events.map(e => e.status), ['restored'])
  assert.equal((await next.saver.save('d'))!.status, 'saved')
  assert.deepEqual(server.records.get('documents/d').data.body, ['typed'])
  assert.deepEqual(realConflicts(route), [])
  assert.equal(storage.map.size, 0)
  next.saver.stop()
  next.client.stop()
})

test('leaving while offline keeps the text in the browser; the next load drops it when the server already has it', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const tab = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['typed'] })
  route.gate.offline = true
  await tab.saver.hide()
  assert.equal(storage.map.size, 1, 'a failed keepalive save leaves the copy')
  route.gate.offline = false
  tab.saver.stop()
  tab.client.stop()

  const next = await documentTab(server, route, { storage })
  assert.deepEqual(await next.saver.restore(), ['d'])
  assert.equal((await next.saver.save('d'))!.status, 'saved')
  next.saver.stop()
  next.client.stop()

  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'old', baseRev: 1, content: { body: ['typed'] }, base: 'x', at: 1 } }))
  const third = await documentTab(server, route, { storage })
  assert.deepEqual(await third.saver.restore(), [])
  assert.deepEqual(third.events, [])
  assert.equal(storage.map.size, 0)
  third.saver.stop()
  third.client.stop()
})

test('a real conflict is still caught: content saved elsewhere never moves the base, and a copy left behind never goes back over newer content', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const mine = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: ['v1'] }] })
  const theirs = await documentTab(server, route, { storage: memoryStorage() })
  mine.edit('d', { body: ['mine'] })
  theirs.edit('d', { body: ['theirs'] })
  assert.equal((await theirs.saver.save('d'))!.status, 'saved')
  await settled(mine.client)
  assert.equal(mine.client.held('documents', 'd')!.baseRev, 1, 'the base did not follow their content')
  const answer = await mine.saver.save('d')
  assert.equal(answer!.status, 'conflict')
  assert.deepEqual(mine.events.map(e => e.status), ['conflict'], 'the person is told')
  assert.deepEqual(realConflicts(route).map(v => v.content), [['mine']], 'their edit is kept as a conflict version')
  assert.deepEqual(server.records.get('documents/d').data.body, ['theirs'])
  mine.saver.stop()
  mine.client.stop()

  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['left behind'] }, base: 'stale', at: 1 } }))
  const next = await documentTab(server, route, { storage })
  await next.saver.restore()
  assert.deepEqual(server.records.get('documents/d').data.body, ['theirs'], 'nothing was put back over newer content')
  assert.equal(next.client.held('documents', 'd'), null)
  assert.deepEqual(next.events.map(e => e.status), ['conflict'])
  assert.deepEqual(realConflicts(route).at(-1)!.content, ['left behind'], 'the copy is kept as a conflict version')
  next.saver.stop()
  next.client.stop()
  theirs.saver.stop()
  theirs.client.stop()
})

test('a save from another tab landing while a burst is still in the editor buffer becomes a conflict, never an overwrite', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const mine = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: ['v1'] }] })
  const theirs = await documentTab(server, route, { storage: memoryStorage() })
  mine.client.pin('documents', 'd')
  theirs.edit('d', { body: ['theirs'] })
  assert.equal((await theirs.saver.save('d'))!.status, 'saved')
  await settled(mine.client)
  const flushed = { body: ['v1', 'mine'], touched: 2 }
  mine.client.arm('documents', 'd', flushed)
  mine.edit('d', flushed)
  mine.client.unpin('documents', 'd')
  await settled(mine.client)
  assert.equal(mine.client.held('documents', 'd')!.baseRev, 1, 'the base is where the burst started')
  assert.deepEqual(mine.client.held('documents', 'd')!.base['body'], ['v1'])
  const answer = await mine.saver.save('d')
  assert.equal(answer!.status, 'conflict')
  assert.deepEqual(mine.events.map(e => e.status), ['conflict'], 'the person is told')
  assert.deepEqual(realConflicts(route).map(v => v.content), [['v1', 'mine']])
  assert.deepEqual(server.records.get('documents/d').data.body, ['theirs'])
  for (const tab of [mine, theirs]) { tab.saver.stop(); tab.client.stop() }
})

test('an agent edit landing while a burst is still in the editor buffer becomes a conflict, never an overwrite', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const mine = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: ['v1'] }] })
  mine.client.pin('documents', 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['v1', 'agent section'] } }])
  await settled(mine.client)
  const flushed = { body: ['v1', 'mine'] }
  mine.client.arm('documents', 'd', flushed)
  mine.edit('d', flushed)
  mine.client.unpin('documents', 'd')
  assert.equal((await mine.saver.save('d'))!.status, 'conflict')
  assert.deepEqual(server.records.get('documents/d').data.body, ['v1', 'agent section'])
  assert.deepEqual(realConflicts(route).map(v => v.content), [['v1', 'mine']])
  mine.saver.stop()
  mine.client.stop()
})

test('a burst with only its own changes or someone else’s title landing meanwhile saves with no conflict', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const mine = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: ['v1'] }] })
  const theirs = await documentTab(server, route, { storage: memoryStorage() })
  mine.client.pin('documents', 'd')
  mine.edit('d', { pinned: true })
  await settled(mine.client)
  theirs.edit('d', { title: 'Plan 2' })
  await settled(theirs.client)
  await settled(mine.client)
  const flushed = { body: ['v1', 'mine'], touched: 2 }
  mine.client.arm('documents', 'd', flushed)
  mine.edit('d', flushed)
  mine.client.unpin('documents', 'd')
  assert.equal((await mine.saver.save('d'))!.status, 'saved')
  await settled(mine.client)
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/d').data.body, ['v1', 'mine'])
  assert.equal(server.records.get('documents/d').data.title, 'Plan 2')
  mine.client.pin('documents', 'd')
  mine.client.unpin('documents', 'd')
  const more = { body: ['v1', 'mine', 'more'] }
  mine.client.arm('documents', 'd', more)
  mine.edit('d', more)
  assert.equal((await mine.saver.save('d'))!.status, 'saved', 'a burst that changed nothing leaves no pin behind')
  for (const tab of [mine, theirs]) { tab.saver.stop(); tab.client.stop() }
})

test('leaving while the last save is answered but not yet seen on the stream sends the new text on the answered rev', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const tab = await documentTab(server, route, { docs: [{ id: 'd', title: 'Plan', body: [] }] })
  for (const source of server.sources) source.follow = () => {}
  tab.edit('d', { body: ['one'], touched: 1 })
  await settled(tab.client)
  const first = tab.saver.save('d')
  await waitFor(() => route.versions.length === 1)
  await tick()
  tab.edit('d', { body: ['one', 'two'] })
  void tab.saver.hide()
  await waitFor(() => route.versions.length === 2)
  assert.deepEqual(route.saves.map(s => [s.keepalive, s.baseRev]), [[false, 1], [true, 2]])
  assert.deepEqual(realConflicts(route), [])
  assert.deepEqual(server.records.get('documents/d').data.body, ['one', 'two'])
  tab.saver.stop()
  tab.client.stop()
  void first
})

test('leaving while the last save is unanswered keeps newer text in the browser, and the next load puts it back on the saved content', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const tab = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['one'] })
  await settled(tab.client)
  let open!: () => void
  route.gate.hold = new Promise<void>(resolve => { open = resolve })
  const first = tab.saver.save('d')
  await tick()
  tab.edit('d', { body: ['one', 'two'] })
  await tab.saver.hide()
  assert.equal(route.saves.length, 1, 'no second save races the unanswered one')
  route.gate.hold = null
  open()
  await first
  tab.saver.stop()
  tab.client.stop()
  assert.deepEqual(server.records.get('documents/d').data.body, ['one'])

  const next = await documentTab(server, route, { storage })
  assert.deepEqual(await next.saver.restore(), ['d'])
  assert.equal((await next.saver.save('d'))!.status, 'saved')
  assert.deepEqual(server.records.get('documents/d').data.body, ['one', 'two'])
  assert.deepEqual(realConflicts(route), [])
  next.saver.stop()
  next.client.stop()
})

test('a copy kept when the tab was only hidden is cleared by the next save, so it never comes back as a conflict', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const tab = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: [] }] })
  tab.edit('d', { body: ['one'] })
  route.gate.offline = true
  await tab.saver.hide()
  route.gate.offline = false
  assert.equal(storage.map.size, 1)
  tab.edit('d', { body: ['one', 'two'] })
  assert.equal((await tab.saver.save('d'))!.status, 'saved')
  assert.equal(storage.map.size, 0)
  tab.saver.stop()
  tab.client.stop()

  const next = await documentTab(server, route, { storage })
  assert.deepEqual(await next.saver.restore(), [])
  assert.deepEqual(realConflicts(route), [])
  next.saver.stop()
  next.client.stop()
})

test('a copy left after another tab changed the content comes back as a conflict, never over their content', async () => {
  const server = fakeServer({ strict: { documents: ['body', 'slides'] } })
  const route = saveRoute(server)
  const storage = memoryStorage()
  const tab = await documentTab(server, route, { storage, docs: [{ id: 'd', title: 'Plan', body: ['v1'] }] })
  tab.edit('d', { body: ['mine'], touched: 1 })
  await settled(tab.client)
  const row = server.records.get('documents/d')
  server.mutate([{ mutationId: 'documents:other', op: 'patch', collection: 'documents', id: 'd', baseRev: row.rev, data: { body: ['theirs'] } }])
  await settled(tab.client)
  assert.deepEqual(tab.client.held('documents', 'd')!.base, { body: ['v1'] }, 'the copy remembers the content it started from')
  route.gate.offline = true
  await tab.saver.hide()
  route.gate.offline = false
  tab.saver.stop()
  tab.client.stop()

  const next = await documentTab(server, route, { storage })
  await next.saver.restore()
  assert.deepEqual(server.records.get('documents/d').data.body, ['theirs'])
  assert.equal(next.client.held('documents', 'd'), null)
  assert.deepEqual(next.events.map(e => e.status), ['conflict'])
  assert.deepEqual(realConflicts(route).map(v => v.content), [['mine']])
  next.saver.stop()
  next.client.stop()
})

test('putting back a record that was deleted before this page loaded brings it back, and a deleted default stays deleted', async () => {
  const server = fakeServer()
  seedRecords(server, [{ collection: 'documents', id: 'gone', data: { id: 'gone', title: 'Gone', body: ['kept'] } }])
  server.mutate([{ mutationId: 'del-gone', op: 'delete', collection: 'documents', id: 'gone' }])
  const tab = open(server)
  await tab.client.start()
  await settled(tab.client)
  tab.store.update(s => ({ documents: [{ id: 'gone', title: 'Gone', body: ['kept'] }, ...s.documents] }))
  await settled(tab.client)
  assert.equal(server.records.get('documents/gone').deleted, false)
  assert.deepEqual(server.records.get('documents/gone').data.body, ['kept'])
  assert.deepEqual(tab.client.unresolvedConflicts(), [])
  tab.client.stop()
})

test('a snoozed Inbox row leaves the unread count until its wake time, then counts again with no server change', async () => {
  const server = fakeServer()
  const soon = new Date(Date.now() + 150).toISOString()
  seedRecords(server, [notice('ses-sleep', '2026-12-18T08:00:00.000Z', { snoozed: soon }), notice('ses-old', '2026-12-18T07:00:00.000Z', { snoozed: 'Tomorrow' })])
  const { client, store } = open(server, fakeStore({ ...base(), inbox: [], inboxUnread: 0 }), { defaults: () => ({}) })
  await client.start()
  await settled(client)
  assert.equal(store.getState().inboxUnread, 1, 'an old label snoozes nothing, a future time does')
  const deadline = Date.now() + 5000
  while (store.getState().inboxUnread !== 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(store.getState().inboxUnread, 2)
  assert.equal(server.calls.mutations.flat().some(m => m.id === 'inboxUnread'), false)
  client.stop()
})

test('unrelated local changes leave the Inbox alone and both snoozed rows still wake up', async t => {
  const now = Date.parse('2026-12-18T09:00:00.000Z')
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const server = fakeServer()
  const at = (delay: number) => new Date(now + delay).toISOString()
  seedRecords(server, [notice('one', at(-100), { snoozed: at(1000) }), notice('two', at(-200), { snoozed: at(2000) })])
  const { client, store } = open(server, fakeStore({ ...base(), inbox: [], inboxUnread: 0 }), { defaults: () => ({}) })
  t.after(() => client.stop())
  await client.start()
  let reads = 0
  store.update(s => ({ inbox: s.inbox.map(row => ({ ...row, get snoozed() { reads++; return row.snoozed } })) }))
  assert.ok(reads > 0)
  reads = 0
  store.update({ route: '/another' })
  assert.equal(reads, 0)
  assert.equal(store.getState().inboxUnread, 0)
  t.mock.timers.tick(1050)
  assert.equal(store.getState().inboxUnread, 1)
  t.mock.timers.tick(1000)
  assert.equal(store.getState().inboxUnread, 2)
  assert.deepEqual(server.calls.mutations, [])
})

function statusesOf(store: Store) {
  return store.updates.filter(u => 'remote' in u).map(u => u.remote!.status)
}

function heldReady(server: FakeServer) {
  const waiting: (() => void)[] = []
  class Held extends server.EventSource {
    declare static hold: boolean
    declare static release: () => void
    override emit(type: string, data: unknown, id?: string) {
      if (type === 'ready' && Held.hold) return void waiting.push(() => super.emit(type, data, id))
      super.emit(type, data, id)
    }
  }
  Held.hold = false
  Held.release = () => {
    Held.hold = false
    for (const fn of waiting.splice(0)) fn()
  }
  return Held
}

test('the sync status reaches the store, and data shown from the cache reads as not live until the stream is ready', async () => {
  const server = fakeServer()
  let release!: () => void
  const gate = new Promise<void>(resolve => (release = resolve))
  const fetch = async (url: string, init: Init = {}) => {
    if (url.endsWith('/sync/snapshot')) await gate
    return server.fetch(url, init)
  }
  const cache = { read: async () => ({ seq: 0, records: [{ collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Cached' }, rev: 1, deleted: false }] }), write: async () => {} }
  const tab = open({ ...server, fetch }, fakeStore(base()), { cache })
  await tab.client.start()
  assert.deepEqual(tab.store.getState().projects, [{ id: 'p1', name: 'Cached' }])
  assert.equal(tab.store.getState().remote.status, 'starting')
  release()
  await waitFor(() => tab.store.getState().remote.status === 'live')
  assert.deepEqual(statusesOf(tab.store), ['starting', 'connecting', 'live'])

  server.EventSource.opened.at(-1)!.fail()
  await waitFor(() => tab.store.getState().remote.status === 'live')
  assert.deepEqual(statusesOf(tab.store).slice(3), ['connecting', 'live'])
  tab.client.stop()
  assert.equal(tab.store.getState().remote.status, 'stopped')
})

test('a resync reads as connecting while the snapshot reloads, not live', async () => {
  const server = fakeServer()
  let gate: PromiseWithResolvers<void> | null = null
  const fetch = async (url: string, init: Init = {}) => {
    if (url.endsWith('/sync/snapshot') && gate) await gate.promise
    return server.fetch(url, init)
  }
  const { client, store } = open({ ...server, fetch })
  await client.start()
  await settled(client)
  assert.equal(store.getState().remote.status, 'live')
  gate = Promise.withResolvers<void>()
  server.EventSource.opened.at(-1)!.emit('resync', {})
  await tick()
  assert.equal(store.getState().remote.status, 'connecting')
  gate.resolve()
  await waitFor(() => store.getState().remote.status === 'live')
  client.stop()
})

test('after a failed send, the status returns to live only once a stream has said ready', async () => {
  const server = fakeServer()
  const EventSource = heldReady(server)
  const { client, store } = open({ ...server, EventSource })
  await client.start()
  await settled(client)
  assert.equal(store.getState().remote.status, 'live')
  EventSource.hold = true
  server.EventSource.opened.at(-1)!.fail()
  await tick()
  server.calls.failNext = 1
  store.update(s => ({ projects: [...s.projects, { id: 'p-new', name: 'New' }] }))
  await settled(client)
  assert.equal(server.records.get('projects/p-new').data.name, 'New')
  assert.notEqual(store.getState().remote.status, 'live')
  assert.ok(statusesOf(store).includes('offline'))
  EventSource.release()
  await waitFor(() => store.getState().remote.status === 'live')
  client.stop()
})

function fakeClock() {
  let at = 1_000_000
  let tick: (() => void) | null = null
  let period = 0
  let wake: (() => void) | null = null
  return {
    now: () => at,
    every: (fn: () => void, ms: number) => ((tick = fn), (period = ms), () => (tick = null)),
    visible: (fn: () => void) => ((wake = fn), () => (wake = null)),
    advance(ms: number) {
      const end = at + ms
      while (tick && at + period <= end) {
        at += period
        tick()
      }
      at = end
    },
    sleep(ms: number) {
      at += ms
    },
    wake: () => wake?.(),
  }
}

test('a stream that stays open but silent for 45 seconds leaves live and reconnects from its cursor', async () => {
  const server = fakeServer()
  const clock = fakeClock()
  const { client, store } = open(server, fakeStore(base()), clock)
  await client.start()
  await settled(client)
  const first = server.EventSource.opened.at(-1)!
  assert.equal(client.status, 'live')
  clock.advance(40_000)
  assert.equal(client.status, 'live')
  assert.equal(server.EventSource.opened.at(-1), first)
  clock.advance(5_000)
  assert.equal(client.status, 'connecting')
  assert.equal(first.closed, true)
  await waitFor(() => client.status === 'live')
  const second = server.EventSource.opened.at(-1)!
  assert.notEqual(second, first)
  assert.equal(second.after, client.cursor)
  assert.deepEqual(statusesOf(store).slice(-2), ['connecting', 'live'])
  client.stop()
})

test('a stream that pings every 15 seconds stays live for five minutes on one connection', async () => {
  const server = fakeServer()
  const clock = fakeClock()
  const { client, store } = open(server, fakeStore(base()), clock)
  await client.start()
  await settled(client)
  const first = server.EventSource.opened.at(-1)!
  const before = statusesOf(store).length
  for (let i = 0; i < 20; i++) {
    clock.advance(15_000)
    first.emit('ping', {})
  }
  assert.equal(client.status, 'live')
  assert.equal(server.EventSource.opened.at(-1), first)
  assert.equal(statusesOf(store).length, before)
  client.stop()
})

test('a tab back from the background checks the stream at once instead of waiting for the timer', async () => {
  const server = fakeServer()
  const clock = fakeClock()
  const { client } = open(server, fakeStore(base()), clock)
  await client.start()
  await settled(client)
  const first = server.EventSource.opened.at(-1)!
  clock.wake()
  assert.equal(client.status, 'live')
  clock.sleep(10 * 60_000)
  clock.wake()
  assert.equal(client.status, 'connecting')
  assert.equal(first.closed, true)
  await waitFor(() => client.status === 'live')
  client.stop()
})

test('an older build with no ping listener drops ping events with no error and no change', async () => {
  const server = fakeServer()
  class Older extends server.EventSource {
    override addEventListener(type: string, fn: Handler) {
      if (type !== 'ping') super.addEventListener(type, fn)
    }
    override emit(type: string, data: unknown, id?: string) {
      if (type === 'message') this.onmessage?.({ data: JSON.stringify(data) })
      super.emit(type, data, id)
    }
  }
  const logged: unknown[][] = []
  const { client, store } = open({ ...server, EventSource: Older }, fakeStore(base()), { log: (...args) => logged.push(args) })
  await client.start()
  await settled(client)
  const stream = server.EventSource.opened.at(-1)!
  const before = store.updates.length
  for (let i = 0; i < 3; i++) stream.emit('ping', {})
  await settled(client)
  assert.equal(client.status, 'live')
  assert.equal(store.updates.length, before)
  assert.deepEqual(logged, [])
  assert.equal(stream.onmessage, undefined)
  client.stop()
})

test('the queue says it cannot reach the server only when a send gets no answer, never when the server answers 5xx', async () => {
  const server = fakeServer()
  let waits = 0
  const { client, store } = open(server, undefined, { sleep: () => {
    if (++waits === 3) server.calls.status = 200
    return Promise.resolve()
  } })
  await client.start()
  await settled(client)
  const seen: boolean[] = []
  client.onQueue(() => seen.push(client.unreachable))

  server.calls.status = 503
  store.update(s => ({ projects: [...s.projects, { id: 'p-5xx', name: 'During a restart' }] }))
  await settled(client)
  assert.equal(server.records.get('projects/p-5xx').data.name, 'During a restart')
  assert.equal(seen.includes(true), false)
  assert.equal(client.unreachable, false)

  server.calls.failNext = 2
  store.update(s => ({ projects: [...s.projects, { id: 'p-net', name: 'With no network' }] }))
  await settled(client)
  assert.equal(server.records.get('projects/p-net').data.name, 'With no network')
  assert.ok(seen.includes(true), 'a send with no answer says so')
  assert.equal(client.unreachable, false, 'and the next answer clears it')
  client.stop()
})

const deferred = () => {
  let resolve!: (value?: unknown) => void
  const promise = new Promise<unknown>(r => { resolve = r })
  return { promise, resolve }
}

type Deferred = ReturnType<typeof deferred>

test('online retries the waiting batch once and the next network failure still gets a longer wait', async t => {
  const server = fakeServer()
  const reports = new EventTarget()
  const report = () => reports.dispatchEvent(new Event('online'))
  const answer = deferred()
  const waits: number[] = []
  const sent: number[] = []
  let elapsed = 0
  let retry = deferred()
  const { client, store } = open(server, undefined, {
    defaults: () => ({}),
    online(fn) {
      reports.addEventListener('online', fn)
      return () => reports.removeEventListener('online', fn)
    },
    sleep(ms) {
      waits.push(ms)
      retry = deferred()
      return retry.promise
    },
    async fetch(url, init) {
      if (url.endsWith('/sync/mutations')) {
        sent.push(elapsed)
        if (sent.length === 2) await answer.promise
      }
      return server.fetch(url, init)
    },
  })
  t.after(() => client.stop())
  await client.start()
  await settled(client)
  server.calls.failNext = 2
  store.update({ projects: [{ id: 'p', name: 'Plan' }] })
  await tick()
  assert.equal(client.unreachable, true)
  assert.deepEqual(waits, [500])
  report()
  report()
  report()
  await tick()
  elapsed += waits[0]!
  retry.resolve()
  await tick()
  assert.deepEqual(sent, [0, 0])
  report()
  await tick()
  assert.equal(sent.length, 2)
  answer.resolve()
  await tick()
  assert.equal(client.unreachable, true)
  assert.deepEqual(waits, [500, 1000])
  assert.equal(sent.length, 2)
  elapsed += waits[1]!
  retry.resolve()
  await tick()
  assert.deepEqual(sent, [0, 0, 1500])
  assert.equal(client.unreachable, false)
  assert.equal(server.records.get('projects/p').rev, 1)
  assert.deepEqual(server.calls.mutations[2], server.calls.mutations[0])
})

test('stopping the queue during a retry wait or a send leaves no online listener', async () => {
  for (const waiting of [true, false]) {
    const server = fakeServer()
    const post = Promise.withResolvers<SyncResponse>()
    const timer = deferred()
    let listeners = 0
    let sent = false
    const { client, store } = open(server, undefined, {
      defaults: () => ({}),
      fetch(url, init) {
        if (!url.endsWith('/sync/mutations')) return server.fetch(url, init)
        sent = true
        return post.promise
      },
      sleep: () => timer.promise,
      online() {
        listeners++
        return () => { listeners-- }
      },
    })
    await client.start()
    await settled(client)
    store.update({ projects: [{ id: 'p', name: 'Plan' }] })
    await tick()
    assert.ok(sent)
    if (!waiting) client.stop()
    post.reject(new TypeError('offline'))
    await tick()
    if (waiting) {
      assert.equal(listeners, 1)
      client.stop()
    }
    assert.equal(listeners, 0)
    timer.resolve()
  }
})

test('without an online event the queue retries when its timer expires', async t => {
  const server = fakeServer()
  const timer = deferred()
  const { client, store } = open(server, undefined, { sleep: () => timer.promise })
  t.after(() => client.stop())
  await client.start()
  await settled(client)
  server.calls.mutations.length = 0
  server.calls.failNext = 1
  store.update({ projects: [{ id: 'p', name: 'Plan' }] })
  await tick()
  assert.equal(server.calls.mutations.length, 1)
  timer.resolve()
  await tick()
  assert.equal(server.calls.mutations.length, 2)
  assert.equal(server.records.get('projects/p').rev, 1)
})

type SyncGate = {
  before: ((mutations: SentMutation[]) => unknown) | null
  hold: Deferred | null
  refuse: string | null
  status: number | null
  snapshot: Deferred | null
  slowBody?: Deferred | null
  badBody?: unknown
  bodyWait?: Deferred | null
  short?: number | null
}

function slowSync(server: FakeServer) {
  const gate: SyncGate = { before: null, hold: null, refuse: null, status: null, snapshot: null }
  const fetch = async (url: string, init: Init = {}) => {
    if (url.endsWith('/sync/snapshot') && gate.snapshot) {
      const res = await server.fetch(url, init)
      const wait = gate.snapshot
      gate.snapshot = null
      await wait.promise
      return res
    }
    if (!url.endsWith('/sync/mutations')) return server.fetch(url, init)
    const { mutations } = JSON.parse(init.body as string) as MutationsBody
    const before = gate.before
    gate.before = null
    if (before) await before(mutations)
    const refuse = gate.refuse
    const status = gate.status
    gate.refuse = null
    gate.status = null
    const res = status
      ? { status, ok: false, json: async () => ({ error: { code: 'too_large' } }) }
      : refuse
        ? { status: 200, ok: true, json: async () => ({ results: mutations.map(m => ({ mutationId: m.mutationId, status: 'refused', reason: refuse })) }) }
        : await server.fetch(url, init)
    const hold = gate.hold
    gate.hold = null
    if (hold) await hold.promise
    const slowBody = gate.slowBody
    gate.slowBody = null
    if (slowBody) return { status: res.status, ok: res.ok, json: async () => { const body = await res.json(); await slowBody.promise; return body } }
    const badBody = gate.badBody
    gate.badBody = null
    const bodyWait = gate.bodyWait
    if (badBody) gate.bodyWait = null
    if (badBody) return { status: res.status, ok: res.ok, json: async () => { await res.json(); await bodyWait?.promise; throw badBody } }
    const short = gate.short
    gate.short = null
    if (short !== null && short !== undefined) gate.bodyWait = null
    if (short !== null && short !== undefined) return { status: res.status, ok: res.ok, json: async () => { const body = (await res.json()) as { results: unknown[] }; await bodyWait?.promise; return { ...body, results: body.results.slice(0, short) } } }
    return res
  }
  return { fetch, gate }
}

function muteStream(server: FakeServer) {
  const sources = [...server.sources]
  server.sources.clear()
  let spoken = false
  return async () => {
    if (spoken) return
    spoken = true
    for (const source of sources) {
      server.sources.add(source)
      source.follow()
    }
    await tick()
  }
}

async function ticks(n = 20) {
  for (let i = 0; i < n; i++) await tick()
}

async function docTab(server: FakeServer, route: Route, fetch: Fetch, docs: Row[]) {
  const tab = open(server, undefined, { fetch })
  await tab.client.start()
  tab.store.update(() => ({ documents: docs }))
  await settled(tab.client)
  const saver = createSaver({ client: tab.client, api: route.api, emit: () => {}, setTimer: () => 0, clearTimer: () => {}, storage: memoryStorage(), account: 'acct_1', now: () => 1 })
  const edit = (id: string, changes: Row) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  return { ...tab, saver, edit }
}

const strictDocs = () => fakeServer({ strict: { documents: ['body', 'slides'] } })
const order = (streamFirst: boolean) => `answer ${streamFirst ? 'after' : 'before'} the stream`

test('an open document whose body another writer changes while its title save is answered still saves the next edit as a conflict, and the other body stays', async () => {
  const seen: Record<string, unknown> = {}
  for (const streamFirst of [false, true]) {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await docTab(server, route, sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
    tab.client.pin('documents', 'd')
    const speak = muteStream(server)
    sync.gate.before = async () => {
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
      if (streamFirst) await speak()
    }
    tab.edit('d', { title: 'Plan 2' })
    await settled(tab.client)
    await speak()
    await settled(tab.client)
    const flushed = { body: ['C'] }
    tab.client.arm('documents', 'd', flushed)
    tab.edit('d', flushed)
    await settled(tab.client)
    const answer = await tab.saver.save('d')
    const row = server.records.get('documents/d').data
    seen[order(streamFirst)] = { save: answer!.status, body: row.body, title: row.title }
    tab.client.stop()
  }
  const kept = { save: 'conflict', body: ['B'], title: 'Plan 2' }
  assert.deepEqual(seen, { [order(false)]: kept, [order(true)]: kept })
})

test('a change the server refuses is told once with its data and reason, alone or with its whole batch, and one it takes is not', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const tab = await docTab(server, saveRoute(server), sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
  const told: unknown[] = []
  const off = tab.client.onRefused((m, reason) => told.push([m.op, m.collection, m.id, m.data?.['title'], reason]))
  tab.edit('d', { title: 'Taken' })
  await settled(tab.client)
  assert.deepEqual(told, [])
  sync.gate.refuse = 'too_large'
  tab.edit('d', { title: 'Too long' })
  await settled(tab.client)
  sync.gate.status = 413
  tab.edit('d', { title: 'Far too long' })
  await settled(tab.client)
  const both = [['patch', 'documents', 'd', 'Too long', 'too_large'], ['patch', 'documents', 'd', 'Far too long', undefined]]
  assert.deepEqual(told, both)
  assert.equal(server.records.get('documents/d').data.title, 'Taken')
  off()
  sync.gate.refuse = 'too_large'
  tab.edit('d', { title: 'Nobody listens' })
  await settled(tab.client)
  assert.deepEqual(told, both)
  tab.client.stop()
})

test('a held body saves with no conflict when another writer changed only other fields while one or two title saves were answered', async () => {
  const seen: Record<string, unknown> = {}
  for (const ownWrites of [1, 2]) {
    for (const streamFirst of [false, true]) {
      const server = strictDocs()
      const route = saveRoute(server)
      const sync = slowSync(server)
      const tab = await docTab(server, route, sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }, { id: 'e', title: 'Other', body: [] }])
      const speak = muteStream(server)
      const first = deferred()
      let batched = 0
      if (ownWrites === 2) {
        sync.gate.hold = first
        tab.edit('e', { title: 'Other 2' })
        await ticks()
      }
      sync.gate.before = async mutations => {
        batched = mutations.filter(m => m.id === 'd').length
        server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'documents', id: 'd', data: { pinned: true } }])
        if (streamFirst) await speak()
        tab.edit('d', { body: ['C'] })
      }
      tab.edit('d', { title: 'Plan 2' })
      if (ownWrites === 2) {
        tab.edit('d', { title: 'Plan 3' })
        first.resolve()
      }
      await settled(tab.client)
      await speak()
      await settled(tab.client)
      const saved = await tab.saver.save('d')
      const row = server.records.get('documents/d').data
      seen[`${ownWrites} own, ${order(streamFirst)}`] = { batched, save: saved!.status, body: row.body, pinned: row.pinned }
      tab.client.stop()
    }
  }
  const done = (batched: number) => ({ batched, save: 'saved', body: ['C'], pinned: true })
  assert.deepEqual(seen, {
    [`1 own, ${order(false)}`]: done(1), [`1 own, ${order(true)}`]: done(1),
    [`2 own, ${order(false)}`]: done(2), [`2 own, ${order(true)}`]: done(2),
  })
})

test('a held body over a title save the server refuses, alone or with its whole batch, saves as a conflict when another writer changed the body meanwhile', async () => {
  const seen: Record<string, unknown> = {}
  for (const refusal of ['one', 'batch']) {
    for (const streamFirst of [false, true]) {
      const server = strictDocs()
      const route = saveRoute(server)
      const sync = slowSync(server)
      const tab = await docTab(server, route, sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
      const speak = muteStream(server)
      const answer = deferred()
      if (refusal === 'one') sync.gate.refuse = 'too_large'
      else sync.gate.status = 413
      sync.gate.hold = answer
      tab.edit('d', { title: 'Plan 2' })
      await ticks()
      tab.edit('d', { body: ['C'] })
      await ticks()
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
      if (streamFirst) await speak()
      answer.resolve()
      await settled(tab.client)
      await speak()
      await settled(tab.client)
      const saved = await tab.saver.save('d')
      seen[`${refusal} refused, ${order(streamFirst)}`] = { save: saved!.status, body: server.records.get('documents/d').data.body }
      tab.client.stop()
    }
  }
  const kept = { save: 'conflict', body: ['B'] }
  assert.deepEqual(seen, {
    [`one refused, ${order(false)}`]: kept, [`one refused, ${order(true)}`]: kept,
    [`batch refused, ${order(false)}`]: kept, [`batch refused, ${order(true)}`]: kept,
  })
})

const lastBase = (route: Route) => route.saves.at(-1)?.baseRev

function slowSaves(route: Route) {
  const gate: { after: Deferred | null } = { after: null }
  const save = async (id: string, input: SaveInput, options?: SaveOptions) => {
    const answer = await route.api.documents.save(id, input, options)
    const after = gate.after
    gate.after = null
    if (after) await after.promise
    return answer
  }
  return { api: { documents: { save } }, gate }
}

async function savingTab(server: FakeServer, api: Route['api'], fetch: Fetch, storage: MemoryStorage, docs?: Row[] | null, early?: (store: Store) => void) {
  const tab = open(server, undefined, { fetch })
  early?.(tab.store)
  await tab.client.start()
  if (docs) tab.store.update(() => ({ documents: docs }))
  await settled(tab.client)
  const saver = createSaver({ client: tab.client, api, emit: () => {}, setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  const edit = (id: string, changes: Row) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  return { ...tab, saver, edit }
}

test('two title saves whose answers come back out of order leave a held body on the right base: it saves, and it never replaces a body another writer saved after', async () => {
  const seen: Record<string, unknown> = {}
  for (const ending of ['save now', 'other body first']) {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await docTab(server, route, sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
    const speak = muteStream(server)
    const firstBody = deferred()
    const second = deferred()
    sync.gate.slowBody = firstBody
    tab.edit('d', { title: 'Plan 2' })
    await ticks()
    sync.gate.hold = second
    tab.edit('d', { title: 'Plan 3' })
    await ticks()
    tab.edit('d', { body: ['C'] })
    await ticks()
    second.resolve()
    await ticks()
    firstBody.resolve()
    await ticks()
    await speak()
    await settled(tab.client)
    if (ending === 'other body first') {
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 3, data: { body: ['B'] } }])
      await settled(tab.client)
    }
    const heldBase = tab.client.held('documents', 'd')!.baseRev
    const saved = await tab.saver.save('d')
    seen[ending] = { heldBase, sentBase: lastBase(route), save: saved!.status, body: server.records.get('documents/d').data.body }
    tab.client.stop()
  }
  assert.deepEqual(seen, {
    'save now': { heldBase: 3, sentBase: 3, save: 'saved', body: ['C'] },
    'other body first': { heldBase: 1, sentBase: 1, save: 'conflict', body: ['B'] },
  })
})

test('an own write seen on the stream before another writer changed only other fields leaves a held body on the right base: it saves, and it never replaces a body saved after', async () => {
  const seen: Record<string, unknown> = {}
  for (const ending of ['save now', 'other body first']) {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await docTab(server, route, sync.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
    const answer = deferred()
    sync.gate.hold = answer
    tab.edit('d', { title: 'Plan 2' })
    await ticks()
    tab.edit('d', { body: ['C'] })
    await ticks()
    server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'documents', id: 'd', data: { pinned: true } }])
    await ticks()
    answer.resolve()
    await settled(tab.client)
    if (ending === 'other body first') {
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 3, data: { body: ['B'] } }])
      await settled(tab.client)
    }
    const heldBase = tab.client.held('documents', 'd')!.baseRev
    const saved = await tab.saver.save('d')
    seen[ending] = { heldBase, sentBase: lastBase(route), save: saved!.status, body: server.records.get('documents/d').data.body }
    tab.client.stop()
  }
  assert.deepEqual(seen, {
    'save now': { heldBase: 3, sentBase: 3, save: 'saved', body: ['C'] },
    'other body first': { heldBase: 1, sentBase: 1, save: 'conflict', body: ['B'] },
  })
})

test('a draft kept on page hide over a title save that is later refused is stored as a conflict version when reopened, and another writer’s body stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const storage = memoryStorage()
  const sync = slowSync(server)
  const one = await savingTab(server, route.api, sync.fetch, storage, [{ id: 'd', title: 'Plan', body: ['A'] }])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  one.edit('d', { title: 'Plan 2' })
  await ticks()
  one.edit('d', { body: ['C'] })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await ticks()
  await one.saver.hide()
  const kept = JSON.parse(storage.getItem('legan.drafts.documents.acct_1')!).d.baseRev
  one.client.stop()
  answer.resolve()
  const two = await savingTab(server, route.api, server.fetch, storage)
  await two.saver.restore()
  await settled(two.client)
  const outcome = { restoredAsEdit: two.client.held('documents', 'd') !== null, sentBase: lastBase(route), body: server.records.get('documents/d').data.body, kept: route.versions.filter(v => v.reason === 'conflict').map(v => v.content) }
  assert.deepEqual(outcome, { restoredAsEdit: false, sentBase: 1, body: ['B'], kept: [['C']] }, `draft base ${kept}`)
  two.client.stop()
})

test('an open document whose body another writer changed before a resync snapshot still saves the next edit as a conflict', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await docTab(server, route, server.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.client.pin('documents', 'd')
  const sources = [...server.sources]
  server.sources.clear()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  for (const source of sources) source.emit('resync', {})
  await ticks()
  await settled(tab.client)
  const flushed = { body: ['C'] }
  tab.client.arm('documents', 'd', flushed)
  tab.edit('d', flushed)
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ sentBase: lastBase(route), save: saved!.status, body: server.records.get('documents/d').data.body }, { sentBase: 1, save: 'conflict', body: ['B'] })
  tab.client.stop()
})

test('text typed while a save is answered late saves with no conflict when another writer changed only other fields meanwhile', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  tab.edit('d', { body: ['C', 'D'] })
  await ticks()
  server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'documents', id: 'd', data: { pinned: true } }])
  await ticks()
  answer.resolve()
  await saving
  await settled(tab.client)
  const heldBase = tab.client.held('documents', 'd')?.baseRev ?? null
  const saved = await tab.saver.save('d')
  assert.deepEqual({ heldBase, sentBase: lastBase(route), save: saved?.status, body: server.records.get('documents/d').data.body }, { heldBase: 3, sentBase: 3, save: 'saved', body: ['C', 'D'] })
  tab.client.stop()
})

test('an edit typed on a body another writer changed while the keystroke was pending saves as a conflict, and the other body stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await docTab(server, route, server.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.client.pin('documents', 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  assert.equal(tab.client.revOf('documents', 'd'), 2)
  const flushed = { body: ['A', 'typed'] }
  tab.client.arm('documents', 'd', flushed)
  tab.edit('d', flushed)
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ sentBase: lastBase(route), save: saved!.status, body: server.records.get('documents/d').data.body }, { sentBase: 1, save: 'conflict', body: ['B'] })
  tab.client.stop()
})

test('a body the server returns with its keys in another order still counts as the same content, so the save goes through', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await docTab(server, route, server.fetch, [{ id: 'd', title: 'Plan', body: [{ id: 'b1', type: 'p', text: 'A' }] }])
  tab.client.pin('documents', 'd')
  server.mutate([{ mutationId: 'other-1', op: 'put', collection: 'documents', id: 'd', baseRev: 1, data: { pinned: true, body: [{ text: 'A', type: 'p', id: 'b1' }], title: 'Plan', id: 'd' } }])
  await settled(tab.client)
  assert.notEqual(JSON.stringify(server.records.get('documents/d').data.body), JSON.stringify([{ id: 'b1', type: 'p', text: 'A' }]))
  const flushed = { body: [{ id: 'b1', type: 'p', text: 'A' }, { id: 'b2', type: 'p', text: 'typed' }] }
  tab.client.arm('documents', 'd', flushed)
  tab.edit('d', flushed)
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ sentBase: lastBase(route), save: saved!.status }, { sentBase: 2, save: 'saved' })
  tab.client.stop()
})

test('a document another writer replaced whole while it was open saves the next edit as a conflict, and their body stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await docTab(server, route, server.fetch, [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.edit('d', { body: ['A', 'typed'] })
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'd', baseRev: 1, data: { id: 'd', title: 'Plan', body: ['B'] } }])
  await settled(tab.client)
  server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'documents', id: 'd', data: { pinned: true } }])
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ sentBase: lastBase(route), save: saved!.status, body: server.records.get('documents/d').data.body }, { sentBase: 1, save: 'conflict', body: ['B'] })
  tab.client.stop()
})

const bodyOf = (server: FakeServer) => server.records.get('documents/d').data.body

test('undoing to the old text after a save reached the server but before it answered saves the undo, so the old text is what stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  assert.deepEqual(bodyOf(server), ['C'])
  tab.edit('d', { body: ['A'] })
  await settled(tab.client)
  answer.resolve()
  const first = await saving
  await settled(tab.client)
  const second = await tab.saver.save('d')
  await settled(tab.client)
  const reopened = await savingTab(server, route.api, server.fetch, memoryStorage())
  assert.deepEqual({
    saves: [first!.status, second?.status ?? 'nothing sent'],
    body: bodyOf(server),
    reopened: reopened.store.getState().documents.find(d => d.id === 'd')!.body,
    conflicts: realConflicts(route).length,
  }, { saves: ['saved', 'saved'], body: ['A'], reopened: ['A'], conflicts: 0 })
  tab.client.stop()
  reopened.client.stop()
})

test('undoing to the old text after another writer changed the body, then typing on, saves as a conflict and their body stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await savingTab(server, route.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  tab.edit('d', { body: ['A'] })
  await settled(tab.client)
  tab.edit('d', { body: ['A', 'D'] })
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  await settled(tab.client)
  assert.deepEqual({
    sentBase: lastBase(route),
    save: saved?.status ?? 'nothing sent',
    body: bodyOf(server),
    kept: realConflicts(route).map(v => v.content),
  }, { sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
  tab.client.stop()
})

test('a version saved with nothing typed and answered late leaves an edit typed after it on the body it was typed over', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  const answer = deferred()
  slow.gate.after = answer
  const version = tab.saver.save('d', { newVersion: true })
  await ticks()
  await settled(tab.client)
  const versionRev = tab.client.revOf('documents', 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: versionRev, data: { body: ['B'] } }])
  await settled(tab.client)
  const typedOn = tab.client.revOf('documents', 'd')
  tab.edit('d', { body: ['B', 'D'] })
  await settled(tab.client)
  answer.resolve()
  await version
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-2', op: 'patch', collection: 'documents', id: 'd', baseRev: typedOn, data: { body: ['E'] } }])
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ typedOn, sentBase: lastBase(route), save: saved!.status, body: bodyOf(server) }, { typedOn: 3, sentBase: 3, save: 'conflict', body: ['E'] })
  tab.client.stop()
})

async function lateAnswerOverNewHold(typed: unknown[]) {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['B'] } }])
  await settled(tab.client)
  tab.edit('d', { body: ['B'] })
  await settled(tab.client)
  tab.edit('d', { body: typed })
  await settled(tab.client)
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  return { server, route, tab }
}

test('an old save answered after the text was changed back and typed on again leaves the new edit on the body it was typed over, and it saves', async () => {
  const { server, route, tab } = await lateAnswerOverNewHold(['D'])
  const base = tab.client.held('documents', 'd')?.base['body']
  const saved = await tab.saver.save('d')
  assert.deepEqual({ base, sentBase: lastBase(route), save: saved?.status ?? 'nothing sent', body: bodyOf(server) }, { base: ['B'], sentBase: 3, save: 'saved', body: ['D'] })
  tab.client.stop()
})

test('an old save answered after the text was changed back and typed on again saves as a conflict when another writer then writes that old text, and their text stays', async () => {
  const { server, route, tab } = await lateAnswerOverNewHold(['D'])
  server.mutate([{ mutationId: 'agent-2', op: 'patch', collection: 'documents', id: 'd', baseRev: 3, data: { body: ['C'] } }])
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ save: saved?.status ?? 'nothing sent', body: bodyOf(server), kept: realConflicts(route).map(v => v.content) }, { save: 'conflict', body: ['C'], kept: [['D']] })
  tab.client.stop()
})

test('an old save answered after the text was changed back and the same text typed again still saves that text', async () => {
  const { server, route, tab } = await lateAnswerOverNewHold(['C'])
  const saved = await tab.saver.save('d')
  assert.deepEqual({ save: saved?.status ?? 'nothing sent', body: bodyOf(server), conflicts: realConflicts(route).length }, { save: 'saved', body: ['C'], conflicts: 0 })
  tab.client.stop()
})

function timerQueue() {
  const queue = new Map<unknown, { fn: () => void; at: number }>()
  let next = 0
  let now = 0
  return {
    setTimer: (fn: () => void, ms = 0) => (queue.set(++next, { fn, at: now + ms }), next),
    clearTimer: (id: unknown) => queue.delete(id),
    async run() {
      const all = [...queue.values()]
      queue.clear()
      for (const { fn } of all) fn()
      await ticks()
    },
    async pass(ms: number) {
      const end = now + ms
      for (;;) {
        const [first] = [...queue].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at)
        if (!first) break
        queue.delete(first[0])
        now = Math.max(now, first[1].at)
        first[1].fn()
        await ticks(3)
      }
      now = end
      await ticks(3)
    },
  }
}

type HeldBack = Awaited<ReturnType<typeof heldBack>>

async function heldBack(server: FakeServer) {
  const route = saveRoute(server)
  const gate: { before: Deferred | null } = { before: null }
  const save = async (id: string, input: SaveInput, options?: SaveOptions) => {
    const before = gate.before
    gate.before = null
    if (before) await before.promise
    return route.api.documents.save(id, input, options)
  }
  const tab = open(server, undefined, { fetch: server.fetch })
  await tab.client.start()
  tab.store.update(() => ({ documents: [{ id: 'd', title: 'Plan', body: ['A'] }] }))
  await settled(tab.client)
  const timers = timerQueue()
  const saver = createSaver({ client: tab.client, api: { documents: { save } }, emit: () => {}, setTimer: timers.setTimer, clearTimer: timers.clearTimer, storage: memoryStorage(), account: 'acct_1', now: () => 1 })
  const edit = (body: unknown[]) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === 'd' ? { ...d, body } : d)) }))
  const theirs = () => server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  return { route, gate, tab, timers, saver, edit, theirs }
}

const savedAfterTimer = async ({ server, route, tab, timers, saver }: { server: FakeServer } & Pick<HeldBack, 'route' | 'tab' | 'timers' | 'saver'>) => {
  const waiting = { state: saver.state('d').state, unsaved: saver.unsaved() }
  await timers.run()
  await settled(tab.client)
  return { waiting, sentBase: lastBase(route), body: bodyOf(server), held: tab.client.held('documents', 'd') }
}

test('text typed while a version save waits, with the page hidden and shown again, is saved by itself after that version comes back as a conflict', async () => {
  const server = strictDocs()
  const page = await heldBack(server)
  const sent = deferred()
  page.gate.before = sent
  const version = page.saver.save('d', { newVersion: true })
  await ticks()
  page.theirs()
  await settled(page.tab.client)
  page.edit(['B', 'D'])
  await settled(page.tab.client)
  await page.saver.hide()
  sent.resolve()
  assert.equal((await version)!.status, 'conflict')
  await ticks()
  assert.deepEqual(await savedAfterTimer({ server, ...page }), { waiting: { state: 'saving', unsaved: 1 }, sentBase: 2, body: ['B', 'D'], held: null })
  page.tab.client.stop()
})

test('text typed again after an older save, with the page hidden and shown again, is saved by itself after that older save comes back as a conflict', async () => {
  const server = strictDocs()
  const page = await heldBack(server)
  page.edit(['C'])
  await settled(page.tab.client)
  const sent = deferred()
  page.gate.before = sent
  const older = page.saver.save('d')
  await ticks()
  page.theirs()
  await settled(page.tab.client)
  page.edit(['B'])
  await settled(page.tab.client)
  page.edit(['B', 'D'])
  await settled(page.tab.client)
  await page.saver.hide()
  sent.resolve()
  assert.equal((await older)!.status, 'conflict')
  await ticks()
  assert.deepEqual(await savedAfterTimer({ server, ...page }), { waiting: { state: 'saving', unsaved: 1 }, sentBase: 2, body: ['B', 'D'], held: null })
  page.tab.client.stop()
})

test('a save that comes back as a conflict for the text it sent keeps that text as a version and sends nothing more by itself', async () => {
  const server = strictDocs()
  const page = await heldBack(server)
  page.edit(['C'])
  await settled(page.tab.client)
  page.theirs()
  await settled(page.tab.client)
  assert.equal((await page.saver.save('d'))!.status, 'conflict')
  await ticks()
  const after = { state: page.saver.state('d').state, unsaved: page.saver.unsaved() }
  await page.timers.run()
  await settled(page.tab.client)
  assert.deepEqual({
    after,
    saves: page.route.saves.length,
    kept: realConflicts(page.route).map(v => v.content),
    body: bodyOf(server),
    held: page.tab.client.held('documents', 'd'),
  }, { after: { state: 'saved', unsaved: 0 }, saves: 1, kept: [['C']], body: ['B'], held: null })
  page.tab.client.stop()
})

const heardNothingNew = (server: FakeServer) => { for (const source of server.sources) for (let i = 0; i < 2; i++) source.emit('ping', {}) }

const tooLarge = () => new ApiError({ message: 'This document is too large to save.', code: 'too_large', status: 413 })

type Plan = { wait?: Deferred; refuse?: () => unknown; after?: Deferred }

async function scriptedPage(server: FakeServer, { storage = memoryStorage(), fetch = server.fetch, route = saveRoute(server) }: { storage?: MemoryStorage; fetch?: Fetch; route?: Route } = {}) {
  const plans: Plan[] = []
  const calls: { body: unknown; newVersion: boolean }[] = []
  const sent: (SaveInput & { keepalive: boolean })[] = []
  const save = async (id: string, input: SaveInput, options?: SaveOptions) => {
    calls.push({ body: input.body, newVersion: !!input.newVersion })
    sent.push({ ...input, keepalive: !!options?.keepalive })
    const plan = plans.shift()
    if (plan?.wait) await plan.wait.promise
    if (plan?.refuse) throw plan.refuse()
    const answer = await route.api.documents.save(id, input, options)
    if (plan?.after) await plan.after.promise
    return answer
  }
  const tab = open(server, undefined, { fetch })
  await tab.client.start()
  if (!server.records.has('documents/d')) tab.store.update(() => ({ documents: [{ id: 'd', title: 'Plan', body: ['A'] }] }))
  await settled(tab.client)
  const timers = timerQueue()
  const saver = createSaver({ client: tab.client, api: { documents: { save } }, emit: () => {}, setTimer: timers.setTimer, clearTimer: timers.clearTimer, storage, account: 'acct_1', now: () => 1 })
  const edit = (body: unknown[]) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === 'd' ? { ...d, body } : d)) }))
  const retitle = (title: string) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === 'd' ? { ...d, title } : d)) }))
  const theirs = () => server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  const drain = async () => {
    for (let i = 0; i < 5; i++) {
      await timers.run()
      await settled(tab.client)
    }
  }
  return { route, plans, calls, sent, storage, tab, timers, saver, edit, retitle, theirs, drain }
}

for (const fallbackFirst of [true, false]) {
  test(`an edit refused for good after an older version save came back as a conflict is sent once and stays refused (timers run ${fallbackFirst ? 'before' : 'after'} the refusal)`, async () => {
    const server = strictDocs()
    const page = await scriptedPage(server)
    const version = deferred()
    const refusal = deferred()
    page.plans.push({ wait: version }, { wait: refusal, refuse: tooLarge })
    const saving = page.saver.save('d', { newVersion: true })
    await ticks()
    page.theirs()
    await settled(page.tab.client)
    page.edit(['B', 'D'])
    await settled(page.tab.client)
    await page.timers.run()
    version.resolve()
    assert.equal((await saving)!.status, 'conflict')
    await ticks()
    if (fallbackFirst) await page.timers.run()
    refusal.resolve()
    await page.drain()
    assert.deepEqual({
      sentD: page.calls.filter(c => JSON.stringify(c.body) === '["B","D"]').length,
      held: page.tab.client.held('documents', 'd')?.fields['body'] ?? null,
      state: page.saver.state('d').state,
    }, { sentD: 1, held: ['B', 'D'], state: 'refused' })
    page.tab.client.stop()
  })
}

test('a version save refused for good while an edit is held sends nothing more by itself', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  page.plans.push({ refuse: tooLarge })
  await assert.rejects(page.saver.save('d', { newVersion: true }), /too large/)
  await page.drain()
  assert.deepEqual({ calls: page.calls.length, held: page.tab.client.held('documents', 'd')?.fields['body'] ?? null, state: page.saver.state('d').state, unsaved: page.saver.unsaved() }, { calls: 1, held: ['C'], state: 'refused', unsaved: 1 })
  page.tab.client.stop()
})

test('text typed while a draft left from an earlier visit is sent, with the page hidden and shown again, is saved by itself after that draft comes back as a conflict', async () => {
  const server = strictDocs()
  const first = await scriptedPage(server)
  first.theirs()
  await settled(first.tab.client)
  first.tab.client.stop()
  const storage = memoryStorage()
  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['left behind'] }, base: 'stale', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  const sent = deferred()
  page.plans.push({ wait: sent })
  const restoring = page.saver.restore()
  await ticks()
  page.edit(['B', 'D'])
  await settled(page.tab.client)
  await page.saver.hide()
  sent.resolve()
  await restoring
  await ticks()
  const waiting = { state: page.saver.state('d').state, unsaved: page.saver.unsaved() }
  await page.drain()
  assert.deepEqual({
    waiting,
    kept: realConflicts(page.route).map(v => v.content),
    body: bodyOf(server),
    held: page.tab.client.held('documents', 'd'),
  }, { waiting: { state: 'saving', unsaved: 1 }, kept: [['left behind']], body: ['B', 'D'], held: null })
  page.tab.client.stop()
})

type Tab = ReturnType<typeof open>

type EditTab = Tab & { edit: (id: string, changes: Row) => void }

type Block = { type?: string; text?: string }

function bodyEditor(tab: EditTab, id: string, { unsaved = false } = {}) {
  const record = () => tab.store.getState().documents.find(d => d.id === id)
  const stored = () => record()?.body
  let made = !unsaved
  let named = record()?.title ?? ''
  let pending: unknown[] | null = null
  let shown: unknown[] | null | undefined = record() ? record()!.body : null
  let incoming: unknown[] | null | undefined = null
  let touches = 0
  const ensure = (name: string, body: unknown[]) => {
    if (made) return id
    tab.store.update(s => ({ documents: [{ id, title: name.trim() || 'Untitled', body, touched: ++touches }, ...s.documents] }))
    made = true
    if (pending) tab.client.pin('documents', id, { body })
    return id
  }
  return {
    type(body: unknown[]) {
      if (!pending && made) tab.client.pin('documents', id, shown === null ? undefined : { body: shown })
      pending = body
      shown = body
    },
    title(name: string) {
      named = name
      if (made) tab.edit(id, { title: name.trim() || 'Untitled', touched: ++touches })
      else if (name.trim()) ensure(name, pending || [{ type: 'p', text: '' }])
    },
    adopt() {
      const doc = record()
      if (!doc || pending) return
      if (shown === null || same(shown, doc.body)) shown = doc.body
      else incoming = doc.body
    },
    install() {
      if (incoming) shown = incoming
      incoming = null
    },
    flush(leaving = false) {
      if (!pending) return
      const body = pending
      pending = null
      const empty = body.every(b => (b as Block).type === 'p' && !(b as Block).text)
      if (!made && empty && !named.trim()) return
      const nid = ensure(named, body)
      tab.client.arm('documents', nid, { body })
      try {
        tab.edit(nid, leaving ? { body } : { body, touched: ++touches })
      } finally {
        tab.client.unpin('documents', nid)
      }
    },
    get shown() {
      return shown
    },
  }
}

test('text typed while a save is answered, then flushed after another writer changed the body, saves as a conflict and their body stays', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  editor.type(['C', 'D'])
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: server.records.get('documents/d').rev, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  await settled(tab.client)
  assert.deepEqual({
    sentBase: lastBase(route),
    save: saved?.status ?? 'nothing sent',
    body: bodyOf(server),
    kept: realConflicts(route).map(v => v.content),
    shown: editor.shown,
  }, { sentBase: 2, save: 'conflict', body: ['B'], kept: [['C', 'D']], shown: ['C', 'D'] })
  tab.client.stop()
})

test('text typed while a save is answered saves with no conflict when the live update of that save is slow', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = open(server, undefined, { fetch: server.fetch }) as EditTab
  await tab.client.start()
  tab.store.update(() => ({ documents: [{ id: 'd', title: 'Plan', body: ['A'] }] }))
  await settled(tab.client)
  tab.edit = (id, changes) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  const saver = createSaver({ client: tab.client, api: slow.api, emit: () => {}, wait: () => Promise.resolve(), setTimer: () => 0, clearTimer: () => {}, storage: memoryStorage(), account: 'acct_1', now: () => 1 })
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const speak = muteStream(server)
  const answer = deferred()
  slow.gate.after = answer
  const saving = saver.save('d')
  await ticks()
  editor.type(['C', 'D'])
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  editor.flush()
  await ticks()
  const saved = await saver.save('d')
  await speak()
  await settled(tab.client)
  assert.deepEqual({
    sentBase: lastBase(route),
    save: saved?.status ?? 'nothing sent',
    body: bodyOf(server),
    conflicts: realConflicts(route).length,
  }, { sentBase: 3, save: 'saved', body: ['C', 'D'], conflicts: 0 })
  tab.client.stop()
})

type BurstTab = Awaited<ReturnType<typeof savingTab>> & { before: Set<() => void> }

async function burstPage(docs: Row[]) {
  const server = strictDocs()
  const route = saveRoute(server)
  const before = new Set<() => void>()
  const tab = await savingTab(server, route.api, server.fetch, memoryStorage(), docs, store => store.subscribe(() => { for (const fn of [...before]) fn() })) as BurstTab
  tab.before = before
  const outcome = async () => {
    const saved = await tab.saver.save('d')
    await settled(tab.client)
    return { sentBase: lastBase(route), save: saved?.status ?? 'nothing sent', body: bodyOf(server), kept: realConflicts(route).map(v => v.content) }
  }
  return { server, route, tab, outcome }
}

test('a project taken off a document while its text is still being typed never lets that text save over a body another writer saved after', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'D'])
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  assert.equal(server.records.get('documents/d').rev, 2)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
  tab.client.stop()
})

test('a project taken off a document after a save was answered, while text typed during that save is still buffered, never lets the text save over a body another writer saved after', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  editor.type(['C', 'D'])
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  const rev = server.records.get('documents/d').rev
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: rev, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ rev, sentBase: lastBase(route), save: saved?.status ?? 'nothing sent', body: bodyOf(server), kept: realConflicts(route).map(v => v.content) }, { rev: 4, sentBase: 2, save: 'conflict', body: ['B'], kept: [['C', 'D']] })
  tab.client.stop()
})

test('a keystroke on the old text while the editor is still installing another writer’s body saves as a conflict and their body stays', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.type(['A', 'D'])
  editor.install()
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
  tab.client.stop()
})

test('a first keystroke on a document just opened, before the page has looked at the store again, saves as a conflict when another writer’s body arrived meanwhile', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.type(['A', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
  tab.client.stop()
})

test('a document made from its title while its first text is still buffered saves the next burst with no conflict', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await savingTab(server, route.api, server.fetch, memoryStorage(), [])
  tab.store.update(s => ({ documents: [...s.documents, { id: 'd', title: 'Plan', body: ['first'] }] }))
  await settled(tab.client)
  tab.edit('d', { body: ['first'] })
  await settled(tab.client)
  const editor = bodyEditor(tab, 'd')
  editor.type(['first', 'second'])
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ sentBase: lastBase(route), save: saved?.status ?? 'nothing sent', body: bodyOf(server), conflicts: realConflicts(route).length }, { sentBase: 1, save: 'saved', body: ['first', 'second'], conflicts: 0 })
  tab.client.stop()
})

test('typing into a stored empty paragraph that has no text property saves with no conflict, and so does the next burst', async () => {
  const { server, route, tab } = await burstPage([{ id: 'd', title: 'Plan', body: [{ id: 'b1', type: 'p' }] }])
  const editor = bodyEditor(tab, 'd')
  editor.type([{ id: 'b1', type: 'p', text: '' }, { id: 'b2', type: 'p', text: 'x' }])
  editor.flush()
  await settled(tab.client)
  const first = await tab.saver.save('d')
  await settled(tab.client)
  editor.adopt()
  editor.type([{ id: 'b1', type: 'p', text: '' }, { id: 'b2', type: 'p', text: 'xy' }])
  editor.flush()
  await settled(tab.client)
  const second = await tab.saver.save('d')
  assert.deepEqual({ saves: [first?.status, second?.status], bases: route.saves.map(s => s.baseRev), body: bodyOf(server), conflicts: realConflicts(route).length }, { saves: ['saved', 'saved'], bases: [1, 3], body: [{ id: 'b1', type: 'p', text: '' }, { id: 'b2', type: 'p', text: 'xy' }], conflicts: 0 })
  tab.client.stop()
})

test('a second burst after the first one was saved and came back on the live update saves with no conflict', async () => {
  const { server, route, tab } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'one'])
  editor.flush()
  await settled(tab.client)
  const first = await tab.saver.save('d')
  await settled(tab.client)
  editor.adopt()
  editor.install()
  editor.type(['A', 'one', 'two'])
  editor.flush()
  await settled(tab.client)
  const second = await tab.saver.save('d')
  assert.deepEqual({ saves: [first?.status, second?.status], bases: route.saves.map(s => s.baseRev), body: bodyOf(server), conflicts: realConflicts(route).length }, { saves: ['saved', 'saved'], bases: [1, 3], body: ['A', 'one', 'two'], conflicts: 0 })
  tab.client.stop()
})

test('a project taken off a document while a save is unanswered and newer text is still buffered never lets that text save over a body another writer saved after', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  editor.type(['C', 'D'])
  tab.edit('d', { project: undefined })
  const consumed = !tab.client.held('documents', 'd') ? 'no hold' : 'hold kept'
  await ticks()
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  const rev = server.records.get('documents/d').rev
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: rev, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({
    consumed,
    sentBase: lastBase(route),
    save: saved?.status ?? 'nothing sent',
    body: bodyOf(server),
    kept: realConflicts(route).map(v => v.content),
  }, { consumed: 'hold kept', sentBase: 2, save: 'conflict', body: ['B'], kept: [['C', 'D']] })
  tab.client.stop()
})

test('a document deleted on this page while text is still being typed sends nothing when the text flushes, and holds nothing', async () => {
  const { route, tab } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }, { id: 'e', title: 'Other', body: ['E'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'D'])
  tab.store.update(s => ({ documents: s.documents.filter(d => d.id !== 'd') }))
  await settled(tab.client)
  tab.client.arm('documents', 'd', {})
  tab.client.unpin('documents', 'd')
  const saved = await tab.saver.save('d')
  assert.deepEqual({ saved, saves: route.saves.length, held: tab.client.held('documents', 'd') }, { saved: null, saves: 0, held: null })
  tab.client.stop()
})

test('text typed and typed back to the saved text in one burst holds nothing, and the next burst starts from the body the editor shows', async () => {
  const { server, route, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'x'])
  editor.type(['A'])
  editor.flush()
  await settled(tab.client)
  assert.equal(tab.client.held('documents', 'd'), null)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.install()
  editor.type(['B', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual({ ...(await outcome()), saves: route.saves.length }, { sentBase: 2, save: 'saved', body: ['B', 'D'], kept: [], saves: 1 })
  tab.client.stop()
})

test('text flushed while the page’s own save is unanswered saves on top of the saved text with no conflict', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  editor.type(['C', 'D'])
  editor.flush()
  await settled(tab.client)
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ bases: route.saves.map(s => s.baseRev), save: saved?.status ?? 'nothing sent', body: bodyOf(server), conflicts: realConflicts(route).length }, { bases: [1, 2], save: 'saved', body: ['C', 'D'], conflicts: 0 })
  tab.client.stop()
})

test('a burst that ends on the text already held while a save is unanswered keeps that text held, and it saves', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  editor.type(['C', 'x'])
  editor.type(['C'])
  editor.flush()
  const held = tab.client.held('documents', 'd')?.fields['body'] ?? null
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  assert.deepEqual({ held, after: tab.client.held('documents', 'd'), body: bodyOf(server), saves: route.saves.length, conflicts: realConflicts(route).length }, { held: ['C'], after: null, body: ['C'], saves: 1, conflicts: 0 })
  tab.client.stop()
})

test('a project taken off a document that has unsaved text and no burst in progress keeps that text held, and it saves', async () => {
  const { server, route, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  const held = tab.client.held('documents', 'd')?.fields['body'] ?? null
  const result = await outcome()
  await settled(tab.client)
  const project = server.records.get('documents/d').data.project ?? null
  assert.deepEqual({ held, ...result, saves: route.saves.length, project }, { held: ['C'], sentBase: 1, save: 'saved', body: ['C'], kept: [], saves: 1, project: null })
  tab.client.stop()
})

test('a burst whose flush fails on the page leaves no pin behind, so the next burst starts from the body the editor shows', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'x'])
  const off = tab.store.subscribe(() => { throw new Error('a page listener failed') })
  assert.throws(() => editor.flush(), /a page listener failed/)
  off()
  await settled(tab.client)
  tab.edit('d', { body: ['A'] })
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.install()
  editor.type(['B', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 2, save: 'saved', body: ['B', 'D'], kept: [] })
  tab.client.stop()
})

async function titledFirst(competitor: boolean, typedOn: boolean) {
  const { server, route, tab } = await burstPage([])
  const editor = bodyEditor(tab, 'd', { unsaved: true })
  editor.type(['A'])
  editor.title('Plan')
  if (typedOn) editor.type(['A', 'D'])
  await settled(tab.client)
  if (competitor) server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  await settled(tab.client)
  tab.client.stop()
  return { sentBase: lastBase(route), save: saved?.status ?? 'nothing sent', body: bodyOf(server), kept: realConflicts(route).map(v => v.content) }
}

test('text typed on a document that gets its title while the text is buffered, then typed on, saves as a conflict when another writer saved a body before the flush', async () => {
  assert.deepEqual(await titledFirst(true, true), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
})

test('text typed on a document that gets its title while the text is buffered saves as a conflict when another writer saved a body before the flush, with no more typing', async () => {
  assert.deepEqual(await titledFirst(true, false), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A']] })
})

test('text typed on a document that gets its title while the text is buffered, then typed on, saves with no conflict when nobody else wrote', async () => {
  assert.deepEqual(await titledFirst(false, true), { sentBase: 1, save: 'saved', body: ['A', 'D'], kept: [] })
})

test('a first keystroke on a document with no body saves as a conflict when another writer’s body arrived before the editor showed it', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan' }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.type(['D'])
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['D']] })
  tab.client.stop()
})

test('a first keystroke on a document with no body saves with no conflict when nobody else wrote', async () => {
  const { tab, outcome } = await burstPage([{ id: 'd', title: 'Plan' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 1, save: 'saved', body: ['D'], kept: [] })
  tab.client.stop()
})

const ORDERS = ['before the client', 'after the client'] as const

const duringFlush = (tab: BurstTab, order: string, write: () => void) => {
  let done = false
  const once = () => {
    if (done) return
    done = true
    write()
  }
  if (order === ORDERS[0]) {
    tab.before.add(once)
    return () => tab.before.delete(once)
  }
  return tab.store.subscribe(once)
}

async function competedFlush(order: string, typed: unknown[], write: (tab: BurstTab, current: () => unknown[]) => void) {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'x'])
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.type(typed)
  const current = () => tab.store.getState().documents.find(d => d.id === 'd')!.body!
  const off = duringFlush(tab, order, () => write(tab, current))
  editor.flush()
  off()
  await settled(tab.client)
  const result = await outcome()
  tab.client.stop()
  return result
}

async function eachOrder(run: (order: string) => Promise<unknown>) {
  const seen: Record<string, unknown> = {}
  for (const order of ORDERS) seen[order] = await run(order)
  return seen
}
const sameInEachOrder = (expected: unknown) => Object.fromEntries(ORDERS.map(order => [order, expected]))

test('a project taken off the document by another part of the page during the flush leaves the flushed text on the body it was typed over, whichever listener runs first', async () => {
  const seen = await eachOrder(order => competedFlush(order, ['A', 'D'], tab => tab.edit('d', { project: undefined })))
  assert.deepEqual(seen, sameInEachOrder({ sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D']] }))
})

test('a body written by another part of the page during a flush that changed no text is based on what the store holds, not on the burst, whichever listener runs first', async () => {
  const seen = await eachOrder(order => competedFlush(order, ['B'], tab => tab.edit('d', { body: ['B', 'tidied'] })))
  assert.deepEqual(seen, {
    [ORDERS[0]]: { sentBase: 2, save: 'saved', body: ['B', 'tidied'], kept: [] },
    [ORDERS[1]]: { sentBase: 3, save: 'saved', body: ['B', 'tidied'], kept: [] },
  })
})

test('flushed text another part of the page sets aside and puts back during the flush stays on the body it was typed over, whichever listener runs first', async () => {
  const seen = await eachOrder(order => competedFlush(order, ['A', 'D'], (tab, current) => {
    const typed = current()
    tab.edit('d', { body: ['B'] })
    tab.edit('d', { body: typed })
  }))
  assert.deepEqual(seen, sameInEachOrder({ sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D']] }))
})

test('flushed text another part of the page rewrites during the flush stays on the body it was typed over, whichever listener runs first', async () => {
  const seen = await eachOrder(order => competedFlush(order, ['A', 'D'], (tab, current) => tab.edit('d', { body: [...current(), 'tidied'] })))
  assert.deepEqual(seen, sameInEachOrder({ sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D', 'tidied']] }))
})

test('a body change made on the page while text is buffered never lends that text the revision of another writer’s body', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['A', 'D'])
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  tab.edit('d', { body: ['B', 'tidied'] })
  const between = tab.client.held('documents', 'd')!.baseRev
  editor.flush()
  await settled(tab.client)
  assert.deepEqual({ between, ...(await outcome()) }, { between: 2, sentBase: 1, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
  tab.client.stop()
})

test('text typed on unsent text the page already holds carries on from that text, with no conflict', async () => {
  const { tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  editor.type(['C', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual(await outcome(), { sentBase: 1, save: 'saved', body: ['C', 'D'], kept: [] })
  tab.client.stop()
})

test('a first keystroke after another writer removed the body the editor still shows saves as a conflict, never over the removal', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Plan' } }])
  await settled(tab.client)
  editor.adopt()
  editor.install()
  const shown = editor.shown
  editor.type(['A', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual({ shown, ...(await outcome()) }, { shown: ['A'], sentBase: 0, save: 'conflict', body: undefined, kept: [['A', 'D']] })
  tab.client.stop()
})

test('a project taken off a document after the page’s own save showed on the live update, with newer text buffered, leaves that text on the body it was typed over', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = await savingTab(server, slow.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  const answer = deferred()
  slow.gate.after = answer
  const saving = tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  editor.type(['C', 'D'])
  tab.edit('d', { project: undefined })
  const heldAfterPut = tab.client.held('documents', 'd')
  answer.resolve()
  assert.equal((await saving)!.status, 'saved')
  await settled(tab.client)
  const rev = server.records.get('documents/d').rev
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: rev, data: { body: ['B'] } }])
  await settled(tab.client)
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ heldAfterPut, save: saved?.status ?? 'nothing sent', body: bodyOf(server), kept: realConflicts(route).map(v => v.content) }, { heldAfterPut: null, save: 'conflict', body: ['B'], kept: [['C', 'D']] })
  tab.client.stop()
})

test('a burst typed back to the saved text while earlier text is held drops the hold and sends nothing', async () => {
  const { server, route, tab } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  editor.type(['A'])
  editor.flush()
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  assert.deepEqual({ saved, held: tab.client.held('documents', 'd'), saves: route.saves.length, body: bodyOf(server) }, { saved: null, held: null, saves: 0, body: ['A'] })
  tab.client.stop()
})

async function restoredDraft(when: string) {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  if (when === 'before') tab.client.restore('documents', 'd', { body: ['B', 'draft'] })
  editor.type(['A', 'D'])
  if (when === 'after') tab.client.restore('documents', 'd', { body: ['B', 'draft'] })
  editor.adopt()
  editor.flush()
  await settled(tab.client)
  const result = await outcome()
  tab.client.stop()
  return result
}

test('a draft restored just before the first keystroke on text the editor still shows never lends that text the other writer’s revision', async () => {
  assert.deepEqual(await restoredDraft('before'), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
})

test('a draft restored just after the first keystroke never lends the typed text the other writer’s revision', async () => {
  assert.deepEqual(await restoredDraft('after'), { sentBase: 0, save: 'conflict', body: ['B'], kept: [['A', 'D']] })
})

test('text typed on a restored draft the editor shows carries on from that draft, with no conflict', async () => {
  const { server, tab, outcome } = await burstPage([{ id: 'd', title: 'Plan', body: ['A'] }])
  const editor = bodyEditor(tab, 'd')
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  await settled(tab.client)
  tab.client.restore('documents', 'd', { body: ['B', 'draft'] })
  await settled(tab.client)
  editor.adopt()
  editor.install()
  editor.type(['B', 'draft', 'D'])
  editor.flush()
  await settled(tab.client)
  assert.deepEqual({ shown: editor.shown, ...(await outcome()) }, { shown: ['B', 'draft', 'D'], sentBase: 2, save: 'saved', body: ['B', 'draft', 'D'], kept: [] })
  tab.client.stop()
})

async function typedWithoutShown(docs: Row[], changes: (tab: BurstTab) => void, other: Data, typed: { shown: Data | undefined; body: unknown[] }) {
  const { server, tab, outcome } = await burstPage(docs)
  changes(tab)
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: other }])
  await settled(tab.client)
  tab.client.pin('documents', 'd', typed.shown)
  const flushed = { body: typed.body }
  tab.client.arm('documents', 'd', flushed)
  tab.edit('d', flushed)
  tab.client.unpin('documents', 'd')
  await settled(tab.client)
  const result = await outcome()
  tab.client.stop()
  return result
}

test('text typed before the page knows what the editor shows carries on from a restored draft, so it never saves over a body another writer saved', async () => {
  const seen = await typedWithoutShown(
    [{ id: 'd', title: 'Plan', body: ['A'] }],
    tab => tab.client.restore('documents', 'd', { body: ['C'] }),
    { body: ['B'] },
    { shown: undefined, body: ['C', 'D'] },
  )
  assert.deepEqual(seen, { sentBase: 1, save: 'conflict', body: ['B'], kept: [['C', 'D']] })
})

test('text typed on held body and slides keeps the hold’s base when only the body is known, so the held slides never ride on another writer’s revision', async () => {
  const seen = await typedWithoutShown(
    [{ id: 'd', title: 'Plan', body: ['A'], slides: ['S'] }],
    tab => tab.edit('d', { body: ['C'], slides: ['U'] }),
    { body: ['C'], slides: ['T'] },
    { shown: { body: ['C'] }, body: ['C', 'D'] },
  )
  assert.deepEqual(seen, { sentBase: 1, save: 'conflict', body: ['C'], kept: [['C', 'D']] })
})

test('text typed while a save comes back as a conflict stays on the page and is kept as its own conflict version', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const tab = open(server, undefined, { fetch: server.fetch }) as EditTab
  await tab.client.start()
  tab.store.update(() => ({ documents: [{ id: 'd', title: 'Plan', body: ['A'] }] }))
  await settled(tab.client)
  tab.edit = (id, changes) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  const events: string[] = []
  const saver = createSaver({ client: tab.client, api: slow.api, emit: e => events.push(e.status), setTimer: () => 0, clearTimer: () => {}, storage: memoryStorage(), account: 'acct_1', now: () => 1 })
  const shown = () => tab.store.getState().documents.find(d => d.id === 'd')!.body
  const editor = bodyEditor(tab, 'd')
  editor.type(['C'])
  editor.flush()
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  const answer = deferred()
  slow.gate.after = answer
  const first = saver.save('d')
  await ticks()
  editor.type(['C', 'D'])
  editor.flush()
  const typed = shown()
  answer.resolve()
  const firstStatus = (await first)?.status
  await settled(tab.client)
  const afterFirst = { shown: shown(), held: tab.client.held('documents', 'd')?.fields['body'] ?? null }
  const second = await saver.save('d')
  await settled(tab.client)
  assert.deepEqual({
    typed,
    firstStatus,
    afterFirst,
    second: second?.status ?? 'nothing sent',
    kept: realConflicts(route).map(v => v.content),
    body: bodyOf(server),
    events,
  }, {
    typed: ['C', 'D'],
    firstStatus: 'conflict',
    afterFirst: { shown: ['C', 'D'], held: ['C', 'D'] },
    second: 'conflict',
    kept: [['C'], ['C', 'D']],
    body: ['B'],
    events: ['conflict', 'conflict'],
  })
  tab.client.stop()
})

const projectOf = (store: Store, id: string) => store.getState().projects.find(p => p.id === id)

test('the newest value of a field shows after the page’s edit of it is answered, whether another writer changed it before or after that answer', async () => {
  const seen: Record<string, unknown> = {}
  for (const otherFirst of [true, false]) {
    const server = fakeServer()
    const sync = slowSync(server)
    const { client, store } = open(server, undefined, { fetch: sync.fetch })
    await client.start()
    store.update(() => ({ projects: [{ id: 'p', name: 'A', flag: false }] }))
    await settled(client)
    const answer = deferred()
    sync.gate.hold = answer
    store.update(s => ({ projects: s.projects.map(p => ({ ...p, flag: true })) }))
    await waitFor(() => server.records.get('projects/p').rev === 2)
    await ticks()
    const other = () => server.mutate([{ mutationId: 'other-1', op: 'patch', collection: 'projects', id: 'p', data: { flag: false } }])
    if (otherFirst) other()
    await ticks()
    answer.resolve()
    await settled(client)
    if (!otherFirst) other()
    await settled(client)
    seen[otherFirst ? 'other writer before the answer' : 'other writer after the answer'] = { server: server.records.get('projects/p').data.flag, shown: projectOf(store, 'p')!.flag }
    client.stop()
  }
  const same = { server: false, shown: false }
  assert.deepEqual(seen, { 'other writer before the answer': same, 'other writer after the answer': same })
})

test('an edit answered while a resync snapshot is on its way stays in view, whether the snapshot lands before or after the answer', async () => {
  const seen: Record<string, unknown> = {}
  for (const snapshotFirst of [false, true]) {
    const server = fakeServer()
    const sync = slowSync(server)
    const { client, store } = open(server, undefined, { fetch: sync.fetch })
    await client.start()
    store.update(() => ({ projects: [{ id: 'p', name: 'A' }] }))
    await settled(client)
    const snapshot = deferred()
    sync.gate.snapshot = snapshot
    const answer = deferred()
    if (snapshotFirst) sync.gate.hold = answer
    for (const source of [...server.sources]) source.emit('resync', {})
    await ticks()
    store.update(s => ({ projects: s.projects.map(p => ({ ...p, name: 'B' })) }))
    if (snapshotFirst) {
      await waitFor(() => server.records.get('projects/p').rev === 2)
      snapshot.resolve()
      await ticks()
      answer.resolve()
    } else {
      await settled(client)
      snapshot.resolve()
    }
    await ticks()
    await settled(client)
    seen[snapshotFirst ? 'snapshot before the answer' : 'snapshot after the answer'] = { server: server.records.get('projects/p').data.name, shown: projectOf(store, 'p')!.name }
    client.stop()
  }
  const same = { server: 'B', shown: 'B' }
  assert.deepEqual(seen, { 'snapshot after the answer': same, 'snapshot before the answer': same })
})

test('a draft left by an older page with no stored base body is kept as a conflict version even when the server is at the rev it names, and the other body stays', async () => {
  const server = strictDocs()
  const first = await scriptedPage(server)
  first.theirs()
  await settled(first.tab.client)
  first.tab.client.stop()
  const storage = memoryStorage()
  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'left-1', baseRev: 2, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  await page.saver.restore()
  const restoredAsEdit = page.tab.client.held('documents', 'd') !== null
  await page.drain()
  const sent = page.sent.map(x => [x.requestId === 'left-1', x.baseRev])
  assert.deepEqual({ restoredAsEdit, sent, kept: realConflicts(page.route).map(v => v.content), body: bodyOf(server), left: storage.getItem('legan.drafts.documents.acct_1') }, { restoredAsEdit: false, sent: [[false, 0]], kept: [['C']], body: ['B'], left: null })
  page.tab.client.stop()
})

test('a draft whose stored base body is the body the server holds, with its keys in another order, comes back as an edit and saves', async () => {
  const server = strictDocs()
  const first = await scriptedPage(server)
  first.edit([{ type: 'p', text: 'A' }])
  await first.drain()
  first.retitle('Plan 2')
  await settled(first.tab.client)
  first.tab.client.stop()
  const rev = server.records.get('documents/d').rev
  const storage = memoryStorage()
  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'left-1', baseRev: rev - 1, content: { body: [{ type: 'p', text: 'C' }] }, base: [{ body: [{ text: 'A', type: 'p' }] }], at: 1 } }))
  const page = await scriptedPage(server, { storage })
  await page.saver.restore()
  const restoredAsEdit = page.tab.client.held('documents', 'd') !== null
  await page.drain()
  assert.deepEqual({ restoredAsEdit, kept: realConflicts(page.route).map(v => v.content), body: bodyOf(server) }, { restoredAsEdit: true, kept: [], body: [{ type: 'p', text: 'C' }] })
  page.tab.client.stop()
})

test('hiding the page while a save is unanswered and the title changed sends that same save again, not the same id with the new title', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const answer = deferred()
  page.plans.push({ wait: answer }, { wait: answer })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.retitle('Plan 2')
  await settled(page.tab.client)
  const hiding = page.saver.hide()
  await ticks()
  const [first, again] = page.sent
  const draft = JSON.parse(page.storage.getItem('legan.drafts.documents.acct_1')!).d
  answer.resolve()
  await hiding
  await page.drain()
  const pick = (s: (typeof page.sent)[number] | undefined) => s && { requestId: s.requestId, baseRev: s.baseRev, title: s.title, keepalive: s.keepalive }
  assert.deepEqual({ again: pick(again), draftIdIsNew: draft.requestId !== first!.requestId, draftTitle: draft.content.title }, { again: { ...pick(first), keepalive: true }, draftIdIsNew: true, draftTitle: 'Plan 2' })
  assert.deepEqual({ body: bodyOf(server), title: server.records.get('documents/d').data.title }, { body: ['C'], title: 'Plan 2' })
  page.tab.client.stop()
})

test('hiding the page while a save that reached the server is unanswered, after another writer put the old text back, sends that same save again and their text stays', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const answer = deferred()
  page.plans.push({ after: answer })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  await settled(page.tab.client)
  const rev = server.records.get('documents/d').rev
  server.mutate([{ mutationId: 'agent-2', op: 'patch', collection: 'documents', id: 'd', baseRev: rev, data: { body: ['A'] } }])
  await settled(page.tab.client)
  await page.saver.hide()
  answer.resolve()
  await page.drain()
  assert.deepEqual({ ids: new Set(page.sent.map(s => s.requestId)).size, body: bodyOf(server), held: page.tab.client.held('documents', 'd') }, { ids: 1, body: ['A'], held: null })
  page.tab.client.stop()
})

test('an edit whose save waits behind another document’s change, sent at once when the page hides and refused for good, is not sent again by the save that was waiting', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const page = await scriptedPage(server, { fetch: sync.fetch })
  page.tab.store.update(s => ({ documents: [...s.documents, { id: 'e', title: 'Other', body: [] }] }))
  await settled(page.tab.client)
  page.edit(['D'])
  await settled(page.tab.client)
  const busy = deferred()
  sync.gate.hold = busy
  page.tab.store.update(s => ({ documents: s.documents.map(d => (d.id === 'e' ? { ...d, title: 'Other 2' } : d)) }))
  await ticks()
  await page.timers.run()
  page.plans.push({ refuse: tooLarge })
  await page.saver.hide()
  const hidden = page.saver.state('d').state
  busy.resolve()
  await page.drain()
  assert.deepEqual({
    hidden,
    sentD: page.calls.filter(c => JSON.stringify(c.body) === '["D"]').length,
    held: page.tab.client.held('documents', 'd')?.fields['body'] ?? null,
    state: page.saver.state('d').state,
  }, { hidden: 'saving', sentD: 1, held: ['D'], state: 'refused' })
  page.tab.client.stop()
})

test('hiding the page while the title is being saved keeps the typed text’s save, so it goes out once the title is answered', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const page = await scriptedPage(server, { fetch: sync.fetch })
  const answer = deferred()
  sync.gate.hold = answer
  page.retitle('Plan 2')
  await ticks()
  page.edit(['C'])
  await ticks()
  await page.saver.hide()
  const hidden = { sent: page.calls.length, state: page.saver.state('d').state }
  answer.resolve()
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ hidden, body: bodyOf(server), title: server.records.get('documents/d').data.title, held: page.tab.client.held('documents', 'd') }, { hidden: { sent: 0, state: 'saving' }, body: ['C'], title: 'Plan 2', held: null })
  page.tab.client.stop()
})

for (const order of ['queued behind it by its timer', 'queued behind it by a flush', 'typed after it was refused']) {
  test(`text typed while an earlier save is refused for good is still sent and saved (${order})`, async () => {
    const server = strictDocs()
    const page = await scriptedPage(server)
    const refusal = deferred()
    page.plans.push({ wait: refusal, refuse: tooLarge })
    page.edit(['C'])
    await settled(page.tab.client)
    await page.timers.run()
    if (order.startsWith('queued')) {
      page.edit(['D'])
      await settled(page.tab.client)
      if (order.includes('flush')) void page.saver.flush('d').catch(() => {})
      else await page.timers.run()
      refusal.resolve()
    } else {
      refusal.resolve()
      await ticks()
      page.edit(['D'])
      await settled(page.tab.client)
    }
    await page.drain()
    assert.deepEqual({ sent: page.calls.map(c => c.body), body: bodyOf(server), state: page.saver.state('d').state, held: page.tab.client.held('documents', 'd') }, { sent: [['C'], ['D']], body: ['D'], state: 'saved', held: null })
    page.tab.client.stop()
  })
}

test('text typed while a version save is refused for good is still sent and saved', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  const refusal = deferred()
  page.plans.push({ wait: refusal, refuse: tooLarge })
  const version = page.saver.save('d', { newVersion: true })
  await ticks()
  page.edit(['D'])
  await settled(page.tab.client)
  await page.timers.run()
  refusal.resolve()
  await assert.rejects(version, /too large/)
  await page.drain()
  assert.deepEqual({ sent: page.calls.map(c => [c.body, c.newVersion]), body: bodyOf(server), state: page.saver.state('d').state }, { sent: [[['C'], true], [['D'], false]], body: ['D'], state: 'saved' })
  page.tab.client.stop()
})

test('a refused edit survives hiding and restarting with its reason and waits for Save version', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  const before = page.saver.state('d').state
  await page.saver.hide()
  const kept = draftsOf(page.storage)
  page.tab.client.stop()
  const again = await scriptedPage(server, { storage: page.storage })
  await again.saver.restore()
  await again.drain()
  const { state, error } = again.saver.state('d')
  assert.deepEqual({ before, sends: page.calls.length, kept, held: again.tab.client.held('documents', 'd')?.fields['body'], state, sent: again.sent.length }, { before: 'refused', sends: 1, kept: ['C'], held: ['C'], state: 'refused', sent: 0 })
  assert.equal((error as Error).message, tooLarge().message)
  await again.saver.save('d', { newVersion: true })
  assert.deepEqual(again.calls, [{ body: ['C'], newVersion: true }])
  assert.deepEqual(bodyOf(server), ['C'])
  again.tab.client.stop()
})

test('a draft from an earlier visit is kept as a conflict version, not merged, when text was already typed on the page before it came back', async () => {
  const server = strictDocs()
  const first = await scriptedPage(server)
  first.theirs()
  await settled(first.tab.client)
  first.tab.client.stop()
  const storage = memoryStorage()
  storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['D'] }, base: [{ body: ['A'] }], at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.edit(['A'])
  await settled(page.tab.client)
  await page.saver.restore()
  await page.drain()
  assert.deepEqual({ kept: realConflicts(page.route).map(v => v.content), body: bodyOf(server), left: storage.getItem('legan.drafts.documents.acct_1') }, { kept: [['D']], body: ['A'], left: null })
  page.tab.client.stop()
})

test('a title changed while a save was out and the page then closed comes back after a restart instead of being dropped', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const page = await scriptedPage(server, { fetch: sync.fetch })
  const answer = deferred()
  page.plans.push({ wait: answer }, { wait: answer })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.retitle('Plan 2')
  await settled(page.tab.client)
  const hiding = page.saver.hide()
  await ticks()
  const draft = JSON.parse(page.storage.getItem('legan.drafts.documents.acct_1')!).d
  sync.gate.before = () => new Promise(() => {})
  answer.resolve()
  await hiding
  await ticks()
  page.tab.client.stop()
  const kept = JSON.parse(page.storage.getItem('legan.drafts.documents.acct_1') ?? 'null')?.d ?? null
  const again = await scriptedPage(server, { storage: page.storage })
  await again.saver.restore()
  await again.drain()
  const sent = again.sent.map(x => [x.requestId === draft.requestId, x.title, x.body])
  assert.deepEqual({ keptTitle: kept?.content.title ?? null, sent, body: bodyOf(server), left: page.storage.getItem('legan.drafts.documents.acct_1') }, { keptTitle: 'Plan 2', sent: [[true, 'Plan 2', ['C']]], body: ['C'], left: null })
  again.tab.client.stop()
})

const DRAFTS = 'legan.drafts.documents.acct_1'
const draftOf = (storage: MemoryStorage) => JSON.parse(storage.getItem(DRAFTS) ?? 'null')?.d ?? null
const draftsOf = (storage: MemoryStorage) => {
  const all = Object.values(JSON.parse(storage.getItem(DRAFTS) ?? '{}') as Record<string, { content: { body: string[] } }>).flatMap(entry => entry.content.body)
  return all.length ? all : null
}

async function movedOn(route?: (server: FakeServer) => Route) {
  const server = strictDocs()
  const first = await scriptedPage(server, { route: route?.(server) })
  first.theirs()
  await settled(first.tab.client)
  first.tab.client.stop()
  return server
}

test('a draft sent as a conflict version while the page closes before the answer, twice, is kept as one conflict version', async () => {
  let route: Route | undefined
  const server = await movedOn(s => (route = saveRoute(s)))
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const ids: (string | null)[] = []
  for (let i = 0; i < 2; i++) {
    const page = await scriptedPage(server, { storage, route })
    page.plans.push({ after: deferred() })
    void page.saver.restore()
    await ticks()
    ids.push(page.sent[0]?.requestId ?? null)
    page.tab.client.stop()
  }
  const last = await scriptedPage(server, { storage, route })
  await last.saver.restore()
  await last.drain()
  ids.push(last.sent[0]?.requestId ?? null)
  assert.deepEqual({ ids: new Set(ids).size, first: ids[0] !== 'left-1' && ids[0] !== null, kept: realConflicts(route!).map(v => v.content), body: bodyOf(server), left: storage.getItem(DRAFTS) }, { ids: 1, first: true, kept: [['C']], body: ['B'], left: null })
  last.tab.client.stop()
})

test('a draft that must go as a conflict version is not sent when the device cannot keep that request, and the page says it could not be kept', async () => {
  const server = await movedOn()
  const storage = memoryStorage()
  const stored = JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } })
  storage.setItem(DRAFTS, stored)
  const page = await scriptedPage(server, { storage })
  storage.setItem = () => {
    throw new Error('quota')
  }
  await page.saver.restore()
  await page.drain()
  const { state, error } = page.saver.state('d')
  assert.deepEqual({ sent: page.sent.length, left: storage.getItem(DRAFTS), state, code: (error as { code?: string } | null)?.code ?? null, unsaved: page.saver.unsaved() }, { sent: 0, left: stored, state: 'refused', code: 'draft_not_kept', unsaved: 1 })
  page.tab.client.stop()
})

test('a save queued while the same text is refused for good does not send that text again when its timer fires', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const refusal = deferred()
  page.plans.push({ wait: refusal, refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.edit(['D'])
  await settled(page.tab.client)
  page.edit(['C'])
  await settled(page.tab.client)
  refusal.resolve()
  await ticks()
  await page.drain()
  assert.deepEqual({ sent: page.calls.map(c => c.body), held: page.tab.client.held('documents', 'd')?.fields['body'] ?? null, state: page.saver.state('d').state }, { sent: [['C']], held: ['C'], state: 'refused' })
  page.tab.client.stop()
})

test('text a version save was refused for is still saved as an edit when the person saves it', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  page.plans.push({ refuse: tooLarge })
  await assert.rejects(page.saver.save('d', { newVersion: true }), /too large/)
  await page.saver.flush('d')
  await page.drain()
  assert.deepEqual({ sent: page.calls.map(c => [c.body, c.newVersion]), body: bodyOf(server), state: page.saver.state('d').state }, { sent: [[['C'], true], [['C'], false]], body: ['C'], state: 'saved' })
  page.tab.client.stop()
})

test('a draft from an earlier visit stays on the device when another edit is saved before it comes back, and is then kept as a conflict version', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['D'] }, base: [{ body: ['A'] }], at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.edit(['E'])
  await settled(page.tab.client)
  await page.drain()
  const kept = draftsOf(storage)
  await page.saver.restore()
  await page.drain()
  assert.deepEqual({ kept, versions: realConflicts(page.route).map(v => v.content), body: bodyOf(server), left: storage.getItem(DRAFTS) }, { kept: ['D'], versions: [['D']], body: ['E'], left: null })
  page.tab.client.stop()
})

test('a draft whose document is still being made on this page stays on the device instead of being dropped', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const storage = memoryStorage()
  const draft = { requestId: 'left-1', baseRev: 1, content: { body: ['N'] }, base: [{ body: [] }], at: 1 }
  storage.setItem(DRAFTS, JSON.stringify({ n: draft }))
  const page = await scriptedPage(server, { storage, fetch: sync.fetch })
  sync.gate.before = () => new Promise(() => {})
  page.tab.store.update(s => ({ documents: [...s.documents, { id: 'n', title: 'New', body: [] }] }))
  await ticks()
  await page.saver.restore()
  assert.deepEqual(JSON.parse(storage.getItem(DRAFTS) ?? 'null')?.n ?? null, draft)
  page.tab.client.stop()
})

test('a draft whose document the server says is gone is dropped', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ x: { requestId: 'left-1', baseRev: 1, content: { body: ['N'] }, base: [{ body: [] }], at: 1 } }))
  const page = await scriptedPage(server, { storage })
  await page.saver.restore()
  assert.deepEqual({ left: storage.getItem(DRAFTS), sent: page.sent.length }, { left: null, sent: 0 })
  page.tab.client.stop()
})

test('hiding the page sends an unanswered save again for the edit it was made from, so newer held text with the same words still saves after that save comes back as a conflict', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const answer = deferred()
  page.plans.push({ wait: answer })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.theirs()
  await settled(page.tab.client)
  page.edit(['B'])
  await settled(page.tab.client)
  const undone = page.tab.client.held('documents', 'd')
  page.edit(['C'])
  await settled(page.tab.client)
  await page.saver.hide()
  answer.resolve()
  await page.drain()
  assert.deepEqual({ undone, body: bodyOf(server), held: page.tab.client.held('documents', 'd') }, { undone: null, body: ['C'], held: null })
  page.tab.client.stop()
})

const offline = () => Object.assign(new TypeError('offline'), { code: 'network' })

async function ownDraft() {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  page.plans.push({ refuse: offline })
  await page.saver.hide()
  await ticks()
  return { server, page, kept: draftOf(page.storage)?.content.body ?? null }
}

test('a draft this page kept on hiding goes from the device when its text was undone and other text is then saved', async () => {
  const { server, page, kept } = await ownDraft()
  page.edit(['A'])
  await settled(page.tab.client)
  page.edit(['F'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ kept, body: bodyOf(server), left: draftOf(page.storage)?.content.body ?? null }, { kept: ['C'], body: ['F'], left: null })
  page.tab.client.stop()
})

test('a draft this page kept on hiding goes once a later save with that text in it is kept as a version', async () => {
  const { server, page, kept } = await ownDraft()
  page.theirs()
  await settled(page.tab.client)
  page.edit(['C', 'F'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ kept, body: bodyOf(server), versions: realConflicts(page.route).map(v => v.content), left: draftOf(page.storage)?.content.body ?? null }, { kept: ['C'], body: ['B'], versions: [['C', 'F']], left: null })
  page.tab.client.stop()
})

test('a draft this page kept on hiding is cleared once more text typed on it is saved', async () => {
  const { server, page, kept } = await ownDraft()
  page.edit(['C', 'F'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ kept, body: bodyOf(server), left: page.storage.getItem(DRAFTS) }, { kept: ['C'], body: ['C', 'F'], left: null })
  page.tab.client.stop()
})

test('hiding the page during a version save that is refused, and refused again when hide sends it, still lets the unchanged edit save as an edit', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  const version = deferred()
  page.plans.push({ wait: version, refuse: tooLarge }, { refuse: tooLarge })
  const saving = page.saver.save('d', { newVersion: true })
  await ticks()
  await page.saver.hide()
  version.resolve()
  await assert.rejects(saving, /too large/)
  await page.saver.flush('d')
  await page.drain()
  assert.deepEqual({ sent: page.sent.map(s => [s.body, !!s.newVersion, s.keepalive]), body: bodyOf(server), state: page.saver.state('d').state }, { sent: [[['C'], true, false], [['C'], true, true], [['C'], false, false]], body: ['C'], state: 'saved' })
  page.tab.client.stop()
})

test('a draft the device could not keep does not stop the same text typed on the page from saving', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.edit(['C'])
  await settled(page.tab.client)
  storage.setItem = () => {
    throw new Error('quota')
  }
  await page.saver.restore()
  const before = { sent: page.sent.length, left: draftOf(storage)?.requestId ?? null }
  await page.saver.flush('d')
  await page.drain()
  assert.deepEqual({ before, sent: page.sent.map(s => [s.body, s.baseRev]), body: bodyOf(server) }, { before: { sent: 0, left: 'left-1' }, sent: [[['C'], 1]], body: ['C'] })
  page.tab.client.stop()
})

test('an edit refused for good and then undone leaves nothing reading refused, and the same text typed again stays refused without being sent', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['A'])
  await settled(page.tab.client)
  await page.drain()
  const undone = { state: page.saver.state('d').state, unsaved: page.saver.unsaved() }
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ undone, again: page.saver.state('d').state, sent: page.calls.map(c => c.body) }, { undone: { state: 'saved', unsaved: 0 }, again: 'refused', sent: [['C']] })
  page.tab.client.stop()
})

test('an edit refused for good and then undone still lets other text typed after it save', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['A'])
  await settled(page.tab.client)
  page.edit(['E'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ sent: page.calls.map(c => c.body), body: bodyOf(server), state: page.saver.state('d').state }, { sent: [['C'], ['E']], body: ['E'], state: 'saved' })
  page.tab.client.stop()
})

test('a draft whose document another writer deleted and this page is making again stays on the device', async () => {
  const server = strictDocs()
  const sync = slowSync(server)
  const storage = memoryStorage()
  const draft = { requestId: 'left-1', baseRev: 1, content: { body: ['N'] }, base: [{ body: ['A'] }], at: 1 }
  const page = await scriptedPage(server, { storage, fetch: sync.fetch })
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  await settled(page.tab.client)
  sync.gate.before = () => new Promise(() => {})
  page.tab.store.update(s => ({ documents: [...s.documents.filter(d => d.id !== 'd'), { id: 'd', title: 'Plan', body: ['A'] }] }))
  await ticks()
  storage.setItem(DRAFTS, JSON.stringify({ d: draft }))
  await page.saver.restore()
  assert.deepEqual(draftOf(storage), draft)
  page.tab.client.stop()
})

test('a draft sent as a conflict version while another edit is held never becomes a base for that edit, so it cannot save over the other writer after a restart', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.edit(['D'])
  await settled(page.tab.client)
  page.plans.push({ wait: deferred() })
  void page.saver.restore()
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['C'] } }])
  await settled(page.tab.client)
  page.plans.push({ wait: deferred() })
  await page.saver.hide()
  page.tab.client.stop()
  const kept = draftOf(storage)
  const again = await scriptedPage(server, { storage })
  await again.saver.restore()
  await again.drain()
  assert.deepEqual({ bases: kept.base, body: bodyOf(server), versions: realConflicts(again.route).map(v => v.content) }, { bases: [{ body: ['A'] }], body: ['C'], versions: [['D']] })
  again.tab.client.stop()
})

test('a draft sent as a conflict version and refused for good, with no edit held, leaves the page reading refused', async () => {
  const server = await movedOn()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.plans.push({ refuse: tooLarge })
  await page.saver.restore()
  await page.drain()
  const { state, error } = page.saver.state('d')
  assert.deepEqual({ state, code: (error as { code?: string } | null)?.code ?? null, unsaved: page.saver.unsaved(), left: draftOf(storage)?.content.body ?? null }, { state: 'refused', code: 'too_large', unsaved: 1, left: ['C'] })
  page.tab.client.stop()
})

async function legacyBeside(typed: unknown[]) {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.edit(typed)
  await settled(page.tab.client)
  page.plans.push({ refuse: tooLarge })
  await page.saver.restore()
  return { server, storage, page }
}

for (const how of ['its timer', 'a flush', 'hiding the page']) {
  test(`text typed before a draft with the same words came back, which was then refused for good as a conflict version, still saves as an edit through ${how}`, async () => {
    const { server, storage, page } = await legacyBeside(['C'])
    if (how === 'a flush') await page.saver.flush('d')
    if (how === 'hiding the page') await page.saver.hide()
    const kept = how === 'hiding the page' ? draftOf(storage) : null
    await page.drain()
    assert.deepEqual({ sent: page.sent.map(s => [s.body, s.baseRev]), body: bodyOf(server), refusalKept: !!kept?.refused }, { sent: [[['C'], 0], [['C'], 1]], body: ['C'], refusalKept: false })
    page.tab.client.stop()
  })
}

test('a draft sent as a conflict version and refused for good while other text is held still reads refused after that text is undone', async () => {
  const { page } = await legacyBeside(['D'])
  page.edit(['A'])
  await settled(page.tab.client)
  await page.drain()
  const { state, error } = page.saver.state('d')
  assert.deepEqual({ state, code: (error as { code?: string } | null)?.code ?? null, unsaved: page.saver.unsaved() }, { state: 'refused', code: 'too_large', unsaved: 1 })
  page.tab.client.stop()
})

test('an edit undone while its save is out, then refused for good, stays refused when the same text is typed again and is not sent again', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const answer = deferred()
  page.plans.push({ wait: answer, refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.edit(['A'])
  await settled(page.tab.client)
  answer.resolve()
  await page.drain()
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ sent: page.calls.map(c => c.body), state: page.saver.state('d').state }, { sent: [['C']], state: 'refused' })
  page.tab.client.stop()
})

test('a version save refused for good after its text was undone leaves the page reading saved, and pressing Save version again still sends it', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.edit(['C'])
  await settled(page.tab.client)
  const answer = deferred()
  page.plans.push({ wait: answer, refuse: tooLarge })
  const first = page.saver.save('d', { newVersion: true })
  await ticks()
  page.edit(['A'])
  await settled(page.tab.client)
  answer.resolve()
  await assert.rejects(first, /too large/)
  await page.drain()
  const after = { state: page.saver.state('d').state, unsaved: page.saver.unsaved() }
  await page.saver.save('d', { newVersion: true })
  assert.deepEqual({ after, sent: page.calls.map(c => [c.body, c.newVersion]) }, { after: { state: 'saved', unsaved: 0 }, sent: [[['C'], true], [['A'], true]] })
  page.tab.client.stop()
})

test('a copy kept on hiding the page while its save is still out stays on the device when the text is undone, as on main', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ wait: deferred() }, { wait: deferred() })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  await ticks()
  void page.saver.hide()
  await ticks()
  page.edit(['A'])
  await settled(page.tab.client)
  await ticks()
  assert.deepEqual(draftOf(page.storage)?.content.body ?? null, ['C'])
  page.tab.client.stop()
})

test('a separate refused draft keeps its words and reason through a refused edit, hiding, undoing and restarting until the person uses the words', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['E'] }, base: 'old-hash', at: 1 } }))
  const page = await scriptedPage(server, { storage })
  page.plans.push({ refuse: tooLarge })
  await page.saver.restore()
  await page.drain()
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  await page.saver.hide()
  page.edit(['A'])
  await settled(page.tab.client)
  heardNothingNew(server)
  await page.drain()
  await page.saver.hide()
  const left = draftsOf(storage)
  page.tab.client.stop()
  const again = await scriptedPage(server, { storage })
  await again.saver.restore()
  await again.drain()
  assert.deepEqual({ first: page.sent.map(c => [c.body, c.baseRev]), left, offered: again.sent.length, body: bodyOf(server) }, { first: [[['E'], 0], [['C'], 1]], left: ['E'], offered: 0, body: ['A'] })
  const { state, error } = again.saver.state('d')
  assert.equal(state, 'refused')
  assert.equal((error as Error).message, tooLarge().message)
  const words = draftsOf(storage)
  assert.deepEqual(words, ['E'])
  again.edit(words!)
  await settled(again.tab.client)
  await again.saver.save('d', { newVersion: true })
  assert.deepEqual(again.calls, [{ body: ['E'], newVersion: true }])
  assert.deepEqual(bodyOf(server), ['E'])
  again.tab.client.stop()
})

test('Save version pressed for an edit refused for good, then undone and the version refused for good too, leaves nothing to come back after a restart', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  await page.saver.hide()
  const answer = deferred()
  page.plans.push({ wait: answer, refuse: tooLarge })
  const version = page.saver.save('d', { newVersion: true })
  await ticks()
  page.edit(['A'])
  await settled(page.tab.client)
  answer.resolve()
  await assert.rejects(version, /too large/)
  await page.drain()
  await page.saver.hide()
  page.tab.client.stop()
  const again = await scriptedPage(server, { storage: page.storage })
  await again.saver.restore()
  await again.drain()
  assert.deepEqual({ sent: page.calls.map(c => [c.body, c.newVersion]), left: page.storage.getItem(DRAFTS), held: again.tab.client.held('documents', 'd'), again: again.sent.length, body: bodyOf(server) }, { sent: [[['C'], false], [['C'], true]], left: null, held: null, again: 0, body: ['A'] })
  again.tab.client.stop()
})

test('an edit refused for good on one base goes out once more when the same text is typed on a newer base, and not again on that same base', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  const answer = deferred()
  page.plans.push({ wait: answer, refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.timers.run()
  page.edit(['A'])
  await settled(page.tab.client)
  answer.resolve()
  await page.drain()
  heardNothingNew(server)
  page.theirs()
  await settled(page.tab.client)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  const moved = page.sent.map(c => [c.body, c.baseRev])
  page.edit(['B'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ moved, sent: page.sent.length, state: page.saver.state('d').state }, { moved: [[['C'], 1], [['C'], 2]], sent: 2, state: 'refused' })
  page.tab.client.stop()
})

test('typing an edit refused for good again, with no save waiting, tells a listener of the saver that the page now reads refused', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['A'])
  await settled(page.tab.client)
  await page.drain()
  const before = page.saver.state('d').state
  const heard: unknown[] = []
  page.saver.onChange(() => heard.push(page.saver.state('d').state))
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  assert.deepEqual({ before, heard: heard.at(-1) ?? null, state: page.saver.state('d').state, sent: page.sent.length }, { before: 'saved', heard: 'refused', state: 'refused', sent: 1 })
  page.tab.client.stop()
})

async function refusedThenVersionHidden(server: FakeServer) {
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  const version = deferred()
  page.plans.push({ wait: version, refuse: tooLarge })
  const pressed = page.saver.save('d', { newVersion: true })
  await ticks()
  await page.saver.hide()
  version.resolve()
  await assert.rejects(pressed, /too large/)
  page.tab.client.stop()
  return page
}

test('an edit refused while saving a version reopens with its reason and Save version uses the newer base', async () => {
  const server = strictDocs()
  const page = await refusedThenVersionHidden(server)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { project: 'q' } }])
  const again = await scriptedPage(server, { storage: page.storage })
  await again.saver.restore()
  await again.drain()
  assert.equal(again.sent.length, 0)
  assert.deepEqual(again.tab.client.held('documents', 'd')?.fields['body'], ['C'])
  assert.equal(again.saver.state('d').state, 'refused')
  assert.equal((again.saver.state('d').error as Error).message, tooLarge().message)
  await again.saver.save('d', { newVersion: true })
  await again.drain()
  assert.deepEqual({ sent: again.sent.map(c => [c.body, c.baseRev]), body: bodyOf(server), state: again.saver.state('d').state }, { sent: [[['C'], 2]], body: ['C'], state: 'saved' })
  again.tab.client.stop()
})

test('a refused version keeps its reason across restarts on the same base and waits for Save version even after the words are retyped and hidden', async () => {
  const server = strictDocs()
  const page = await refusedThenVersionHidden(server)
  const again = await scriptedPage(server, { storage: page.storage })
  again.plans.push({ refuse: tooLarge })
  await again.saver.restore()
  await again.drain()
  assert.equal(again.sent.length, 0)
  assert.deepEqual(again.tab.client.held('documents', 'd')?.fields['body'], ['C'])
  assert.equal((again.saver.state('d').error as Error).message, tooLarge().message)
  await assert.rejects(again.saver.save('d', { newVersion: true }), /too large/)
  await again.saver.flush('d').catch(() => null)
  await again.drain()
  const second = { sent: again.sent.map(c => [c.body, c.baseRev]), state: again.saver.state('d').state }
  again.edit(['A'])
  await settled(again.tab.client)
  await again.drain()
  again.edit(['C'])
  await settled(again.tab.client)
  await again.saver.hide()
  again.tab.client.stop()
  const third = await scriptedPage(server, { storage: again.storage })
  await third.saver.restore()
  await third.drain()
  assert.deepEqual({ second, offered: third.sent.length, body: bodyOf(server) }, { second: { sent: [[['C'], 1]], state: 'refused' }, offered: 0, body: ['A'] })
  assert.equal((third.saver.state('d').error as Error).message, tooLarge().message)
  assert.deepEqual(third.tab.client.held('documents', 'd')?.fields['body'], ['C'])
  await third.saver.save('d', { newVersion: true })
  assert.deepEqual(third.sent.map(c => [c.body, c.baseRev]), [[['C'], 1]])
  assert.deepEqual(bodyOf(server), ['C'])
  third.tab.client.stop()
})

test('an edit refused for good, undone and typed again, is kept on the device when the page hides before its save would start, and a restart finds it', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['A'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['C'])
  await settled(page.tab.client)
  await page.saver.hide()
  const kept = draftOf(page.storage)?.content.body ?? null
  page.tab.client.stop()
  const again = await scriptedPage(server, { storage: page.storage })
  await again.saver.restore()
  assert.deepEqual({ sends: page.calls.length, kept, held: again.tab.client.held('documents', 'd')?.fields['body'] ?? null }, { sends: 1, kept: ['C'], held: ['C'] })
  again.tab.client.stop()
})

test('typing an edit refused for good again reads refused at once and tells a listener, and when its save would start nothing is sent', async () => {
  const server = strictDocs()
  const page = await scriptedPage(server)
  page.plans.push({ refuse: tooLarge })
  page.edit(['C'])
  await settled(page.tab.client)
  await page.drain()
  page.edit(['A'])
  await settled(page.tab.client)
  await page.drain()
  const heard: unknown[] = []
  page.saver.onChange(() => heard.push(page.saver.state('d').state))
  page.edit(['C'])
  await settled(page.tab.client)
  const now = { state: page.saver.state('d').state, heard: heard.at(-1) ?? null, unsaved: page.saver.unsaved() }
  await page.drain()
  assert.deepEqual({ now, sent: page.sent.length, state: page.saver.state('d').state }, { now: { state: 'refused', heard: 'refused', unsaved: 1 }, sent: 1, state: 'refused' })
  page.tab.client.stop()
})

test('a draft stored with a refusal by the earlier format comes back as a plain draft and is sent once', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: 1, content: { body: ['C'] }, base: [{ body: ['A'] }], at: 1, refused: { code: 'too_large', status: 413, message: 'This document is too large to save.' } } }))
  const page = await scriptedPage(server, { storage })
  await page.saver.restore()
  await page.drain()
  assert.deepEqual({ sent: page.sent.map(c => [c.body, c.baseRev]), body: bodyOf(server), state: page.saver.state('d').state }, { sent: [[['C'], 1]], body: ['C'], state: 'saved' })
  page.tab.client.stop()
})

test('taking a document out of its project while a title save is refused never puts the old body back over another writer’s body', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  tab.edit('d', { title: 'Plan 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'] } }])
  answer.resolve()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ body: record.data.body }, { body: ['B'] }, `rev ${record.rev}, project ${record.data.project}`)
  tab.client.stop()
})

test('taking a document out of its project while another writer saves its body and title still takes it out on the retry, and their body and title stay', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const sent: unknown[] = []
  sync.gate.before = async mutations => {
    sent.push(...mutations.map(m => m.baseRev))
    server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['B'], title: 'Their plan' } }])
    sync.gate.before = async again => { sent.push(...again.map(m => m.baseRev)) }
  }
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  await ticks()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  const shown = tab.store.getState().documents.find(d => d.id === 'd')
  assert.deepEqual({
    sent,
    body: record.data.body,
    title: record.data.title,
    project: record.data.project ?? null,
    shown: [shown!.body, shown!.title, shown!.project ?? null],
  }, { sent: [1, 2], body: ['B'], title: 'Their plan', project: null, shown: [['B'], 'Their plan', null] })
  tab.client.stop()
})

test('taking a document out of its project while another writer deletes it never brings the document back', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  tab.edit('d', { title: 'Plan 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  answer.resolve()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ deleted: !!record.deleted, rev: record.rev, shown: tab.store.getState().documents.some(d => d.id === 'd') }, { deleted: true, rev: 2, shown: false })
  tab.client.stop()
})

test('taking a document out of its project while its create is refused sends nothing and reports the conflict, so the server has no such document', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  tab.store.update(s => ({ documents: [...s.documents, { id: 'd', title: 'Plan', body: ['A'], project: 'p' }] }))
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.map(m => [m.op, m.baseRev ?? null])) }
  answer.resolve()
  await settled(tab.client)
  const reported = tab.client.unresolvedConflicts().map(c => [c.id, c.mine.op, c.server])
  assert.deepEqual({ sent, record: server.records.get('documents/d') ?? null, reported, shown: tab.store.getState().documents.some(d => d.id === 'd') }, { sent: [], record: null, reported: [['d', 'put', null]], shown: false })
  tab.client.stop()
})

const twoDocs = [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }, { id: 'e', title: 'Other', body: [] }]
const shownDoc = (tab: Tab) => tab.store.getState().documents.find(d => d.id === 'd') ?? null
const reportedFor = (tab: Tab) => tab.client.unresolvedConflicts().filter(c => c.id === 'd').map(c => [c.mine.op, c.server ? { deleted: !!c.server.deleted, project: c.server.data?.['project'] ?? null } : null])

test('taking a document out of its project after another writer renamed and pinned it, before the page redrew, keeps their name and pin', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await savingTab(server, route.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Their plan', pinned: true } }])
  await Promise.resolve()
  const before = { copy: tab.client.current('documents', 'd').rev, shown: shownDoc(tab)!.title }
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  const record = server.records.get('documents/d').data
  assert.deepEqual({ before, title: record.title, pinned: record.pinned ?? null, project: record.project ?? null, body: record.body }, { before: { copy: 2, shown: 'Plan' }, title: 'Their plan', pinned: true, project: null, body: ['A'] })
  tab.client.stop()
})

test('taking a document out of its project while another writer moves it to another project sends nothing, reports the conflict and shows their project', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
  const busy = deferred()
  sync.gate.hold = busy
  tab.edit('e', { title: 'Other 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { project: 'q' } }])
  await ticks()
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
  busy.resolve()
  await settled(tab.client)
  assert.deepEqual({ sent, project: server.records.get('documents/d').data.project, shown: shownDoc(tab)!.project ?? null, reported: reportedFor(tab) }, { sent: [], project: 'q', shown: 'q', reported: [['put', { deleted: false, project: 'q' }]] })
  tab.client.stop()
})

for (const ahead of [0, 98, 99]) {
  test(`a document taken out of a project and then put in another, behind a busy batch with ${ahead} other changes ahead, ends in the new project when the first save meets another writer`, async () => {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
    const busy = deferred()
    sync.gate.hold = busy
    tab.edit('e', { title: 'E0' })
    await ticks()
    for (let i = 1; i <= ahead; i++) tab.edit('e', { title: `E${i}` })
    tab.edit('d', { project: undefined })
    tab.edit('d', { project: 'q' })
    await ticks()
    const sent: unknown[] = []
    let competed = false
    const watch = async (ms: SentMutation[]) => {
      sent.push(ms.filter(m => m.id === 'd').map(m => m.op))
      if (!competed && ms.some(m => m.id === 'd' && m.op === 'put')) {
        competed = true
        server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: server.records.get('documents/d').rev, data: { title: 'Their plan' } }])
      }
      sync.gate.before = watch
    }
    sync.gate.before = watch
    busy.resolve()
    await settled(tab.client)
    const record = server.records.get('documents/d').data
    assert.deepEqual({ project: record.project ?? null, title: record.title, order: sent.flat(), shown: shownDoc(tab)!.project ?? null }, { project: 'q', title: 'Their plan', order: ['put', 'put', 'patch'], shown: 'q' })
    tab.client.stop()
  })
}

test('a document another writer deletes while it waits to be taken out of its project, after the page redrew it, is gone from the page and the conflict is reported', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
  const busy = deferred()
  sync.gate.hold = busy
  tab.edit('e', { title: 'Other 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  await ticks()
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
  busy.resolve()
  await settled(tab.client)
  await ticks()
  assert.deepEqual({ sent, deleted: server.records.get('documents/d').deleted, shown: !!shownDoc(tab), reported: reportedFor(tab) }, { sent: [], deleted: true, shown: false, reported: [['put', { deleted: true, project: null }]] })
  tab.client.stop()
})

test('a document another writer deletes just before it is taken out of its project, before the page redrew, is gone from the page and the conflict is reported', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  await Promise.resolve()
  const stillShown = !!shownDoc(tab)
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  await ticks()
  assert.deepEqual({ stillShown, sent, deleted: server.records.get('documents/d').deleted, shown: !!shownDoc(tab), reported: reportedFor(tab) }, { stillShown: true, sent: [], deleted: true, shown: false, reported: [['put', { deleted: true, project: null }]] })
  tab.client.stop()
})

test('a document whose create is refused, taken out of its project while another writer creates one with the same id and its change has not arrived, leaves their document as it is', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  tab.store.update(s => ({ documents: [...s.documents, { id: 'd', title: 'Plan', body: ['A'], project: 'p' }] }))
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  muteStream(server)
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'd', baseRev: 0, data: { id: 'd', title: 'Their plan', body: ['B'], project: 'p' } }])
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
  answer.resolve()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ sent, rev: record.rev, data: record.data, reported: reportedFor(tab) }, { sent: [], rev: 1, data: { id: 'd', title: 'Their plan', body: ['B'], project: 'p' }, reported: [['put', null]] })
  tab.client.stop()
})

test('a document deleted by another writer and seen only through a fresh snapshot, while it waits to be taken out of its project, is never brought back', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const answer = deferred()
  sync.gate.refuse = 'too_large'
  sync.gate.hold = answer
  tab.edit('d', { title: 'Plan 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  const sources = [...server.sources]
  server.sources.clear()
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  for (const source of sources) source.emit('resync', {})
  await ticks()
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
  answer.resolve()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ sent, deleted: record.deleted, rev: record.rev, shown: !!shownDoc(tab), reported: reportedFor(tab) }, { sent: [], deleted: true, rev: 2, shown: false, reported: [['put', null]] })
  tab.client.stop()
})

const titleOnly = [{ id: 'd', title: 'Plan', project: 'p' }, { id: 'e', title: 'Other', body: [] }]

for (const other of ['moves it to another project', 'deletes it', 'deletes it and the page learns only from a fresh snapshot']) {
  test(`taking a document with no text out of its project while another writer ${other} sends nothing and reports the conflict`, async () => {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), titleOnly)
    const busy = deferred()
    sync.gate.hold = busy
    tab.edit('e', { title: 'Other 2' })
    await ticks()
    tab.edit('d', { project: undefined })
    await ticks()
    const sources = other.includes('snapshot') ? [...server.sources] : null
    if (sources) server.sources.clear()
    if (other.includes('moves')) server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { project: 'q' } }])
    else server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
    if (sources) for (const source of sources) source.emit('resync', {})
    await ticks()
    const sent: unknown[] = []
    sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => m.op)) }
    busy.resolve()
    await settled(tab.client)
    await ticks()
    const record = server.records.get('documents/d')
    const expected = other.includes('moves')
      ? { sent: [], deleted: false, project: 'q', shown: 'q', reported: 1 }
      : { sent: [], deleted: true, project: null, shown: null, reported: 1 }
    assert.deepEqual({ sent, deleted: !!record.deleted, project: record.data?.project ?? null, shown: shownDoc(tab) ? shownDoc(tab)!.project ?? null : null, reported: reportedFor(tab).length }, expected)
    tab.client.stop()
  })
}

test('taking a document out of its project just after a fresh snapshot dropped it, before the page redrew, sends nothing and does not create it again', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  const sources = [...server.sources]
  server.sources.clear()
  server.mutate([{ mutationId: 'agent-1', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  const sent: unknown[] = []
  sync.gate.before = async ms => { sent.push(...ms.filter(m => m.id === 'd').map(m => [m.op, m.baseRev ?? null])) }
  let edited = null
  let checks = 0
  const check = () => {
    if (tab.client.current('documents', 'd').rev === 0 && shownDoc(tab)) {
      tab.edit('d', { project: undefined })
      edited = true
      return
    }
    if (checks++ < 500) queueMicrotask(check)
  }
  queueMicrotask(check)
  for (const source of sources) source.emit('resync', {})
  await ticks()
  await settled(tab.client)
  await ticks()
  const record = server.records.get('documents/d')
  assert.deepEqual({ edited, sent, deleted: record.deleted, rev: record.rev, shown: !!shownDoc(tab) }, { edited: true, sent: [], deleted: true, rev: 2, shown: false })
  tab.client.stop()
})

test('a document taken out of its project after another writer renamed it, while an unrelated save was out, shows their name once the removal lands', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
  const busy = deferred()
  sync.gate.hold = busy
  tab.edit('e', { title: 'Other 2' })
  await ticks()
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Their plan' } }])
  await ticks()
  const between = shownDoc(tab)!.title
  busy.resolve()
  await settled(tab.client)
  await ticks()
  const record = server.records.get('documents/d')
  assert.deepEqual({ between, server: [record.rev, record.data.title, record.data.project ?? null], shown: [shownDoc(tab)!.title, shownDoc(tab)!.project ?? null] }, { between: 'Plan', server: [3, 'Their plan', null], shown: ['Their plan', null] })
  tab.client.stop()
})

test('a title changed while text is held, then another writer’s newer title, then the save: today the held title rides on the body save and replaces theirs', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const tab = await savingTab(server, route.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }])
  tab.edit('d', { body: ['C'] })
  await settled(tab.client)
  tab.edit('d', { title: 'Mine' })
  tab.edit('d', { project: undefined })
  await settled(tab.client)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Theirs' } }])
  await settled(tab.client)
  const saved = await tab.saver.save('d')
  await settled(tab.client)
  const record = server.records.get('documents/d').data
  assert.deepEqual({ save: saved!.status, sentTitle: route.saves.at(-1)!.title, title: record.title, body: record.body, project: record.project ?? null }, { save: 'saved', sentTitle: 'Mine', title: 'Mine', body: ['C'], project: null })
  tab.client.stop()
})

for (const ahead of [0, 99, 100]) {
  test(`putting a document in another project while the answer to taking it out of its project is still being read waits for that answer, and ends in the new project, with ${ahead} other changes queued ahead of the removal`, async () => {
    const server = strictDocs()
    const route = saveRoute(server)
    const sync = slowSync(server)
    const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
    const busy = deferred()
    sync.gate.hold = busy
    tab.edit('e', { title: 'E0' })
    await ticks()
    for (let i = 1; i <= ahead; i++) tab.edit('e', { title: `E${i}` })
    tab.edit('d', { project: undefined })
    await ticks()
    const body = deferred()
    const sent: unknown[] = []
    let competed = false
    const watch = async (ms: SentMutation[]) => {
      sent.push(ms.filter(m => m.id === 'd').map(m => m.op))
      if (!competed && ms.some(m => m.id === 'd' && m.op === 'put')) {
        competed = true
        server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: server.records.get('documents/d').rev, data: { title: 'Their plan' } }])
        sync.gate.slowBody = body
      }
      sync.gate.before = watch
    }
    sync.gate.before = watch
    busy.resolve()
    await waitFor(() => competed)
    await ticks()
    tab.edit('d', { project: 'q' })
    await ticks()
    tab.edit('e', { title: 'Other 2' })
    await ticks()
    const during = sent.flat()
    body.resolve()
    await settled(tab.client)
    const record = server.records.get('documents/d').data
    assert.deepEqual({ during, order: sent.flat(), project: record.project ?? null, title: record.title, other: server.records.get('documents/e').data.title }, { during: ['put'], order: ['put', 'put', 'patch'], project: 'q', title: 'Their plan', other: 'Other 2' })
    tab.client.stop()
  })
}

test('a document taken out of its project shows another writer’s later change when that change was drawn before the removal’s own answer came back', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const tab = await savingTab(server, route.api, sync.fetch, memoryStorage(), twoDocs)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Their plan' } }])
  await settled(tab.client)
  const answer = deferred()
  sync.gate.hold = answer
  tab.edit('d', { project: undefined })
  await ticks()
  server.mutate([{ mutationId: 'agent-2', op: 'patch', collection: 'documents', id: 'd', baseRev: 3, data: { title: 'Their plan 2' } }])
  await ticks()
  const between = shownDoc(tab)!.title
  answer.resolve()
  await settled(tab.client)
  await ticks()
  const record = server.records.get('documents/d')
  assert.deepEqual({ between, server: [record.rev, record.data.title, record.data.project ?? null], shown: [shownDoc(tab)!.title, shownDoc(tab)!.project ?? null] }, { between: 'Their plan', server: [4, 'Their plan 2', null], shown: ['Their plan 2', null] })
  tab.client.stop()
})

type LaterTimer = { fn: () => void; at: number; on: boolean }

function fakeLater() {
  const timers: LaterTimer[] = []
  let now = 0
  const later = (fn: () => void, ms: number) => {
    const timer = { fn, at: now + ms, on: true }
    timers.push(timer)
    return () => {
      timer.on = false
    }
  }
  const turn = () => tick()
  const next = (until: number) => timers.filter(t => t.on && t.at <= until).sort((a, b) => a.at - b.at)[0]
  const fire = async (timer: LaterTimer) => {
    now = Math.max(now, timer.at)
    timer.on = false
    timer.fn()
    await turn()
  }
  const elapse = async (ms: number) => {
    const until = now + ms
    for (let timer = next(until); timer; timer = next(until)) await fire(timer)
    now = until
    await turn()
  }
  const elapseFirst = async () => {
    await fire(next(Infinity)!)
  }
  const live = () => timers.filter(t => t.on).length
  return { later, elapse, elapseFirst, live, now: () => now }
}

type Clock = ReturnType<typeof fakeLater>

type Answered = { results: Data[] }

type Scripted = { init: Init; mutations: SentMutation[]; n: number; real: () => Promise<SyncResponse> }

type Watched = ((mutations: SentMutation[]) => boolean) | null

async function unreadTab(docs: Row[] = twoDocs) {
  const server = strictDocs()
  const sync = slowSync(server)
  const clock = fakeLater()
  const bodies: unknown[] = []
  const signals: (AbortSignal | null)[] = []
  const hang: { when: Watched; until: Deferred } = { when: null, until: deferred() }
  const cut: { when: Watched; seen: number } = { when: null, seen: 0 }
  const mangle: { next: ((body: Answered) => unknown) | null } = { next: null }
  const script: { fn: ((call: Scripted) => Promise<SyncResponse> | SyncResponse | null) | null } = { fn: null }
  const fetch = async (url: string, init: Init = {}): Promise<SyncResponse> => {
    if (!url.endsWith('/sync/mutations')) return sync.fetch(url, init)
    const mutations = (JSON.parse(init.body as string) as MutationsBody).mutations
    bodies.push(init.body)
    signals.push(init.signal ?? null)
    const scripted = script.fn?.({ init, mutations, n: bodies.length, real: () => sync.fetch(url, init) })
    if (scripted) return scripted
    if (cut.when?.(mutations)) {
      if (cut.seen++ === 0) throw new TypeError('network down')
      return new Promise(() => {})
    }
    const res = await sync.fetch(url, init)
    const change = mangle.next
    mangle.next = null
    if (change) return { status: res.status, ok: res.ok, json: async () => change((await res.json()) as Answered) }
    if (!hang.when?.(mutations)) return res
    const until = hang.until
    return { status: res.status, ok: res.ok, json: async () => { const body = await res.json(); await until.promise; return body } }
  }
  const tab = open(server, undefined, { fetch, later: clock.later })
  await tab.client.start()
  tab.store.update(() => ({ documents: docs }))
  await settled(tab.client)
  bodies.length = 0
  signals.length = 0
  const sent: unknown[] = []
  const all: unknown[][] = []
  const ids: string[] = []
  const watch = async (ms: SentMutation[]) => {
    all.push(...ms.filter(m => m.collection === 'documents').map(m => [m.id, m.op, m.op === 'put' ? m.data.project ?? null : m.data.project ?? m.data.title]))
    sent.push(...ms.filter(m => m.id === 'd').map(m => [m.op, m.op === 'put' ? m.data.project ?? null : m.data.project ?? m.data.title]))
    ids.push(...ms.filter(m => m.id === 'd').map(m => m.mutationId))
    sync.gate.before = watch
  }
  sync.gate.before = watch
  const edit = (id: string, changes: Row) => tab.store.update(st => ({ documents: st.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
  const unread = {
    'a body that fails to read': () => (sync.gate.badBody = new SyntaxError('cut off')),
    'a body that never finishes': () => (sync.gate.slowBody = deferred()),
    'a result list that leaves the write out': () => (sync.gate.short = 0),
  }
  const touches = (mutations: SentMutation[]) => mutations.some(m => m.id === 'd')
  return { server, sync, clock, tab, sent, all, ids, bodies, signals, hang, cut, mangle, script, touches, edit, unread }
}

const swallowed = async (run: () => Promise<unknown>, expected: string[] = []) => {
  const runner = process.listeners('unhandledRejection')
  const seen: unknown[] = []
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', error => seen.push(error))
  try {
    await run()
  } finally {
    await ticks()
    process.removeAllListeners('unhandledRejection')
    for (const fn of runner) process.on('unhandledRejection', fn)
  }
  assert.deepEqual(seen.map(e => (e as Error | undefined)?.message ?? String(e)), expected)
}

const onServer = (server: FakeServer, id = 'd') => server.records.get(`documents/${id}`)?.data.project ?? null

test('when every answer takes 21 seconds, the first answer is taken at 21 seconds and settles once, the same request asked again changes nothing, and the page stays out of the project', async () => {
  const { server, clock, tab, ids, bodies, hang, edit } = await unreadTab()
  hang.when = () => true
  edit('d', { project: undefined })
  await waitFor(() => bodies.length === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => bodies.length === 2)
  await ticks()
  const before = { rev: server.records.get('documents/d').rev, pending: tab.client.pendingCount(), status: tab.client.status }
  hang.until.resolve()
  await settled(tab.client)
  await ticks()
  const record = server.records.get('documents/d')
  assert.deepEqual(
    { before, same: bodies[0] === bodies[1], ids: new Set(ids).size, server: [record.rev, record.data.project ?? null, record.data.body], shown: shownDoc(tab)!.project ?? null, pending: tab.client.pendingCount(), conflicts: tab.client.unresolvedConflicts().length, status: tab.client.status },
    { before: { rev: 2, pending: 1, status: 'offline' }, same: true, ids: 1, server: [2, null, ['A']], shown: null, pending: 0, conflicts: 0, status: 'live' },
  )
  tab.client.stop()
})

for (const how of ['a body that never finishes', 'a body that fails to read'] as const) {
  test(`a document taken out of its project whose answer comes back as ${how} asks again with the same request after 20 seconds, and a choice of project made meanwhile goes out after it`, async () => {
    const { server, clock, tab, sent, ids, bodies, edit, unread } = await unreadTab()
    unread[how]()
    edit('d', { project: undefined })
    await waitFor(() => bodies.length === 1)
    await ticks()
    edit('d', { project: 'q' })
    await ticks()
    const waiting = { sent: sent.length, pending: tab.client.pendingCount(), shown: shownDoc(tab)!.project ?? null }
    await clock.elapse(20_000)
    await waitFor(() => onServer(server) === 'q')
    await settled(tab.client)
    assert.deepEqual(
      { waiting, same: bodies[0] === bodies[1], sent, removalIds: new Set(ids.slice(0, 2)).size, project: onServer(server), rev: server.records.get('documents/d').rev, pending: tab.client.pendingCount() },
      { waiting: { sent: 1, pending: 2, shown: 'q' }, same: true, sent: [['put', null], ['put', null], ['patch', 'q']], removalIds: 1, project: 'q', rev: 3, pending: 0 },
    )
    tab.client.stop()
  })
}

test('a result list that leaves writes out settles none of them, and the answer to the same request asked again settles them all', async () => {
  const { server, sync, clock, tab, bodies } = await unreadTab()
  sync.gate.short = 1
  tab.store.update(st => ({ documents: st.documents.map(d => (d.id === 'd' ? { ...d, project: undefined } : { ...d, title: 'Other 2' })) }))
  await waitFor(() => bodies.length === 1)
  await ticks()
  const short = { pending: tab.client.pendingCount(), d: onServer(server), shown: shownDoc(tab)!.project ?? null }
  await clock.elapse(20_000)
  await settled(tab.client)
  assert.deepEqual(
    { short, asks: bodies.length, same: bodies[0] === bodies[1], d: [server.records.get('documents/d').rev, onServer(server)], e: [server.records.get('documents/e').rev, server.records.get('documents/e').data.title], pending: tab.client.pendingCount() },
    { short: { pending: 2, d: null, shown: null }, asks: 2, same: true, d: [2, null], e: [2, 'Other 2'], pending: 0 },
  )
  tab.client.stop()
})

for (const late of [false, true]) {
  test(`taking a document out of its project after another writer moved it, then choosing the first project again, ends in that project with one conflict and no second removal, ${late ? 'when the conflict is read from the same request asked again' : 'when the conflict is read late from the first answer'}`, async () => {
    const { server, sync, clock, tab, all, ids, bodies, edit } = await unreadTab()
    const speak = muteStream(server)
    const body = deferred()
    sync.gate.before = async ms => {
      all.push(...ms.map(m => [m.id, m.op, m.data.project ?? null]))
      ids.push(...ms.filter(m => m.id === 'd' && m.op === 'put').map(m => m.mutationId))
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { project: 'q' } }])
      sync.gate.slowBody = body
      const watch = async (next: SentMutation[]) => {
        all.push(...next.map(m => [m.id, m.op, m.data.project ?? null]))
        ids.push(...next.filter(m => m.id === 'd' && m.op === 'put').map(m => m.mutationId))
        sync.gate.before = watch
      }
      sync.gate.before = watch
    }
    edit('d', { project: undefined })
    await waitFor(() => bodies.length === 1)
    await ticks()
    edit('d', { project: 'p' })
    await ticks()
    const waiting = all.length
    if (late) await clock.elapse(20_000)
    else body.resolve()
    await waitFor(() => onServer(server) === 'p')
    body.resolve()
    await settled(tab.client)
    await speak()
    await settled(tab.client)
    await ticks()
    const record = server.records.get('documents/d')
    assert.deepEqual(
      { waiting, all, removalIds: new Set(ids).size, server: [record.rev, record.data.project ?? null], shown: shownDoc(tab)!.project ?? null, conflicts: reportedFor(tab), pending: tab.client.pendingCount() },
      { waiting: 1, all: late ? [['d', 'put', null], ['d', 'put', null], ['d', 'patch', 'p']] : [['d', 'put', null], ['d', 'patch', 'p']], removalIds: 1, server: [3, 'p'], shown: 'p', conflicts: [['put', { deleted: false, project: 'q' }]], pending: 0 },
    )
    tab.client.stop()
  })
}

test('taking a new document out of its project while the answer to creating it is later than 20 seconds keeps the removal, and it goes out once that answer is read', async () => {
  const { server, clock, tab, all, bodies, hang, touches, edit } = await unreadTab([{ id: 'e', title: 'Other', body: [] }])
  hang.when = touches
  tab.store.update(st => ({ documents: [...st.documents, { id: 'd', title: 'Plan', body: ['A'], project: 'p' }] }))
  await waitFor(() => bodies.length === 1)
  await ticks()
  edit('d', { project: undefined })
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => bodies.length === 2)
  await ticks()
  const waiting = { sent: all.length, pending: tab.client.pendingCount() }
  hang.when = null
  hang.until.resolve()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual(
    { waiting, all, server: [record.rev, record.data.project ?? null, record.data.body], pending: tab.client.pendingCount(), conflicts: tab.client.unresolvedConflicts().length },
    { waiting: { sent: 2, pending: 3 }, all: [['d', 'put', 'p'], ['d', 'put', 'p'], ['d', 'put', null]], server: [2, null, ['A']], pending: 0, conflicts: 0 },
  )
  tab.client.stop()
})

test('taking a new document out of its project while the answer to creating it is never read keeps the removal queued, sends nothing for it, and shows the page offline', async () => {
  const { server, clock, tab, all, bodies, hang, touches, edit } = await unreadTab([{ id: 'e', title: 'Other', body: [] }])
  hang.when = touches
  tab.store.update(st => ({ documents: [...st.documents, { id: 'd', title: 'Plan', body: ['A'], project: 'p' }] }))
  await waitFor(() => bodies.length === 1)
  await ticks()
  edit('d', { project: undefined })
  await ticks()
  for (let i = 0; i < 3; i++) {
    await clock.elapse(60_000)
    await ticks()
  }
  const record = server.records.get('documents/d')
  assert.deepEqual(
    { sentOps: [...new Set(all.map(a => JSON.stringify(a)))], same: new Set(bodies).size, server: [record.rev, record.data.project ?? null], pending: tab.client.pendingCount(), shown: shownDoc(tab)!.project ?? null, status: tab.client.status },
    { sentOps: [JSON.stringify(['d', 'put', 'p'])], same: 1, server: [1, 'p'], pending: 3, shown: null, status: 'offline' },
  )
  tab.client.stop()
})

test('another document’s write goes out and saves while the answer for a removal is still being asked for', async () => {
  const { server, clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => bodies.length === 1)
  await ticks()
  edit('e', { title: 'Other 2' })
  await waitFor(() => server.records.get('documents/e').data.title === 'Other 2')
  await clock.elapse(20_000)
  await waitFor(() => bodies.length === 3)
  await ticks()
  edit('e', { title: 'Other 3' })
  await waitFor(() => server.records.get('documents/e').data.title === 'Other 3')
  await ticks()
  const during = { pending: tab.client.pendingCount(), status: tab.client.status }
  hang.until.resolve()
  await settled(tab.client)
  assert.deepEqual({ during, d: onServer(server), pending: tab.client.pendingCount(), status: tab.client.status }, { during: { pending: 1, status: 'offline' }, d: null, pending: 0, status: 'live' })
  tab.client.stop()
})

test('stopping while a removal’s answer is being asked for sends nothing more and settles nothing', async () => {
  const { clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => bodies.length === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => bodies.length === 2)
  await ticks()
  tab.client.stop()
  for (let i = 0; i < 3; i++) {
    await clock.elapse(60_000)
    await ticks()
  }
  hang.until.resolve()
  await ticks()
  assert.deepEqual({ asks: bodies.length, pending: tab.client.pendingCount(), status: tab.client.status }, { asks: 2, pending: 1, status: 'stopped' })
})

test('a request asked again that answers 401 signs the page out and leaves the removal queued for after sign-in', async () => {
  const { server, sync, clock, tab, bodies, edit } = await unreadTab()
  sync.gate.slowBody = deferred()
  edit('d', { project: undefined })
  await waitFor(() => bodies.length === 1)
  await ticks()
  server.calls.signedIn = false
  await clock.elapse(20_000)
  await waitFor(() => tab.client.status === 'signed-out')
  for (let i = 0; i < 3; i++) {
    await clock.elapse(60_000)
    await ticks()
  }
  assert.deepEqual({ asks: bodies.length, pending: tab.client.pendingCount(), project: onServer(server) }, { asks: 2, pending: 1, project: null })
  tab.client.stop()
})

test('the page shows offline from 20 seconds without an answer until that answer is read, even when another write is answered in between', async () => {
  const { clock, tab, bodies, hang, touches, edit } = await unreadTab()
  const seen: unknown[] = []
  tab.client.onStatus(status => seen.push(status))
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => bodies.length === 1)
  await ticks()
  const before = tab.client.status
  await clock.elapse(20_000)
  await waitFor(() => bodies.length === 2)
  edit('e', { title: 'Other 2' })
  await waitFor(() => bodies.length === 3)
  await ticks()
  const between = tab.client.status
  hang.until.resolve()
  await settled(tab.client)
  assert.deepEqual({ before, between, after: tab.client.status, seen: seen.filter((s, i) => s !== seen[i - 1]) }, { before: 'live', between: 'offline', after: 'live', seen: ['offline', 'live'] })
  tab.client.stop()
})

test('a conflict handler that throws on the last answer of a batch still lets a removal answered earlier in that batch go out again', async () => {
  await swallowed(async () => {
    const { server, sync, tab } = await unreadTab()
    const speak = muteStream(server)
    tab.client.onConflict('documents', () => {
      throw new Error('handler broke')
    })
    sync.gate.before = async () => {
      server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { title: 'Their plan' } }])
      server.mutate([{ mutationId: 'agent-2', op: 'put', collection: 'documents', id: 'f', baseRev: 0, data: { id: 'f', title: 'Theirs', body: ['T'] } }])
    }
    tab.store.update(st => ({ documents: [...st.documents.map(d => (d.id === 'd' ? { ...d, project: undefined } : d)), { id: 'f', title: 'Mine', body: ['M'] }] }))
    await waitFor(() => onServer(server) === null)
    await settled(tab.client).catch(() => {})
    await speak()
    const record = server.records.get('documents/d')
    assert.deepEqual({ d: [record.rev, record.data.title, record.data.project ?? null], f: server.records.get('documents/f').data.title }, { d: [3, 'Their plan', null], f: 'Theirs' })
    tab.client.stop()
  }, ['handler broke'])
})

test('a document renamed and then taken out of its project, when the rename’s answer cannot be read, is taken out on the server’s latest copy once the rename is asked again', async () => {
  const { server, clock, tab, sent, edit, sync } = await unreadTab()
  sync.gate.badBody = new SyntaxError('cut off')
  edit('d', { title: 'Plan 2' })
  await waitFor(() => sent.length === 1)
  await ticks()
  edit('d', { project: undefined })
  await ticks()
  const waiting = sent.length
  await clock.elapse(20_000)
  await waitFor(() => onServer(server) === null)
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ waiting, sent, server: [record.rev, record.data.title, record.data.project ?? null, record.data.body] }, { waiting: 1, sent: [['patch', 'Plan 2'], ['patch', 'Plan 2'], ['put', null]], server: [3, 'Plan 2', null, ['A']] })
  tab.client.stop()
})

const posted = (bodies: unknown[]) => bodies.length

test('a 401 on one request asked again signs the page out for good: a second batch reaching its own 20 seconds later neither reads offline nor posts again', async () => {
  const { server, clock, tab, bodies, hang, edit } = await unreadTab()
  hang.when = () => true
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  edit('e', { title: 'Other 2' })
  await waitFor(() => posted(bodies) === 2)
  await ticks()
  server.calls.signedIn = false
  await clock.elapseFirst()
  await waitFor(() => tab.client.status === 'signed-out')
  const at401 = posted(bodies)
  const seen: unknown[] = []
  tab.client.onStatus(status => seen.push(status))
  for (let i = 0; i < 3; i++) {
    await clock.elapse(60_000)
    await ticks()
  }
  assert.deepEqual({ at401, after: posted(bodies) - at401, seen, status: tab.client.status }, { at401: 3, after: 0, seen: [], status: 'signed-out' })
  tab.client.stop()
})

test('a removal whose request asked again got a 401 stays as it was sent when another writer then moves the document, and nothing reports a conflict', async () => {
  const { server, clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  server.calls.signedIn = false
  await clock.elapse(20_000)
  await waitFor(() => tab.client.status === 'signed-out')
  const at401 = posted(bodies)
  server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { project: 'q' } }])
  await ticks()
  edit('e', { title: 'Other 2' })
  await ticks()
  assert.deepEqual({ after: posted(bodies) - at401, sent: tab.client.answering('documents', 'd'), conflicts: reportedFor(tab), status: tab.client.status }, { after: 0, sent: true, conflicts: [], status: 'signed-out' })
  tab.client.stop()
})

test('the page reads offline while an answer is overdue even when the stream drops and comes back meanwhile, and live once the answer is read', async () => {
  const { server, clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => tab.client.status === 'offline')
  const seen: unknown[] = []
  tab.client.onStatus(status => seen.push(status))
  for (const source of [...server.sources]) source.fail()
  await waitFor(() => server.sources.size > 0)
  await ticks()
  const during = [...seen]
  hang.until.resolve()
  await waitFor(() => tab.client.pendingCount() === 0)
  await ticks()
  assert.deepEqual({ during, status: tab.client.status }, { during: [], status: 'live' })
  tab.client.stop()
})

test('when an overdue answer is read while another request cannot reach the server, the page still reads offline', async () => {
  const { clock, tab, bodies, hang, cut, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => posted(bodies) === 2)
  cut.when = mutations => mutations.some(m => m.id === 'e')
  edit('e', { title: 'Other 2' })
  await waitFor(() => cut.seen === 2)
  hang.until.resolve()
  await waitFor(() => !tab.client.answering('documents', 'd'))
  await ticks()
  assert.equal(tab.client.status, 'offline')
  tab.client.stop()
})

test('a create that conflicted with a live copy, whose answer is read only from the request asked again after another writer deleted the document, is reported as a conflict and not sent again', async () => {
  const { server, sync, clock, tab, all, bodies } = await unreadTab([{ id: 'e', title: 'Other', body: [] }])
  const speak = muteStream(server)
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'd', baseRev: 0, data: { id: 'd', title: 'Theirs', body: ['T'] } }])
  sync.gate.slowBody = deferred()
  tab.store.update(st => ({ documents: [...st.documents, { id: 'd', title: 'Mine', body: ['M'] }] }))
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  server.mutate([{ mutationId: 'agent-2', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  await clock.elapse(20_000)
  await waitFor(() => tab.client.unresolvedConflicts().some(c => c.id === 'd'))
  await ticks()
  await speak()
  await ticks()
  const conflict = tab.client.unresolvedConflicts().find(c => c.id === 'd')
  assert.deepEqual({ puts: all.filter(([id]) => id === 'd').length, asks: posted(bodies), deleted: server.records.get('documents/d').deleted, mine: conflict!.mine.data!['body'], conflicts: reportedFor(tab).length }, { puts: 2, asks: 2, deleted: true, mine: ['M'], conflicts: 1 })
  tab.client.stop()
})

test('a create that conflicts first hand with a deleted copy is still made again on that copy', async () => {
  const { server, tab, all } = await unreadTab([{ id: 'e', title: 'Other', body: [] }])
  const speak = muteStream(server)
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'd', baseRev: 0, data: { id: 'd', title: 'Theirs', body: ['T'] } }])
  server.mutate([{ mutationId: 'agent-2', op: 'delete', collection: 'documents', id: 'd', baseRev: 1 }])
  tab.store.update(st => ({ documents: [...st.documents, { id: 'd', title: 'Mine', body: ['M'] }] }))
  await waitFor(() => server.records.get('documents/d').rev === 3)
  await speak()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  assert.deepEqual({ puts: all.filter(([id]) => id === 'd').length, server: [record.rev, record.deleted, record.data.body], conflicts: tab.client.unresolvedConflicts().length }, { puts: 2, server: [3, false, ['M']], conflicts: 0 })
  tab.client.stop()
})

for (const [how, change] of [['holds a null', (body: Answered) => ({ ...body, results: [null, body.results[1]] })], ['has two ids swapped', (body: Answered) => ({ ...body, results: [body.results[1], body.results[0]] })]] as const) {
  test(`an answer as long as the batch that ${how} settles nothing, and the answer to the same request asked again settles each write once`, async () => {
    const { server, clock, tab, bodies, mangle } = await unreadTab()
    mangle.next = change
    tab.store.update(st => ({ documents: st.documents.map(d => (d.id === 'd' ? { ...d, project: undefined } : { ...d, title: 'Other 2' })) }))
    await waitFor(() => posted(bodies) === 1)
    await ticks()
    const before = tab.client.pendingCount()
    await clock.elapse(20_000)
    await settled(tab.client)
    assert.deepEqual({ before, asks: posted(bodies), d: [server.records.get('documents/d').rev, onServer(server)], e: [server.records.get('documents/e').rev, server.records.get('documents/e').data.title], pending: tab.client.pendingCount() }, { before: 2, asks: 2, d: [2, null], e: [2, 'Other 2'], pending: 0 })
    tab.client.stop()
  })
}

test('no timer is left once an answer is read, whether it came in time or from the request asked again', async () => {
  const { sync, clock, tab, bodies, edit } = await unreadTab()
  edit('e', { title: 'Other 2' })
  await settled(tab.client)
  const inTime = clock.live()
  sync.gate.slowBody = deferred()
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 2)
  await ticks()
  await clock.elapse(20_000)
  await settled(tab.client)
  assert.deepEqual({ inTime, late: clock.live() }, { inTime: 0, late: 0 })
  tab.client.stop()
})

test('after five unanswered requests asked again, at most two requests for the batch are still open', async () => {
  const { clock, tab, bodies, signals, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  for (let i = 0; i < 5; i++) {
    await clock.elapseFirst()
    await waitFor(() => posted(bodies) === i + 2)
    await ticks()
  }
  assert.deepEqual({ asks: posted(bodies) - 1, open: signals.filter(signal => signal && !signal.aborted).length }, { asks: 5, open: 2 })
  tab.client.stop()
})

test('stopping from a status listener when an overdue answer is read settles nothing', async () => {
  const { server, clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => tab.client.status === 'offline')
  tab.client.onStatus(status => {
    if (status !== 'offline') tab.client.stop()
  })
  hang.until.resolve()
  await ticks()
  assert.deepEqual({ pending: tab.client.pendingCount(), shown: shownDoc(tab)!.project ?? null, server: onServer(server) }, { pending: 1, shown: null, server: null })
})

test('a status listener that throws when the page turns offline at 20 seconds does not stop the request from being asked again', async () => {
  const { server, sync, clock, tab, bodies, edit } = await unreadTab()
  tab.client.onStatus(status => {
    if (status === 'offline') throw new Error('listener broke')
  })
  sync.gate.slowBody = deferred()
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => tab.client.pendingCount() === 0)
  await ticks()
  assert.deepEqual({ asks: posted(bodies), server: onServer(server), status: tab.client.status }, { asks: 2, server: null, status: 'live' })
  tab.client.stop()
})

test('a document edited while another removal waits for its status goes out once that status arrives, while the removal’s answer is still unread and the page is not idle', async () => {
  const { server, sync, tab, bodies, hang, touches, edit } = await unreadTab()
  const status = deferred()
  sync.gate.hold = status
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  edit('e', { title: 'Other 2' })
  await ticks()
  let idle = false
  void tab.client.idle().then(() => (idle = true))
  const before = posted(bodies)
  status.resolve()
  await waitFor(() => server.records.get('documents/e').data.title === 'Other 2')
  await ticks()
  assert.deepEqual({ before, after: posted(bodies), idle, unread: tab.client.answering('documents', 'd') }, { before: 1, after: 2, idle: false, unread: true })
  tab.client.stop()
})

test('a status that arrives with nothing else queued makes no extra request', async () => {
  const { sync, tab, bodies, hang, touches, edit } = await unreadTab()
  const status = deferred()
  sync.gate.hold = status
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  status.resolve()
  await ticks()
  assert.equal(posted(bodies), 1)
  tab.client.stop()
})

test('a status listener that throws when the page leaves offline, as an overdue answer is read, does not keep that answer from settling or a later write from going out', async () => {
  const { server, clock, tab, bodies, hang, touches, edit } = await unreadTab()
  hang.when = touches
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => tab.client.status === 'offline')
  tab.client.onStatus(status => {
    if (status === 'live') throw new Error('listener broke')
  })
  hang.until.resolve()
  await waitFor(() => tab.client.pendingCount() === 0)
  edit('e', { title: 'Other 2' })
  await waitFor(() => server.records.get('documents/e').data.title === 'Other 2')
  assert.deepEqual({ d: onServer(server), e: server.records.get('documents/e').data.title, pending: tab.client.pendingCount() }, { d: null, e: 'Other 2', pending: 0 })
  tab.client.stop()
})

const abortable = (signal: AbortSignal | null | undefined) => new Promise<never>((resolve, reject) => {
  signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
})

const readAfter = (clock: Clock, signal: AbortSignal | null | undefined, res: SyncResponse, ms: number): SyncResponse => ({
  status: res.status,
  ok: res.ok,
  json: () => Promise.race([new Promise<void>(resolve => clock.later(resolve, ms)).then(() => res.json()), abortable(signal)]),
})

test('when the first answer cannot be read and every answer to the request asked again takes 40 seconds to read, a later ask is given long enough and settles the batch', async () => {
  const { server, sync, clock, tab, bodies, signals, script, edit } = await unreadTab()
  sync.gate.badBody = new SyntaxError('cut off')
  script.fn = ({ init, n, real }) => (n >= 2 ? real().then(res => readAfter(clock, init.signal, res, 40_000)) : null)
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  for (let i = 0; i < 30 && tab.client.pendingCount() > 0; i++) {
    await clock.elapse(10_000)
    await ticks()
  }
  assert.deepEqual({ firstAskAborted: signals[1]!.aborted, pending: tab.client.pendingCount(), server: onServer(server), asks: posted(bodies), status: tab.client.status, timers: clock.live() }, { firstAskAborted: true, pending: 0, server: null, asks: 4, status: 'live', timers: 0 })
  tab.client.stop()
})

test('a request asked again whose status never arrives is given up after its window, and a later ask settles the batch', async () => {
  const { server, sync, clock, tab, bodies, signals, script, edit } = await unreadTab()
  sync.gate.slowBody = deferred()
  script.fn = ({ init, n }) => (n === 2 ? abortable(init.signal) : null)
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  for (let i = 0; i < 10 && tab.client.pendingCount() > 0; i++) {
    await clock.elapse(20_000)
    await ticks()
  }
  assert.deepEqual({ pending: tab.client.pendingCount(), server: onServer(server), asks: posted(bodies), firstAskAborted: signals[1]!.aborted, timers: clock.live() }, { pending: 0, server: null, asks: 3, firstAskAborted: true, timers: 0 })
  tab.client.stop()
})

test('a status listener that throws when the page turns live after a 503 and a retry does not strand the batch: the answer settles, the next listener hears live, idle resolves and a queued edit goes out', async () => {
  await swallowed(async () => {
    const { server, tab, bodies, script, edit } = await unreadTab()
    const retry = deferred()
    script.fn = ({ n, real }) => (n === 1 ? { status: 503, ok: false, json: async () => ({}) } : n === 2 ? retry.promise.then(real) : null)
    const heard: unknown[] = []
    tab.client.onStatus(status => {
      if (status === 'live') throw new Error('listener broke')
    })
    tab.client.onStatus(status => heard.push(status))
    edit('d', { project: undefined })
    await waitFor(() => posted(bodies) === 2)
    edit('e', { title: 'Other 2' })
    let idle = false
    void tab.client.idle().then(() => (idle = true))
    retry.resolve()
    await waitFor(() => server.records.get('documents/e').data.title === 'Other 2')
    await waitFor(() => idle)
    assert.deepEqual({ d: onServer(server), heard, status: tab.client.status, pending: tab.client.pendingCount() }, { d: null, heard: ['offline', 'live'], status: 'live', pending: 0 })
    tab.client.stop()
  })
})

test('when the first status listener stops the client on signed-out, the next listener hears signed-out and then stopped, and nothing after', async () => {
  const { server, tab, edit } = await unreadTab()
  const heard: unknown[] = []
  tab.client.onStatus(status => {
    if (status === 'signed-out') tab.client.stop()
  })
  tab.client.onStatus(status => heard.push(status))
  server.calls.signedIn = false
  edit('d', { project: undefined })
  await waitFor(() => tab.client.status === 'stopped')
  await ticks()
  assert.deepEqual(heard, ['signed-out', 'stopped'])
})

test('a change refused because of the address it came from stays and is sent again, and any other refusal drops it', async () => {
  for (const [code, kept] of [['origin_refused', true], ['forbidden', false]] as const) {
    await swallowed(async () => {
      const { server, tab, script, edit } = await unreadTab()
      script.fn = ({ n }) => (n === 1 ? { status: 403, ok: false, json: async () => ({ error: { code } }) } : null)
      edit('e', { title: 'Other 2' })
      await waitFor(() => tab.client.pendingCount() === 0)
      assert.equal(server.records.get('documents/e').data.title === 'Other 2', kept, code)
      tab.client.stop()
    })
  }
})

test('a status listener that throws when a post fails before its status arrives does not leave the client unable to send', async () => {
  await swallowed(async () => {
    const { server, tab, script, edit } = await unreadTab()
    script.fn = ({ n }) => (n === 1 ? { status: 503, ok: false, json: async () => ({}) } : null)
    tab.client.onStatus(status => {
      if (status === 'offline') throw new Error('listener broke')
    })
    edit('d', { project: undefined })
    await waitFor(() => onServer(server) === null)
    edit('e', { title: 'Other 2' })
    await waitFor(() => server.records.get('documents/e').data.title === 'Other 2')
    assert.equal(tab.client.pendingCount(), 0)
    tab.client.stop()
  })
})

test('an applied result with no record does not win and settles nothing, and the answer to the same request asked again settles it', async () => {
  await swallowed(async () => {
    const { server, clock, tab, bodies, mangle, edit } = await unreadTab()
    mangle.next = body => ({ ...body, results: body.results.map(({ record: _record, ...rest }) => rest) })
    edit('d', { project: undefined })
    await waitFor(() => posted(bodies) === 1)
    await ticks()
    const before = { pending: tab.client.pendingCount(), sent: tab.client.answering('documents', 'd') }
    await clock.elapse(20_000)
    await settled(tab.client)
    assert.deepEqual({ before, asks: posted(bodies), pending: tab.client.pendingCount(), server: onServer(server) }, { before: { pending: 1, sent: true }, asks: 2, pending: 0, server: null })
    tab.client.stop()
  })
})

test('no timer is left when the answer is read while a request asked again is still waiting for its status', async () => {
  const { server, sync, clock, tab, bodies, script, edit } = await unreadTab()
  const body = deferred()
  sync.gate.slowBody = body
  script.fn = ({ init, n }) => (n === 2 ? abortable(init.signal) : null)
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => posted(bodies) === 2)
  body.resolve()
  await waitFor(() => tab.client.pendingCount() === 0)
  await ticks()
  assert.deepEqual({ server: onServer(server), timers: clock.live() }, { server: null, timers: 0 })
  tab.client.stop()
})

test('a conflict handler that stops the client on the first entry of a batch leaves the second entry unsettled', async () => {
  const { server, tab, all } = await unreadTab()
  const speak = muteStream(server)
  server.mutate([{ mutationId: 'agent-1', op: 'put', collection: 'documents', id: 'f', baseRev: 0, data: { id: 'f', title: 'Theirs', body: ['T'] } }])
  tab.client.onConflict('documents', () => tab.client.stop())
  tab.store.update(st => ({ documents: [st.documents[0]!, { id: 'f', title: 'Mine', body: ['M'] }, { ...st.documents[1], title: 'Other 2' }] }))
  await waitFor(() => tab.client.status === 'stopped')
  await ticks()
  await speak()
  assert.deepEqual({ order: all.filter(([, op]) => op).map(([id]) => id), pending: tab.client.pendingCount(), f: tab.client.answering('documents', 'f'), e: tab.client.answering('documents', 'e') }, { order: ['f', 'e'], pending: 2, f: false, e: true })
})

for (const [ms, asks] of [[39_999, 3], [40_001, 4]] as const) {
  test(`when every answer to the request asked again takes ${ms} ms to read, the ask whose window it ${asks === 3 ? 'just fits' : 'just misses'} ${asks === 3 ? 'wins' : 'loses to the next ask'}`, async () => {
    const { server, sync, clock, tab, bodies, signals, script, edit } = await unreadTab()
    sync.gate.badBody = new SyntaxError('cut off')
    script.fn = ({ init, n, real }) => (n >= 2 ? real().then(res => readAfter(clock, init.signal, res, ms)) : null)
    edit('d', { project: undefined })
    await waitFor(() => posted(bodies) === 1)
    await ticks()
    for (let i = 0; i < 30 && tab.client.pendingCount() > 0; i++) {
      await clock.elapseFirst()
      await ticks()
    }
    assert.deepEqual({ asks: posted(bodies) - 1, aborted: signals.slice(1).map(signal => signal!.aborted), pending: tab.client.pendingCount(), server: onServer(server), timers: clock.live() }, { asks: asks! - 1, aborted: Array.from({ length: asks! - 1 }, () => true), pending: 0, server: null, timers: 0 })
    tab.client.stop()
  })
}

test('when every request asked again takes 21 seconds to get its status, the window grows after the first times out, a later ask settles the batch, the choice queued behind it goes once and idle resolves', async () => {
  const { server, sync, clock, tab, all, bodies, signals, script, edit } = await unreadTab()
  sync.gate.badBody = new SyntaxError('cut off')
  script.fn = ({ init, n, real }) => (n >= 2 && init.body === bodies[0] ? new Promise((resolve, reject) => {
    clock.later(() => real().then(resolve, reject), 21_000)
    abortable(init.signal).catch(reject)
  }) : null)
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  edit('d', { project: 'q' })
  await ticks()
  let idle = false
  void tab.client.idle().then(() => (idle = true))
  for (let i = 0; i < 30 && !idle; i++) {
    await clock.elapseFirst()
    await ticks()
  }
  assert.deepEqual({ firstAskAborted: signals[1]!.aborted, q: all.filter(([id, op, value]) => id === 'd' && op === 'patch' && value === 'q').length, project: onServer(server), idle, pending: tab.client.pendingCount(), timers: clock.live() }, { firstAskAborted: true, q: 1, project: 'q', idle: true, pending: 0, timers: 0 })
  tab.client.stop()
})

test('a request asked again that gets an error status is aborted before the next ask, and a later ask settles the batch', async () => {
  const { server, sync, clock, tab, bodies, signals, script, edit } = await unreadTab()
  sync.gate.slowBody = deferred()
  script.fn = ({ n }) => (n === 2 ? { status: 503, ok: false, json: async () => ({}) } : null)
  edit('d', { project: undefined })
  await waitFor(() => posted(bodies) === 1)
  await ticks()
  await clock.elapse(20_000)
  await waitFor(() => posted(bodies) === 2)
  await ticks()
  const aborted = signals[1]!.aborted
  for (let i = 0; i < 10 && tab.client.pendingCount() > 0; i++) {
    await clock.elapseFirst()
    await ticks()
  }
  assert.deepEqual({ aborted, asks: posted(bodies), pending: tab.client.pendingCount(), server: onServer(server) }, { aborted: true, asks: 3, pending: 0, server: null })
  tab.client.stop()
})

test('a removal whose answer is cut off, a move made behind it and text typed meanwhile all land once, in order, and a restart finds nothing left to recover', async () => {
  const { server, sync, clock, tab, all, edit } = await unreadTab()
  const route = saveRoute(server)
  const timers = timerQueue()
  const storage = memoryStorage()
  const saver = createSaver({ client: tab.client, api: route.api, emit: () => {}, setTimer: timers.setTimer, clearTimer: timers.clearTimer, storage, account: 'acct_1', now: () => 1 })
  sync.gate.badBody = new SyntaxError('cut off')
  edit('d', { project: undefined })
  await waitFor(() => all.length === 1)
  await ticks()
  edit('d', { project: 'q' })
  edit('d', { body: ['A', 'B'] })
  await ticks()
  await timers.run()
  await saver.hide()
  const during = { saves: route.saves.length, kept: draftOf(storage)?.content.body ?? null, project: onServer(server) }
  await clock.elapse(20_000)
  await waitFor(() => route.saves.length === 1)
  await settled(tab.client)
  await timers.run()
  await settled(tab.client)
  const record = server.records.get('documents/d')
  const before = { order: all.filter(([id]) => id === 'd').map(([, op, value]) => [op, value]), server: [record.data.project ?? null, record.data.body], left: draftOf(storage) }
  saver.stop()
  tab.client.stop()
  const again = open(server, undefined, { fetch: server.fetch })
  await again.client.start()
  await settled(again.client)
  const next = createSaver({ client: again.client, api: route.api, emit: () => {}, setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  const restored = await next.restore()
  assert.deepEqual(
    { during, before, restored, saves: route.saves.length, held: again.client.held('documents', 'd') },
    { during: { saves: 0, kept: ['A', 'B'], project: null }, before: { order: [['put', null], ['put', null], ['patch', 'q']], server: ['q', ['A', 'B']], left: null }, restored: [], saves: 1, held: null },
  )
  next.stop()
  again.client.stop()
})

async function runTab(docs: Row[] = [{ id: 'd', title: 'Plan', body: ['A'], project: 'p' }]) {
  const server = strictDocs()
  const route = saveRoute(server)
  const slow = slowSaves(route)
  const sync = slowSync(server)
  const tab = await savingTab(server, slow.api, sync.fetch, memoryStorage(), docs)
  const send = () => {
    const wait = tab.saver.stored('d')
    const run: { read: Data | null; error: unknown } = { read: null, error: null }
    const start = () => { run.read = structuredClone(server.records.get('documents/d').data) }
    if (wait) void wait.then(start, error => { run.error = error })
    else start()
    return run
  }
  return { server, route, slow, sync, tab, send }
}

test('Send right after a title change starts the run on the new title when the connection is slow', async () => {
  const { sync, tab, send } = await runTab()
  const hold = deferred()
  sync.gate.before = () => hold.promise
  tab.edit('d', { title: 'Plan 2' })
  const run = send()
  await ticks()
  assert.equal(run.read, null, 'the run waits for the title')
  hold.resolve()
  await settled(tab.client)
  assert.equal(run.read!['title'], 'Plan 2')
  assert.equal(tab.saver.stored('d'), null, 'nothing is left to wait for')
  tab.client.stop()
})

test('a change no run reads never holds Send', async () => {
  const { sync, tab } = await runTab()
  const hold = deferred()
  sync.gate.hold = hold
  tab.edit('d', { pinned: true, updatedAt: '2026-12-22T12:00:00.000Z' })
  assert.equal(tab.saver.stored('d'), null)
  hold.resolve()
  await settled(tab.client)
  tab.client.stop()
})

test('a project changed during a body save reaches the run even when the body changes again before the save is echoed', async () => {
  const { slow, tab, send } = await runTab()
  tab.edit('d', { body: ['B'] })
  const answer = deferred()
  slow.gate.after = answer
  void tab.saver.save('d')
  await ticks()
  tab.edit('d', { project: 'p2' })
  const run = send()
  tab.edit('d', { body: ['C'] })
  answer.resolve()
  await ticks()
  await settled(tab.client)
  tab.edit('d', { body: ['D'] })
  await tab.saver.save('d')
  await ticks()
  await settled(tab.client)
  assert.equal(run.read?.['project'], 'p2')
  tab.client.stop()
})

test('a title the server refuses stops the run instead of starting it on the old one', async () => {
  const { sync, tab, send } = await runTab()
  sync.gate.refuse = 'too_large'
  tab.edit('d', { title: 'Refused' })
  const run = send()
  await ticks()
  await settled(tab.client)
  assert.equal(run.read, null)
  assert.match(String(run.error), /refused a change/)
  tab.client.stop()
})

test('a title refused before Send is pressed stops that Send once, and a title saved since clears it', async () => {
  const { sync, tab, send } = await runTab()
  const refuse = async (title: string) => {
    sync.gate.refuse = 'too_large'
    tab.edit('d', { title })
    await settled(tab.client)
  }
  await refuse('Refused')
  const first = send()
  await ticks()
  assert.deepEqual([first.read, String(first.error)], [null, 'Error: The server refused a change to this document.'])
  assert.equal(send().read!['title'], 'Plan', 'the person was told, so trying again goes ahead')
  await refuse('Refused again')
  tab.edit('d', { title: 'Short' })
  await settled(tab.client)
  assert.equal(send().read!['title'], 'Short')
  tab.client.stop()
})

test('landing waits for the project and work item changes a run reads, and for any template', async () => {
  const { sync, tab } = await runTab()
  tab.store.update(() => ({ projects: [{ id: 'p', name: 'Launch', client: 'Acme' }], issues: [{ id: 'LEG-1', title: 'Pricing', status: 'todo' }] }))
  await settled(tab.client)
  const hold = deferred()
  sync.gate.hold = hold
  tab.store.update(s => ({ projects: s.projects.map(p => ({ ...p, client: 'Bolt' })), issues: s.issues.map(i => ({ ...i, status: 'done' })) }))
  assert.notEqual(tab.client.landing('projects', 'p'), null)
  assert.equal(tab.client.landing('projects', 'other'), null)
  assert.equal(tab.client.landing('issues', 'LEG-1'), null, 'no run reads the status')
  assert.notEqual(tab.client.landing('projects'), null)
  hold.resolve()
  assert.equal(await tab.client.landing('projects', 'p'), true)
  tab.client.stop()
})

type SavedCopy = { seq: number; records: { collection: string; id: string; data: Data; rev: number; deleted: boolean }[] }

async function copyTab(t: TestContext, server: FakeServer, sync = slowSync(server), copy: SavedCopy | null = null) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saves: SavedCopy[] = []
  const cache = { read: async () => copy, write: async (snap: unknown) => { saves.push(structuredClone(snap) as SavedCopy) }, clear: async () => {} }
  const tab = open(server, undefined, { fetch: sync.fetch, cache, ...(copy && { snapshot: null }) } as Partial<ClientOptions>)
  await tab.client.start()
  await settled(tab.client)
  const save = async () => {
    await tick()
    t.mock.timers.tick(1600)
    await ticks()
  }
  return { ...tab, sync, saves, save }
}

function claims(server: FakeServer, saved: SavedCopy) {
  const at = new Map<string, LogEntry>()
  for (const change of server.log) if (change.seq <= saved.seq) at.set(`${change.collection}/${change.id}`, change)
  return [...at].filter(([k, change]) => {
    const kept = saved.records.find(r => `${r.collection}/${r.id}` === k)
    return !kept || kept.rev < change.rev
  }).map(([k]) => k)
}

test('the device copy never claims a change it does not hold, and has it once the change is answered', async t => {
  const server = fakeServer()
  const tab = await copyTab(t, server)
  const hold = deferred()
  tab.sync.gate.hold = hold
  tab.store.update(() => ({ projects: [{ id: 'p', name: 'Launch' }] }))
  await tab.save()
  assert.deepEqual(tab.saves.flatMap(saved => claims(server, saved)), [])
  hold.resolve()
  await settled(tab.client)
  await tab.save()
  const last = tab.saves.at(-1)!
  assert.deepEqual([last.seq, claims(server, last), last.records.find(r => r.id === 'p')?.data['name']], [server.log.at(-1)!.seq, [], 'Launch'])
  tab.client.stop()
})

test('two changes answered one after the other are both in the device copy that claims them', async t => {
  const server = fakeServer()
  const tab = await copyTab(t, server)
  const first = deferred()
  const second = deferred()
  tab.sync.gate.slowBody = first
  tab.store.update(() => ({ projects: [{ id: 'p', name: 'One' }] }))
  await ticks()
  tab.sync.gate.hold = second
  tab.store.update(s => ({ projects: [...s.projects, { id: 'q', name: 'Two' }] }))
  await tab.save()
  first.resolve()
  await tab.save()
  second.resolve()
  await settled(tab.client)
  await tab.save()
  assert.deepEqual(tab.saves.flatMap(saved => claims(server, saved)), [])
  assert.deepEqual(['p', 'q'].map(id => tab.saves.at(-1)!.records.some(r => r.id === id)), [true, true])
  tab.client.stop()
})

test('a page opened from the device copy shows a change made just before it closed, and keeps it when the same list is edited', async t => {
  const server = fakeServer()
  const tab = await copyTab(t, server)
  tab.store.update(() => ({ settings: { theme: 'dark' } }))
  await settled(tab.client)
  const hold = deferred()
  tab.sync.gate.hold = hold
  tab.store.update(() => ({ projects: [{ id: 'p', name: 'Launch' }] }))
  await tab.save()
  tab.client.stop()
  hold.resolve()
  const copy = tab.saves.at(-1) ?? null
  const asked: (string | null)[] = []
  const conditional: Fetch = async (url, init = {}) => {
    if (!url.endsWith('/sync/snapshot')) return server.fetch(url, init)
    const known = new Headers(init.headers).get('if-none-match')
    asked.push(known)
    return known === `W/"${server.log.at(-1)!.seq}"` ? { status: 304, ok: false, json: async () => null } : server.fetch(url, init)
  }
  const next = open(server, undefined, { fetch: conditional, cache: { read: async () => copy, write: async () => {} } } as Partial<ClientOptions>)
  await next.client.start()
  await settled(next.client)
  assert.deepEqual([asked.length, next.store.getState().projects.map(p => p.name)], [1, ['Launch']])
  next.store.update(s => ({ projects: [...s.projects, { id: 'q', name: 'Second' }] }))
  await settled(next.client)
  assert.deepEqual(server.records.get('storeOrder/projects').data, { ids: ['p', 'q'] })
  next.client.stop()
})

test('a page still gets its own change when the server saved it but the answer never says so', async t => {
  const server = fakeServer()
  const sync = slowSync(server)
  const tab = await copyTab(t, server, sync)
  const { calls } = server
  calls.failNext = 1
  calls.applyThenFail = true
  sync.gate.before = () => { sync.gate.before = () => { sync.gate.status = 400 } }
  tab.store.update(() => ({ projects: [{ id: 'p', name: 'Launch' }] }))
  await settled(tab.client)
  await ticks()
  assert.equal(tab.client.landing('projects', 'p'), null, 'Send is not told the edit was lost')
  assert.deepEqual([server.records.get('projects/p')?.data.name, tab.store.getState().projects.map(p => p.name)], ['Launch', ['Launch']])
  await tab.save()
  assert.deepEqual(claims(server, tab.saves.at(-1)!), [])
  tab.client.stop()
})

type Undo = {
  field?: 'body' | 'slides'
  edits?: unknown[][]
  at: 'out' | 'landed' | 'echoed' | 'answered'
  fate?: 'saved' | 'lost answer' | 'refused' | 'conflict'
  leaving?: boolean
  other?: boolean
  reload?: boolean
  splits?: 'always' | 'after the undo' | false
}

let splitWhileUndone = 0

async function undone({ field = 'body', edits = [['x'], ['para', 'x']], at, fate = 'saved', leaving = false, other = false, reload = false, splits = false }: Undo) {
  const server = strictDocs()
  let split = 0
  let tab: Awaited<ReturnType<typeof savingTab>> | null = null
  const oneByOne: Fetch = async (url, init = {}) => {
    if (!splits || !tab || !url.endsWith('/sync/mutations') || (JSON.parse(init.body as string) as MutationsBody).mutations.length < 2) return server.fetch(url, init)
    const open = !!tab.client.undone('documents', 'd')
    if (splits === 'after the undo' && !open) {
      await ticks(40)
      return server.fetch(url, init)
    }
    split++
    if (open && (init.body as string).includes('"id":"d"')) splitWhileUndone++
    await ticks(splits === 'always' ? 6 : 40)
    return { status: 413, ok: false, json: async () => ({ error: { code: 'request_too_large' } }) }
  }
  const route = saveRoute(server)
  const arrive = deferred()
  const answer = deferred()
  let first = true
  const api: Route['api'] = { documents: { save: async (id, input, options) => {
    if (!first) return route.api.documents.save(id, input, options)
    first = false
    await arrive.promise
    if (fate === 'refused') throw tooLarge()
    const got = await route.api.documents.save(id, input, options)
    await answer.promise
    if (fate === 'lost answer') throw Object.assign(new Error(''), { code: 'http_504', status: 504 })
    return got
  } } }
  const storage = memoryStorage()
  const opened = await savingTab(server, api, oneByOne, storage, [{ id: 'd', title: 'Plan', ...(field === 'slides' && { kind: 'deck' }), [field]: ['para', 'x'] }, ...(splits ? ['e', 'f'].map(id => ({ id, title: 'Beside' })) : [])])
  tab = opened
  const saverOf = (page: typeof opened, saves: Route['api']) => {
    page.saver.stop()
    return createSaver({ client: page.client, api: saves, setTimer: (fn, ms) => (ms < 1000 ? setTimeout(fn, ms) : 0), clearTimer: timer => clearTimeout(timer as number), storage, account: 'acct_1', now: () => 1, retries: [1], settleWithin: 15 })
  }
  let saver = saverOf(opened, api)
  const speak = muteStream(server)
  const edit = async (value: unknown[]) => {
    if (splits) opened.store.update(s => ({ documents: s.documents.map(d => (d.id === 'd' ? { ...d, [field]: value, updatedAt: String(value) } : { ...d, title: `Beside ${value.length}` })) }))
    else opened.edit('d', { [field]: value, updatedAt: String(value) })
    await ticks(4)
  }
  split = 0
  await edit(edits[0]!)
  const saving = (leaving ? saver.hide() : saver.save('d')).catch((error: unknown) => error)
  await ticks(4)
  const undo = async () => { for (const value of edits.slice(1)) await edit(value) }
  const theirs = (text: string) => server.mutate([{ mutationId: `other-${text}`, op: 'patch', collection: 'documents', id: 'd', baseRev: server.records.get('documents/d').rev, data: { [field]: [text] } }])
  if (fate === 'conflict') theirs('theirs first')
  if (at === 'out') await undo()
  arrive.resolve()
  await ticks()
  if (at === 'landed') await undo()
  if (at === 'echoed') { await speak(); await ticks(); await undo() }
  answer.resolve()
  await ticks()
  if (at === 'answered') await undo()
  if (other) theirs('theirs')
  if (reload) await Promise.race([saver.hide(), ticks(8)])
  if (reload) { saver.stop(); opened.client.stop() }
  await speak()
  await saving
  const page = reload ? await savingTab(server, route.api, oneByOne, storage) : opened
  if (reload) saver = saverOf(page, route.api)
  if (reload) await saver.restore()
  for (let i = 0; i < 4; i++) { await settled(page.client); await saver.save('d').catch(() => null) }
  await settled(page.client)
  const now = server.records.get('documents/d').data[field] as unknown[]
  const shown = page.store.getState().documents.find(d => d.id === 'd')![field]
  if (splits) assert.deepEqual([split > 0 || splits !== 'always', page.client.pendingCount()], [true, 0])
  if (splits && !reload) assert.deepEqual(['e', 'f'].map(id => server.records.get(`documents/${id}`).data.title), [1, 2].map(() => `Beside ${edits.at(-1)!.length}`))
  page.client.stop()
  return { now, shown, kept: realConflicts(route).map(v => v.content as unknown[]), held: page.client.held('documents', 'd') }
}

const MOMENTS = ['out', 'landed', 'echoed', 'answered'] as const

test('text put back with undo stays on screen and on the server, wherever the save that removed it has got to', async () => {
  for (const field of ['body', 'slides'] as const) for (const at of MOMENTS) for (const fate of ['saved', 'lost answer', 'refused'] as const) for (const leaving of [false, true]) for (const reload of [false, true]) for (const splits of field === 'body' ? [false, 'always'] as const : [false] as const) {
    const { now, shown, held } = await undone({ field, at, fate, leaving, reload, splits })
    assert.deepEqual({ now, shown, held }, { now: ['para', 'x'], shown: ['para', 'x'], held: null }, JSON.stringify({ field, at, fate, leaving, reload, splits }))
  }
})

test('text taken away with undo does not come back, wherever the save that added it has got to', async () => {
  for (const field of ['body', 'slides'] as const) for (const at of MOMENTS) for (const fate of ['saved', 'lost answer', 'refused'] as const) for (const leaving of [false, true]) for (const splits of field === 'body' ? [false, 'always'] as const : [false] as const) {
    const { now, shown, kept } = await undone({ field, edits: [['para', 'x', 'new'], ['para', 'x']], at, fate, leaving, splits })
    assert.deepEqual({ now, shown, kept }, { now: ['para', 'x'], shown: ['para', 'x'], kept: [] }, JSON.stringify({ field, at, fate, leaving, splits }))
  }
})

test('text put back with undo is kept as a version when another writer changes the document after the save that removed it landed', async () => {
  for (const at of ['landed', 'echoed', 'answered'] as const) for (const fate of ['saved', 'lost answer'] as const) for (const leaving of [false, true]) for (const splits of [false, 'always'] as const) {
    const { now, shown, kept } = await undone({ at, fate, leaving, other: true, splits })
    assert.deepEqual({ now, shown, kept: kept.some(text => text.includes('para')) }, { now: ['theirs'], shown: ['theirs'], kept: true }, JSON.stringify({ at, fate, leaving, splits }))
  }
})

test('an undo of an edit that never reached the server gives way to another writer, and the text it brought back is kept as a version', async () => {
  for (const splits of [false, 'always'] as const) {
    const { now, shown, kept, held } = await undone({ at: 'out', fate: 'conflict', splits })
    assert.deepEqual({ now, shown, kept, held }, { now: ['theirs first'], shown: ['theirs first'], kept: [['x'], ['para', 'x']], held: null }, String(splits))
  }
})

test('text put back with undo is still kept as a version when the request sent after the undo is split', async () => {
  splitWhileUndone = 0
  for (const at of ['landed', 'echoed'] as const) for (const fate of ['saved', 'lost answer'] as const) for (const leaving of [false, true]) {
    const { now, shown, kept } = await undone({ at, fate, leaving, other: true, splits: 'after the undo' })
    assert.deepEqual({ now, shown, kept: kept.some(text => text.includes('para')) }, { now: ['theirs'], shown: ['theirs'], kept: true }, JSON.stringify({ at, fate, leaving }))
  }
  assert.ok(splitWhileUndone > 0, 'a request was split while the undo was open')
})

async function gatedPage(storage = memoryStorage(), docs: Row[] | null = [{ id: 'd', title: 'Plan', body: ['para', 'x'] }], server = strictDocs()) {
  const route = saveRoute(server)
  const gates: { arrive: Deferred; answer: Deferred }[] = []
  const api: Route['api'] = { documents: { save: async (id, input, options) => {
    const gate = { arrive: deferred(), answer: deferred() }
    gates.push(gate)
    await gate.arrive.promise
    const got = await route.api.documents.save(id, input, options)
    await gate.answer.promise
    return got
  } } }
  const sync = slowSync(server)
  const tab = await savingTab(server, api, sync.fetch, storage, docs)
  const edit = async (body: unknown[]) => { tab.edit('d', { body, updatedAt: String(body) }); await ticks(4) }
  const land = async (n: number) => { gates[n]!.arrive.resolve(); await ticks(6) }
  const answer = async (n: number) => { gates[n]!.arrive.resolve(); gates[n]!.answer.resolve(); await ticks(8) }
  const body = () => tab.store.getState().documents.find(d => d.id === 'd')!.body
  return { server, route, storage, sync, tab, gates, edit, land, answer, body }
}

test('hiding the page between a save’s answer and its live update leaves the saved text on screen, and typing on it saves', async () => {
  const { server, route, sync, tab, edit, answer, body } = await gatedPage()
  const speak = muteStream(server)
  const slow = deferred()
  await edit(['para', 'x', 'new'])
  void tab.saver.save('d')
  await ticks(4)
  sync.gate.before = () => slow.promise
  await answer(0)
  void tab.saver.hide()
  await ticks(6)
  assert.deepEqual(body(), ['para', 'x', 'new'])
  slow.resolve()
  await edit(['para', 'x', 'new', 'more'])
  void tab.saver.save('d')
  await ticks(4)
  await answer(1)
  await speak()
  await ticks()
  assert.deepEqual([bodyOf(server), body(), realConflicts(route).length], [['para', 'x', 'new', 'more'], ['para', 'x', 'new', 'more'], 0])
  tab.client.stop()
})

test('a late second answer to an older save does not make text put back since look saved', async () => {
  const { server, tab, edit, land, answer, body } = await gatedPage()
  await edit(['para', 'x', 'new'])
  void tab.saver.save('d')
  await ticks(4)
  void tab.saver.hide()
  await ticks(4)
  await answer(1)
  await edit(['para', 'x'])
  void tab.saver.save('d')
  await ticks(4)
  void tab.saver.hide()
  await ticks(4)
  await edit(['para', 'x', 'new'])
  await answer(0)
  for (let n = 2; n < 8; n++) { if (!tab.client.held('documents', 'd')) break; void tab.saver.save('d').catch(() => null); await ticks(4); await land(Math.min(n, 2)); for (let i = 0; i < 8; i++) await answer(i).catch(() => {}) }
  await settled(tab.client)
  assert.deepEqual([bodyOf(server), body()], [['para', 'x', 'new'], ['para', 'x', 'new']])
  tab.client.stop()
})

test('a draft still being sent after a reload is not replaced by the next draft, and both are kept', async () => {
  const first = await gatedPage()
  await first.edit(['para', 'x', 'first'])
  void first.tab.saver.hide()
  await ticks(4)
  first.tab.saver.stop()
  first.tab.client.stop()
  first.server.mutate([{ mutationId: 'agent', op: 'patch', collection: 'documents', id: 'd', baseRev: first.server.records.get('documents/d').rev, data: { body: ['theirs'] } }])
  const second = await gatedPage(first.storage, null, first.server)
  void second.tab.saver.restore()
  await ticks()
  await second.edit(['theirs', 'second'])
  void second.tab.saver.hide()
  await ticks(4)
  second.tab.saver.stop()
  second.tab.client.stop()
  const route = saveRoute(first.server)
  const last = await savingTab(first.server, route.api, first.server.fetch, first.storage)
  await last.saver.restore()
  for (let i = 0; i < 3; i++) { await last.saver.save('d').catch(() => null); await settled(last.client) }
  const texts = [bodyOf(first.server), ...route.versions.map(v => v.content)].flat()
  assert.deepEqual([texts.includes('first'), texts.includes('second'), first.storage.getItem(DRAFTS)], [true, true, null])
  last.client.stop()
})

test('a draft that comes back while someone is typing is kept as a version, and neither text is lost', async () => {
  const first = await gatedPage()
  await first.edit(['para', 'x', 'draft'])
  void first.tab.saver.hide()
  await ticks(4)
  first.tab.saver.stop()
  first.tab.client.stop()
  const route = saveRoute(first.server)
  const page = await savingTab(first.server, route.api, first.server.fetch, first.storage)
  page.client.pin('documents', 'd', { body: ['para', 'x'] })
  await page.saver.restore()
  page.client.arm('documents', 'd', { body: ['para', 'x', 'typed'] })
  page.edit('d', { body: ['para', 'x', 'typed'] })
  page.client.unpin('documents', 'd')
  for (let i = 0; i < 3; i++) { await page.saver.save('d').catch(() => null); await settled(page.client) }
  assert.deepEqual([bodyOf(first.server), realConflicts(route).map(v => v.content)], [['para', 'x', 'typed'], [['para', 'x', 'draft']]])
  page.client.stop()
})

test('a draft kept while an edit was undone goes once the edit is put back and saved, so a reload does not undo it again', async () => {
  const { server, storage, tab, edit, answer } = await gatedPage()
  await edit(['para', 'x', 'new'])
  void tab.saver.save('d')
  await ticks(4)
  await edit(['para', 'x'])
  void tab.saver.hide()
  await ticks(4)
  await edit(['para', 'x', 'new'])
  await answer(0)
  void tab.saver.save('d')
  await ticks(4)
  await answer(1)
  await settled(tab.client)
  tab.saver.stop()
  tab.client.stop()
  const next = await savingTab(server, saveRoute(server).api, server.fetch, storage)
  await next.saver.restore()
  await next.saver.save('d')
  await settled(next.client)
  assert.deepEqual([bodyOf(server), next.store.getState().documents.find(d => d.id === 'd')!.body], [['para', 'x', 'new'], ['para', 'x', 'new']])
  next.client.stop()
})

test('a draft that fits is back, and a save sends it, before a reopened page has checked its copy', async () => {
  const first = await gatedPage()
  await first.edit(['para', 'x', 'draft'])
  void first.tab.saver.hide()
  await ticks(4)
  first.tab.saver.stop()
  first.tab.client.stop()
  const { server, storage } = first
  const copy = { seq: 0, records: [...(server.records as unknown as Map<string, StoredRow>)].map(([k, row]) => ({ collection: k.split('/')[0]!, id: k.split('/')[1]!, data: row.data, rev: row.rev, deleted: false })) }
  const check = deferred()
  const slow: Fetch = async (url, init) => { if (url.endsWith('/sync/snapshot')) await check.promise; return server.fetch(url, init) }
  const tab = open(server, undefined, { fetch: slow, cache: { read: async () => copy, write: async () => {} } } as Partial<ClientOptions>)
  await tab.client.start()
  const route = saveRoute(server)
  const saver = createSaver({ client: tab.client, api: route.api, setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  void saver.restore()
  let sent = false
  const wait = saver.stored('d')!.then(() => { sent = true })
  await ticks()
  assert.deepEqual([tab.store.getState().documents.find(d => d.id === 'd')!.body, sent, route.saves.length], [['para', 'x', 'draft'], true, 1])
  check.resolve()
  await wait
  await settled(tab.client)
  assert.deepEqual([bodyOf(server), realConflicts(route).length], [['para', 'x', 'draft'], 0])
  saver.stop()
  tab.client.stop()
})

const FIELDS = ['body', 'slides'] as const
const start = (field: (typeof FIELDS)[number]): Row => (field === 'body' ? { id: 'd', title: 'Plan', body: ['para', 'x'] } : { id: 'd', kind: 'deck', title: 'Plan', slides: ['para', 'x'] })
type Way = 'arrive late' | 'never arrive'

async function latePage(server: FakeServer, storage: MemoryStorage, field: (typeof FIELDS)[number], docs: Row[] | null) {
  const route = saveRoute(server)
  const plans: ('ok' | Way)[] = []
  const late: { land: () => Promise<unknown>; fail: () => void }[] = []
  const cut: { sync: Deferred | null; count: number } = { sync: null, count: 0 }
  const api: Route['api'] = { documents: { save: async (id, input, options) => {
    if ((plans.shift() ?? 'ok') === 'ok') {
      const row = server.records.get(`documents/${id}`)
      const unchanged = input.baseRev === row.rev && same(input[field], (row.data as Row)[field]) && (!input.title || input.title === row.data.title)
      return unchanged ? { status: 'saved', rev: row.rev, version: { n: 1 } } : route.api.documents.save(id, input, options)
    }
    const answer = deferred()
    late.push({ land: () => route.api.documents.save(id, input, options), fail: () => answer.resolve() })
    await answer.promise
    throw Object.assign(new Error('http_504'), { code: 'http_504', status: 504 })
  } } }
  const fetch: Fetch = async (url, init) => { if (url.endsWith('/sync/mutations')) { cut.count++; if (cut.sync) await cut.sync.promise } return server.fetch(url, init) }
  const tab = await savingTab(server, api, fetch, storage, docs)
  const write = async (text: unknown[]) => { tab.edit('d', { [field]: text, updatedAt: String(text) }); await ticks(6) }
  const save = async () => { void tab.saver.save('d').catch(() => null); await ticks(6) }
  const settle = async () => { for (let i = 0; i < 4; i++) { await tab.saver.save('d').catch(() => null); await settled(tab.client); await ticks(4) } }
  const close = () => { void tab.saver.hide(); tab.saver.stop(); tab.client.stop() }
  const shown = () => (tab.store.getState().documents.find(d => d.id === 'd') as Row)[field]
  return { ...tab, route, plans, late, cut, write, save, settle, close, shown }
}

const storedIn = (server: FakeServer, field: (typeof FIELDS)[number]) => (server.records.get('documents/d').data as Row)[field]

for (const field of FIELDS) {
  test(`an undo whose own save changes nothing survives an older ${field} save that lands long after`, async () => {
    const server = strictDocs()
    const page = await latePage(server, memoryStorage(), field, [start(field)])
    page.plans.push('arrive late')
    await page.write(['x'])
    void page.saver.hide()
    await ticks(6)
    page.late[0]!.fail()
    await ticks(6)
    const slow = deferred()
    page.cut.sync = slow
    await page.write(['para', 'x'])
    await page.saver.save('d')
    await ticks(6)
    await page.late[0]!.land()
    await ticks(6)
    page.cut.sync = null
    slow.resolve()
    await ticks(6)
    await page.settle()
    assert.deepEqual([storedIn(server, field), page.shown()], [['para', 'x'], ['para', 'x']])
    page.close()
  })

  test(`an undo while a ${field} save is out survives closing and reopening the page before that save lands`, async () => {
    const server = strictDocs()
    const storage = memoryStorage()
    const first = await latePage(server, storage, field, [start(field)])
    first.plans.push('arrive late')
    await first.write(['x'])
    await first.save()
    await first.write(['para', 'x'])
    first.close()
    await ticks(6)
    const next = await latePage(server, storage, field, null)
    await next.saver.restore()
    await first.late[0]!.land()
    await ticks(6)
    await next.settle()
    assert.deepEqual([storedIn(server, field), next.shown(), storage.getItem(DRAFTS)], [['para', 'x'], ['para', 'x'], null])
    next.close()
  })

  test(`an undo while a ${field} save is out survives a reopen when the connection was gone on closing and nothing more could be sent`, async () => {
    for (const lands of ['before the page reopens', 'after the drafts are back', 'after the reopened page has settled']) {
      const server = strictDocs()
      const storage = memoryStorage()
      const first = await latePage(server, storage, field, [start(field)])
      first.plans.push('arrive late')
      await first.write(['x'])
      await first.save()
      first.cut.sync = deferred()
      await first.write(['para', 'x'])
      first.close()
      await ticks(6)
      if (lands === 'before the page reopens') await first.late[0]!.land()
      const next = await latePage(server, storage, field, null)
      await next.saver.restore()
      if (lands === 'after the drafts are back') await first.late[0]!.land()
      await ticks(6)
      await next.settle()
      if (lands === 'after the reopened page has settled') await first.late[0]!.land()
      await next.settle()
      assert.deepEqual([lands, storedIn(server, field), next.shown(), storage.getItem(DRAFTS)], [lands, ['para', 'x'], ['para', 'x'], null])
      next.close()
    }
  })

  test(`leaving a page after an undo while a ${field} save is out moves the document on once, so that save can only become a version`, async () => {
    const server = strictDocs()
    const page = await latePage(server, memoryStorage(), field, [start(field)])
    page.plans.push('arrive late')
    await page.write(['x'])
    await page.save()
    await page.write(['para', 'x'])
    const sent = page.cut.count
    void page.saver.hide()
    await ticks(8)
    void page.saver.hide()
    await ticks(8)
    const moved = page.cut.count - sent
    await page.late[0]!.land()
    assert.deepEqual([moved, storedIn(server, field), realConflicts(page.route).map(v => v.content)], [1, ['para', 'x'], [['x']]])
    page.close()
  })

  test(`signing out right after an undo while a ${field} save is out keeps the undo when that save lands after the sign-out`, async () => {
    const server = strictDocs()
    const storage = memoryStorage()
    const page = await latePage(server, storage, field, [start(field)])
    page.plans.push('arrive late')
    await page.write(['x'])
    await page.save()
    await page.write(['para', 'x'])
    const slow = deferred()
    page.cut.sync = slow
    const sent = page.cut.count
    let done = false
    const leaving = Promise.all([page.saver.flushAll(), page.client.idle()]).then(() => { done = true })
    await ticks(6)
    assert.deepEqual([page.cut.count - sent, done], [1, false])
    slow.resolve()
    await ticks(8)
    page.saver.stop()
    page.client.stop()
    storage.map.clear()
    await page.late[0]!.land()
    page.late[0]!.fail()
    void leaving
    assert.deepEqual([storedIn(server, field), realConflicts(page.route).map(v => v.content)], [['para', 'x'], [['x']]])
  })

  test(`a ${field} draft of this page’s own making is not sent as a version when the page looks for older drafts`, async () => {
    const server = strictDocs()
    const page = await latePage(server, memoryStorage(), field, [start(field)])
    const speak = muteStream(server)
    page.plans.push('arrive late')
    await page.write(['x'])
    void page.saver.hide()
    await ticks(6)
    await page.late[0]!.land()
    page.late[0]!.fail()
    await ticks(6)
    await page.write(['para', 'x'])
    const restoring = page.saver.restore()
    await ticks(6)
    await speak()
    await restoring
    await page.settle()
    assert.deepEqual([storedIn(server, field), page.shown(), realConflicts(page.route).length], [['para', 'x'], ['para', 'x'], 0])
    page.close()
  })

  test(`${field} text pasted just before a reload is not overwritten by text typed on the older copy the reopened page still showed`, async () => {
    const server = strictDocs()
    const storage = memoryStorage()
    const first = await latePage(server, storage, field, [start(field)])
    first.plans.push('arrive late')
    await first.write(['pasted'])
    first.close()
    await ticks(6)
    const second = await latePage(server, storage, field, null)
    second.plans.push('never arrive', 'never arrive')
    await second.write(['para', 'x', 'typed'])
    void second.saver.restore()
    await ticks(8)
    second.close()
    await first.late[0]!.land()
    const third = await latePage(server, storage, field, null)
    await third.saver.restore()
    await third.settle()
    const versions = [...realConflicts(third.route), ...realConflicts(second.route)].map(v => v.content)
    assert.deepEqual([storedIn(server, field), versions], [['pasted'], [['para', 'x', 'typed']]])
    third.close()
  })
}

for (const from of ['a kept draft', 'typing']) {
  test(`after a conflict, when another person’s text went by and the first text is back, text from ${from} ${from === 'typing' ? 'saves again' : 'stays a version'}`, async () => {
    const server = strictDocs()
    const storage = memoryStorage()
    const page = await latePage(server, storage, 'body', [start('body')])
    const rev = () => server.records.get('documents/d').rev
    if (from === 'a kept draft') {
      storage.setItem(DRAFTS, JSON.stringify({ d: { requestId: 'left-1', baseRev: rev(), content: { body: ['x'] }, base: [{ body: ['para', 'x'] }], at: 1 } }))
      await page.saver.restore()
    } else await page.write(['para', 'x', 'mine'])
    const mine = page.shown()
    const speak = muteStream(server)
    server.mutate([{ mutationId: 'agent-1', op: 'patch', collection: 'documents', id: 'd', baseRev: rev(), data: { body: ['gone'] } }])
    const saving = page.saver.save('d')
    await ticks(6)
    server.mutate([{ mutationId: 'agent-2', op: 'patch', collection: 'documents', id: 'd', baseRev: rev(), data: { body: ['para', 'x'] } }])
    await speak()
    await saving
    await page.settle()
    assert.deepEqual([bodyOf(server), realConflicts(page.route).map(v => v.content)], [from === 'typing' ? mine : ['para', 'x'], [mine]])
    page.close()
  })
}

async function uncheckedPage(server: FakeServer, storage: MemoryStorage) {
  const copy = { seq: 0, records: [...(server.records as unknown as Map<string, StoredRow>)].map(([k, row]) => ({ collection: k.split('/')[0]!, id: k.split('/')[1]!, data: row.data, rev: row.rev, deleted: false })) }
  const check = deferred()
  const limit = deferred()
  const fetch: Fetch = async (url, init) => { if (url.endsWith('/sync/snapshot')) await check.promise; return server.fetch(url, init) }
  const tab = open(server, undefined, { fetch, cache: { read: async () => copy, write: async () => {} } } as Partial<ClientOptions>)
  await tab.client.start()
  const route = saveRoute(server)
  const saver = createSaver({ client: tab.client, api: route.api, setTimer: () => 0, clearTimer: () => {}, wait: () => limit.promise, storage, account: 'acct_1', now: () => 1 })
  const edit = (body: unknown[]) => tab.store.update(s => ({ documents: s.documents.map(d => (d.id === 'd' ? { ...d, body } : d)) }))
  return { ...tab, route, saver, check, limit, edit }
}

const UNPLACED = { d: { requestId: 'left-1', baseRev: 7, content: { body: ['para', 'x', 'left'] }, base: [{ body: ['newer'] }], at: 1 } }

test('Send on a page still checking its copy stops with a reason when a kept draft cannot be placed yet, and works once the check is done', async () => {
  const server = strictDocs()
  const first = await savingTab(server, saveRoute(server).api, server.fetch, memoryStorage(), [start('body')])
  first.client.stop()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify(UNPLACED))
  const page = await uncheckedPage(server, storage)
  const restoring = page.saver.restore()
  const said = Promise.resolve(page.saver.stored('d')).then(() => 'sent', (error: { code?: string }) => error.code)
  page.limit.resolve()
  assert.equal(await said, 'still_checking')
  page.check.resolve()
  await restoring
  await settled(page.client)
  await page.saver.stored('d')
  assert.deepEqual([bodyOf(server), realConflicts(page.route).map(v => v.content), storage.getItem(DRAFTS)], [['para', 'x'], [['para', 'x', 'left']], null])
  page.saver.stop()
  page.client.stop()
})

test('Send on a page still checking its copy saves text typed since the reload at once, and the older draft is kept as a version after the check', async () => {
  const server = strictDocs()
  const first = await savingTab(server, saveRoute(server).api, server.fetch, memoryStorage(), [start('body')])
  first.client.stop()
  const storage = memoryStorage()
  storage.setItem(DRAFTS, JSON.stringify(UNPLACED))
  const page = await uncheckedPage(server, storage)
  const restoring = page.saver.restore()
  page.edit(['para', 'x', 'typed'])
  await page.saver.stored('d')
  assert.deepEqual(bodyOf(server), ['para', 'x', 'typed'])
  page.check.resolve()
  await restoring
  await settled(page.client)
  assert.deepEqual([bodyOf(server), realConflicts(page.route).map(v => v.content)], [['para', 'x', 'typed'], [['para', 'x', 'left']]])
  page.saver.stop()
  page.client.stop()
})

test('text typed within the first second after a reload does not cost the unsaved text from before it', async () => {
  for (const flushed of ['before the drafts are looked for', 'after']) {
    const server = strictDocs()
    const storage = memoryStorage()
    const first = await latePage(server, storage, 'body', [start('body')])
    first.plans.push('never arrive')
    await first.write(['para', 'x unsaved'])
    first.close()
    await ticks(6)
    const next = await latePage(server, storage, 'body', null)
    const editor = bodyEditor(next, 'd')
    editor.type(['para', 'x again'])
    if (flushed === 'before the drafts are looked for') editor.flush()
    const restoring = next.saver.restore()
    await ticks(6)
    editor.flush()
    await restoring
    await next.settle()
    const all = JSON.stringify([bodyOf(server), next.route.versions])
    assert.deepEqual([flushed, bodyOf(server), all.includes('x unsaved'), storage.getItem(DRAFTS)], [flushed, ['para', 'x again'], true, null])
    next.close()
  }
})

const slots = (storage: MemoryStorage) => Object.values(JSON.parse(storage.getItem(DRAFTS) ?? '{}') as Record<string, { content: { body: unknown[] } }>).map(entry => entry.content.body.at(-1))

async function manyInterruptedReloads(storage: MemoryStorage, text: (n: number) => string) {
  const server = strictDocs()
  for (let n = 1; n <= 14; n++) {
    const page = await latePage(server, storage, 'body', n === 1 ? [start('body')] : null)
    page.plans.push('never arrive', 'never arrive')
    page.cut.sync = deferred()
    await page.write(['para', 'x', text(n)])
    page.close()
    await ticks(4)
  }
  return slots(storage)
}

test('reloads interrupted again and again keep the newest draft and at most ten older texts, each once', async () => {
  const different = await manyInterruptedReloads(memoryStorage(), n => `text ${n}`)
  const repeated = await manyInterruptedReloads(memoryStorage(), n => `text ${n % 2}`)
  assert.deepEqual([different.length, different.includes('text 14'), different.includes('text 4'), different.includes('text 3'), repeated.sort()], [11, true, true, false, ['text 0', 'text 1']])
})

test('when the device is full the newest draft is kept and older ones make room', async () => {
  const storage = memoryStorage()
  const room = storage.setItem
  storage.setItem = (k: string, v: unknown) => { if (String(v).length > 900) throw new Error('QuotaExceededError'); return room(k, v) }
  const kept = await manyInterruptedReloads(storage, n => `text ${n}`)
  assert.deepEqual([kept.includes('text 14'), kept.length < 11], [true, true])
})

test('a draft kept with an unsaved title after its text was undone does not bring the undone text back when the page reopens', async () => {
  const server = strictDocs()
  const storage = memoryStorage()
  const { tab, edit, answer, sync } = await gatedPage(storage, undefined, server)
  await edit(['para', 'x', 'W'])
  void tab.saver.hide()
  await ticks(4)
  await edit(['para', 'x'])
  sync.gate.before = () => new Promise(() => {})
  tab.edit('d', { title: 'Plan 2' })
  await ticks(4)
  void tab.saver.hide()
  await ticks(4)
  await edit(['para', 'x', 'W'])
  await answer(0)
  tab.saver.stop()
  tab.client.stop()
  const next = await latePage(server, storage, 'body', null)
  await next.saver.restore()
  await next.settle()
  const row = server.records.get('documents/d').data
  assert.deepEqual([row.body, row.title], [['para', 'x', 'W'], 'Plan 2'])
  next.close()
})

test('two fields of the mirrored computer record changed one after the other both save, with nothing asked of the server first', async () => {
  const server = fakeServer()
  const tab = open(server, fakeStore({ ...base(), computer: { agent: 'claude', models: {} } }), { defaults: () => ({ ...defaults(), computer: { agent: 'claude', models: {} } }) })
  await tab.client.start()
  await tab.client.idle()
  tab.store.update(s => ({ computer: { ...s.computer, agent: 'codex' } }))
  tab.store.update(s => ({ computer: { ...s.computer, models: { codex: 'large' } } }))
  await tab.client.idle()
  assert.deepEqual(server.records.get('settings/computer').data, { agent: 'codex', models: { codex: 'large' } })
  assert.deepEqual([tab.client.unresolvedConflicts(), tab.client.pendingCount()], [[], 0])
  assert.ok(server.calls.mutations.flat().filter(m => m.collection === 'settings').every(m => !('from' in m)))
})

async function twoTabs() {
  const server = strictDocs()
  const route = saveRoute(server)
  const storage = memoryStorage()
  const a = await savingTab(server, route.api, server.fetch, storage, [{ id: 'd', title: 'Plan', body: ['W1', 'W2'] }])
  const speak = muteStream(server)
  const b = await savingTab(server, route.api, server.fetch, memoryStorage())
  const type = async (tab: typeof a, body: unknown[]) => { tab.edit('d', { body }); await ticks(4) }
  const deletes = async () => {
    await type(b, ['W1'])
    await b.saver.save('d')
  }
  const settle = async () => {
    await speak()
    for (let i = 0; i < 2; i++) { await settled(a.client); await a.saver.save('d') }
    await settled(a.client)
  }
  const end = () => {
    for (const tab of [a, b]) { tab.saver.stop(); tab.client.stop() }
    return { shown: a.store.getState().documents[0]!.body, server: bodyOf(server), kept: realConflicts(route).map(v => v.content), held: a.client.held('documents', 'd') }
  }
  return { server, route, storage, a, b, speak, type, deletes, settle, end }
}

for (const heard of ['before', 'after'] as const) {
  test(`a paragraph brought back with undo is kept as a version when another tab deleted it and this tab heard of it ${heard} the undo`, async () => {
    const { a, speak, type, deletes, settle, end } = await twoTabs()
    await type(a, ['X'])
    await deletes()
    if (heard === 'before') await speak()
    await type(a, ['W1', 'W2'])
    await settle()
    assert.deepEqual(end(), { shown: ['W1'], server: ['W1'], kept: [['W1', 'W2']], held: null })
  })
}

for (const ran of [true, false]) {
  test(`a paragraph brought back with undo is kept as a version when the tab ${ran ? 'closes' : 'crashes'} before it hears that another tab deleted it`, async () => {
    const { server, route, storage, a, type, deletes } = await twoTabs()
    a.saver.stop()
    const timers = timerQueue()
    const saver = createSaver({ client: a.client, api: route.api, ...timers, storage, account: 'acct_1', now: () => 1 })
    await type(a, ['X'])
    await deletes()
    await type(a, ['W1', 'W2'])
    if (ran) await saver.hide()
    else await timers.run()
    saver.stop()
    a.client.stop()
    const again = await savingTab(server, route.api, server.fetch, storage)
    await again.saver.restore()
    await settled(again.client)
    assert.deepEqual([again.store.getState().documents[0]!.body, realConflicts(route).map(v => v.content), slots(storage)], [['W1'], [['W1', 'W2']], []])
    again.client.stop()
  })
}

for (const how of ['the answer to its own next change', 'two pings of the live update'] as const) {
  test(`after ${how} a tab whose undo came back to the start follows what others change, and keeps no version`, async () => {
    const { server, storage, a, speak, type, deletes, settle, end } = await twoTabs()
    await speak()
    await type(a, ['X'])
    await type(a, ['W1', 'W2'])
    if (how === 'two pings of the live update') heardNothingNew(server)
    else {
      a.edit('d', { updatedAt: 'later' })
      await settled(a.client)
    }
    await deletes()
    await settle()
    assert.deepEqual({ ...end(), left: slots(storage) }, { shown: ['W1'], server: ['W1'], kept: [], held: null, left: [] })
  })
}

test('an undo that comes back to the start while nobody else changes anything sends no save and shows nothing as unsaved', async () => {
  const { route, storage, a, speak, type, settle, end } = await twoTabs()
  await speak()
  await type(a, ['X'])
  await type(a, ['W1', 'W2'])
  assert.equal(await a.saver.save('d'), null)
  const mark = { state: a.saver.state('d').state, unsaved: a.saver.unsaved(), left: slots(storage) }
  await settle()
  assert.deepEqual({ ...end(), mark, saves: route.saves.length }, { shown: ['W1', 'W2'], server: ['W1', 'W2'], kept: [], held: null, mark: { state: 'saved', unsaved: 0, left: [] }, saves: 0 })
})

test('a tab nobody typed in follows a deletion in another tab, and keeps no version', async () => {
  const { route, deletes, settle, end } = await twoTabs()
  await deletes()
  await settle()
  assert.deepEqual({ saves: route.saves.length, ...end() }, { saves: 1, shown: ['W1'], server: ['W1'], kept: [], held: null })
})

test('text brought back with undo while the save that carried it is unanswered is kept as a version when another tab replaced it in the meantime', async () => {
  for (const heard of ['before', 'after'] as const) {
    const { server, route, a, b, speak, type, settle, end } = await twoTabs()
    a.saver.stop()
    const slow = slowSaves(route)
    const answer = deferred()
    slow.gate.after = answer
    const saver = createSaver({ client: a.client, api: slow.api, setTimer: () => 0, clearTimer: () => {}, settleWithin: 5, storage: memoryStorage(), account: 'acct_1', now: () => 1, wait: ticks })
    await type(a, ['typed'])
    const saving = saver.save('d')
    await ticks()
    await type(a, [])
    server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['theirs'] } }])
    await type(a, ['typed'])
    if (heard === 'before') await speak()
    answer.resolve()
    await saving
    await speak()
    await ticks()
    await saver.save('d')
    await settled(a.client)
    saver.stop()
    b.saver.stop()
    await settle()
    assert.deepEqual(end(), { shown: ['theirs'], server: ['theirs'], kept: [['typed']], held: null }, heard)
  }
})

test('text brought back with undo after its own save came in on the live update is kept as a version when another tab replaces it before that save is answered', async () => {
  const { server, route, a, b, speak, type, settle, end } = await twoTabs()
  await speak()
  a.saver.stop()
  const slow = slowSaves(route)
  const answer = deferred()
  slow.gate.after = answer
  const saver = createSaver({ client: a.client, api: slow.api, setTimer: () => 0, clearTimer: () => {}, settleWithin: 5, storage: memoryStorage(), account: 'acct_1', now: () => 1 })
  await type(a, ['W1', 'W2', 'new'])
  const saving = saver.save('d')
  await ticks()
  await type(a, ['Y'])
  await type(a, ['W1', 'W2', 'new'])
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['W1'] } }])
  await ticks()
  answer.resolve()
  await saving
  await settled(a.client)
  await saver.save('d')
  await settled(a.client)
  saver.stop()
  b.saver.stop()
  await settle()
  assert.deepEqual(end(), { shown: ['W1'], server: ['W1'], kept: [['W1', 'W2', 'new']], held: null })
})

test('the answer to a change sent before the undo does not make this tab follow a deletion it has not heard of', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const a = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['W1', 'W2'] }])
  const speak = muteStream(server)
  const answer = deferred()
  sync.gate.hold = answer
  a.edit('d', { pinned: true })
  await ticks(4)
  a.edit('d', { body: ['X'] })
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['W1'] } }])
  a.edit('d', { body: ['W1', 'W2'] })
  answer.resolve()
  await settled(a.client)
  await speak()
  await a.saver.save('d')
  await settled(a.client)
  assert.deepEqual([bodyOf(server), realConflicts(route).map(v => v.content)], [['W1'], [['W1', 'W2']]])
  a.client.stop()
})

type Again = (ready?: boolean) => Promise<Source>

for (const { after, ping } of [
  { after: 'one ping', ping: async (source: Source) => source.emit('ping', {}) },
  { after: 'two pings with a new connection between them', ping: async (source: Source, again: Again) => { source.emit('ping', {}); (await again()).emit('ping', {}) } },
  { after: 'two pings before the live update has caught up', ping: async (_source: Source, again: Again) => { const next = await again(false); for (let i = 0; i < 2; i++) next.emit('ping', {}) } },
]) {
  test(`after ${after} a paragraph brought back with undo is still kept as a version when another tab had deleted it`, async () => {
    const server = strictDocs()
    const route = saveRoute(server)
    const a = await savingTab(server, route.api, server.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['W1', 'W2'] }])
    const { opened } = server.EventSource
    const follow = server.EventSource.prototype.follow
    server.EventSource.prototype.follow = () => {}
    const { emit } = server.EventSource.prototype
    a.edit('d', { body: ['X'] })
    await ticks(4)
    server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 1, data: { body: ['W1'] } }])
    a.edit('d', { body: ['W1', 'W2'] })
    await ticks(4)
    const count = opened.length
    await ping(opened.at(-1)!, async (ready = true) => {
      server.EventSource.prototype.emit = function (type, data, id) { if (ready || type !== 'ready') emit.call(this, type, data, id) }
      opened.at(-1)!.fail()
      await waitFor(() => opened.length > count)
      await ticks(2)
      return opened.at(-1)!
    })
    await ticks(2)
    Object.assign(server.EventSource.prototype, { follow, emit })
    opened.at(-1)!.follow()
    await settled(a.client)
    await a.saver.save('d')
    await settled(a.client)
    assert.deepEqual([bodyOf(server), realConflicts(route).map(v => v.content)], [['W1'], [['W1', 'W2']]])
    a.client.stop()
  })
}

for (const [ran, at] of [[true, 'at once'], [false, 'after a pause']] as const) {
  test(`text brought back with undo stays on the device when the save sent before the undo is answered, and is kept as a version when the tab then ${ran ? 'closes' : 'crashes'} ${at}`, async () => {
    const { server, route, storage, a, b, type, deletes } = await twoTabs()
    a.saver.stop()
    const slow = slowSaves(route)
    const timers = timerQueue()
    const saver = createSaver({ client: a.client, api: slow.api, ...timers, storage, account: 'acct_1', now: () => 1 })
    await type(a, ['X'])
    await deletes()
    const answer = deferred()
    slow.gate.after = answer
    await timers.run()
    await type(a, ['W1', 'W2'])
    answer.resolve()
    await ticks()
    if (ran) void saver.hide()
    else await timers.run()
    const left = slots(storage)
    saver.stop()
    a.client.stop()
    b.client.stop()
    const again = await savingTab(server, route.api, server.fetch, storage)
    await again.saver.restore()
    await settled(again.client)
    assert.deepEqual([left, again.store.getState().documents[0]!.body, realConflicts(route).map(v => v.content), slots(storage)], [['W2'], ['W1'], [['X'], ['W1', 'W2']], []])
    again.client.stop()
  })
}

test('text brought back with undo to what an unanswered save already sent is kept as a version after a reload, when another tab replaced that save', async () => {
  const { server, route, storage, a, b, type } = await twoTabs()
  a.saver.stop()
  const answer = deferred()
  const slow = slowSaves(route)
  slow.gate.after = answer
  const saver = createSaver({ client: a.client, api: slow.api, setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  await type(a, ['W1', 'W2', 'new'])
  void saver.save('d').catch(() => null)
  await ticks()
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['W1'] } }])
  await type(a, ['Y'])
  await type(a, ['W1', 'W2', 'new'])
  void saver.hide()
  await ticks()
  saver.stop()
  a.client.stop()
  b.client.stop()
  const again = await savingTab(server, route.api, server.fetch, storage)
  await again.saver.restore()
  await settled(again.client)
  assert.deepEqual([again.store.getState().documents[0]!.body, realConflicts(route).map(v => v.content), slots(storage)], [['W1'], [['W1', 'W2', 'new']], []])
  again.client.stop()
})

test('text brought back with undo to what this page restored and saved is kept as a version after another reload, when another tab replaced it in the meantime', async () => {
  const { server, route, storage, a, b, type, end } = await twoTabs()
  a.saver.stop()
  const cutOff = createSaver({ client: a.client, api: { documents: { save: () => new Promise(() => {}) } }, setTimer: () => 0, clearTimer: () => {}, storage, account: 'acct_1', now: () => 1 })
  await type(a, ['W1', 'W2', 'new'])
  void cutOff.hide()
  cutOff.stop()
  a.client.stop()
  const answer = deferred()
  const page = await savingTab(server, { documents: { save: async (id, input, options) => {
    const got = await route.api.documents.save(id, input, options)
    await answer.promise
    return got
  } } }, server.fetch, storage)
  await page.saver.restore()
  void page.saver.save('d').catch(() => null)
  await ticks()
  const speak = muteStream(server)
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: server.records.get('documents/d').rev, data: { body: ['W1'] } }])
  await type(page, ['Y'])
  await type(page, ['W1', 'W2', 'new'])
  void page.saver.hide()
  await ticks()
  page.saver.stop()
  page.client.stop()
  await speak()
  const again = await savingTab(server, route.api, server.fetch, storage)
  await again.saver.restore()
  await settled(again.client)
  assert.deepEqual([again.store.getState().documents[0]!.body, realConflicts(route).some(v => String(v.content) === 'W1,W2,new'), slots(storage)], [['W1'], true, []])
  again.client.stop()
  b.client.stop()
  end()
})

test('the answer to a change sent while other text was typed does not make this tab follow a deletion it has not heard of', async () => {
  const server = strictDocs()
  const route = saveRoute(server)
  const sync = slowSync(server)
  const a = await savingTab(server, route.api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['W1', 'W2'] }])
  const speak = muteStream(server)
  a.edit('d', { body: ['X'], pinned: true })
  await ticks(4)
  a.client.sentText('documents', 'd', { body: ['X'] }, 1, a.client.held('documents', 'd')!.hold)
  const answer = deferred()
  sync.gate.hold = answer
  await a.client.moveOnNow('documents', 'd')
  await ticks(4)
  server.mutate([{ mutationId: 'other', op: 'patch', collection: 'documents', id: 'd', baseRev: 2, data: { body: ['W1'] } }])
  a.edit('d', { body: ['W1', 'W2'] })
  answer.resolve()
  await settled(a.client)
  await speak()
  await a.saver.save('d')
  await settled(a.client)
  assert.deepEqual([bodyOf(server), realConflicts(route).map(v => v.content)], [['W1'], [['W1', 'W2']]])
  a.client.stop()
})

test('nothing is stored after the saver has stopped, also when a late answer ends the save of text brought back with undo', async () => {
  const { route, storage, a, b, speak, type } = await twoTabs()
  a.saver.stop()
  const slow = slowSaves(route)
  const answer = deferred()
  slow.gate.after = answer
  const timers = timerQueue()
  const saver = createSaver({ client: a.client, api: slow.api, ...timers, storage, account: 'acct_1', now: () => 1 })
  await speak()
  await type(a, ['X'])
  const saving = saver.save('d')
  await ticks()
  await type(a, ['Y'])
  await type(a, ['X'])
  saver.stop()
  storage.removeItem(DRAFTS)
  answer.resolve()
  await saving
  await settled(a.client)
  assert.deepEqual(a.client.undone('documents', 'd')?.fields, { body: ['X'] })
  await timers.run()
  assert.equal(storage.getItem(DRAFTS), null)
  a.client.stop()
  b.saver.stop()
  b.client.stop()
})

for (const [what, texts] of [['the text an unanswered save carries', ['X']], ['newer text than an unanswered save carries', ['X', 'Y']], ['text brought back with undo to what an unanswered save carries', ['X', 'Y', 'X']]] as const) for (const stopped of [true, false]) {
  test(`a page that closes ${stopped ? 'after its saver has stopped neither stores nor sends' : 'while its saver runs stores'} ${what}`, async () => {
    const { route, storage, a, b, speak, type } = await twoTabs()
    a.saver.stop()
    const slow = slowSaves(route)
    const answer = deferred()
    slow.gate.after = answer
    let asked = 0
    const api: Route['api'] = { documents: { save: (...args) => {
      asked++
      return slow.api.documents.save(...args)
    } } }
    const saver = createSaver({ client: a.client, api, ...timerQueue(), storage, account: 'acct_1', now: () => 1 })
    await speak()
    await type(a, [texts[0]])
    const saving = saver.save('d')
    await ticks()
    for (const text of texts.slice(1)) await type(a, [text])
    assert.deepEqual([asked, a.client.held('documents', 'd') === null], [1, texts.length === 3])
    if (stopped) saver.stop()
    storage.removeItem(DRAFTS)
    void saver.hide()
    const kept = slots(storage)
    answer.resolve()
    await saving
    await ticks()
    assert.equal(kept.length, stopped ? 0 : 1)
    if (stopped) assert.deepEqual([asked, storage.getItem(DRAFTS)], [1, null])
    saver.stop()
    a.client.stop()
    b.saver.stop()
    b.client.stop()
  })
}

const countedSaves = (api: Route['api']) => {
  const texts: unknown[] = []
  return { texts, api: { documents: { save: (id, input, options) => {
    texts.push(input.body)
    return api.documents.save(id, input, options)
  } } } satisfies Route['api'] }
}

for (const stopped of [true, false]) {
  test(`a save that waits for the changes of this tab ${stopped ? 'is not sent after the saver has stopped' : 'is sent once they are through'}`, async () => {
    const server = strictDocs()
    const sync = slowSync(server)
    const { api, texts } = countedSaves(saveRoute(server).api)
    const a = await savingTab(server, api, sync.fetch, memoryStorage(), [{ id: 'd', title: 'Plan', body: ['W1'] }])
    const answer = deferred()
    sync.gate.hold = answer
    a.edit('d', { title: 'Plan 2' })
    a.edit('d', { body: ['X'] })
    await ticks()
    assert.ok(a.client.busy())
    const saving = a.saver.save('d').catch(() => null)
    await ticks()
    assert.deepEqual(texts, [])
    if (stopped) a.saver.stop()
    answer.resolve()
    await saving
    assert.deepEqual(texts, stopped ? [] : [['X']])
    a.saver.stop()
    a.client.stop()
  })

  test(`a save that waits for the one before it ${stopped ? 'is not sent after the saver has stopped' : 'is sent once that is answered'}`, async () => {
    const { route, a, b, speak, type } = await twoTabs()
    a.saver.stop()
    const slow = slowSaves(route)
    const { api, texts } = countedSaves(slow.api)
    const answer = deferred()
    slow.gate.after = answer
    const saver = createSaver({ client: a.client, api, setTimer: () => 0, clearTimer: () => {}, wait: () => ticks(), storage: memoryStorage(), account: 'acct_1', now: () => 1 })
    await speak()
    await type(a, ['X'])
    const first = saver.save('d')
    await ticks()
    await type(a, ['Y'])
    const second = saver.save('d')
    await ticks()
    assert.deepEqual(texts, [['X']])
    if (stopped) {
      a.client.stop()
      saver.stop()
    }
    answer.resolve()
    await Promise.all([first, second])
    assert.deepEqual(texts, stopped ? [['X']] : [['X'], ['Y']])
    saver.stop()
    a.client.stop()
    b.saver.stop()
    b.client.stop()
  })

  test(`of two versions of a document this device kept, the second ${stopped ? 'is not sent after the saver has stopped' : 'is sent once the first is answered'}`, async () => {
    const { server, route, a, b } = await twoTabs()
    a.saver.stop()
    a.client.stop()
    const storage = memoryStorage()
    storage.setItem(DRAFTS, JSON.stringify(Object.fromEntries(['one', 'two'].map(text => [`d\n${text}`, { requestId: text, baseRev: 1, content: { body: [text] }, base: null, at: 1 }]))))
    const slow = slowSaves(route)
    const { api, texts } = countedSaves(slow.api)
    const answer = deferred()
    slow.gate.after = answer
    const page = await savingTab(server, api, server.fetch, storage)
    const restoring = page.saver.restore()
    await ticks()
    assert.deepEqual(texts, [['one']])
    if (stopped) {
      page.client.stop()
      page.saver.stop()
    }
    answer.resolve()
    await restoring
    assert.deepEqual(texts, stopped ? [['one']] : [['one'], ['two']])
    page.saver.stop()
    page.client.stop()
    b.saver.stop()
    b.client.stop()
  })
}

function dice(seed: number) {
  let a = seed * 2_654_435_761 >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

type Owed = { how: 'typed' | 'brought back'; versions: number; changes: number; onDevice: boolean; upToDate: boolean }

async function playUndo(seed: number, trouble: boolean, ending: 'logout' | 'close' | null = null, log: (line: string) => void = () => {}): Promise<{ lost: string[]; kept: number; stored: string[]; back: string[] }> {
  const roll = dice(seed)
  const server = strictDocs()
  const route = saveRoute(server)
  const waiting: Deferred[] = []
  const landed = () => server.log.filter(change => change.collection === 'documents').map(change => (change.data.body ?? []) as string[])
  const applied = new Map<string, number>()
  let calm = false
  let opening = false
  const later = async (p: number) => {
    if (calm || !roll.chance(p)) return
    const gate = deferred()
    waiting.push(gate)
    await gate.promise
  }
  const api: Route['api'] = { documents: { save: async (id, input, options) => {
    await later(0.3)
    if (!calm && trouble && roll.chance(0.25)) throw offline()
    const answer = await route.api.documents.save(id, input, options)
    log(`save of ${String(input.body)} on ${input.baseRev}: ${answer.status}`)
    await later(trouble ? 0.7 : 0.3)
    if (!calm && roll.chance(0.1)) throw offline()
    return answer
  } } }
  const sync = async (owed: Map<string, Owed>, url: string, init?: Init) => {
    if (!trouble || !url.endsWith('/sync/mutations')) return server.fetch(url, init)
    const slow = !opening
    const before = [...owed.values()]
    if (slow && !calm && roll.chance(0.15)) throw offline()
    const answer = await server.fetch(url, init)
    const asked = String(init?.body)
    const changes = applied.get(asked) ?? landed().length
    applied.set(asked, changes)
    if (slow) await later(0.3)
    if (slow && !calm && roll.chance(0.1)) throw offline()
    for (const one of before) if (!one.upToDate) Object.assign(one, { upToDate: true, changes })
    return answer
  }
  const open = async (name: string, storage: MemoryStorage, docs: Row[] | null = null, owed = new Map<string, Owed>()) => {
    const others = new Set(server.sources)
    opening = true
    const tab = await savingTab(server, api, (url, init) => sync(owed, url, init), storage, docs)
    opening = false
    tab.saver.stop()
    const timers = timerQueue()
    const saver = createSaver({ client: tab.client, api, ...timers, settleWithin: 5, storage, account: 'acct_1', now: () => 1 })
    if (!docs) await Promise.race([saver.restore(), ticks(3)])
    return { ...tab, name, saver, timers, storage, source: [...server.sources].find(source => !others.has(source))!, owed, past: [] as { from: string[]; to: string[] }[], touches: 0 }
  }
  type Window = Awaited<ReturnType<typeof open>>
  const shown = (tab: Window) => tab.store.getState().documents[0]!.body as string[]
  const tabs = [await open('A', memoryStorage(), [{ id: 'd', title: 'Plan', body: ['W1', 'W2', 'W3'] }]), await open('B', memoryStorage())]
  const put = async (tab: Window, next: string[], how: Owed['how']) => {
    const before = shown(tab)
    log(`${tab.name} ${how === 'typed' ? 'edits' : 'undoes'} ${String(before)} to ${String(next)}`)
    for (const text of before) if (!next.includes(text)) tab.owed.delete(text)
    for (const text of next) if (!before.includes(text)) tab.owed.set(text, { how, versions: route.versions.length, changes: landed().length, onDevice: false, upToDate: !trouble || how === 'typed' })
    tab.edit('d', { body: next, ...(roll.chance(trouble ? 0.1 : 0.7) && { touched: ++tab.touches }) })
    await ticks(roll.below(3))
  }
  let words = 0
  let at = 0
  const last = ending ? 1 + roll.below(24) : Infinity
  for (let step = 0; step < last && (ending || step < (trouble ? 30 : 12) + roll.below(14)); step++) {
    const tab = trouble && roll.chance(0.6) ? tabs[at]! : roll.pick(tabs)
    at = tabs.indexOf(tab)
    const now = shown(tab)
    const what = trouble ? roll.pick([0, 0, 2, 4, 6, 6, 6, 6, 11, 11, 11, 11, 14, 15, 17, 19]) : roll.below(20)
    if (tab.past.length && !same(tab.past.at(-1)!.to, now)) tab.past = []
    if (what < 6) {
      const next = what < 2 ? [`t${++words}`] : what < 4 && now.length ? now.filter(text => text !== roll.pick(now)) : [...now, `t${++words}`]
      if (same(next, now)) continue
      tab.past.push({ from: now, to: next })
      await put(tab, next, 'typed')
    } else if (what < 11 && tab.past.length) {
      await put(tab, tab.past.pop()!.from, 'brought back')
    } else if (what < 14) {
      log(`${tab.name} has a pause`)
      await tab.timers.run()
      for (const one of tab.owed.values()) one.onDevice = true
      await ticks(2)
    } else if (what === 14 && waiting.length) {
      waiting.splice(roll.below(waiting.length), 1)[0]!.resolve()
      await ticks(3)
    } else if (what < 17) {
      log(`${tab.name} hears nothing`)
      server.sources.delete(tab.source)
    } else if (what < 19 && !tab.source.closed) {
      log(`${tab.name} hears`)
      server.sources.add(tab.source)
      tab.source.follow()
      await ticks(1)
    } else if (what === 19 && roll.chance(0.5)) {
      const ran = roll.chance(0.6)
      log(`${tab.name} ${ran ? 'reloads' : 'crashes'}`)
      if (ran) void tab.saver.hide()
      await tick()
      tab.saver.stop()
      tab.client.stop()
      const again = await open(tab.name, tab.storage, null, tab.owed)
      for (const one of again.owed.values()) one.upToDate = true
      if (!ran) for (const [text, one] of again.owed) if (!one.onDevice) again.owed.delete(text)
      tabs[tabs.indexOf(tab)] = again
    }
  }
  const stored: string[] = []
  const back: string[] = []
  if (ending) {
    const gone = roll.pick(tabs)
    log(`${gone.name} ends with a ${ending}`)
    gone.client.stop()
    gone.saver.stop()
    if (ending === 'logout') wipeText(gone.storage as unknown as Storage, 'acct_1')
    const left = [...gone.storage.map.values()].join()
    const { setItem } = gone.storage
    gone.storage.setItem = (key, value) => {
      if (key.includes('acct_1')) stored.push(`${key} ${String(value)}`)
      return setItem(key, value)
    }
    while (waiting.length) {
      if (roll.chance(0.3)) void gone.saver.hide(roll.chance(0.5))
      await gone.timers.pass(roll.below(2000))
      waiting.splice(roll.below(waiting.length), 1)[0]!.resolve()
      await ticks(3)
    }
    void gone.saver.hide()
    await gone.timers.pass(AFTER_ALL_DELAYS_MS)
    if (ending === 'logout') stored.push(...[...gone.storage.map.keys()].filter(key => key.includes('acct_1')))
    calm = true
    const again = await open(gone.name, gone.storage)
    await again.timers.run()
    await settled(again.client)
    const kept = [...shown(again), ...realConflicts(route).flatMap(v => v.content as string[])]
    back.push(...[...gone.owed.keys()].filter(text => left.includes(`"${text}"`) && kept.includes(text)))
    tabs[tabs.indexOf(gone)] = again
  }
  calm = true
  for (let i = 0; i < 6; i++) {
    for (const gate of waiting.splice(0)) gate.resolve()
    for (const tab of tabs) {
      server.sources.add(tab.source)
      tab.source.follow()
      await tab.timers.run()
      await ticks(2)
    }
  }
  const bodies = landed()
  const lost = tabs.flatMap(tab => [...tab.owed].filter(([text, { versions, changes, upToDate }]) => {
    if ([bodies.at(-1), ...tabs.map(shown), ...route.versions.filter((v, i) => i >= versions || v.reason === 'conflict').map(v => v.content as string[])].some(body => body!.includes(text))) return false
    if (tabs.some(one => [...one.storage.map.values()].some(value => value.includes(`"${text}"`)))) return false
    return !upToDate || !bodies.some((body, i) => i >= changes && !body.includes(text) && bodies[i - 1]!.includes(text))
  }).map(([text, { how }]) => `${text} ${how} in ${tab.name}`))
  for (const tab of tabs) { tab.saver.stop(); tab.client.stop() }
  return { lost, kept: realConflicts(route).length, stored, back }
}

const AFTER_ALL_DELAYS_MS = 60_000
const UNDO_FROM = Number(process.env['UNDO_FROM'] ?? 1)
const UNDO_ROUNDS = Number(process.env['UNDO_ROUNDS'] ?? 40)
const UNDO_SIDE_BY_SIDE = Number(process.env['UNDO_SIDE_BY_SIDE'] ?? 40)

for (const trouble of [false, true]) test(`${UNDO_ROUNDS} random rounds of typing, undo, saving and reloading in two tabs${trouble ? ' with slow answers and failed requests' : ''} lose no paragraph a person typed or brought back`, async () => {
  const lost: string[] = []
  const rounds = Array.from({ length: UNDO_ROUNDS }, (_, i) => UNDO_FROM + i)
  const next = async (): Promise<void> => {
    const seed = rounds.shift()
    if (seed === undefined) return
    const round = await playUndo(seed, trouble)
    if (process.env['UNDO_REPORT']) console.log(`round ${seed} kept ${round.kept} lost ${round.lost.join(', ')}`)
    lost.push(...round.lost.map(line => `seed ${seed}: ${line}`))
    return next()
  }
  await Promise.all(Array.from({ length: UNDO_SIDE_BY_SIDE }, next))
  assert.deepEqual(lost, [])
})

const LOGOUT_ROUNDS = Number(process.env['LOGOUT_ROUNDS'] ?? 200)

for (const ending of ['logout', 'close'] as const) test(ending === 'logout'
  ? `${LOGOUT_ROUNDS} random rounds that end with a logout while saves are still out store nothing for that account afterwards`
  : `the same ${LOGOUT_ROUNDS} random rounds that end with a closed tab instead bring text back from the device`, async () => {
  const rounds = Array.from({ length: LOGOUT_ROUNDS }, (_, i) => UNDO_FROM + i)
  const stored: string[] = []
  let back = 0
  const next = async (): Promise<void> => {
    const seed = rounds.shift()
    if (seed === undefined) return
    const round = await playUndo(seed, true, ending)
    if (process.env['UNDO_REPORT']) console.log(`round ${seed} ${ending} back ${round.back.length} stored ${round.stored.join(' ; ')}`)
    stored.push(...round.stored.map(line => `seed ${seed}: ${line}`))
    if (round.back.length) back++
    return next()
  }
  await Promise.all(Array.from({ length: UNDO_SIDE_BY_SIDE }, next))
  if (ending === 'logout') assert.deepEqual(stored, [])
  else assert.ok(back > 0)
})

async function behindOneRequest(refuses: (mutations: SentMutation[], bytes: number) => number | null, issues = 100) {
  const server = fakeServer()
  for (let i = 0; i < issues; i++) server.mutate([{ mutationId: `seed-${i}`, op: 'put', collection: 'issues', id: `ENG-${i}`, data: { id: `ENG-${i}`, title: 'Old' } }])
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  let first = true
  const sizes: number[] = []
  const counts: number[] = []
  const { client, store } = open({ ...server, fetch: async (url: string, init: Init = {}) => {
    if (!url.endsWith('/sync/mutations')) return server.fetch(url, init)
    if (first) {
      first = false
      await held
      return server.fetch(url, init)
    }
    const { mutations } = JSON.parse(init.body as string) as MutationsBody
    const bytes = new TextEncoder().encode(init.body as string).length
    sizes.push(bytes)
    counts.push(mutations.length)
    const status = refuses(mutations, bytes)
    return status ? { status, ok: false, json: async () => ({ error: { code: 'x' } }) } : server.fetch(url, init)
  } } as FakeServer, fakeStore({ ...base(), teams: [] } as never))
  await client.start()
  await tick()
  const told: string[] = []
  client.onRefused(m => told.push(m.id))
  const change = (id: string, data: Data) => store.update(s => ({ issues: s.issues.map(issue => (issue.id === id ? { ...issue, ...data } : issue)) }))
  if (first) { change('ENG-0', { status: 'todo' }); await tick() }
  const saved = (field: string) => Array.from({ length: issues }, (_, i) => (server.records.get(`issues/ENG-${i}`) as unknown as { data: Data }).data[field] as string | undefined)
  return { server, client, change, sizes, counts, told, saved, release: async () => { release(); await settled(client) } }
}

test('100 changes that together are larger than one request are all saved', async () => {
  const LIMIT = 8_000_000
  const page = await behindOneRequest((_, bytes) => (bytes > LIMIT ? 413 : null))
  const texts = Array.from({ length: 100 }, (_, i) => `${i} ` + 'ă'.repeat(50_000))
  for (const [i, description] of texts.entries()) page.change(`ENG-${i}`, { description })
  await page.release()
  assert.deepEqual([page.saved('description').every((text, i) => text === texts[i]), page.client.pendingCount(), page.told], [true, 0, []])
  assert.ok(page.sizes.every(bytes => bytes <= LIMIT), 'the page itself keeps each request small enough')
  assert.ok(page.sizes.length <= 5, 'and still sends many changes at once')
  page.client.stop()
})

test('a request refused for its size goes again in smaller ones, in order, and only a change that is too large alone is refused', async () => {
  const page = await behindOneRequest((_, bytes) => (bytes > 20_000 ? 413 : null), 40)
  const order: string[] = []
  for (let i = 0; i < 40; i++) page.change(`ENG-${i}`, { title: `${i} ` + 'x'.repeat(i === 17 ? 30_000 : 3_000) })
  for (let i = 0; i < 40; i++) page.change(`ENG-${i}`, { title: `Newest ${i}` })
  page.change('ENG-17', { status: 'done' })
  await page.release()
  for (const { id, data } of page.server.log) if ((data as Data)?.['title'] !== 'Old' && id === 'ENG-3') order.push(String((data as Data)['title']).slice(0, 8))
  assert.deepEqual(page.saved('title'), Array.from({ length: 40 }, (_, i) => `Newest ${i}`))
  assert.deepEqual([page.saved('status')[17], page.told, page.client.pendingCount(), order.at(-1)], ['done', ['ENG-17'], 0, 'Newest 3'])
  assert.ok(page.sizes.length < 60, `it ends after ${page.sizes.length} requests`)
  page.client.stop()
})

test('one change the server cannot read takes no other change of its request with it', async () => {
  const page = await behindOneRequest(mutations => (mutations.some(m => m.id === 'ENG-61' && m.data?.['title'] === 'Bad') ? 400 : null))
  for (let i = 0; i < 100; i++) page.change(`ENG-${i}`, { title: i === 61 ? 'Bad' : `New ${i}` })
  await page.release()
  assert.deepEqual(page.saved('title'), Array.from({ length: 100 }, (_, i) => (i === 61 ? 'Old' : `New ${i}`)))
  assert.deepEqual([page.told, page.client.pendingCount()], [['ENG-61'], 0])
  assert.ok(page.counts.length < 25, `it ends after ${page.counts.length} requests`)
  page.client.stop()
})

test('a refusal that is not about one change ends the request as it is, without a request for each', async () => {
  const page = await behindOneRequest(() => 404, 10)
  for (let i = 0; i < 10; i++) page.change(`ENG-${i}`, { title: `New ${i}` })
  await page.release()
  assert.deepEqual([page.counts.length, page.client.pendingCount()], [1, 0])
  page.client.stop()
})

type Copy = { seq: number; marks?: number; since?: { seq: number; marks: number }; records: ServerRow[]; numbers?: Record<string, number> }
const wholeOf = async (server: FakeServer) => structuredClone(await (await server.fetch('/api/sync/snapshot')).json()) as Copy
const liveIn = (copy: Copy) => copy.records.filter(r => !r.deleted).map(r => [r.collection, r.id, r.rev, r.data]).sort((a, b) => `${a[0]}/${a[1]}`.localeCompare(`${b[0]}/${b[1]}`))
const shownBy = ({ store }: { store: Store }) => Object.fromEntries(['issues', 'documents', 'projects', 'teams', 'issueNumbers'].map(key => [key, (store.getState() as Data)[key]]))
const otherDoc = (id: string) => ({ mutationId: `doc-${id}`, op: 'put' as const, collection: 'documents', id, data: { id, title: id, body: [{ id: 'b1', type: 'p', text: 'as saved' }] } })

async function holding(server: FakeServer, held?: Copy) {
  let copy = held ?? await wholeOf(server)
  const asked: string[] = []
  const answers: (Copy | null)[] = []
  const fetch = async (url: string, init: Init = {}) => {
    const res = await server.fetch(url, init)
    if (!url.includes('/sync/snapshot')) return res
    const body = res.status === 200 ? (structuredClone(await res.json()) as Copy) : null
    asked.push(url)
    answers.push(body)
    return { ...res, json: async () => body }
  }
  const cache = { read: async () => structuredClone(copy) as never, write: async (snap: unknown) => void (copy = structuredClone(snap) as Copy) }
  return { cache, fetch, asked, answers, copy: () => copy }
}

test('a page that holds a copy asks only for the records changed since, and ends with the lists, the numbers and the copy of a page that loads everything', async () => {
  const server = fakeServer({ since: true })
  withIssues(server, 'ADV-1', 'ADV-2', 'ADV-3')
  server.mutate([otherDoc('d1'), otherDoc('d2'), otherDoc('d3'), { mutationId: 'p1', op: 'put', collection: 'projects', id: 'p1', data: { id: 'p1', name: 'Stays' } }])
  const held = await holding(server)
  const { seq } = held.copy()
  server.mutate([
    { mutationId: 'a', op: 'patch', collection: 'issues', id: 'ADV-1', data: { title: 'Renamed' } },
    { mutationId: 'b', op: 'patch', collection: 'issues', id: 'ADV-1', data: { title: 'Renamed twice' } },
    { mutationId: 'c', op: 'delete', collection: 'issues', id: 'ADV-2' },
    { mutationId: 'd', op: 'put', collection: 'issues', id: 'ADV-9', data: { id: 'ADV-9', title: 'Made and gone', team: 'mkt' } },
    { mutationId: 'e', op: 'delete', collection: 'issues', id: 'ADV-9' },
    { mutationId: 'f', op: 'put', collection: 'issues', id: 'ADV-4', data: { id: 'ADV-4', title: 'New', team: 'mkt' } },
    { mutationId: 'g', op: 'patch', collection: 'documents', id: 'd1', baseRev: 1, data: { body: [{ id: 'b1', type: 'p', text: 'written elsewhere' }] } },
    { mutationId: 'h', op: 'delete', collection: 'documents', id: 'd3' },
  ])
  server.markInPlace('documents', 'd2', { outside: true })
  const tab = await issueTab(server, { cache: held.cache, fetch: held.fetch })
  const whole = await issueTab(server)
  assert.deepEqual(held.asked, [`/api/sync/snapshot?after=${seq}&marks=0`])
  assert.deepEqual(held.answers[0]!.records.map(r => `${r.collection}/${r.id}`).sort(), ['documents/d1', 'documents/d2', 'documents/d3', 'issues/ADV-1', 'issues/ADV-2', 'issues/ADV-4', 'issues/ADV-9'])
  assert.deepEqual(shownBy(tab), shownBy(whole))
  assert.deepEqual([tab.store.getState().issues.map(i => [i.id, i.title]), tab.store.getState().documents.map(d => [d.id, (d as Data)['outside'] ?? false]), nextNumber(tab.store), tab.client.status], [[['ADV-1', 'Renamed twice'], ['ADV-3', 'ADV-3'], ['ADV-4', 'New']], [['d1', false], ['d2', true]], 'ADV-10', 'live'])
  await new Promise(resolve => setTimeout(resolve, 1600))
  const now = await wholeOf(server)
  assert.deepEqual([held.copy().seq, held.copy().marks, held.copy().numbers, liveIn(held.copy())], [now.seq, 1, now.numbers, liveIn(now)])
  tab.client.stop()

  const again = await issueTab(server, { cache: held.cache, fetch: held.fetch })
  assert.deepEqual([held.asked.at(-1), held.answers.at(-1), shownBy(again)], [`/api/sync/snapshot?after=${now.seq}&marks=1`, null, shownBy(whole)])
  again.client.stop()
  whole.client.stop()
})

test('what a person changes while the page catches up is saved and shown the same, whether the page asked for the changes or for everything', async () => {
  const ends: Record<string, unknown> = {}
  for (const since of [true, false]) for (const answered of ['before the edit', 'after the edit'] as const) {
    const server = fakeServer({ since })
    withIssues(server, 'ADV-1', 'ADV-2')
    server.mutate([otherDoc('d1')])
    const held = await holding(server)
    server.mutate([
      { mutationId: 'a', op: 'patch', collection: 'issues', id: 'ADV-1', data: { priority: 'high' } },
      { mutationId: 'b', op: 'patch', collection: 'issues', id: 'ADV-2', data: { title: 'Theirs' } },
      { mutationId: 'c', op: 'patch', collection: 'documents', id: 'd1', data: { title: 'Their title' } },
    ])
    const gate = deferred()
    const fetch = async (url: string, init: Init = {}) => {
      if (!url.includes('/sync/snapshot')) return held.fetch(url, init)
      const early = answered === 'before the edit' ? await held.fetch(url, init) : null
      await gate.promise
      return early ?? held.fetch(url, init)
    }
    const { client, store } = open(server, undefined, { cache: held.cache, fetch, defaults: () => ({}) })
    await client.start()
    store.update(s => ({
      issues: [...s.issues.map(i => (i.id === 'ADV-1' ? { ...i, title: 'Mine' } : i)), { id: 'ADV-3', title: 'Made here', team: 'mkt' }],
      documents: s.documents.map(d => ({ ...d, body: [{ id: 'b1', type: 'p', text: 'typed here' }] })),
    }))
    await settled(client)
    gate.resolve()
    await settled(client)
    assert.equal(held.asked[0], since ? `/api/sync/snapshot?after=${held.answers[0]?.since?.seq}&marks=0` : '/api/sync/snapshot')
    assert.deepEqual([store.getState().issues.map(i => [i.id, i.title, (i as Data)['priority'] ?? null]), store.getState().documents.map(d => [d.title, d.body])], [[['ADV-1', 'Mine', 'high'], ['ADV-2', 'Theirs', null], ['ADV-3', 'Made here', null]], [['Their title', [{ id: 'b1', type: 'p', text: 'typed here' }]]]])
    assert.deepEqual([server.records.get('issues/ADV-1').data, server.records.get('issues/ADV-3').data], [{ id: 'ADV-1', title: 'Mine', team: 'mkt', priority: 'high' }, { id: 'ADV-3', title: 'Made here', team: 'mkt' }])
    ends[`${since} ${answered}`] = { shown: shownBy({ store }), records: [...(server.records as unknown as Map<string, StoredRow>)], pending: client.pendingCount(), status: client.status }
    client.stop()
  }
  for (const answered of ['before the edit', 'after the edit']) assert.deepEqual(ends[`true ${answered}`], ends[`false ${answered}`], answered)
})

test('a copy that another tab moved on, a copy ahead of the server and an answer about another copy all end with what the server has', async () => {
  const server = fakeServer({ since: true })
  withIssues(server, 'ADV-1', 'ADV-2')
  const older = await wholeOf(server)
  server.mutate([{ mutationId: 'a', op: 'patch', collection: 'issues', id: 'ADV-1', data: { title: 'Second' } }])
  const newer = await wholeOf(server)
  server.mutate([{ mutationId: 'b', op: 'delete', collection: 'issues', id: 'ADV-2' }, { mutationId: 'c', op: 'put', collection: 'issues', id: 'ADV-3', data: { id: 'ADV-3', title: 'Third', team: 'mkt' } }])
  const whole = await issueTab(server)
  const about = (copy: Copy) => `/api/sync/snapshot?after=${copy.seq}&marks=${copy.marks}`
  const ahead: Copy = { ...newer, seq: 99, records: [...newer.records, { collection: 'issues', id: 'ADV-77', data: { id: 'ADV-77', title: 'Never saved', team: 'mkt' } as Row, rev: 5, deleted: false }] }
  const cases: [string, Copy, Copy | null, string[]][] = [
    ['another tab moved the copy on after this page asked', newer, older, [about(older), about(newer)]],
    ['the page asked about no copy', newer, null, ['/api/sync/snapshot']],
    ['the copy is ahead of the server', ahead, ahead, [about(ahead)]],
  ]
  for (const [name, copy, hinted, asks] of cases) {
    const held = await holding(server, copy)
    const snapshot = held.fetch(hinted ? about(hinted) : '/api/sync/snapshot').then(res => ({ res, seq: hinted?.seq ?? 0, ...(hinted && { marks: hinted.marks! }) }))
    const tab = await issueTab(server, { cache: held.cache, fetch: held.fetch, snapshot })
    assert.deepEqual([held.asked, shownBy(tab), tab.client.status], [asks, shownBy(whole), 'live'], name)
    tab.client.stop()
  }

  const held = await holding(server, newer)
  let wrong = 0
  const fetch = async (url: string, init: Init = {}) => {
    const res = await held.fetch(url, init)
    return url.includes('marks=') && !wrong++ ? { ...res, json: async () => ({ ...(await res.json() as Copy), since: { seq: older.seq, marks: 0 } }) } : res
  }
  const tab = await issueTab(server, { cache: held.cache, fetch })
  assert.deepEqual([held.asked, shownBy(tab)], [[about(newer), '/api/sync/snapshot'], shownBy(whole)])
  tab.client.stop()
  whole.client.stop()
})

test('a server from before the change answers a page that names its copy with everything, and the page keeps working and stops naming marks', async () => {
  const [server, later] = [fakeServer(), fakeServer({ since: true })]
  for (const one of [server, later]) withIssues(one, 'ADV-1', 'ADV-2')
  const held = await holding(server, await wholeOf(later))
  server.mutate([{ mutationId: 'a', op: 'patch', collection: 'issues', id: 'ADV-1', data: { title: 'Renamed' } }])
  const tab = await issueTab(server, { cache: held.cache, fetch: held.fetch })
  assert.deepEqual([held.asked, held.answers[0]?.since, tab.store.getState().issues.map(i => i.title)], [[`/api/sync/snapshot?after=${held.answers[0]!.seq - 1}&marks=0`], undefined, ['Renamed', 'ADV-2']])
  await new Promise(resolve => setTimeout(resolve, 1600))
  assert.deepEqual([held.copy().seq, 'marks' in held.copy()], [held.answers[0]!.seq, false])
  tab.client.stop()
  server.mutate([{ mutationId: 'b', op: 'patch', collection: 'issues', id: 'ADV-2', data: { title: 'Renamed too' } }])
  const next = await issueTab(server, { cache: held.cache, fetch: held.fetch })
  assert.deepEqual([held.asked.at(-1), next.store.getState().issues.map(i => i.title)], ['/api/sync/snapshot', ['Renamed', 'Renamed too']])
  next.client.stop()
})

test('an answer about the changes that is cut off leaves the copy as it was, and the page still catches up', async () => {
  const server = fakeServer({ since: true })
  withIssues(server, 'ADV-1', 'ADV-2')
  const held = await holding(server)
  const before = structuredClone(held.copy())
  server.mutate([{ mutationId: 'a', op: 'patch', collection: 'issues', id: 'ADV-1', data: { title: 'Renamed' } }, { mutationId: 'b', op: 'delete', collection: 'issues', id: 'ADV-2' }])
  const logged: string[] = []
  const fetch = async (url: string, init: Init = {}) => {
    const res = await held.fetch(url, init)
    return url.includes('/sync/snapshot') ? { ...res, json: async () => { throw new TypeError('network error') } } : res
  }
  const { client, store } = open(server, undefined, { cache: held.cache, fetch, defaults: () => ({}), log: event => logged.push(event) })
  await client.start()
  assert.deepEqual(store.getState().issues.map(i => i.title), ['ADV-1', 'ADV-2'])
  await tick()
  assert.deepEqual([logged, held.copy()], [['remote.revalidate_failed'], before])
  await settled(client)
  const from = server.EventSource.opened.at(-1)?.after
  const whole = await issueTab(server)
  assert.deepEqual([shownBy({ store }), client.status, from], [shownBy(whole), 'live', before.seq])
  await new Promise(resolve => setTimeout(resolve, 1600))
  assert.deepEqual([held.copy().seq, held.copy().marks, liveIn(held.copy())], [server.log.at(-1)!.seq, 0, liveIn(await wholeOf(server))])
  client.stop()
  whole.client.stop()
})
