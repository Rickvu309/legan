import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from './client.ts'
import type { ClientOptions, Mutation, Outcome, PendingEntry, SnapshotStore } from './client.ts'
import { fingerprint } from './fingerprint.ts'
import { forgetDrafts, sweepDrafts } from './leave.ts'
import { OLD_MS, keepChanges } from './kept.ts'
import { beforeItsIssue } from './newIssues.ts'
import { accessOf, passedTo } from '../access/access.ts'
import { issueIdSource } from '../issueFields.ts'
import { ASKED, TOGETHER } from './keys.ts'
import type { Doc, Issue } from '../../../../shared/index.ts'
import type { AppState } from '../store.ts'
import type { Keeper, KeptLocks } from './kept.ts'
import type { Data } from './records.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]
type Row = Data & { id: string }
type State = { issueNumbers?: Record<string, number>; factoryPhases: Row[]; issues: Row[]; projects: Row[]; documents: Row[]; activity: Record<string, Data[]>; auditLog: Row[] } & Data
type Fate = 'answered' | 'cut' | 'late, 503' | 'landed' | 'landed, 503' | 'turned down'

const turn = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise(resolve => globalThis.setImmediate(resolve)) }
const copy = <T>(value: T): T => structuredClone(value)

function makeServer() {
  const rows = new Map<string, { data: Data; rev: number; deleted: boolean }>()
  const done = new Map<string, Outcome>()
  const log: { id: string; k: string; data: Data }[] = []
  let seq = 0
  const record = (m: { collection: string; id: string }) => {
    const row = rows.get(`${m.collection}/${m.id}`)
    return row ? { collection: m.collection, id: m.id, data: copy(row.data), rev: row.rev, deleted: row.deleted } : null
  }
  function one(m: Mutation): Outcome {
    const k = `${m.collection}/${m.id}`
    const row = rows.get(k)
    if (m.baseRev !== undefined && m.baseRev !== (row?.rev ?? 0)) return { status: 'conflict', record: record(m) }
    if (m.op === 'patch' && (!row || row.deleted)) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    const data: Data = m.op === 'patch' ? { ...row!.data, ...m.data } : m.op === 'put' ? { ...m.data } : {}
    if (row && !row.deleted && m.op !== 'delete') for (const [f, from] of Object.entries({ ...m.from, ...Object.fromEntries(Object.entries(m.fromLong ?? {}).map(([f, print]) => [f, { print }])) })) {
      const [now, next] = [row.data[f] ?? null, m.data[f] ?? null].map(x => JSON.stringify(m.fromLong?.[f] && typeof x === 'string' ? { print: fingerprint(x) } : x))
      if (next === JSON.stringify(from)) data[f] = row.data[f]
      else if (now !== JSON.stringify(from) && now !== next) return { status: 'conflict', record: record(m) }
    }
    rows.set(k, { data: copy(data), rev: (row?.rev ?? 0) + 1, deleted: m.op === 'delete' })
    log.push({ id: m.mutationId, k, data: copy(m.data ?? {}) })
    return { status: 'applied', seq: ++seq, record: record(m)! }
  }
  function mutate(list: Mutation[]) {
    return list.map(m => {
      const first = done.get(m.mutationId)
      if (first) return { mutationId: m.mutationId, status: 'duplicate' as const, first: first.status === 'conflict' ? { status: 'conflict' as const, record: record(m) } : first }
      const outcome = one(m)
      done.set(m.mutationId, outcome)
      return { mutationId: m.mutationId, ...outcome }
    })
  }
  const put = (collection: string, data: Row) => mutate([{ mutationId: `seed-${collection}-${data.id}`, op: 'put', collection, id: data.id, data }])
  const theirs = (collection: string, id: string, data: Data) => mutate([{ mutationId: `theirs-${++seq}`, op: 'patch', collection, id, data }])
  const get = (collection: string, id: string) => rows.get(`${collection}/${id}`)?.data
  const snapshot = () => ({ seq, records: [...rows].filter(([, row]) => !row.deleted).map(([k, row]) => ({ collection: k.split('/')[0]!, id: k.split('/').slice(1).join('/'), data: copy(row.data), rev: row.rev, deleted: row.deleted })) })
  return { rows, log, mutate, put, theirs, get, snapshot }
}

type Server = ReturnType<typeof makeServer>

function makeBrowser() {
  const map = new Map<string, string>()
  const full = { at: Infinity, total: Infinity }
  const writes = { count: 0 }
  const storage = {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { const others = [...map].reduce((sum, [name, text]) => sum + (name === k ? 0 : text.length), 0); if (v.length > full.at || others + v.length > full.total) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); writes.count++; const fresh = !map.has(k); map.set(k, v); if (fresh) for (const w of watchers) w.fn(k) },
    removeItem: (k: string) => { map.delete(k) },
  }
  const watchers = new Set<{ page: object; fn: (key: string) => void }>()
  const holders = new Map<string, { page: object; end: () => void }>()
  const waiting: { name: string; page: object; work: (lock: { name: string } | null) => unknown }[] = []
  function grant() {
    for (const want of waiting.slice()) {
      if (holders.has(want.name)) continue
      waiting.splice(waiting.indexOf(want), 1)
      const end = () => { holders.delete(want.name); queueMicrotask(grant) }
      holders.set(want.name, { page: want.page, end })
      void Promise.resolve(want.work({ name: want.name })).then(() => { if (holders.get(want.name)?.end === end) end() })
    }
  }
  const locksFor = (page: object): KeptLocks => ({ request: (name, { ifAvailable }, work) => {
    if (ifAvailable && holders.has(name)) return Promise.resolve(work(null))
    return new Promise(resolve => { waiting.push({ name, page, work: lock => { const got = work(lock); void Promise.resolve(got).then(resolve); return got } }); grant() })
  } })
  const watchFor = (page: object) => (fn: (key: string) => void) => { const w = { page, fn }; watchers.add(w); return () => watchers.delete(w) }
  const gone = (page: object) => {
    for (const w of watchers) if (w.page === page) watchers.delete(w)
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i]!.page === page) waiting.splice(i, 1)
    for (const held of Array.from(holders.values())) if (held.page === page) held.end()
  }
  let snap: unknown = null
  const cache: SnapshotStore = { read: async () => copy(snap), write: async next => { snap = copy(next) } }
  return { map, storage, full, writes, watchFor, locksFor, gone, cache, keep: () => [...map].filter(([k]) => k.startsWith('legan.drafts.changes.')) }
}

type Browser = ReturnType<typeof makeBrowser>

const keeps = (browser: Browser, word: string) => browser.keep().some(([, text]) => text.includes(JSON.stringify(word)))

const base = (): State => ({ factoryPhases: [], issues: [], projects: [], documents: [], activity: {}, auditLog: [] })
let tabs = 0
let clock = Date.now()
const ticking = () => ++clock

async function openPage(server: Server, browser: Browser, { account = 'acct_1', locks = true, now = ticking, snapshot = 'answers' as 'answers' | 'never', fates = [] as Fate[], wait = false, status = 200, restore = true, hold = false } = {}) {
  const page = { dead: false, full: 0 }
  const late: (() => void)[] = []
  let held = 0
  const posts: Mutation[][] = []
  const net = { fates, status, offline: false, hold }
  const timers = new Set<() => void>()
  const never = new Promise<never>(() => {})
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (page.dead) return never
    if (net.hold && !url.endsWith('/sync/snapshot')) return ++held > 5000 ? never : { status: 503, ok: false, json: async () => ({}) }
    if (url.endsWith('/sync/snapshot')) return snapshot === 'never' ? never : { status: 200, ok: true, json: async () => server.snapshot() }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Mutation[] }
    posts.push(mutations)
    const fate = net.offline ? 'cut' : net.fates.shift() ?? 'answered'
    if (fate === 'landed') { server.mutate(mutations); return never }
    if (fate === 'landed, 503') { server.mutate(mutations); echo(); return { status: 503, ok: false, json: async () => ({}) } }
    if (fate === 'cut') { late.push(() => { server.mutate(mutations) }); return never }
    if (fate === 'late, 503') { late.push(() => { server.mutate(mutations) }); return { status: 503, ok: false, json: async () => ({}) } }
    if (fate === 'turned down') return { status: 422, ok: false, json: async () => ({}) }
    if (net.status !== 200) return { status: net.status, ok: false, json: async () => ({}) }
    const results = server.mutate(mutations)
    return { status: 200, ok: true, json: async () => ({ results }) }
  }
  const heard: ((event: { data: string }) => void)[] = []
  const again: ((event: { data: string }) => void)[] = []
  class Stream {
    onerror = null
    addEventListener(type: string, fn: (event: { data: string }) => void) { if (type === 'change') heard.push(fn); if (type === 'resync') again.push(fn); if (type === 'ready') queueMicrotask(() => { if (!page.dead) fn({ data: '{}' }) }) }
    close() {}
  }
  let state: State = base()
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (patch: Data) => { state = { ...state, ...patch } as State; for (const fn of Array.from(listeners)) fn() },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const gate: (() => void)[] = []
  const real = browser.locksFor(page)
  const own = `tab${String(++tabs).padStart(3, '0')}`
  const slow: KeptLocks = { request: (name, options, work) => (name.endsWith(own) ? real.request(name, options, work) : options.ifAvailable ? Promise.resolve(work(null)) : new Promise(resolve => { gate.push(() => resolve(real.request(name, options, work))) })) }
  let keeper: Keeper | null = null
  let asks: Ask[] = []
  let edits: readonly unknown[] = []
  let keeping: Promise<unknown> | null = null
  const client = createClient({ store, fetch, EventSource: Stream, defaults: () => ({ ...base() }), cache: browser.cache, before: browser.keep().length ? () => keep() : null, now, every: () => () => {}, visible: () => () => {}, sleep: () => turn(2) })
  const keep = () => {
    if (!keeping) {
      keeper = client.keep(queue => keepChanges((edits = queue.edits, queue), { storage: browser.storage, account, locks: locks ? (wait ? slow : real) : null, tab: own, watch: browser.watchFor(page), tell: next => { asks = next }, onFull: () => { page.full++ }, later: fn => { timers.add(fn); return () => timers.delete(fn) } }))
      keeping = keeper.taken
    }
    return keeping
  }
  await client.start()
  if (restore) await keep()
  await turn()
  const change = (key: 'issues' | 'projects' | 'documents' | 'factoryPhases', id: string, data: Data) => store.update({ [key]: state[key].map(x => (x.id === id ? { ...x, ...data } : x)) })
  const add = (key: 'issues' | 'projects' | 'documents' | 'auditLog', row: Row) => store.update({ [key]: [row, ...state[key]] })
  const drop = (key: 'issues' | 'projects' | 'documents', id: string) => store.update({ [key]: state[key].filter(x => x.id !== id) })
  const say = (issue: string, text: string) => store.update({ activity: { ...state.activity, [issue]: [...(state.activity[issue] ?? []), { id: `act-${text}`, text }] } })
  const echo = () => { for (const { id: mutationId, k } of server.log) if (posts.flat().some(m => m.mutationId === mutationId)) { const at = k.indexOf('/'); hear(k.slice(0, at), k.slice(at + 1), mutationId) } }
  const hear = (collection: string, id: string, mutationId = `heard-${++clock}`) => {
    const row = server.rows.get(`${collection}/${id}`)!
    for (const fn of heard) fn({ data: JSON.stringify({ seq: 1e6, mutationId, collection, id, ...row }) })
  }
  const reread = () => { for (const fn of again) fn({ data: '{}' }) }
  const tick = () => { for (const fn of Array.from(timers)) { timers.delete(fn); fn() } }
  const crash = () => { page.dead = true; browser.gone(page) }
  const close = () => { keeper?.save(); crash() }
  const find = (key: 'issues' | 'projects' | 'documents', id: string) => state[key].find(x => x.id === id)
  return { client, keep, elsewhere: (except?: string[]) => keeper!.elsewhere(except), saidFull: () => page.full, hear, collected: () => JSON.stringify(edits), questions: () => asks, answer: (id: string, use: boolean, record?: Parameters<Keeper['answer']>[2]) => keeper!.answer(id, use, record), store, net, late, posts, change, add, drop, say, tick, reread, crash, close, find, open: () => { for (const go of gate.splice(0)) go() }, state: () => state }
}

type Page = Awaited<ReturnType<typeof openPage>>

function seeded() {
  const server = makeServer()
  server.put('issues', { id: 'ISS-1', title: 'Old title', status: 'backlog', team: 't' })
  server.put('projects', { id: 'p-1', name: 'Old name', status: 'planned' })
  server.put('documents', { id: 'd-1', title: 'Old doc', body: ['text'] })
  return server
}

const saidOn = (server: Server, id: string) => ((server.get('activity', id)?.['value'] ?? []) as Data[]).map(x => x['text'])

const due = (dueDate: string, text: string, dueSort: number) => ({ due: text, dueFull: text, dueSort, dueDate })
const DAY = due('2027-01-22', 'Jan 22', 22)

const KINDS: Record<string, { make: (page: Page) => void; read: (server: Server) => unknown; want: unknown; k: string }> = {
  'a work item title': { make: p => p.change('issues', 'ISS-1', { title: 'New' }), read: s => s.get('issues', 'ISS-1')?.['title'], want: 'New', k: 'issues/ISS-1' },
  'a work item status': { make: p => p.change('issues', 'ISS-1', { status: 'done' }), read: s => s.get('issues', 'ISS-1')?.['status'], want: 'done', k: 'issues/ISS-1' },
  'a work item due date': { make: p => p.change('issues', 'ISS-1', DAY), read: s => s.get('issues', 'ISS-1')?.['dueDate'], want: '2027-01-22', k: 'issues/ISS-1' },
  'a work item project': { make: p => p.change('issues', 'ISS-1', { project: 'p-1' }), read: s => s.get('issues', 'ISS-1')?.['project'], want: 'p-1', k: 'issues/ISS-1' },
  'a project name': { make: p => p.change('projects', 'p-1', { name: 'New' }), read: s => s.get('projects', 'p-1')?.['name'], want: 'New', k: 'projects/p-1' },
  'a project status': { make: p => p.change('projects', 'p-1', { status: 'done' }), read: s => s.get('projects', 'p-1')?.['status'], want: 'done', k: 'projects/p-1' },
  'a document title': { make: p => p.change('documents', 'd-1', { title: 'New', updated: 'today' }), read: s => s.get('documents', 'd-1')?.['title'], want: 'New', k: 'documents/d-1' },
  'a new work item': { make: p => p.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' }), read: s => s.get('issues', 'ISS-2')?.['title'], want: 'Made', k: 'issues/ISS-2' },
  'a new project': { make: p => p.add('projects', { id: 'p-2', name: 'Made' }), read: s => s.get('projects', 'p-2')?.['name'], want: 'Made', k: 'projects/p-2' },
  'a new document': { make: p => p.add('documents', { id: 'd-2', title: 'Made', body: ['b'] }), read: s => s.get('documents', 'd-2')?.['title'], want: 'Made', k: 'documents/d-2' },
}

for (const [kind, { make, read, want, k }] of Object.entries(KINDS)) {
  for (const fate of ['never arrived', 'landed without an answer', 'arrives after the reload', 'arrives long after'] as const) {
    test(`${kind} still waiting when the page reloads is saved once: its first request ${fate}`, async () => {
      for (const count of [1, 2]) for (const locks of [true, false]) {
        const server = seeded()
        const browser = makeBrowser()
        const first = await openPage(server, browser, { locks })
        const before = server.log.filter(e => e.k === k).length
        first.net.fates.push(fate === 'landed without an answer' ? 'landed' : 'cut')
        make(first)
        await turn()
        first.close()
        const next = await Promise.all(Array.from({ length: count }, () => openPage(server, browser, { locks, fates: fate === 'arrives after the reload' ? ['cut'] : [] })))
        if (fate === 'arrives after the reload') {
          first.late[0]?.()
          for (const page of next) { page.late[0]?.(); page.close() }
          next.push(await openPage(server, browser, { locks }))
        }
        await turn(30)
        if (fate === 'arrives long after') first.late[0]?.()
        const label = `${count} tab(s), locks ${locks}`
        assert.deepEqual([label, read(server), server.log.filter(e => e.k === k).length - before], [label, want, 1])
        const last = next.at(-1)!
        for (const page of next) page.tick()
        assert.deepEqual([label, last.client.pendingCount(), last.questions(), keeps(browser, String(want))], [label, 0, [], false])
      }
    })
  }
}

test('a kept change shows on the reopened page before the server has answered anything', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const warm = await openPage(server, browser)
  await browser.cache.write(server.snapshot() as never)
  warm.net.fates.push('cut')
  warm.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  warm.close()
  const next = await openPage(server, browser, { snapshot: 'never', fates: ['cut'] })
  assert.equal(next.find('issues', 'ISS-1')?.['title'], 'Mine')
})

test('a kept change goes out while the page still waits for its first copy check', async () => {
  const server = seeded()
  const browser = makeBrowser()
  await browser.cache.write(server.snapshot() as never)
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  first.close()
  server.theirs('issues', 'ISS-1', { priority: 'high' })
  const next = await openPage(server, browser, { snapshot: 'never' })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-1')?.['priority'], next.questions()], ['Mine', 'high', []])
})

test('several kept changes of one record go out in the order they were made', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut', 'cut'] })
  for (const title of ['One', 'Two', 'Three']) { first.change('issues', 'ISS-1', { title }); await turn() }
  first.close()
  await openPage(server, browser)
  await turn(30)
  assert.deepEqual(server.log.filter(e => e.k === 'issues/ISS-1').slice(1).map(e => e.data['title']), ['One', 'Two', 'Three'])
})

test('changes to a kept new work item, its activity and its sub-item wait for it', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' })
  first.say('ISS-2', 'created')
  first.change('issues', 'ISS-2', { status: 'done' })
  first.add('issues', { id: 'ISS-3', title: 'Child', parent: 'ISS-2', status: 'backlog' })
  await turn()
  first.close()
  const next = await openPage(server, browser)
  await turn(30)
  const batches = next.posts.map(list => list.map(m => `${m.collection}/${m.id}:${m.op}`))
  assert.deepEqual(batches.find(list => list.some(x => x.startsWith('issues/')))?.filter(x => !x.startsWith('store')), ['issues/ISS-2:put'])
  assert.deepEqual([server.get('issues', 'ISS-2')?.['status'], server.get('issues', 'ISS-3')?.['parent'], saidOn(server, 'ISS-2')], ['done', 'ISS-2', ['created']])
})

const NAMES = [['factoryPhases', 'name'], ['projects', 'name'], ['documents', 'title']] as const
for (const [key, field] of NAMES) for (const when of ['both online', 'back online', 'Undo after another rename', 'after seeing the new name'] as const) {
  test(`${key}: two people rename the same item, ${when}`, async () => {
    const server = makeServer()
    const id = 'item-1'
    server.put(key, { id, [field]: 'Original' })
    const first = await openPage(server, makeBrowser())
    const browser = makeBrowser()
    const second = await openPage(server, browser, { account: 'acct_2' })
    const undo = when === 'Undo after another rename'
    const offline = when === 'back online'
    const seen = when === 'after seeing the new name'
    const mine = undo ? 'Original' : 'Mine'
    if (undo) {
      second.change(key, id, { [field]: 'Earlier' })
      await turn()
      first.hear(key, id)
      await turn()
    }
    if (offline) {
      second.net.offline = true
      second.change(key, id, { [field]: mine })
      await turn()
      second.close()
    }
    first.change(key, id, { [field]: 'Current' })
    if (seen) {
      await turn()
      second.hear(key, id)
      await turn()
    }
    if (!offline) second.change(key, id, { [field]: mine })
    await turn()
    assert.deepEqual(first.questions(), [])
    const page = offline ? await openPage(server, browser, { account: 'acct_2' }) : second
    await turn()
    assert.equal(server.get(key, id)?.[field], seen ? mine : 'Current')
    assert.deepEqual(page.questions().map(q => [q.kind, q.mine[field], q.theirs?.[field]]), seen ? [] : [['changed', mine, 'Current']])
    if (!seen) {
      page.answer(page.questions()[0]!.id, offline)
      await turn()
      assert.equal(server.get(key, id)?.[field], offline ? mine : 'Current')
      assert.deepEqual(page.questions(), [])
    }
    first.close()
    page.close()
  })
}

for (const [key, field] of [['factoryPhases', 'name'], ['projects', 'name'], ['projects', 'summary']] as const) {
  test(`${key} ${field}: the review of a change received during typing survives a reload`, async () => {
    const server = makeServer()
    server.put(key, { id: 'item', [field]: 'Original' })
    const browser = makeBrowser()
    const page = await openPage(server, browser)
    server.theirs(key, 'item', { [field]: 'Current' })
    page.hear(key, 'item')
    await turn()
    assert.equal(page.client.reviewField(key, 'item', field, 'Original', 'Mine'), true)
    assert.deepEqual(page.questions().map(q => [q.kind, q.mine[field], q.theirs?.[field]]), [['changed', 'Mine', 'Current']])
    page.close()
    const again = await openPage(server, browser)
    assert.equal(server.get(key, 'item')?.[field], 'Current')
    assert.equal(again.questions().length, 1)
    again.answer(again.questions()[0]!.id, true)
    await turn()
    assert.equal(server.get(key, 'item')?.[field], 'Mine')
    again.close()
  })

  test(`${key} ${field}: the review stays when the same person saves newer text, also after a reload`, async () => {
    const server = makeServer()
    server.put(key, { id: 'item', [field]: 'Current' })
    const browser = makeBrowser()
    const page = await openPage(server, browser)
    page.client.reviewField(key, 'item', field, 'Original', 'Mine')
    page.change(key, 'item', { [field]: 'New' })
    await turn()
    assert.equal(server.get(key, 'item')?.[field], 'New')
    page.close()
    const again = await openPage(server, browser)
    await turn()
    assert.deepEqual(again.questions().map(q => [q.mine[field], q.theirs?.[field]]), [['Mine', 'New']])
    again.close()
  })

  test(`${key} ${field}: no review is promised once the page has stopped keeping changes`, async () => {
    const server = makeServer()
    server.put(key, { id: 'item', [field]: 'Current' })
    const browser = makeBrowser()
    const page = await openPage(server, browser)
    page.client.stop()
    assert.equal(page.client.reviewField(key, 'item', field, 'Original', 'Mine'), false)
    assert.deepEqual(page.questions(), [])
    page.close()
  })

  test(`${key} ${field}: a change saved offline meets a newer value on reconnect`, async () => {
    const server = makeServer()
    server.put(key, { id: 'item', [field]: 'Original' })
    const browser = makeBrowser()
    const page = await openPage(server, browser, { fates: ['cut'] })
    page.change(key, 'item', { [field]: 'Mine' })
    await turn()
    page.close()
    server.theirs(key, 'item', { [field]: 'Current' })
    const again = await openPage(server, browser)
    await turn()
    page.late[0]!()
    assert.equal(server.get(key, 'item')?.[field], 'Current')
    assert.deepEqual(again.questions().map(q => [q.mine[field], q.theirs?.[field]]), [['Mine', 'Current']])
    again.answer(again.questions()[0]!.id, false)
    await turn()
    assert.equal(server.get(key, 'item')?.[field], 'Current')
    again.close()
  })
}

test('newer data in the same field stays, the person is asked, and only “use mine” puts theirs in its place', async () => {
  for (const use of [false, true]) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: ['cut'] })
    first.change('issues', 'ISS-1', { title: 'Mine' })
    await turn()
    first.close()
    server.theirs('issues', 'ISS-1', { title: 'Theirs' })
    const next = await openPage(server, browser)
    await turn(30)
    first.late[0]!()
    const asked = next.questions()
    assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], next.find('issues', 'ISS-1')?.['title'], asked.map(q => [q.kind, q.mine, q.theirs?.['title']])], ['Theirs', 'Theirs', [['changed', { title: 'Mine' }, 'Theirs']]])
    next.close()
    const again = await openPage(server, browser)
    await turn(30)
    assert.equal(again.questions().length, 1)
    again.answer(again.questions()[0]!.id, use)
    await turn(30)
    again.close()
    const last = await openPage(server, browser)
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], last.questions(), browser.keep()], [use ? 'Mine' : 'Theirs', [], []])
  }
})

test('what the activity says about a change waits for it, and is only added when the change is', async () => {
  for (const [newer, use] of [[false, false], [true, false], [true, true]] as const) {
    const server = seeded()
    server.put('activity', { id: 'ISS-1', value: [{ id: 'a', text: 'made' }] })
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: ['cut'] })
    first.change('issues', 'ISS-1', { status: 'done' })
    first.add('auditLog', { id: 'au-1', event: 'Changed status to Done', issue: 'ISS-1' })
    first.say('ISS-1', 'marked done')
    await turn()
    first.close()
    if (newer) server.theirs('issues', 'ISS-1', { status: 'canceled' })
    const next = await openPage(server, browser)
    await turn(30)
    if (newer) {
      assert.deepEqual([saidOn(server, 'ISS-1'), server.get('auditLog', 'au-1')], [['made'], undefined])
      next.answer(next.questions()[0]!.id, use)
      await turn(30)
    }
    const added = !newer || use
    assert.deepEqual([server.get('issues', 'ISS-1')?.['status'], saidOn(server, 'ISS-1'), !!server.get('auditLog', 'au-1')], [added ? 'done' : 'canceled', added ? ['made', 'marked done'] : ['made'], added])
  }
})

test('a kept change whose other field moved on is saved, and a change with two fields asks only about the one that differs', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine', status: 'done' })
  await turn()
  first.close()
  server.theirs('issues', 'ISS-1', { title: 'Theirs', priority: 'high' })
  const next = await openPage(server, browser)
  await turn(30)
  const row = server.get('issues', 'ISS-1')!
  assert.deepEqual([row['title'], row['status'], row['priority'], next.questions().map(q => q.mine)], ['Theirs', 'done', 'high', [{ title: 'Mine' }]])
})

test('an edit made after the reload wins over the kept one in the same field, and is no conflict', async () => {
  for (const when of ['before the kept change is taken', 'after it is taken', 'before, and the old request lands last'] as const) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: ['cut'] })
    first.change('issues', 'ISS-1', { title: 'Kept' })
    await turn()
    first.close()
    const next = await openPage(server, browser, { wait: true })
    if (when === 'after it is taken') { next.net.fates.push('cut'); next.open(); await turn() }
    next.change('issues', 'ISS-1', { title: 'Newest' })
    await turn(20)
    if (when === 'before, and the old request lands last') first.late[0]!()
    next.open()
    await turn(30)
    if (when === 'after it is taken') {
      next.close()
      const last = await openPage(server, browser)
      await turn(30)
      assert.deepEqual(last.questions(), [])
    }
    first.late[0]?.()
    assert.deepEqual([when, server.get('issues', 'ISS-1')?.['title'], next.questions()], [when, 'Newest', []])
  }
})

test('a new work item whose number was taken asks, and is made again under the next number with everything said on it', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  first.say('ISS-2', 'marked ISS-2 as Done')
  first.change('issues', 'ISS-2', { status: 'done' })
  await turn()
  first.close()
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-2')?.['title'], server.get('issues', 'ISS-2')?.['status'], next.questions().map(q => [q.kind, q.record])], ['Someone else’s', 'backlog', [['taken', 'ISS-2']]])
  next.answer(next.questions()[0]!.id, true, () => 'ISS-3')
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-3')?.['title'], server.get('issues', 'ISS-3')?.['status'], saidOn(server, 'ISS-3'), next.questions()], ['Mine', 'done', ['marked ISS-3 as Done'], []])
})

for (const taken of ['deleted', 'still there'] as const) test(`a new work item with a part, made again after a reload when the other one is ${taken}, keeps its part and its words`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.hold = true
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  first.say('ISS-2', 'said on mine')
  first.add('issues', { id: 'ISS-3', title: 'Part of mine', parent: 'ISS-2' })
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
  if (taken === 'deleted') server.mutate([{ mutationId: 'away', op: 'delete', collection: 'issues', id: 'ISS-2' }])
  else for (const id of ['ISS-3', 'ISS-4']) server.put('issues', { id, title: 'Another', status: 'backlog' })
  first.close()
  const next = await openPage(server, browser)
  await turn(30)
  const [question] = next.questions()
  assert.equal(question?.record, 'ISS-2')
  const from = taken === 'deleted' ? 4 : 5
  const [id, part] = [`ISS-${from}`, `ISS-${from + 1}`]
  let last = from - 1
  next.answer(question!.id, true, () => `ISS-${++last}`)
  await turn(30)
  assert.deepEqual([server.get('issues', id)?.['title'], saidOn(server, id), server.rows.get(`issues/${id}`)!.deleted], ['Mine', ['said on mine'], false])
  assert.deepEqual([server.get('issues', part), next.questions()], [{ id: part, title: 'Part of mine', parent: id }, []])
  assert.deepEqual([server.rows.get('issues/ISS-2')!.deleted, saidOn(server, 'ISS-2')], [taken === 'deleted', []])
})

test('activity written while the page was away is kept, and the kept lines are added to it', async () => {
  const server = seeded()
  server.put('activity', { id: 'ISS-1', value: [{ id: 'a', text: 'first' }] })
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.say('ISS-1', 'mine')
  await turn()
  first.close()
  server.theirs('activity', 'ISS-1', { value: [{ id: 'a', text: 'first' }, { id: 'b', text: 'theirs' }] })
  await openPage(server, browser)
  await turn(30)
  assert.deepEqual(saidOn(server, 'ISS-1'), ['first', 'theirs', 'mine'])
})

test('a change to a record deleted meanwhile is said, and a change over a week old is offered instead of sent', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  first.close()
  const old = new Map(browser.map)
  server.mutate([{ mutationId: 'del', op: 'delete', collection: 'issues', id: 'ISS-1' }])
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual(next.questions().map(q => q.kind), ['gone'])
  const later = seeded()
  const other = makeBrowser()
  for (const [k, v] of old) other.map.set(k, v)
  const week = await openPage(later, other, { now: () => ticking() + OLD_MS + 1000 })
  await turn(30)
  assert.deepEqual([week.questions().map(q => q.kind), later.get('issues', 'ISS-1')?.['title']], [['old'], 'Old title'])
})

test('kept changes belong to one account, and signing out wipes them', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  first.close()
  const other = await openPage(makeServer(), browser, { account: 'acct_2' })
  await turn()
  assert.deepEqual([other.client.pendingCount(), browser.keep().length], [0, 1])
  first.client.stop()
  other.client.stop()
  forgetDrafts(browser.storage, 'acct_1')
  assert.deepEqual(browser.keep(), [])
})

test('a tab still open keeps its own changes, and another tab takes them over when it closes', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const busy = await openPage(server, browser, { fates: ['cut'] })
  busy.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  busy.tick()
  const other = await openPage(server, browser)
  await turn(30)
  assert.equal(server.get('issues', 'ISS-1')?.['title'], 'Old title')
  busy.crash()
  await turn(30)
  other.tick()
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], other.find('issues', 'ISS-1')?.['title'], browser.keep()], ['Mine', 'Mine', []])
})

test('two fields that turn out newer one after the other end in one question with both', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine', status: 'done' })
  await turn()
  first.close()
  server.theirs('issues', 'ISS-1', { title: 'Theirs' })
  const next = await openPage(server, browser, { restore: false })
  const sent = next.posts.length
  await next.keep()
  for (let i = 0; i < 400 && next.posts.length < sent + 1; i++) await Promise.resolve()
  server.theirs('issues', 'ISS-1', { status: 'canceled' })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-1')?.['status'], next.questions().map(q => [q.kind, q.mine])], ['Theirs', 'canceled', [['changed', { title: 'Mine', status: 'done' }]]])
})

test('a second copy of a list adds nothing to what a question already holds', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'], locks: false })
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  first.change('issues', 'ISS-2', { status: 'done' })
  await turn()
  first.close()
  const copyOfList = browser.keep()[0]!
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'todo' })
  const next = await openPage(server, browser, { locks: false })
  await turn(30)
  next.close()
  browser.map.set(copyOfList[0], copyOfList[1])
  const last = await openPage(server, browser, { locks: false })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-2')?.['status'], last.questions().map(q => q.kind)], ['todo', ['taken']])
})

test('a frozen tab that wakes after another tab took its list sends nothing again, whatever was decided meanwhile', async () => {
  for (const then of ['sent', 'renamed again', 'kept somebody else’s'] as const) {
    const server = seeded()
    const browser = makeBrowser()
    const asleep = await openPage(server, browser, { locks: false })
    asleep.net.hold = true
    asleep.change('issues', 'ISS-1', { title: 'Mine' })
    await turn()
    asleep.tick()
    if (then === 'kept somebody else’s') server.theirs('issues', 'ISS-1', { title: 'Theirs' })
    const other = await openPage(server, browser, { locks: false })
    await turn(30)
    if (then === 'renamed again') other.change('issues', 'ISS-1', { title: 'Newest' })
    if (then === 'kept somebody else’s') other.answer(other.questions()[0]!.id, false)
    await turn(30)
    const before = server.log.length
    asleep.net.hold = false
    await turn(60)
    const want = then === 'sent' ? 'Mine' : then === 'renamed again' ? 'Newest' : 'Theirs'
    assert.deepEqual([then, server.get('issues', 'ISS-1')?.['title'], server.log.slice(before).filter(e => e.k === 'issues/ISS-1').length, asleep.client.pendingCount()], [then, want, 0, 0])
  }
})

test('a list another tab first writes after this tab has opened is taken over too, once that tab is gone', async () => {
  for (const locks of [true, false]) {
    const server = seeded()
    const browser = makeBrowser()
    const busy = await openPage(server, browser, { locks })
    const other = await openPage(server, browser, { locks })
    busy.net.fates.push('cut')
    busy.change('issues', 'ISS-1', { title: 'Mine' })
    await turn()
    busy.tick()
    await turn(30)
    assert.deepEqual([locks, server.get('issues', 'ISS-1')?.['title'], other.find('issues', 'ISS-1')?.['title']], [locks, 'Old title', 'Old title'])
    busy.crash()
    await turn(30)
    assert.equal(server.get('issues', 'ISS-1')?.['title'], locks ? 'Mine' : 'Old title')
    other.crash()
    await openPage(server, browser, { locks })
    await turn(30)
    assert.deepEqual([locks, server.get('issues', 'ISS-1')?.['title'], server.log.filter(e => e.k === 'issues/ISS-1').length], [locks, 'Mine', 2])
  }
})

test('a change answered at once is never written, waiting changes share one write, and a list this version cannot read is left out', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.change('issues', 'ISS-1', { title: 'Quick' })
  await turn()
  page.tick()
  assert.equal(browser.writes.count, 0)
  page.net.fates.push('cut')
  for (let i = 0; i < 20; i++) page.change('issues', 'ISS-1', { title: `Typed ${i}` })
  page.tick()
  assert.equal(browser.writes.count, 1)
  browser.map.set('legan.drafts.changes.acct_1.zz', JSON.stringify({ format: 2, changes: [{ id: 'x' }] }))
  const next = await openPage(server, browser)
  await turn()
  assert.equal(next.questions().length, 0)
})

test('an item whose resend landed but lost its answer is on screen once the retry is answered', async () => {
  for (const made of [true, false]) {
    const server = seeded()
    const browser = makeBrowser()
    const id = made ? 'ISS-2' : 'ISS-1'
    const first = await openPage(server, browser)
    first.net.fates.push('cut')
    if (made) first.add('issues', { id, title: 'Mine', status: 'backlog' })
    else first.change('issues', id, { title: 'Mine' })
    await turn()
    first.close()
    const next = await openPage(server, browser, { restore: false })
    next.net.fates.push('landed, 503')
    await next.keep()
    await turn(40)
    assert.deepEqual([made, server.get('issues', id)?.['title'], next.find('issues', id)?.['title'], next.questions(), server.log.filter(e => e.k === `issues/${id}`).length], [made, 'Mine', 'Mine', [], made ? 1 : 2])
  }
})

test('an edit made before the keeping code has loaded still asks when a newer value came in first', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { restore: false })
  first.net.fates.push('cut')
  first.change('issues', 'ISS-1', { title: 'Mine' })
  first.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' })
  await turn()
  server.theirs('issues', 'ISS-1', { title: 'Theirs' })
  first.hear('issues', 'ISS-1')
  await turn()
  await first.keep()
  first.close()
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-2')?.['title'], next.questions().map(q => [q.kind, q.mine['title'], q.theirs?.['title']])], ['Theirs', 'Made', [['changed', 'Mine', 'Theirs']]])
})

test('an item deleted elsewhere after its change had landed stays gone, also after another reload', async () => {
  for (const made of [false, true]) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser)
    first.net.fates.push('landed')
    const id = made ? 'ISS-2' : 'ISS-1'
    if (made) first.add('issues', { id, title: 'Made', status: 'backlog' })
    else first.change('issues', id, { title: 'Mine' })
    await turn()
    first.close()
    server.mutate([{ mutationId: 'del', op: 'delete', collection: 'issues', id }])
    const next = await openPage(server, browser)
    await turn(30)
    assert.deepEqual([made, next.find('issues', id), next.questions()], [made, undefined, []])
    next.close()
    const again = await openPage(server, browser)
    await turn(30)
    assert.deepEqual([made, again.find('issues', id), !!server.rows.get(`issues/${id}`)!.deleted], [made, undefined, true])
  }
})

test('an item made or changed and then deleted while both waited does not come back, and one made again after a delete does', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' })
  first.say('ISS-2', 'created')
  first.add('auditLog', { id: 'au-2', event: 'Made', issue: 'ISS-2' })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  first.drop('issues', 'ISS-2')
  first.drop('issues', 'ISS-1')
  first.add('issues', { id: 'ISS-3', title: 'First', status: 'backlog' })
  first.drop('issues', 'ISS-3')
  first.add('issues', { id: 'ISS-3', title: 'Again', status: 'backlog' })
  await turn()
  first.close()
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-2'), next.find('issues', 'ISS-2'), saidOn(server, 'ISS-2'), server.get('auditLog', 'au-2'), server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-3')?.['title']], [undefined, undefined, [], undefined, 'Old title', 'Again'])
})

test('after a reload, what is done to a waiting new item whose number was taken never reaches the item that has the number', async () => {
  for (const deleted of [false, true]) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: ['cut'] })
    first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
    await turn()
    first.close()
    await browser.cache.write(server.snapshot())
    const next = await openPage(server, browser, { restore: false, snapshot: 'never' })
    server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog', priority: 'low' })
    await next.keep()
    for (let i = 0; i < 20 && !next.find('issues', 'ISS-2'); i++) await Promise.resolve()
    next.change('issues', 'ISS-2', { priority: 'high' })
    if (deleted) next.drop('issues', 'ISS-2')
    await turn(30)
    assert.deepEqual([deleted, server.get('issues', 'ISS-2')?.['title'], server.get('issues', 'ISS-2')?.['priority'], server.rows.get('issues/ISS-2')!.deleted, next.questions().map(q => q.kind)], [deleted, 'Someone else’s', 'low', false, deleted ? [] : ['taken']])
    if (deleted) continue
    next.answer(next.questions()[0]!.id, true, () => 'ISS-4')
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-4')?.['title'], server.get('issues', 'ISS-4')?.['priority']], ['Mine', 'high'])
  }
})

test('typing for a long time after a reload with a kept change collects nothing more, and never a document’s text', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  first.close()
  const next = await openPage(server, browser, { restore: false })
  next.change('documents', 'd-1', { body: ['typed early'] })
  await next.keep()
  await turn()
  const before = next.collected()
  assert.equal(before.includes('typed early'), false)
  for (let i = 0; i < 200; i++) next.change('documents', 'd-1', { title: `Title ${i}`, body: [`text ${i}`] })
  await turn()
  assert.equal(next.collected(), before)
})

test('another tab’s list stays on the device until this tab has written it, also when both do not fit at once', async () => {
  for (const room of ['for one list', 'for one, and this tab has a change of its own'] as const) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: ['cut'] })
    first.change('issues', 'ISS-1', { title: 'Mine' })
    await turn()
    first.close()
    const size = browser.keep()[0]![1].length
    browser.full.total = size + 40
    const next = await openPage(server, browser, { fates: ['cut'], restore: false })
    if (room !== 'for one list') next.change('projects', 'p-1', { name: 'Also mine' })
    await next.keep()
    await turn()
    assert.deepEqual([room, browser.keep().length, browser.keep()[0]?.[1].includes('Mine')], [room, 1, true])
    next.crash()
    browser.full.total = Infinity
    await openPage(server, browser)
    await turn(30)
    assert.deepEqual([room, server.get('issues', 'ISS-1')?.['title'], server.log.filter(e => e.k === 'issues/ISS-1').length], [room, 'Mine', 2])
  }
})

test('when the device is full, side notes make room for the changes themselves', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  first.say('ISS-1', 'x'.repeat(400))
  browser.full.at = 400
  await turn()
  first.close()
  await openPage(server, browser)
  await turn(30)
  assert.equal(server.get('issues', 'ISS-1')?.['title'], 'Mine')
})

test('a refused title is told once: a kept one in the question, one typed on the open page to the title box', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('documents', 'd-1', { title: 'Kept' })
  await turn()
  first.close()
  const next = await openPage(server, browser, { status: 413, restore: false })
  const told: unknown[] = []
  next.client.onRefused(m => told.push(m.data?.['title']))
  await next.keep()
  await turn(30)
  assert.deepEqual([told, next.questions().map(q => [q.kind, q.mine])], [[], [['refused', { title: 'Kept' }]]])
  next.change('documents', 'd-1', { title: 'Typed' })
  await turn(30)
  assert.deepEqual([told, next.questions().length], [['Typed'], 1])
})

test('an undone delete that is sent again after a reload and refused is not passed on as a change nobody made', async () => {
  for (const status of [422, 200]) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser)
    const undo = removeAndUndo(first, 'ISS-1')
    await turn(20)
    first.net.fates.push('cut')
    undo()
    await turn()
    first.close()
    const mutate = server.mutate
    if (status === 200) server.mutate = list => list.map(m => ({ mutationId: m.mutationId, status: 'refused', reason: 'forbidden' }))
    const next = await openPage(server, browser, { status, restore: false })
    const told: unknown[] = []
    next.client.onRefused((m, _reason, info) => { if (m.id === 'ISS-1' && m.collection === 'issues') told.push([m.op, !!info.quiet]) })
    await next.keep()
    await turn(30)
    server.mutate = mutate
    assert.deepEqual(told, [['put', false]])
  }
})

test('a kept batch the server turns down as a whole is said, not dropped', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  first.close()
  const next = await openPage(server, browser, { status: 413 })
  await turn(30)
  assert.deepEqual(next.questions().map(q => [q.kind, q.mine]), [['refused', { title: 'Mine' }]])
})

const theirsWins = { title: 'Theirs', status: 'canceled', name: 'Their name' }

test('a first request that arrives after a newer value and before the page is open again changes nothing, and the person is asked', async () => {
  for (const [key, id, field, mine] of [['issues', 'ISS-1', 'title', 'Mine'], ['issues', 'ISS-1', 'status', 'done'], ['projects', 'p-1', 'name', 'Mine'], ['projects', 'p-1', 'status', 'done'], ['documents', 'd-1', 'title', 'Mine']] as const) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser)
    first.net.fates.push('cut')
    first.change(key, id, { [field]: mine })
    await turn()
    first.close()
    server.theirs(key, id, { [field]: theirsWins[field] })
    first.late[0]!()
    const label = `${key} ${field}`
    assert.deepEqual([label, server.get(key, id)?.[field]], [label, theirsWins[field]])
    const next = await openPage(server, browser)
    await turn(30)
    assert.deepEqual([label, server.get(key, id)?.[field], next.find(key, id)?.[field], next.questions().map(q => [q.kind, q.mine, q.theirs?.[field]])], [label, theirsWins[field], theirsWins[field], [['changed', { [field]: mine }, theirsWins[field]]]])
  }
})

test('a first request that arrives late still goes through when only another field changed, or somebody set the same value', async () => {
  for (const theirs of [{ priority: 'high' }, { status: 'done' }, { title: 'Mine' }]) {
    const server = seeded()
    const browser = makeBrowser()
    const first = await openPage(server, browser)
    first.net.fates.push('cut')
    first.change('issues', 'ISS-1', { title: 'Mine' })
    await turn()
    first.close()
    server.theirs('issues', 'ISS-1', theirs)
    first.late[0]!()
    assert.deepEqual(server.get('issues', 'ISS-1'), { id: 'ISS-1', status: 'backlog', team: 't', title: 'Mine', ...theirs })
    const next = await openPage(server, browser)
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], next.questions(), next.client.pendingCount()], ['Mine', [], 0])
  }
})

test('on an open page, a title turned down for a newer one is asked about once, with the last title typed', async () => {
  for (const typed of [['Mine'], ['M', 'Mi', 'Mine']]) for (const use of [false, true]) {
    const server = seeded()
    const page = await openPage(server, makeBrowser())
    server.theirs('issues', 'ISS-1', { title: 'Theirs' })
    for (const title of typed) page.change('issues', 'ISS-1', { title })
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], page.find('issues', 'ISS-1')?.['title'], page.questions().map(q => [q.kind, q.mine, q.theirs?.['title']])], ['Theirs', 'Theirs', [['changed', { title: 'Mine' }, 'Theirs']]])
    page.answer(page.questions()[0]!.id, use)
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], page.questions(), page.client.pendingCount()], [use ? 'Mine' : 'Theirs', [], 0])
  }
})

test('typing fast raises no question, however the requests are answered', async () => {
  for (const fates of [[], ['landed, 503'], ['landed, 503', 'landed, 503'], ['answered', 'landed, 503']] as Fate[][]) {
    const server = seeded()
    const page = await openPage(server, makeBrowser())
    page.net.fates.push(...fates)
    const titles = Array.from({ length: 12 }, (_, i) => 'Mine typed'.slice(0, i + 1) + i)
    for (const [i, title] of titles.entries()) {
      page.change('issues', 'ISS-1', { title })
      if (i % 3 === 0) page.change('issues', 'ISS-1', { status: `s${i}` })
      if (i === 5) server.theirs('issues', 'ISS-1', { priority: 'high' })
      if (i % 4 === 0) await turn(1)
    }
    await turn(60)
    assert.deepEqual([server.get('issues', 'ISS-1'), page.questions(), page.client.pendingCount()], [{ id: 'ISS-1', team: 't', title: titles.at(-1), status: 's9', priority: 'high' }, [], 0])
  }
})

test('a title turned down before the keeping code has loaded stays unsaved on screen and is asked about once it has', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser(), { restore: false })
  server.theirs('issues', 'ISS-1', { title: 'Theirs' })
  page.change('issues', 'ISS-1', { title: 'Mine' })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], page.find('issues', 'ISS-1')?.['title'], page.client.pendingCount(), page.client.busy()], ['Theirs', 'Mine', 1, false])
  await page.keep()
  await turn(30)
  assert.deepEqual([page.find('issues', 'ISS-1')?.['title'], page.client.pendingCount(), page.questions().map(q => q.mine)], ['Theirs', 0, [{ title: 'Mine' }]])
})

test('an edit that clears another field never puts back an older title, and its own new status is asked about', async () => {
  const server = seeded()
  server.theirs('issues', 'ISS-1', { due: 'Friday' })
  const page = await openPage(server, makeBrowser())
  server.theirs('issues', 'ISS-1', { title: 'Theirs' })
  page.change('issues', 'ISS-1', { due: undefined })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-1')?.['due'], page.find('issues', 'ISS-1')?.['title'], page.questions()], ['Theirs', undefined, 'Theirs', []])
  server.theirs('issues', 'ISS-1', { status: 'canceled', due: 'Monday' })
  page.hear('issues', 'ISS-1')
  await turn()
  server.theirs('issues', 'ISS-1', { status: 'todo' })
  page.change('issues', 'ISS-1', { status: 'done', due: undefined })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['status'], server.get('issues', 'ISS-1')?.['due'], page.questions().map(q => [q.mine, q.theirs?.['status']])], ['todo', undefined, [[{ status: 'done' }, 'todo']]])
})

const LONG = 'A paragraph somebody wrote on a train. '.repeat(2000)

async function offline(change: (page: Page) => void, { before = () => {}, meanwhile = () => {} }: { before?: (server: Server) => void; meanwhile?: (server: Server, late: () => void) => void } = {}) {
  const server = seeded()
  server.theirs('issues', 'ISS-1', { description: 'Old text', priority: 'none', assignee: null })
  before(server)
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.offline = true
  change(first)
  await turn()
  first.close()
  const list = browser.keep().map(([, text]) => text).join('')
  meanwhile(server, () => { for (const send of first.late) send() })
  const next = await openPage(server, browser)
  await turn(40)
  return { server, browser, first, next, list }
}

test('a description typed offline comes back once after a reload, for a new work item and for one that existed', async () => {
  for (const late of [false, true]) {
    const old = await offline(page => page.change('issues', 'ISS-1', { description: LONG }), { meanwhile: (_, land) => { if (late) land() } })
    assert.deepEqual([old.server.get('issues', 'ISS-1')?.['description'] === LONG, old.next.find('issues', 'ISS-1')?.['description'] === LONG], [true, true])
    assert.equal(old.server.log.filter(e => e.k === 'issues/ISS-1' && e.data['description'] === LONG).length, 1)
    assert.deepEqual([old.next.questions(), old.next.client.pendingCount()], [[], 0])

    const made = await offline(page => {
      page.add('issues', { id: 'ISS-2', title: 'Made', description: '', status: 'backlog', priority: 'none', assignee: null })
      page.change('issues', 'ISS-2', { description: 'Typed after it was made' })
    }, { meanwhile: (_, land) => { if (late) land() } })
    assert.deepEqual(made.server.log.filter(e => e.k === 'issues/ISS-2').map(e => [e.data['title'], e.data['description']]), [['Made', ''], [undefined, 'Typed after it was made']])
    assert.deepEqual([made.next.find('issues', 'ISS-2')?.['description'], made.next.questions(), made.next.client.pendingCount()], ['Typed after it was made', [], 0])
  }
})

test('a priority and an assignee changed offline come back after a reload', async () => {
  const { server, next } = await offline(page => {
    page.change('issues', 'ISS-1', { priority: 'high' })
    page.change('issues', 'ISS-1', { assignee: 'mv' })
  })
  assert.deepEqual([server.get('issues', 'ISS-1')?.['priority'], server.get('issues', 'ISS-1')?.['assignee'], next.questions()], ['high', 'mv', []])
})

test('somebody else’s newer description stays and the person is asked, also when the first request arrives late', async () => {
  for (const late of [false, true]) for (const use of [false, true]) {
    const { server, next } = await offline(page => page.change('issues', 'ISS-1', { description: 'Mine' }), { meanwhile: (server, land) => {
      server.theirs('issues', 'ISS-1', { description: 'Theirs' })
      if (late) land()
    } })
    assert.deepEqual([server.get('issues', 'ISS-1')?.['description'], next.questions().map(q => [q.kind, q.mine, q.theirs?.['description']])], ['Theirs', [['changed', { description: 'Mine' }, 'Theirs']]])
    next.answer(next.questions()[0]!.id, use)
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['description'], next.questions()], [use ? 'Mine' : 'Theirs', []])
  }
})

test('a long description written many times offline is on the device once, and which of its requests had landed does not matter', async () => {
  const drafts = Array.from({ length: 12 }, (_, i) => `${LONG}${i}`)
  for (const landed of [0, 1, 5, 12]) {
    const { server, list, next } = await offline(page => { for (const description of drafts) page.change('issues', 'ISS-1', { description }) }, {
      before: server => server.theirs('issues', 'ISS-1', { description: `${LONG}old` }),
      meanwhile: server => { for (const description of drafts.slice(0, landed)) server.theirs('issues', 'ISS-1', { description }) },
    })
    assert.ok(list.length < LONG.length + 1500, `${list.length} characters for a text of ${LONG.length}`)
    assert.deepEqual([landed, server.get('issues', 'ISS-1')?.['description'] === drafts.at(-1), next.questions()], [landed, true, []])
  }
})

test('a request names a long older description by its fingerprint, and a newer one is still asked about', async () => {
  for (const theirs of [null, `${LONG}theirs`, 'Short']) {
    const server = seeded()
    server.theirs('issues', 'ISS-1', { description: `${LONG}old` })
    const page = await openPage(server, makeBrowser())
    if (theirs) server.theirs('issues', 'ISS-1', { description: theirs })
    page.change('issues', 'ISS-1', { description: 'Mine' })
    await turn(30)
    const sent = page.posts.flat().find(m => m.id === 'ISS-1')!
    assert.deepEqual([sent.from, sent.fromLong], [{}, { description: fingerprint(`${LONG}old`) }])
    assert.ok(JSON.stringify(sent).length < 400)
    assert.deepEqual([server.get('issues', 'ISS-1')?.['description'] === (theirs ?? 'Mine'), page.questions().length], [true, theirs ? 1 : 0])
  }
})

test('the server knows a long text by the same fingerprint', () => {
  assert.deepEqual([fingerprint('a'.repeat(201)), fingerprint('Xin chào 👋 '.repeat(30))], ['201.1r3gqdc.3uo5s6', '360.3dq4id.1j43elv'])
})

test('a long text has the fingerprint of the form the server stores it in', () => {
  const before = 'a'.repeat(201)
  assert.equal(fingerprint(`${before}\ud83d end`), fingerprint(`${before}\ufffd end`))
  assert.equal(fingerprint(`${before}\0 end`), fingerprint(`${before} end`))
  assert.equal(fingerprint(`${before}\ud83d\0 end`), fingerprint(`${before}\ufffd end`))
  assert.notEqual(fingerprint(`${before} end`), fingerprint(`${before}  end`))
})

test('when a description does not fit on the device, the changes that do are still kept', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.offline = true
  browser.full.at = 2000
  first.change('issues', 'ISS-1', { description: LONG })
  first.change('issues', 'ISS-1', { title: 'Mine' })
  await turn()
  assert.equal(first.client.pendingCount(), 2)
  first.close()
  await openPage(server, browser)
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-1')?.['description']], ['Mine', undefined])
})

const numbered = (from: number) => { let last = from - 1; return () => `ISS-${++last}` }
const make = (page: Page, id: string, title: string, data: Data = {}) => page.add('issues', { id, title, status: 'backlog', ...data })
const attach = (page: Page, id: string, issue: string) => page.add('documents', { id, title: `Notes for ${issue}`, body: ['text'], issue })
const sentTo = (page: Page) => page.posts.map(list => list.filter(m => m.collection !== 'storeOrder').map(m => `${m.collection}/${m.id}`)).filter(list => list.length)

test('what belongs to a new work item is on screen at once and leaves only after the server has the item', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.posts.length = 0
  page.change('issues', 'ISS-1', { title: 'New title' })
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  attach(page, 'd-2', 'ISS-2')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  page.add('auditLog', { id: 'log-1', issue: 'ISS-2', text: 'Created' })
  assert.deepEqual([page.find('issues', 'ISS-3')?.['parent'], page.find('documents', 'd-2')?.['issue'], page.state().activity['ISS-2']?.length], ['ISS-2', 'ISS-2', 1])
  await turn(30)
  const sent = sentTo(page).map(list => new Set(list))
  const first = sent.findIndex(list => list.has('issues/ISS-2'))
  assert.deepEqual(['activity/ISS-2', 'auditLog/log-1', 'documents/d-2', 'issues/ISS-3', 'issues/ISS-1'].map(k => sent.findIndex(list => list.has(k)) > first), [true, true, true, true, false])
  assert.deepEqual([server.get('issues', 'ISS-3')?.['parent'], saidOn(server, 'ISS-2'), page.client.pendingCount()], ['ISS-2', ['said on mine'], 0])
})

test('a new work item on its own takes one request', async () => {
  const page = await openPage(seeded(), makeBrowser())
  page.posts.length = 0
  make(page, 'ISS-2', 'Mine')
  await turn(30)
  assert.deepEqual(sentTo(page), [['issues/ISS-2']])
})

test('a session of a new work item leaves only after the server has the item', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.store.update({ agentSessions: [] })
  page.posts.length = 0
  make(page, 'ISS-2', 'Mine')
  page.store.update({ agentSessions: [{ id: 'ses-1', issue: 'ISS-2', title: 'Mine' }] })
  await turn(30)
  assert.deepEqual(sentTo(page), [['issues/ISS-2'], ['agentSessions/ses-1']])
})

for (const other of ['deleted', 'still there'] as const) for (const connected of [true, false]) {
  const how = `${connected ? 'on a connected page' : 'made offline and sent after a reload'}, its number used by one that is ${other}`
  const clash = async () => {
    const server = seeded()
    const browser = makeBrowser()
    let page = await openPage(server, browser)
    page.net.hold = !connected
    server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
    if (other === 'deleted') server.mutate([{ mutationId: 'away', op: 'delete', collection: 'issues', id: 'ISS-2' }])
    make(page, 'ISS-2', 'Mine')
    page.say('ISS-2', 'said on mine')
    attach(page, 'd-2', 'ISS-2')
    make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
    page.say('ISS-3', 'said on the part')
    if (connected) page.change('issues', 'ISS-1', { parent: 'ISS-2' })
    else {
      page.close()
      page = await openPage(server, browser)
    }
    await turn(30)
    const [question] = page.questions()
    assert.deepEqual([page.questions().length, question?.kind, question?.record, question?.theirs?.['title'], question?.stays], [1, 'taken', 'ISS-2', other === 'deleted' ? undefined : 'Someone else’s', { issues: ['ISS-3'], documents: 1 }])
    assert.deepEqual([saidOn(server, 'ISS-2'), server.get('documents', 'd-2'), server.get('issues', 'ISS-3'), server.get('issues', 'ISS-1')?.['parent']], [[], undefined, undefined, undefined])
    return { server, page, question: question! }
  }

  test(`a new work item ${how}: “Create as new” gives it and its sub-issue new numbers and takes everything along`, async () => {
    const { server, page, question } = await clash()
    page.answer(question.id, true, numbered(4))
    await turn(30)
    assert.deepEqual(['ISS-4', 'ISS-5'].map(id => [server.get('issues', id)?.['title'], server.get('issues', id)?.['parent'], saidOn(server, id)]), [['Mine', undefined, ['said on mine']], ['Part of mine', 'ISS-4', ['said on the part']]])
    assert.deepEqual([server.get('documents', 'd-2')?.['issue'], server.get('issues', 'ISS-1')?.['parent'], server.get('issues', 'ISS-3'), saidOn(server, 'ISS-2')], ['ISS-4', connected ? 'ISS-4' : undefined, undefined, []])
    assert.deepEqual([page.questions(), page.client.pendingCount(), page.find('issues', 'ISS-5')?.['parent']], [[], 0, 'ISS-4'])
  })

  test(`a new work item ${how}: “Discard” drops it and its own words, and its sub-issue and document stay`, async () => {
    const { server, page, question } = await clash()
    page.answer(question.id, false)
    await turn(30)
    assert.deepEqual([server.get('issues', 'ISS-3')?.['title'], server.get('issues', 'ISS-3')?.['parent'], saidOn(server, 'ISS-3'), server.get('documents', 'd-2')?.['title'], server.get('documents', 'd-2')?.['issue']], ['Part of mine', null, ['said on the part'], 'Notes for ISS-2', null])
    assert.deepEqual([saidOn(server, 'ISS-2'), server.rows.get('issues/ISS-2')!.deleted, server.get('issues', 'ISS-1')?.['parent'] ?? null, page.questions(), page.client.pendingCount()], [[], other === 'deleted', null, [], 0])
  })
}

test('the question about a new work item stays with everything behind it over a reload', async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  await turn(30)
  page.close()
  page = await openPage(server, browser)
  assert.deepEqual(page.questions().map(q => [q.kind, q.record, q.stays]), [['taken', 'ISS-2', { issues: ['ISS-3'], documents: 0 }]])
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-4')?.['title'], saidOn(server, 'ISS-4'), server.get('issues', 'ISS-5')?.['parent']], ['Mine', ['said on mine'], 'ISS-4'])
})

test('while a new work item waits for an answer, changes to other items are saved', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
  make(page, 'ISS-2', 'Mine')
  await turn(30)
  assert.equal(page.questions().length, 1)
  page.change('issues', 'ISS-1', { title: 'New title' })
  page.say('ISS-1', 'said on the other')
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], saidOn(server, 'ISS-1'), page.questions().length], ['New title', ['said on the other'], 1])
})

test('when the first answer is lost, what belongs to the new item is on the device and is sent on the next start', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.fates.push('landed')
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-2')?.['title'], saidOn(server, 'ISS-2')], ['Mine', []])
  page.close()
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([saidOn(server, 'ISS-2'), next.questions(), next.client.pendingCount()], [['said on mine'], [], 0])
})

for (const closed of ['no tab', 'the first tab', 'both tabs'] as const) test(`two tabs make an item with the same number, ${closed} closed: both items are kept, each with its own words and sub-issue`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser), await openPage(server, browser)] as const
  for (const [i, tab] of tabs.entries()) {
    tab.net.hold = true
    make(tab, 'ISS-2', `Item ${i}`)
    tab.say('ISS-2', `said on ${i}`)
    make(tab, 'ISS-3', `Part of ${i}`, { parent: 'ISS-2' })
    await turn(3)
    tab.tick()
  }
  if (closed !== 'no tab') tabs[0].close()
  if (closed === 'both tabs') tabs[1].close()
  await turn(10)
  const open = closed === 'both tabs' ? [await openPage(server, browser)] : closed === 'no tab' ? tabs : [tabs[1]]
  let next = 4
  for (const tab of open) {
    tab.net.hold = false
    await turn(20)
    tab.tick()
    await turn(20)
    for (let q = tab.questions()[0]; q; q = tab.questions()[0]) {
      tab.answer(q.id, true, () => `ISS-${next++}`)
      await turn(30)
    }
  }
  const items = [...server.rows].filter(([k]) => k.startsWith('issues/')).map(([k, row]) => ({ id: k.slice(7), ...row.data }) as Row)
  for (const i of [0, 1]) {
    const mine = items.find(x => x['title'] === `Item ${i}`)
    assert.deepEqual([saidOn(server, mine!.id), items.find(x => x['title'] === `Part of ${i}`)?.['parent']], [[`said on ${i}`], mine!.id])
  }
})

for (const way of ['alone', 'with its whole request'] as const) test(`a new work item the server turns down ${way} takes only its own words with it`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  const { mutate } = server
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-2' && m.collection === 'issues' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  if (way !== 'alone') page.net.fates.push('turned down')
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  await turn(30)
  assert.deepEqual([saidOn(server, 'ISS-2'), server.get('issues', 'ISS-3')?.['title'], server.get('issues', 'ISS-3')?.['parent'] ?? null, page.client.pendingCount()], [[], 'Part of mine', null, 0])
  assert.deepEqual(page.questions().map(q => [q.kind, q.record, (q.mine as Data)['title']]).slice(0, 1), [['refused', 'ISS-2', 'Mine']])
})

for (const other of ['nobody', 'somebody else'] as const) test(`a sub-issue that is listed before its new parent also waits for it, when ${other} has the parent’s number`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  if (other === 'somebody else') server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog' })
  page.posts.length = 0
  page.store.update({ issues: [{ id: 'ISS-4', title: 'Part of the part', status: 'backlog', parent: 'ISS-3' }, { id: 'ISS-3', title: 'Part', status: 'backlog', parent: 'ISS-2' }, { id: 'ISS-2', title: 'Mine', status: 'backlog' }, ...page.state().issues] })
  await turn(30)
  if (other === 'nobody') assert.deepEqual(sentTo(page), [['issues/ISS-2'], ['issues/ISS-3'], ['issues/ISS-4']])
  else {
    assert.deepEqual([sentTo(page), page.questions()[0]?.stays], [[['issues/ISS-2']], { issues: ['ISS-4', 'ISS-3'], documents: 0 }])
    page.answer(page.questions()[0]!.id, true, numbered(5))
    await turn(30)
  }
  const parentOf = (title: string) => server.get('issues', String([...server.rows.values()].find(row => row.data['title'] === title)?.data['parent']))?.['title']
  assert.deepEqual([parentOf('Part'), parentOf('Part of the part'), page.client.pendingCount()], ['Mine', 'Part', 0])
})

test('two new work items that name each other are both saved', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.store.update({ issues: [{ id: 'ISS-3', title: 'Second', status: 'backlog', links: ['ISS-2'] }, { id: 'ISS-2', title: 'First', status: 'backlog', links: ['ISS-3'] }, ...page.state().issues] })
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-2')?.['title'], server.get('issues', 'ISS-3')?.['title'], page.client.pendingCount()], ['First', 'Second', 0])
})

for (const [when, fates, sent] of [
  ['the server has the item', ['answered', 'cut'], ['activity/ISS-2', 'documents/d-2']],
  ['the item is still on its way', ['cut'], ['issues/ISS-2']],
] as const) test(`a page that closes while ${when} sends with it what may go, once, and keeps the rest on the device`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.fates.push(...fates)
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  attach(page, 'd-2', 'ISS-2')
  await turn(30)
  page.posts.length = 0
  await page.client.closing()
  assert.deepEqual(sentTo(page).flat().toSorted(), sent)
  for (const cut of page.late) cut()
  page.close()
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([saidOn(server, 'ISS-2'), server.get('documents', 'd-2')?.['issue'], next.questions(), next.client.pendingCount()], [['said on mine'], 'ISS-2', [], 0])
})

const mineSaysOn = (page: Page, issue: string, text: string) => page.store.update({ activity: { ...page.state().activity, [issue]: [...(page.state().activity[issue] ?? []), { id: `act-${text}`, kind: 'comment', who: 'me', text }] } })
const theirsOn = (server: Server, id: string) => void server.put('issues', { id, title: 'Someone else’s', status: 'backlog' })

function removeAndUndo(page: Page, id: string) {
  const { issues, activity } = page.state()
  const { [id]: _said, ...others } = activity
  page.store.update({ issues: issues.filter(x => x.id !== id).map(x => (x['parent'] === id ? { ...x, parent: null } : x)), activity: others })
  return () => page.store.update({ issues, activity })
}

const everywhere = (server: Server) => Object.fromEntries([...server.rows].filter(([k, row]) => k.startsWith('issues/') && !row.deleted).map(([k, row]) => [String(row.data['title']), [k.slice(7), row.data['parent'] ?? null, saidOn(server, k.slice(7))]]))

for (const which of ['ISS-2', 'ISS-3'] as const) for (const after of ['', ' after a reload'] as const) test(`a new work item and its sub-issue, ${which} deleted and brought back: both are asked about and saved with their words${after}`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  page.say('ISS-3', 'said on the part')
  await turn(3)
  const undo = removeAndUndo(page, which)
  await turn(3)
  undo()
  theirsOn(server, 'ISS-2')
  if (after) {
    page.close()
    page = await openPage(server, browser)
  }
  page.net.hold = false
  await turn(30)
  assert.deepEqual(page.questions().map(q => [q.kind, q.record, q.stays?.issues]), [['taken', 'ISS-2', ['ISS-3']]])
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual(everywhere(server), { 'Old title': ['ISS-1', null, []], 'Someone else’s': ['ISS-2', null, []], 'Mine': ['ISS-4', null, ['said on mine']], 'Part of mine': ['ISS-5', 'ISS-4', ['said on the part']] })
  assert.deepEqual([page.questions(), page.client.pendingCount()], [[], 0])
})

test('a deleted item that is brought back before anything was sent keeps what others changed in it', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.change('projects', 'p-1', { name: 'New name' })
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  server.theirs('issues', 'ISS-1', { status: 'started' })
  page.hear('issues', 'ISS-1')
  await turn(3)
  undo()
  await turn(3)
  page.net.hold = false
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['status'], server.rows.get('issues/ISS-1')?.deleted, page.client.pendingCount()], ['started', false, 0])
})

for (const other of ['deleted', 'still there'] as const) test(`a new work item deleted while it was on its way stays deleted without a question, its number used by one that is ${other}`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  await turn(3)
  theirsOn(server, 'ISS-2')
  if (other === 'deleted') server.mutate([{ mutationId: 'away', op: 'delete', collection: 'issues', id: 'ISS-2' }])
  removeAndUndo(page, 'ISS-2')
  await turn(3)
  page.net.hold = false
  await turn(30)
  assert.deepEqual([everywhere(server)['Mine'], page.questions(), page.client.pendingCount()], [undefined, [], 0])
})

test('what belonged to a new item that was deleted is under no other item after a reload', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  attach(page, 'd-2', 'ISS-2')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  await turn(3)
  removeAndUndo(page, 'ISS-2')
  await turn(3)
  theirsOn(server, 'ISS-2')
  page.close()
  const next = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-3')?.['parent'], server.get('documents', 'd-2')?.['issue'], next.questions(), next.client.pendingCount()], [null, null, [], 0])
})

test('an item made with the number of a deleted one gets its own words only', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on the first')
  await turn(3)
  removeAndUndo(page, 'ISS-2')
  await turn(3)
  make(page, 'ISS-2', 'Mine again')
  page.say('ISS-2', 'said on the second')
  await turn(3)
  page.close()
  await openPage(server, browser)
  await turn(30)
  assert.deepEqual(everywhere(server)['Mine again'], ['ISS-2', null, ['said on the second']])
})

test('words for an item the server already has stay with it when another tab has its own new item of that number', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser), await openPage(server, browser)] as const
  tabs[1].net.hold = true
  tabs[0].net.fates.push('answered', 'cut')
  make(tabs[0], 'ISS-2', 'First')
  tabs[0].say('ISS-2', 'said on the first')
  await turn(30)
  tabs[0].change('issues', 'ISS-2', { status: 'done' })
  make(tabs[1], 'ISS-2', 'Second')
  tabs[1].say('ISS-2', 'said on the second')
  await turn(3)
  tabs[0].close()
  await turn(10)
  assert.equal(tabs[1].find('issues', 'ISS-2')?.['title'], 'Second')
  assert.deepEqual(tabs[1].state().activity['ISS-2']?.map(x => x['text']), ['said on the second'])
  tabs[1].net.hold = false
  await turn(30)
  tabs[1].answer(tabs[1].questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual([everywhere(server)['First'], everywhere(server)['Second'], server.get('issues', 'ISS-2')?.['status'], server.get('issues', 'ISS-4')?.['status']], [['ISS-2', null, ['said on the first']], ['ISS-4', null, ['said on the second']], 'done', 'backlog'])
})

test('later changes to the same record never overtake an earlier one that waits for its new item', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  attach(page, 'd-2', 'ISS-2')
  attach(page, 'd-3', 'ISS-2')
  page.store.update({ agentSessions: [{ id: 'ses-1', issue: 'ISS-2', title: 'Mine' }] })
  page.change('issues', 'ISS-1', { parent: 'ISS-2' })
  await turn(3)
  page.change('documents', 'd-2', { title: 'Renamed' })
  page.drop('documents', 'd-3')
  page.store.update({ agentSessions: [{ id: 'ses-1', issue: 'ISS-2', title: 'Later' }] })
  page.change('issues', 'ISS-1', { parent: null })
  await turn(3)
  page.net.hold = false
  await turn(40)
  assert.deepEqual([server.get('documents', 'd-2')?.['title'], server.rows.get('documents/d-3')?.deleted ?? true, server.get('agentSessions', 'ses-1')?.['title'], server.get('issues', 'ISS-1')?.['parent'], page.client.pendingCount()], ['Renamed', true, 'Later', null, 0])
})

test('“Create as new” leaves newer values of another item as they are', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  page.change('issues', 'ISS-1', { parent: 'ISS-2', status: 'started', links: ['ISS-2'] })
  await turn(1)
  page.change('issues', 'ISS-1', { parent: null })
  theirsOn(server, 'ISS-2')
  await turn(3)
  page.net.hold = false
  await turn(30)
  page.change('issues', 'ISS-1', { status: 'done' })
  await turn(30)
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['parent'] ?? null, server.get('issues', 'ISS-1')?.['status'], server.get('issues', 'ISS-1')?.['links']], [null, 'done', ['ISS-4']])
})

test('only new items get new numbers: one saved whole keeps its own, and a new one saved whole twice is made once', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  make(page, 'ISS-2', 'Mine', { due: 'today' })
  await turn(3)
  page.store.update({ issues: page.state().issues.map(x => (x.id === 'ISS-2' ? { id: 'ISS-2', title: 'Mine, shorter', status: 'backlog' } : { id: 'ISS-1', title: 'Old title', status: 'backlog', parent: 'ISS-2' })) })
  theirsOn(server, 'ISS-2')
  await turn(3)
  page.net.hold = false
  await turn(30)
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual(everywhere(server), { 'Old title': ['ISS-1', 'ISS-4', []], 'Someone else’s': ['ISS-2', null, []], 'Mine, shorter': ['ISS-4', null, []] })
})

test('a new number changes what Legan wrote about the item and leaves the words of people as they typed them', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  theirsOn(server, 'ISS-2')
  make(page, 'ISS-2', 'Mine')
  page.store.update({ activity: { 'ISS-2': [{ id: 'a-1', kind: 'event', text: 'created ISS-2' }, { id: 'a-2', kind: 'comment', text: 'I typed ISS-2 here', replies: [{ id: 'a-3', text: 'and ISS-2 here' }] }] } })
  attach(page, 'd-2', 'ISS-2')
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  attach(page, 'd-3', 'ISS-3')
  await turn(30)
  assert.deepEqual(page.questions()[0]?.stays, { issues: ['ISS-3'], documents: 1 })
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual(server.get('activity', 'ISS-4')?.['value'], [{ id: 'a-1', kind: 'event', text: 'created ISS-4' }, { id: 'a-2', kind: 'comment', text: 'I typed ISS-2 here', replies: [{ id: 'a-3', text: 'and ISS-2 here' }] }])
})

for (const known of [true, false]) test(`a new number that is also taken, ${known ? 'as the page has heard' : 'as only the server knows'}, asks again`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  for (const id of ['ISS-2', 'ISS-4']) theirsOn(server, id)
  if (known) page.hear('issues', 'ISS-4')
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'said on mine')
  await turn(30)
  page.answer(page.questions()[0]!.id, true, numbered(4))
  await turn(30)
  assert.deepEqual([page.questions().map(q => q.record), everywhere(server)['Someone else’s']], [['ISS-4'], ['ISS-4', null, []]])
})

test('a page that closes twice sends each change once and never more than a closing page may send', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('cut')
  page.change('issues', 'ISS-1', { title: 'New title' })
  await turn(5)
  page.say('ISS-1', 'short')
  page.add('documents', { id: 'd-2', title: 'x'.repeat(40_000), body: ['b'] })
  await turn(3)
  page.posts.length = 0
  await page.client.closing()
  await page.client.closing()
  assert.deepEqual([sentTo(page), JSON.stringify(page.posts).length < 30_000], [[['issues/ISS-1', 'activity/ISS-1']], true])
})

test('2,000 new items are looked through in a moment', () => {
  const entry = (n: number) => ({ m: { mutationId: `m-${n}`, op: 'put', collection: 'issues', id: `ISS-${n}`, baseRev: 0, data: { title: `Item ${n}`, status: 'backlog', parent: n % 10 ? `ISS-${n - (n % 10)}` : null } }, rk: `ISS-${n}` }) as unknown as PendingEntry
  const pending = Array.from({ length: 2000 }, (_, n) => entry(n + 1))
  const tries = [1, 2, 3].map(() => {
    const from = performance.now()
    const early = beforeItsIssue(pending)
    assert.equal(pending.filter(early).length, 1791)
    return performance.now() - from
  })
  assert.ok(Math.min(...tries) < 150, `${Math.round(Math.min(...tries))} ms`)
})

for (const [what, reason, kind] of [['turns down', 'too_large', 'refused'], ['can’t save because the item was deleted', 'deleted', 'gone']] as const) test(`on an open page the person hears about a change that the server ${what}`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  const { mutate } = server
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-1' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason }] : mutate([m]))) as ReturnType<typeof mutate>
  page.change('issues', 'ISS-1', { parent: null })
  await turn(30)
  assert.deepEqual([page.questions(), page.client.pendingCount()], [[], 0])
  page.change('issues', 'ISS-1', { title: 'New title' })
  await turn(30)
  assert.deepEqual([page.questions().map(q => [q.kind, q.record]), page.client.pendingCount()], [[[kind, 'ISS-1']], 0])
})

type Clash = { choice: 'Create as new' | 'Discard'; reload: boolean; theirsEdited: boolean }
const CLASHES: Clash[] = (['Create as new', 'Discard'] as const).flatMap(choice => [false, true].flatMap(reload => [false, true].map(theirsEdited => ({ choice, reload, theirsEdited }))))

for (const { choice, reload, theirsEdited } of CLASHES) test(`the number of a new item is taken, “${choice}”${reload ? ' after a reload' : ''}${theirsEdited ? ', the other item changed while the question was open' : ''}: all comments, events and values are where they belong`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  make(page, 'ISS-2', 'Mine', { labels: [] })
  for (const text of ['created', 'first', 'second']) { await turn(2); page.say('ISS-2', text) }
  await turn(2)
  page.change('issues', 'ISS-2', { title: 'Mine, better', status: 'started', labels: ['urgent'] })
  await turn(2)
  make(page, 'ISS-3', 'Part of mine', { parent: 'ISS-2' })
  for (const text of ['created part', 'on the part', 'and again']) { await turn(2); page.say('ISS-3', text) }
  await turn(2)
  page.change('issues', 'ISS-3', { status: 'done' })
  await turn(2)
  theirsOn(server, 'ISS-2')
  page.net.hold = false
  await turn(30)
  assert.deepEqual(page.questions().map(q => [q.record, (q.mine as Data)['title']]), [['ISS-2', 'Mine']])
  assert.equal(page.find('issues', 'ISS-2')?.['title'], 'Someone else’s')
  if (theirsEdited) {
    page.change('issues', 'ISS-2', { title: 'Theirs, better', status: 'done' })
    page.say('ISS-2', 'said on theirs')
    await turn(20)
  }
  if (reload) {
    page.close()
    page = await openPage(server, browser)
    await turn(20)
  }
  page.answer(page.questions()[0]!.id, choice === 'Create as new', numbered(7))
  await turn(40)
  const items = everywhere(server)
  const theirs = theirsEdited ? 'Theirs, better' : 'Someone else’s'
  assert.deepEqual(items[theirs], ['ISS-2', null, theirsEdited ? ['said on theirs'] : []])
  assert.equal(server.get('issues', 'ISS-2')?.['status'], theirsEdited ? 'done' : 'backlog')
  const isKept = choice === 'Create as new'
  assert.deepEqual(items['Mine, better'], isKept ? ['ISS-7', null, ['created', 'first', 'second']] : undefined)
  if (isKept) assert.deepEqual([server.get('issues', 'ISS-7')?.['status'], server.get('issues', 'ISS-7')?.['labels']], ['started', ['urgent']])
  const part = isKept ? 'ISS-8' : 'ISS-3'
  assert.deepEqual([items['Part of mine'], server.get('issues', part)?.['status']], [[part, isKept ? 'ISS-7' : null, ['created part', 'on the part', 'and again']], 'done'])
  assert.deepEqual(page.state().activity[part]?.map(x => x['text']), ['created part', 'on the part', 'and again'])
  assert.deepEqual([page.questions(), page.client.pendingCount()], [[], 0])
})

for (const used of [false, true]) test(`two tabs made an item with the same number${used ? ', which is taken on the server too' : ''}: the values of each stay with it, whichever was set last`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser), await openPage(server, browser)] as const
  for (const [i, tab] of tabs.entries()) { tab.net.hold = true; make(tab, 'ISS-2', `Item ${i}`); await turn(3) }
  tabs[1].change('issues', 'ISS-2', { status: 'started' })
  await turn(3)
  tabs[0].change('issues', 'ISS-2', { status: 'done' })
  await turn(3)
  tabs[0].change('issues', 'ISS-2', { priority: 'low' })
  await turn(3)
  tabs[1].change('issues', 'ISS-2', { priority: 'high' })
  await turn(3)
  tabs[0].close()
  await turn(10)
  const tab = tabs[1]
  if (used) theirsOn(server, 'ISS-2')
  tab.net.hold = false
  await turn(30)
  for (let next = 7; tab.questions()[0]; next++) { tab.answer(tab.questions()[0]!.id, true, numbered(next)); await turn(30) }
  const valuesOf = (title: string) => { const id = everywhere(server)[title]?.[0]; return id ? [server.get('issues', String(id))?.['status'], server.get('issues', String(id))?.['priority']] : null }
  assert.deepEqual([valuesOf('Item 0'), valuesOf('Item 1')], [['done', 'low'], ['started', 'high']])
})

const WRITTEN = ['nothing', 'a comment', 'a title'] as const
for (const meanwhile of ['nobody touched it', 'others changed it', 'others deleted it'] as const) for (const written of WRITTEN) for (const reload of [false, true]) test(`an item deleted and brought back before anything was sent, ${meanwhile} meanwhile, ${written} written after the Undo${reload ? ', sent after a reload' : ''}`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.say('ISS-1', 'said before')
  page.change('issues', 'ISS-1', { priority: 'high' })
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  if (meanwhile === 'others changed it') server.theirs('issues', 'ISS-1', { status: 'started' })
  if (meanwhile === 'others deleted it') server.mutate([{ mutationId: 'away', op: 'delete', collection: 'issues', id: 'ISS-1' }])
  undo()
  await turn(3)
  if (written === 'a comment') page.say('ISS-1', 'said after')
  if (written === 'a title') page.change('issues', 'ISS-1', { title: 'My title' })
  await turn(3)
  if (reload) {
    page.close()
    page = await openPage(server, browser)
  }
  page.net.hold = false
  const landed = page.client.landing('issues', 'ISS-1')
  await turn(40)
  const row = server.rows.get('issues/ISS-1')
  assert.deepEqual([row?.deleted, row?.data['priority'], row?.data['title'], row?.data['status']], [false, 'high', written === 'a title' ? 'My title' : 'Old title', meanwhile === 'others changed it' ? 'started' : 'backlog'])
  assert.deepEqual(saidOn(server, 'ISS-1'), written === 'a comment' ? ['said before', 'said after'] : ['said before'])
  assert.deepEqual([page.find('issues', 'ISS-1')?.['title'], page.questions(), page.client.pendingCount()], [row?.data['title'], [], 0])
  assert.notEqual(await landed, false)
  assert.notEqual(await page.client.landing('issues', 'ISS-1'), false)
})

const THINGS = [['issues', 'ISS-1', 'title', 'status'], ['projects', 'p-1', 'name', 'status']] as const
const takeAndUndo = (page: Page, key: 'issues' | 'projects', id: string) => {
  const row = page.find(key, id) as Row
  page.drop(key, id)
  return () => page.add(key, row)
}

for (const [key, id, name, other] of THINGS) for (const reload of ['no reload', 'a reload after the Undo', 'a reload before the delete'] as const) for (const field of ['another field', 'the same field'] as const) for (const heard of [false, true]) test(`${key}: own words, a delete and an Undo, ${reload}, then others change ${field}${heard ? ' and the page hears of it' : ''}: ${field === 'the same field' ? 'the person is asked' : 'both are kept'}`, async () => {
  for (const use of field === 'the same field' ? [true, false] : [true]) {
    const server = seeded()
    const browser = makeBrowser()
    let page = await openPage(server, browser)
    const again = async () => { page.close(); page = await openPage(server, browser, { hold: true }) }
    page.net.hold = true
    page.change('documents', 'd-1', { title: 'New doc' })
    await turn(3)
    page.change(key, id, { [name]: 'My words' })
    await turn(3)
    if (reload === 'a reload before the delete') await again()
    const undo = takeAndUndo(page, key, id)
    await turn(3)
    undo()
    await turn(3)
    if (reload === 'a reload after the Undo') await again()
    server.theirs(key, id, field === 'the same field' ? { [name]: 'Their words' } : { [other]: 'started' })
    if (heard) page.hear(key, id)
    await turn(3)
    page.net.hold = false
    await turn(40)
    assert.deepEqual(page.questions().map(q => q.kind), field === 'the same field' ? ['changed'] : [])
    if (page.questions()[0]) page.answer(page.questions()[0]!.id, use)
    await turn(30)
    const row = server.rows.get(`${key}/${id}`)
    assert.deepEqual([row?.deleted, row?.data[name], page.find(key, id)?.[name], page.client.pendingCount()], [false, use ? 'My words' : 'Their words', use ? 'My words' : 'Their words', 0])
    if (field === 'another field') assert.equal(row?.data[other], 'started')
  }
})

for (const [key, id, name, other] of THINGS) for (const meanwhile of ['changed', 'deleted'] as const) for (const heard of [false, true]) test(`${key}: deleted and brought back twice before anything was sent, others ${meanwhile} it in between${heard ? ' and the page heard of it' : ''}: ${meanwhile === 'changed' ? 'their change stays' : 'it comes back'}`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.change('documents', 'd-1', { title: 'New doc' })
  await turn(3)
  const first = takeAndUndo(page, key, id)
  await turn(3)
  first()
  await turn(3)
  if (meanwhile === 'changed') server.theirs(key, id, { [other]: 'started' })
  else server.mutate([{ mutationId: 'away', op: 'delete', collection: key, id }])
  if (heard) page.hear(key, id)
  await turn(3)
  const second = takeAndUndo(page, key, id)
  await turn(3)
  second()
  await turn(3)
  page.net.hold = false
  await turn(40)
  const row = server.rows.get(`${key}/${id}`)
  assert.deepEqual([row?.deleted, String(row?.data[name]).startsWith('Old'), row?.data[other] === 'started', page.questions(), page.client.pendingCount()], [false, true, meanwhile === 'changed', [], 0])
})

for (const which of ['new', 'saved'] as const) for (const sent of [false, true]) test(`work can start on a ${which} item right after its delete ${sent ? 'was saved and' : 'waited and'} was undone`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = !sent
  page.change('projects', 'p-1', { name: 'New name' })
  await turn(3)
  const id = which === 'new' ? 'ISS-2' : 'ISS-1'
  if (which === 'new') make(page, id, 'Mine')
  page.say(id, 'said before')
  await turn(sent ? 20 : 3)
  const undo = removeAndUndo(page, id)
  await turn(sent ? 20 : 3)
  assert.equal(!!server.rows.get(`issues/${id}`)?.deleted, sent)
  undo()
  await turn(3)
  const landed = page.client.landing('issues', id)
  page.net.hold = false
  await turn(30)
  assert.notEqual(await landed, false)
  assert.notEqual(await page.client.landing('issues', id), false)
  assert.deepEqual([server.rows.get(`issues/${id}`)?.deleted, saidOn(server, id), page.questions(), page.client.pendingCount()], [false, ['said before'], [], 0])
})

test('an item deleted on the server and brought back after the page was read again comes back without a question', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(20)
  assert.equal(server.rows.get('issues/ISS-1')?.deleted, true)
  page.reread()
  await turn(20)
  undo()
  await turn(30)
  assert.deepEqual([server.rows.get('issues/ISS-1')?.deleted, page.questions(), page.client.pendingCount()], [false, [], 0])
})

function dice(seed: number) {
  let n = seed
  const next = () => { n = (Math.imul(n, 1_664_525) + 1_013_904_223) >>> 0; return n / 2 ** 32 }
  return { chance: (part: number) => next() < part, of: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

const ROUNDS = 60

test(`${ROUNDS} random rounds of offline work: every comment and every value ends on its own item, in order`, async () => {
  const wrong: string[] = []
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const { chance, of } = dice(seed * 7919)
    const server = seeded()
    const browser = makeBrowser()
    let page = await openPage(server, browser, { hold: true })
    const steps: string[] = []
    type Item = { id: string; title: string; values: Data; words: string[]; there: boolean }
    const old: Item = { id: 'ISS-1', title: 'Old title', values: { status: 'backlog' }, words: [], there: true }
    const mine: Item = { id: 'ISS-2', title: 'Mine', values: { status: 'backlog' }, words: [], there: true }
    const part: Item = { id: 'ISS-3', title: 'Part', values: { status: 'backlog' }, words: [], there: false }
    const theirs: Item = { id: 'ISS-2', title: 'Someone else’s', values: { status: 'backlog' }, words: [], there: false }
    let count = 0
    const act = async (item: Item, may: readonly string[]) => {
      const what = of(may)
      steps.push(`${what} ${item.title}`)
      if (what === 'say') { const text = `${item.title} ${++count}`; item.words.push(text); page.say(item.id, text) }
      if (what === 'status' || what === 'priority') { const value = `${what} ${++count}`; item.values[what] = value; page.change('issues', item.id, { [what]: value }) }
      if (what === 'undo') { const undo = removeAndUndo(page, item.id); if (chance(0.7)) await turn(2); undo() }
      if (what === 'part' && !part.there) { part.there = true; make(page, 'ISS-3', 'Part', { parent: 'ISS-2' }) }
      if (what === 'reload') { page.close(); page = await openPage(server, browser, { hold: page.net.hold }) }
      if (chance(0.7)) await turn(3)
      if (chance(0.3)) page.tick()
    }
    make(page, 'ISS-2', 'Mine')
    await turn(2)
    for (let i = 0; i < 7; i++) await act(of(part.there ? [mine, mine, part, old] : [mine, mine, old]), ['say', 'say', 'status', 'priority', 'undo', 'part', ...(i > 3 ? ['reload'] : [])])
    await turn(3)
    const used = of(['live', 'live', 'deleted', 'free'])
    if (used !== 'free') theirsOn(server, 'ISS-2')
    if (used === 'deleted') server.mutate([{ mutationId: 'away', op: 'delete', collection: 'issues', id: 'ISS-2' }])
    theirs.there = used === 'live'
    page.net.hold = false
    await turn(30)
    steps.push(used)
    if (page.questions().length !== (used === 'free' ? 0 : 1)) wrong.push(`${seed}: ${page.questions().length} questions`)
    if (used === 'live') for (let i = 0; i < 3; i++) { await act(of([theirs, theirs, old]), ['say', 'status', 'priority', 'undo', 'reload']); await turn(6) }
    const use = chance(0.6)
    steps.push(use ? 'new' : 'discard')
    if (page.questions()[0]) { page.answer(page.questions()[0]!.id, use, numbered(7)); mine.there = use }
    await turn(40)
    for (const item of [old, mine, part, theirs]) {
      const found = everywhere(server)[item.title]
      const id = String(found?.[0])
      const got = found && [found[2], server.get('issues', id)?.['status'], server.get('issues', id)?.['priority']]
      const want = item.there ? [item.words, item.values['status'], item.values['priority']] : undefined
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${seed}: ${steps.join(', ')} | ${item.title} is ${JSON.stringify(got)} and not ${JSON.stringify(want)}`)
    }
    if (page.client.pendingCount() || page.questions().length) wrong.push(`${seed}: not at rest`)
    page.crash()
  }
  assert.deepEqual(wrong, [])
})

for (const way of ['alone', 'with its whole request'] as const) test(`a change that the server turns down ${way} asks nothing when its item was deleted afterwards`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  const { mutate } = server
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-1' && m.op === 'patch' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  page.net.hold = true
  page.change('issues', 'ISS-1', { title: 'New title' })
  await turn(3)
  removeAndUndo(page, 'ISS-1')
  await turn(3)
  if (way !== 'alone') page.net.fates.push('turned down')
  page.net.hold = false
  await turn(30)
  assert.deepEqual([page.questions(), page.client.pendingCount()], [[], 0])
})

test('words brought back after the closing page already sent their delete are not lost at the next visit', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.say('ISS-1', 'said before')
  await turn(20)
  page.net.fates.push('cut', 'landed')
  page.change('projects', 'p-1', { name: 'New name' })
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  void page.client.closing()
  await turn(3)
  assert.equal(server.rows.get('issues/ISS-1')?.deleted, true)
  undo()
  await turn(3)
  page.close()
  const next = await openPage(server, browser)
  await turn(30)
  if (next.questions()[0]) next.answer(next.questions()[0]!.id, true, numbered(7))
  await turn(30)
  assert.deepEqual(everywhere(server)['Old title']?.[2], ['said before'])
})

test('without storage on the device a change that the server turns down goes back to the saved value, and work doesn’t wait for it', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser(), { restore: false })
  const { mutate } = server
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-1' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  page.change('issues', 'ISS-1', { title: 'New title' })
  await turn(2)
  const landed = page.client.landing('issues', 'ISS-1')
  await turn(30)
  assert.deepEqual([await Promise.race([landed, turn(9).then(() => 'still waits')]), page.find('issues', 'ISS-1')?.['title'], page.client.pendingCount()], [false, 'Old title', 0])
})

for (const use of [true, false]) test(`an item moved under a new one, deleted and brought back, ${use ? 'follows it to its new number' : 'stays without a parent after “Discard”'}`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  make(page, 'ISS-2', 'Mine')
  await turn(3)
  page.change('issues', 'ISS-1', { parent: 'ISS-2' })
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  undo()
  theirsOn(server, 'ISS-2')
  server.theirs('issues', 'ISS-1', { status: 'started' })
  await turn(3)
  page.net.hold = false
  await turn(30)
  page.hear('issues', 'ISS-1')
  await turn(3)
  page.answer(page.questions()[0]!.id, use, numbered(7))
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-1')?.['status'], server.get('issues', 'ISS-1')?.['parent'] ?? null, server.rows.get('issues/ISS-1')?.deleted, page.questions(), page.client.pendingCount()], ['started', use ? 'ISS-7' : null, false, [], 0])
})

const reloadedBeforeTheAnswer = async (server: Server, own: boolean, words: readonly string[]) => {
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  await turn(20)
  first.net.fates.push(own ? 'landed' : 'cut')
  make(first, 'ISS-2', 'Mine')
  for (const text of words) {
    first.say('ISS-2', text)
    await turn(2)
  }
  await turn(6)
  first.close()
  assert.equal(!!server.get('issues', 'ISS-2'), own)
  if (!own) theirsOn(server, 'ISS-2')
  return openPage(server, browser, { status: 503 })
}

for (const words of [['created'], ['created', 'mine 1']]) for (const early of [true, false]) for (const others of ['leave it as it is', 'change it', 'write on it'] as const) test(`a new item saved just before a reload, others ${others}: ${words.length} waiting and two later words are saved once and in order, the answer ${early ? 'before' : 'after'} the person writes`, async () => {
  const server = seeded()
  const page = await reloadedBeforeTheAnswer(server, true, words)
  if (others === 'change it') server.theirs('issues', 'ISS-2', { status: 'started' })
  if (others === 'write on it') { server.put('activity', { id: 'ISS-2', value: [{ id: 'act-theirs', text: 'theirs' }] }); page.hear('activity', 'ISS-2'); await turn(3) }
  if (early) { page.net.status = 200; await turn(40) }
  page.say('ISS-2', 'mine 2')
  await turn(3)
  page.say('ISS-2', 'mine 3')
  await turn(3)
  page.net.status = 200
  await turn(60)
  assert.deepEqual(saidOn(server, 'ISS-2'), [...(others === 'write on it' ? ['theirs'] : []), ...words, 'mine 2', 'mine 3'])
  assert.deepEqual([server.get('issues', 'ISS-2')?.['title'], server.get('issues', 'ISS-2')?.['status'], page.questions(), page.client.pendingCount()], ['Mine', others === 'change it' ? 'started' : 'backlog', [], 0])
})

for (const use of [true, false]) test(`a new item whose number somebody else took before a reload: what the person writes on theirs stays there, and “${use ? 'Create as new' : 'Discard'}” takes only the waiting words`, async () => {
  const server = seeded()
  const page = await reloadedBeforeTheAnswer(server, false, ['created', 'mine 1'])
  assert.deepEqual([page.find('issues', 'ISS-2')?.['title'], page.state().activity['ISS-2'] ?? []], ['Someone else’s', []])
  page.say('ISS-2', 'mine 2')
  await turn(3)
  page.net.status = 200
  await turn(60)
  assert.deepEqual([saidOn(server, 'ISS-2'), page.questions().map(q => q.kind)], [['mine 2'], ['taken']])
  page.answer(page.questions()[0]!.id, use, numbered(7))
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-2'), saidOn(server, 'ISS-7'), page.questions(), page.client.pendingCount()], [['mine 2'], use ? ['created', 'mine 1'] : [], [], 0])
})

for (const saved of [true, false]) for (const others of ['nobody else writes', 'somebody else edits the item'] as const) for (const reloads of [1, 2]) test(`three comments written without a connection on ${saved ? 'a saved' : 'a new'} item, ${reloads === 1 ? 'a reload' : 'two reloads'} before the third, ${others}: all are shown and saved in order`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const id = saved ? 'ISS-1' : 'ISS-2'
  const shown = () => (page.state().activity[id] ?? []).map(x => x['text'])
  let page = await openPage(server, browser, { status: 503 })
  if (!saved) page.add('issues', { id, title: 'Made', status: 'backlog' })
  for (const text of ['first', 'second']) { page.say(id, text); await turn(3) }
  for (let i = 0; i < reloads; i++) {
    page.close()
    page = await openPage(server, browser, { status: 503 })
    assert.deepEqual(shown(), ['first', 'second'])
  }
  if (others !== 'nobody else writes') server.theirs('issues', saved ? id : 'ISS-1', { priority: 'high' })
  page.say(id, 'third')
  await turn(3)
  page.net.status = 200
  await turn(40)
  assert.deepEqual([shown(), saidOn(server, id), page.client.pendingCount(), page.questions()], [['first', 'second', 'third'], ['first', 'second', 'third'], 0, []])
})

const commentsAfterReload = async () => {
  const server = seeded()
  const browser = makeBrowser()
  const before = await openPage(server, browser, { status: 503 })
  for (const text of ['first', 'second']) { before.say('ISS-1', text); await turn(3) }
  before.close()
  const page = await openPage(server, browser, { status: 503 })
  const said = () => (page.state().activity['ISS-1'] ?? []).map(x => x['text'])
  const unsay = (text: string) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': page.state().activity['ISS-1']!.filter(x => x['text'] !== text) } })
  return { server, browser, page, said, unsay }
}

for (const how of ['is turned down', 'is saved without an answer', 'is deleted by its writer'] as const) for (const third of [false, true]) test(`of two comments kept over a reload the first ${how}${third ? ', and a third is written' : ''}: the saved list is right`, async () => {
  const { server, page, said, unsay } = await commentsAfterReload()
  assert.deepEqual(said(), ['first', 'second'])
  if (how === 'is deleted by its writer') unsay('first')
  if (third) page.say('ISS-1', 'third')
  await turn(3)
  const { mutate } = server
  if (how === 'is turned down') {
    let turned = false
    server.mutate = list => list.flatMap(m => { if (m.collection !== 'activity' || turned) return mutate([m]); turned = true; return [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] }) as ReturnType<typeof mutate>
  }
  if (how === 'is saved without an answer') page.net.fates.push('landed, 503')
  page.net.status = 200
  await turn(40)
  const first = how === 'is saved without an answer' ? ['first'] : []
  assert.deepEqual([saidOn(server, 'ISS-1'), said(), page.client.pendingCount()], [[...first, 'second', ...(third ? ['third'] : [])], [...first, 'second', ...(third ? ['third'] : [])], 0])
})

test('comments kept over a reload are saved once each when the page closes while they are sent', async () => {
  const { server, browser, page } = await commentsAfterReload()
  page.say('ISS-1', 'third')
  await turn(3)
  page.net.fates.push('answered', 'landed')
  page.net.status = 200
  await turn(20)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount() > 0], [['first'], true])
  page.close()
  const next = await openPage(server, browser)
  await turn(40)
  next.tick()
  assert.deepEqual([saidOn(server, 'ISS-1'), next.client.pendingCount(), browser.keep()], [['first', 'second', 'third'], 0, []])
})

test('comments kept over a reload stay in order when a second tab takes them over and writes one more', async () => {
  const { server, browser, page } = await commentsAfterReload()
  const other = await openPage(server, browser, { status: 503 })
  page.close()
  await turn(6)
  other.say('ISS-1', 'third')
  await turn(3)
  other.net.status = 200
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), other.client.pendingCount()], [['first', 'second', 'third'], 0])
})

test('comments kept over a reload are all saved when the device has no room for one more', async () => {
  const { server, browser, page } = await commentsAfterReload()
  page.tick()
  browser.full.total = [...browser.map.values()].join('').length
  page.say('ISS-1', 'third')
  await turn(3)
  page.tick()
  page.net.status = 200
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['first', 'second', 'third'], 0])
})

const unsay = (page: Page, issue: string, ...texts: string[]) => {
  const left = (page.state().activity[issue] ?? []).filter(x => !texts.includes(String(x['text'])))
  page.store.update({ activity: { ...page.state().activity, [issue]: left } })
}
const saidBefore = (alone: boolean) => {
  const server = seeded()
  if (!alone) server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'act-zero', text: 'zero' }] } }])
  return { server, zero: alone ? [] : ['zero'] }
}

for (const alone of [true, false]) for (const [what, order, want] of [
  ['deleted before the reload', ['say one', 'unsay one', 'reload'], []],
  ['deleted after a reload', ['say one', 'reload', 'unsay one', 'reload'], []],
  ['the first of two deleted', ['say one', 'say two', 'unsay one', 'reload'], ['two']],
  ['the first of two deleted after a reload', ['say one', 'say two', 'reload', 'unsay one', 'reload'], ['two']],
  ['deleted, then a third written', ['say one', 'say two', 'unsay one', 'say three', 'reload'], ['two', 'three']],
  ['deleted between two reloads, then a third written', ['say one', 'say two', 'reload', 'unsay two', 'reload', 'say three', 'reload'], ['one', 'three']],
  ['deleted while a second tab takes over', ['say one', 'say two', 'unsay one', 'handover'], ['two']],
  ['deleted in the tab that took over', ['say one', 'say two', 'handover', 'unsay one', 'reload'], ['two']],
] as const) test(`a comment that waits, ${what}${alone ? '' : ', beside a saved one'}: what was deleted stays deleted and all others are saved`, async () => {
  const { server, zero } = saidBefore(alone)
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  for (const step of order) {
    const [does, text] = step.split(' ')
    if (does === 'say') page.say('ISS-1', text!)
    if (does === 'unsay') {
      assert.ok(page.state().activity['ISS-1']?.some(x => x['text'] === text), `${text} is on the page before it is deleted`)
      unsay(page, 'ISS-1', text!)
    }
    if (does === 'reload') { page.close(); page = await openPage(server, browser, { hold: true }) }
    if (does === 'handover') { const next = await openPage(server, browser, { hold: true }); page.close(); await turn(10); page = next }
    await turn(3)
  }
  page.net.hold = false
  await turn(60)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.state().activity['ISS-1']?.map(x => x['text']) ?? [], page.client.pendingCount(), page.questions()], [[...zero, ...want], [...zero, ...want], 0, []])
  assert.equal(server.log.some(({ data }) => JSON.stringify(data).includes('"one"')), (want as readonly string[]).includes('one'), 'what was deleted before the page went is not sent by the next one')
})

for (const all of [false, true]) test(`words set apart because somebody took the number stay when the person deletes ${all ? 'every comment' : 'a comment'} on the other item`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.hold = true
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  first.say('ISS-2', 'said on mine')
  await turn(3)
  first.close()
  theirsOn(server, 'ISS-2')
  server.mutate([{ mutationId: 'their-list', op: 'put', collection: 'activity', id: 'ISS-2', data: { value: [{ id: 'act-t1', text: 't1' }, ...(all ? [] : [{ id: 'act-t2', text: 't2' }])] } }])
  let page = await openPage(server, browser, { hold: true })
  assert.equal(page.find('issues', 'ISS-2')?.['title'], 'Someone else’s')
  unsay(page, 'ISS-2', 't1')
  await turn(3)
  page.tick()
  assert.ok(JSON.stringify(browser.keep()).includes('said on mine'))
  page.close()
  page = await openPage(server, browser)
  await turn(30)
  assert.deepEqual(page.questions().map(q => [q.kind, q.mine['title']]), [['taken', 'Mine']])
  page.answer(page.questions()[0]!.id, true, () => 'ISS-7')
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-7')?.['title'], saidOn(server, 'ISS-7')], ['Mine', ['said on mine']])
})

test('a comment deleted on a new item whose number somebody took is not saved with it', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  page.say('ISS-2', 'one')
  page.say('ISS-2', 'two')
  await turn(3)
  unsay(page, 'ISS-2', 'one')
  await turn(3)
  theirsOn(server, 'ISS-2')
  page.net.hold = false
  await turn(30)
  page.answer(page.questions()[0]!.id, true, () => 'ISS-7')
  await turn(30)
  assert.deepEqual([server.get('issues', 'ISS-7')?.['title'], saidOn(server, 'ISS-7')], ['Mine', ['two']])
})

test('comments that wait come back with an Undo and stay over a reload', async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.say('ISS-1', 'one')
  page.say('ISS-1', 'two')
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  undo()
  await turn(3)
  page.close()
  page = await openPage(server, browser)
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['one', 'two'], 0])
})

test('a comment somebody else writes in between stays when the person deletes one that waits', async () => {
  const { server } = saidBefore(false)
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.say('ISS-1', 'one')
  await turn(3)
  unsay(page, 'ISS-1', 'one')
  await turn(3)
  page.close()
  server.mutate([{ mutationId: 'their-list', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'act-zero', text: 'zero' }, { id: 'act-t1', text: 't1' }] } }])
  page = await openPage(server, browser)
  await turn(30)
  page.tick()
  assert.deepEqual([saidOn(server, 'ISS-1'), browser.keep()], [['zero', 't1'], []])
})

type Words = { id: string; text?: string; replies?: Words[]; reactions?: Record<string, string[]>; edited?: true }
const listOn = (server: Server) => (server.get('activity', 'ISS-1')?.['value'] ?? []) as Words[]
const theirList = (server: Server, fn: (list: Words[]) => Words[]) => { server.mutate([{ mutationId: `others-${++clock}`, op: 'put', collection: 'activity', id: 'ISS-1', data: { value: fn(copy(listOn(server))) } }]) }
const write = (page: Page, fn: (list: Words[]) => Words[]) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': fn((page.state().activity['ISS-1'] ?? []) as Words[]) as Data[] } })
const onZero = (change: (one: Words) => Words) => (list: Words[]) => list.map(one => (one.id === 'zero' ? change(one) : one))
const withZero = () => {
  const server = seeded()
  server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', text: 'zero', replies: [], reactions: { up: ['them'] } }] } }])
  return server
}
const replied = (id: string) => (one: Words): Words => ({ ...one, replies: [...one.replies ?? [], { id, text: id }] })
const reacted = (who: string) => (one: Words): Words => ({ ...one, reactions: { ...one.reactions, up: [...one.reactions?.['up'] ?? [], who] } })
const unwritten = (list: Words[]) => list.filter(one => one.id !== 'zero')
const theirWord = (list: Words[]) => [...list, { id: 'theirs', text: 'theirs' }]

const MEANWHILE: Record<string, { mine: (list: Words[]) => Words[]; others: (list: Words[]) => Words[]; want: unknown }> = {
  'a comment, others comment': { mine: list => [...list, { id: 'mine', text: 'mine' }], others: theirWord, want: ['zero', 'theirs', 'mine'] },
  'a comment, others delete another': { mine: list => [...list, { id: 'mine', text: 'mine' }], others: unwritten, want: ['mine'] },
  'a delete, others comment': { mine: unwritten, others: theirWord, want: ['theirs'] },
  'an edit, others comment': { mine: onZero(one => ({ ...one, text: 'edited', edited: true })), others: theirWord, want: ['edited', 'theirs'] },
  'an edit, others edit the same comment': { mine: onZero(one => ({ ...one, text: 'edited', edited: true })), others: onZero(one => ({ ...one, text: 'their edit' })), want: ['edited'] },
  'an edit, others delete that comment': { mine: onZero(one => ({ ...one, text: 'edited', edited: true })), others: unwritten, want: [] },
  'a reply, others reply': { mine: onZero(replied('mine')), others: onZero(replied('theirs')), want: ['zero > theirs, mine'] },
  'a reply, others delete that comment': { mine: onZero(replied('mine')), others: list => theirWord(unwritten(list)), want: ['theirs', 'mine'] },
  'a reaction, others react': { mine: onZero(reacted('me')), others: onZero(reacted('you')), want: ['zero + them, you, me'] },
  'a reaction, others delete that comment': { mine: onZero(reacted('me')), others: unwritten, want: [] },
}
const inWords = (list: Words[]) => list.map(one => `${one.text}${one.replies?.length ? ` > ${one.replies.map(x => x.text).join(', ')}` : ''}${(one.reactions?.['up']?.length ?? 0) > 1 ? ` + ${one.reactions!['up']!.join(', ')}` : ''}`)

for (const [what, { mine, others, want }] of Object.entries(MEANWHILE)) for (const heard of [false, true]) test(`${what} while it waits${heard ? ', and the page hears of it' : ''}: what each of them did holds`, async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  write(page, mine)
  await turn(3)
  theirList(server, others)
  if (heard) { page.hear('activity', 'ISS-1'); await turn(3); assert.deepEqual(inWords(page.state().activity['ISS-1'] as Words[]), want) }
  page.net.hold = false
  await turn(30)
  assert.deepEqual([inWords(listOn(server)), inWords((page.state().activity['ISS-1'] ?? []) as Words[]), page.client.pendingCount()], [want, want, 0])
})

for (const closes of [false, true]) for (const then of ['deleted', 'edited'] as const) test(`a comment saved without an answer and ${then} by somebody else stays ${then}${closes ? ' after a reload' : ''}`, async () => {
  const server = withZero()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.fates.push(closes ? 'landed' : 'landed, 503')
  page.net.status = 503
  page.say('ISS-1', 'mine')
  await turn(1)
  for (let i = 0; i < 20 && !saidOn(server, 'ISS-1').includes('mine'); i++) await turn(1)
  theirList(server, list => (then === 'deleted' ? list.filter(one => one.text !== 'mine') : list.map(one => (one.text === 'mine' ? { ...one, text: 'their edit' } : one))))
  if (closes) { page.close(); page = await openPage(server, browser) }
  page.net.status = 200
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [then === 'deleted' ? ['zero'] : ['zero', 'their edit'], 0])
})

for (const gone of ['issue', 'list'] as const) for (const reload of [false, true]) test(`a comment that waits while others delete the ${gone}${reload ? ', sent after a reload' : ''}: it is saved alone and older comments stay deleted`, async () => {
  const server = withZero()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.say('ISS-1', 'mine')
  await turn(3)
  server.mutate([{ mutationId: 'gone-list', op: 'delete', collection: 'activity', id: 'ISS-1' }, ...(gone === 'issue' ? [{ mutationId: 'gone-issue', op: 'delete' as const, collection: 'issues', id: 'ISS-1' }] : [])])
  if (reload) { page.close(); page = await openPage(server, browser, { hold: true }) }
  page.net.hold = false
  await turn(30)
  assert.deepEqual([saidOn(server, 'ISS-1'), !!server.rows.get('issues/ISS-1')?.deleted, page.questions(), page.client.pendingCount()], [['mine'], gone === 'issue', [], 0])
})

test('deleting one’s only comment on an item with an entry of the server keeps what others wrote meanwhile', async () => {
  const server = withZero()
  server.mutate([{ mutationId: 'channels:act', op: 'put', collection: 'activity', id: 'act-server', data: { issue: 'ISS-1', kind: 'comment', who: 'legan', text: 'from the server', at: '2026-12-24T10:00:00.000Z' } }])
  const page = await openPage(server, makeBrowser())
  assert.deepEqual((page.state().activity['ISS-1'] ?? []).map(x => x['text']).toSorted(), ['from the server', 'zero'])
  page.net.hold = true
  write(page, unwritten)
  await turn(3)
  theirList(server, theirWord)
  page.net.hold = false
  await turn(30)
  assert.deepEqual([saidOn(server, 'ISS-1'), server.rows.get('activity/act-server')?.deleted, page.client.pendingCount()], [['theirs'], false, 0])
})

test('a delete that waits while others delete the whole list makes no list again', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  write(page, unwritten)
  await turn(3)
  server.mutate([{ mutationId: 'gone-list', op: 'delete', collection: 'activity', id: 'ISS-1' }])
  page.net.hold = false
  await turn(30)
  assert.deepEqual([server.rows.get('activity/ISS-1')?.deleted, page.client.pendingCount(), page.client.busy()], [true, 0, false])
})

test('a comment that meets another one each time it is sent is kept until it is saved', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  const { mutate } = server
  let n = 0
  server.mutate = list => { if (list.some(m => m.collection === 'activity' && !m.mutationId.startsWith('seed')) && n < 30) mutate([{ mutationId: `busy-${++n}`, op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [...listOn(server), { id: `busy-${n}`, text: `busy ${n}` }] } }]); return mutate(list) }
  page.say('ISS-1', 'mine')
  await turn(12)
  assert.equal(page.client.busy(), true)
  for (let i = 0; i < 400 && page.client.pendingCount(); i++) await turn(3)
  assert.deepEqual([listOn(server).length, saidOn(server, 'ISS-1').at(-1), page.client.pendingCount()], [32, 'mine', 0])
})

test('comments written offline take one request each when nobody else writes', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  for (let i = 0; i < 10; i++) { page.say('ISS-1', `c${i}`); await turn(2) }
  const before = page.posts.length
  page.net.hold = false
  await turn(60)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['zero', ...Array.from({ length: 10 }, (_, i) => `c${i}`)], 0])
  assert.ok(page.posts.length - before <= 11, String(page.posts.length - before))
})

test('others’ comments stay when the person comments after an Undo that still waits', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.change('projects', 'p-1', { name: 'New name' })
  await turn(3)
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(3)
  undo()
  await turn(3)
  theirList(server, theirWord)
  page.say('ISS-1', 'mine')
  await turn(3)
  page.net.hold = false
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.questions(), page.client.pendingCount()], [['zero', 'theirs', 'mine'], [], 0])
})

for (const has of ['an older copy', 'no list at all', 'a deleted list'] as const) test(`a comment is saved when the server now has ${has}, and the page shows what the server has`, async () => {
  const server = withZero()
  theirList(server, theirWord)
  const page = await openPage(server, makeBrowser())
  if (has === 'an older copy') server.rows.set('activity/ISS-1', { data: { value: [{ id: 'zero', text: 'zero' }] }, rev: 1, deleted: false })
  else if (has === 'a deleted list') server.rows.set('activity/ISS-1', { data: {}, rev: 1, deleted: true })
  else server.rows.delete('activity/ISS-1')
  const before = page.posts.length
  page.say('ISS-1', 'mine')
  await turn(60)
  const want = has === 'an older copy' ? ['zero', 'mine'] : ['mine']
  assert.deepEqual([saidOn(server, 'ISS-1'), page.state().activity['ISS-1']?.map(x => x['text']), page.client.pendingCount(), page.posts.length - before], [want, want, 0, 2])
})

const ownPosts = (page: Page) => page.posts.flat().filter(m => m.collection === 'activity')

for (const how of ['in order', 'and somebody else writes before', 'and the first arrives last', 'and somebody else deletes the list before', 'and somebody else deletes the list between'] as const) test(`three comments and an edit, then the page closes while the first is on its way, ${how}: the closing page sends them all and each is saved once`, async () => {
  const server = withZero()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.fates.push('cut', 'cut')
  const gone = () => { server.mutate([{ mutationId: 'gone-list', op: 'delete', collection: 'activity', id: 'ISS-1' }]) }
  page.say('ISS-1', 'one')
  await turn(3)
  assert.equal(page.late.length, 1)
  page.say('ISS-1', 'two')
  page.say('ISS-1', 'three')
  write(page, onZero(one => ({ ...one, text: 'edited' })))
  await turn(3)
  page.posts.length = 0
  await Promise.race([page.client.closing(), turn(3)])
  assert.equal(ownPosts(page).length, 4)
  const [first, last] = page.late as [() => void, () => void]
  if (how === 'and somebody else writes before') theirList(server, theirWord)
  if (how === 'and somebody else deletes the list before') gone()
  if (how !== 'and the first arrives last') first()
  if (how === 'and somebody else deletes the list between') gone()
  last()
  if (how === 'and the first arrives last') first()
  const landed = saidOn(server, 'ISS-1')
  if (how === 'in order' || how === 'and the first arrives last') assert.deepEqual(landed, ['edited', 'one', 'two', 'three'])
  if (how === 'and somebody else writes before') assert.deepEqual(landed, ['zero', 'theirs'])
  if (how.includes('deletes')) assert.deepEqual(landed, [])
  page.close()
  const next = await openPage(server, browser)
  await turn(40)
  const want = { 'in order': ['edited', 'one', 'two', 'three'], 'and the first arrives last': ['edited', 'one', 'two', 'three'], 'and somebody else writes before': ['edited', 'theirs', 'one', 'two', 'three'], 'and somebody else deletes the list before': ['one', 'two', 'three'], 'and somebody else deletes the list between': ['two', 'three'] }[how]
  assert.deepEqual([saidOn(server, 'ISS-1'), next.state().activity['ISS-1']?.map(x => x['text']), next.questions(), next.client.pendingCount()], [want, want, [], 0])
})

test('comments a closing page has sent are saved once when the page stays open after all', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.say('ISS-1', 'one')
  await turn(3)
  page.say('ISS-1', 'two')
  await turn(3)
  page.net.hold = false
  await page.client.closing()
  await page.client.closing()
  page.say('ISS-1', 'three')
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['zero', 'one', 'two', 'three'], 0])
  assert.equal(server.log.filter(e => e.k === 'activity/ISS-1').length, 4)
})

const keptIn = (browser: Browser) => browser.keep().flatMap(([, text]) => (JSON.parse(text) as { changes: Data[] }).changes)

test('an edit alone is kept with its words, and an empty entry of an earlier version is not sent', async () => {
  const server = withZero()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.fates.push('cut')
  write(page, onZero(one => ({ ...one, text: 'edited' })))
  await turn(3)
  assert.equal(page.late.length, 1)
  page.close()
  assert.deepEqual(keptIn(browser).map(change => (change['data'] as { value: Words[] }).value.map(one => one.text)), [['edited']])
  browser.map.clear()
  browser.map.set('legan.drafts.changes.acct_1.older', JSON.stringify({ format: 1, changes: [{ id: 'm-older', turn: 0, at: Date.now(), op: 'put', collection: 'activity', record: 'ISS-1', data: { value: [] }, from: {} }] }))
  const next = await openPage(server, browser)
  await turn(20)
  assert.deepEqual([ownPosts(next), next.client.pendingCount(), browser.keep()], [[], 0, []])
})

for (const alone of [true, false]) {
  const saved = () => {
    const server = seeded()
    server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', kind: 'comment', text: 'zero' }, ...(alone ? [] : [{ id: 'other', kind: 'comment', text: 'other' }])] } }])
    return server
  }
  const rest = alone ? [] : ['other']
  const beside = alone ? 'the only one' : 'one of two'

  for (const reloads of [1, 2]) test(`deleting a saved comment, ${beside}, holds after ${reloads} reload${reloads > 1 ? 's' : ''} without a connection`, async () => {
    const server = saved()
    const browser = makeBrowser()
    let page = await openPage(server, browser)
    page.net.hold = true
    write(page, unwritten)
    await turn(3)
    for (let i = 0; i < reloads; i++) {
      page.close()
      assert.equal(keeps(browser, 'text'), false, 'no words of the comment are kept')
      page = await openPage(server, browser, { hold: true })
      assert.deepEqual((page.state().activity['ISS-1'] ?? []).map(x => x['text']), rest)
    }
    page.net.hold = false
    await turn(30)
    page.tick()
    assert.deepEqual([saidOn(server, 'ISS-1'), (page.state().activity['ISS-1'] ?? []).map(x => x['text']), page.client.pendingCount(), page.questions(), browser.keep()], [rest, rest, 0, [], []])
  })

  for (const fate of ['cut', 'landed'] as const) test(`deleting a saved comment, ${beside}, holds when the page ends before the answer (${fate === 'cut' ? 'nothing arrived' : 'it arrived'})`, async () => {
    const server = saved()
    const browser = makeBrowser()
    const page = await openPage(server, browser)
    page.net.fates.push(fate)
    write(page, unwritten)
    await turn(3)
    page.tick()
    page.crash()
    if (fate === 'landed') { assert.deepEqual(saidOn(server, 'ISS-1'), rest); theirList(server, theirWord) }
    const next = await openPage(server, browser)
    await turn(30)
    const want = fate === 'landed' ? [...rest, 'theirs'] : rest
    assert.deepEqual([saidOn(server, 'ISS-1'), next.client.pendingCount(), next.questions()], [want, 0, []])
  })

  test(`a delete kept over a reload, ${beside}, holds with a comment, a delete of the same one and a comment after it by others and oneself`, async () => {
    for (const theyDelete of [false, true]) {
      const server = saved()
      const browser = makeBrowser()
      let page = await openPage(server, browser)
      page.net.hold = true
      write(page, unwritten)
      await turn(3)
      page.close()
      theirList(server, list => theirWord(theyDelete ? unwritten(list) : list))
      page = await openPage(server, browser, { hold: true })
      page.say('ISS-1', 'mine')
      await turn(3)
      page.close()
      page = await openPage(server, browser)
      await turn(40)
      assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount(), page.questions()], [[...rest, 'theirs', 'mine'], 0, []])
    }
  })

  test(`a comment deleted while its request was on its way, ${beside}, stays deleted after a reload`, async () => {
    for (const lands of ['before', 'after', 'never'] as const) {
      const server = saved()
      const browser = makeBrowser()
      const page = await openPage(server, browser)
      page.net.fates.push('cut')
      page.say('ISS-1', 'mine')
      await turn(3)
      assert.equal(page.late.length, 1)
      write(page, list => list.filter(one => one.text !== 'mine'))
      await turn(3)
      page.close()
      if (lands === 'before') page.late[0]!()
      const next = await openPage(server, browser)
      await turn(30)
      if (lands === 'after') page.late[0]!()
      assert.deepEqual([lands, saidOn(server, 'ISS-1'), next.client.pendingCount()], [lands, ['zero', ...rest], 0])
    }
  })
}

test('a delete kept over a reload stays with its account, takes no words, and goes when it logs out, as a title does', async () => {
  for (const what of ['title', 'delete'] as const) for (const how of ['logs out here', 'is logged out by the server'] as const) {
    const server = withZero()
    const browser = makeBrowser()
    const page = await openPage(server, browser)
    page.net.hold = true
    if (what === 'title') page.change('issues', 'ISS-1', { title: 'New' })
    else write(page, unwritten)
    await turn(3)
    page.close()
    assert.match(browser.keep().map(([key]) => key).join(), /^legan\.drafts\.changes\.acct_1\.[^,]+$/)
    const other = await openPage(server, browser, { account: 'acct_2' })
    await turn(20)
    assert.deepEqual([saidOn(server, 'ISS-1'), server.get('issues', 'ISS-1')?.['title'], other.client.pendingCount()], [['zero'], 'Old title', 0])
    other.close()
    if (how === 'logs out here') forgetDrafts(browser.storage as never, 'acct_1')
    else {
      browser.map.set('legan.left.acct_1', String(Date.now()))
      await sweepDrafts(browser.storage as never, null, { query: async () => ({ held: [] }) } as never, null)
    }
    assert.deepEqual([what, how, browser.keep()], [what, how, []])
  }
})

for (const alone of [true, false]) test(`a comment written and deleted while another change is on its way never reaches the server, on an open page${alone ? '' : ' with a saved one'}, nor does a reply to it`, async () => {
  const server = alone ? seeded() : withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  page.change('projects', 'p-1', { name: 'New name' })
  await turn(3)
  write(page, list => [...list, { id: 'one', text: 'one' }])
  write(page, list => [...list, { id: 'two', text: 'two' }])
  write(page, list => list.map(one => (one.id === 'one' ? replied('reply')(one) : one)))
  await turn(3)
  write(page, list => list.filter(one => one.id !== 'one'))
  await turn(3)
  page.net.hold = false
  await turn(40)
  const want = [...(alone ? [] : ['zero']), 'two']
  assert.deepEqual([saidOn(server, 'ISS-1'), page.state().activity['ISS-1']?.map(x => x['text']), page.client.pendingCount()], [want, want, 0])
  assert.equal(server.log.some(({ data }) => /"(one|reply)"/.test(JSON.stringify(data))), false)
})

test('a comment written, deleted and written again with the same text and id is saved', async () => {
  const server = withZero()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  const one = { id: 'one', text: 'one' }
  write(page, list => [...list, one])
  await turn(3)
  write(page, list => list.filter(x => x.id !== 'one'))
  await turn(3)
  write(page, list => [...list, one])
  await turn(3)
  page.net.hold = false
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['zero', 'one'], 0])
})

test('a comment deleted while its first request is on its way stays deleted, whatever that request brings', async () => {
  for (const fate of ['landed, 503', 'answered'] as const) {
    const server = withZero()
    const page = await openPage(server, makeBrowser())
    page.net.fates.push(fate)
    write(page, list => [...list, { id: 'one', text: 'one' }])
    write(page, list => list.filter(x => x.id !== 'one'))
    await turn(40)
    assert.deepEqual([fate, saidOn(server, 'ISS-1'), page.state().activity['ISS-1']?.map(x => x['text']), page.client.pendingCount()], [fate, ['zero'], ['zero'], 0])
  }
})

test('undoing the delete of a comment that waits keeps it over a reload', async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.say('ISS-1', 'one')
  await turn(3)
  const before = page.state().activity
  unsay(page, 'ISS-1', 'one')
  await turn(3)
  page.store.update({ activity: before })
  await turn(3)
  page.close()
  page = await openPage(server, browser)
  await turn(40)
  assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount()], [['one'], 0])
})

const mineSays = (page: Page, id: string, text: string, more: Data = {}) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': [...(page.state().activity['ISS-1'] ?? []), { id, kind: 'comment', who: 'me', text, replies: [], attach: [], ...more }] } })

test('what waits names a deleted comment, a written one, and only what is still to be done', async () => {
  const server = seeded()
  server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', kind: 'comment', text: 'zero' }] } }])
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  const waits = () => page.client.waiting().map(({ collection, id }) => `${collection} ${id}`)
  page.net.hold = true
  write(page, unwritten)
  await turn(3)
  assert.deepEqual(waits(), ['deletedComments ISS-1'])
  page.close()
  page = await openPage(server, browser, { hold: true })
  assert.deepEqual(waits(), ['deletedComments ISS-1'])
  mineSays(page, 'c1', 'mine')
  await turn(3)
  assert.deepEqual(waits(), ['deletedComments ISS-1', 'comments ISS-1'])
  page.net.hold = false
  await turn(30)
  assert.deepEqual(waits(), [])
})

for (const [what, make, ends] of [
  ['a comment', p => mineSays(p, 'c1', 'mine'), false],
  ['a deleted comment', p => write(p, unwritten), false],
  ['a title', p => p.change('issues', 'ISS-1', { title: 'New' }), false],
  ['a new item', p => p.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' }), false],
  ['an edit of a comment', p => write(p, onZero(one => ({ ...one, text: 'edited' }))), false],
  ['a comment and an edit of another', p => { mineSays(p, 'c1', 'mine'); write(p, onZero(one => ({ ...one, text: 'edited' }))) }, false],
  ['a deleted item', p => p.drop('projects', 'p-1'), true],
  ['a comment on a device without room', (p, b) => { b.full.at = 10; mineSays(p, 'c1', 'mine') }, true],
] as [string, (page: Page, browser: Browser) => void, boolean][]) test(`${what} that waits ${ends ? 'lasts only as long as its page' : 'is kept on the device'}, and the page knows it`, async () => {
  const server = withZero()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  assert.equal(page.client.endsWithPage(), false)
  page.net.hold = true
  make(page, browser)
  await turn(3)
  const said = [page.client.pendingCount() > 0, page.client.endsWithPage()]
  page.crash()
  assert.deepEqual(said, [true, ends])
})

const zeroSaid = () => {
  const server = seeded()
  server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', kind: 'comment', who: 'me', text: 'zero' }] } }])
  return server
}
function turnsDown(server: Server, reason = 'too_large', max = Infinity) {
  const { mutate } = server
  let n = 0
  server.mutate = list => list.flatMap(m => (m.collection === 'activity' && n++ < max ? [{ mutationId: m.mutationId, status: 'refused' as const, reason, message: 'Said by the server' } as never] : mutate([m]))) as ReturnType<typeof mutate>
}
const toldOf = (page: Page) => page.questions().map(q => [q.kind, q.said?.what, q.said?.why, ((q.mine['value'] as Data[] | undefined) ?? []).map(x => x['text']).join(), q.theirs])
const waitFor = async (done: () => boolean) => { for (let i = 0; i < 60 && !done(); i++) await turn(1) }

for (const [how, why] of [['too_large', 'long'], ['server_owned', 'other'], ['as a batch', 'other']] as const) test(`a comment turned down (${how}) is told with its words, and they stay over a reload until the person dismisses them`, async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  if (how === 'as a batch') page.net.fates.push('turned down')
  else turnsDown(server, how, 1)
  mineSays(page, 'c1', 'Words to keep')
  await turn(30)
  const want = [['refused', 'comment', why, 'Words to keep', null]]
  assert.deepEqual([toldOf(page), saidOn(server, 'ISS-1'), page.state().activity['ISS-1']!.map(x => x['text']), page.client.pendingCount()], [want, ['zero'], ['zero'], 0])
  page.close()
  assert.equal(JSON.stringify(browser.keep()).includes('Said by the server'), false)
  page = await openPage(server, browser)
  await turn(20)
  assert.deepEqual([toldOf(page), page.posts.flat().filter(m => m.collection === 'activity')], [want, []])
  page.answer(page.questions()[0]!.id, false)
  page.tick()
  assert.deepEqual([page.questions(), browser.keep()], [[], []])
})

test('a kept comment turned down after a reload is told with its words', async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.hold = true
  mineSays(first, 'c1', 'Words to keep')
  await turn(3)
  first.close()
  turnsDown(server)
  const page = await openPage(server, browser)
  await turn(30)
  assert.deepEqual([toldOf(page), page.client.pendingCount()], [[['refused', 'comment', 'long', 'Words to keep', null]], 0])
})

test('a turned-down comment is told once, with the words the person last gave it, and not at all when they deleted it', async () => {
  for (const [then, want] of [['edits', ['comment', 'Newest words']], ['deletes', null]] as const) {
    const server = zeroSaid()
    const page = await openPage(server, makeBrowser())
    page.net.hold = true
    mineSays(page, 'c1', 'First words')
    await turn(3)
    const mine = (fn: (one: Data) => Data[]) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': page.state().activity['ISS-1']!.flatMap(one => (one['id'] === 'c1' ? fn(one) : [one])) } })
    mine(one => (then === 'edits' ? [{ ...one, text: 'Newest words', edited: true }] : []))
    await turn(3)
    turnsDown(server, 'too_large', 1)
    page.net.hold = false
    await turn(40)
    assert.deepEqual([page.questions().map(q => [q.said?.what, (q.mine['value'] as Data[])[0]!['text']]), page.client.pendingCount()], [want ? [want] : [], 0])
  }
})

test('two comments turned down are told one by one, and what was saved between them stays saved', async () => {
  const server = zeroSaid()
  const { mutate } = server
  const page = await openPage(server, makeBrowser())
  server.mutate = list => list.flatMap(m => (m.collection === 'activity' && JSON.stringify(m.data).includes('too much') ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  mineSays(page, 'c1', 'too much 1')
  mineSays(page, 'c2', 'fits')
  mineSays(page, 'c3', 'too much 2')
  await turn(40)
  assert.deepEqual([toldOf(page).map(x => x[3]), saidOn(server, 'ISS-1'), new Set(page.questions().map(q => q.id)).size], [['too much 1', 'too much 2'], ['zero', 'fits'], 2])
})

const editsZero = (page: Page, text: string) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': page.state().activity['ISS-1']!.map(one => (one['id'] === 'zero' ? { ...one, text, edited: true } : one)) } })

for (const gone of ['comment', 'list'] as const) test(`an edit of a comment whose ${gone} somebody deletes meanwhile is told with its words`, async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  editsZero(page, 'Edited words')
  await turn(3)
  if (gone === 'comment') theirList(server, () => [{ id: 'theirs', text: 'theirs' }])
  else server.mutate([{ mutationId: 'gone-list', op: 'delete', collection: 'activity', id: 'ISS-1' }])
  page.net.hold = false
  await turn(30)
  assert.deepEqual([toldOf(page), saidOn(server, 'ISS-1'), page.client.pendingCount()], [[['gone', 'edit', 'deleted', 'Edited words', null]], gone === 'comment' ? ['theirs'] : [], 0])
})

test('an edit that was saved and then deleted by somebody else is not told, nor is a reaction, a line of the history or an answer of Legan', async () => {
  const server = zeroSaid()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('landed, 503')
  page.net.status = 503
  editsZero(page, 'Edited words')
  await waitFor(() => saidOn(server, 'ISS-1')[0] === 'Edited words')
  theirList(server, () => [{ id: 'theirs', text: 'theirs' }])
  page.net.status = 200
  await turn(30)
  assert.deepEqual([page.questions(), saidOn(server, 'ISS-1')], [[], ['theirs']])
  turnsDown(server)
  mineSays(page, 'e1', 'changed the status', { kind: 'event' })
  mineSays(page, 'l1', 'An answer', { who: 'legan' })
  page.store.update({ activity: { ...page.state().activity, 'ISS-1': page.state().activity['ISS-1']!.map(one => (one['id'] === 'theirs' ? { ...one, reactions: { up: ['me'] } } : one)) } })
  await turn(30)
  assert.deepEqual([page.questions(), page.client.pendingCount()], [[], 0])
})

const saidAs = (id: string, what: string, why: string, text: string) => ({ id: `m-1:${id}`, turn: 0, at: clock, op: 'put', collection: 'activity', record: 'ISS-1', data: { value: [{ id, kind: 'comment', text }] }, from: {}, said: { what, why }, ask: 'refused' })

test('a comment and an edit that weren’t saved are told with their words when the version before wrote them back beside a title of its own, and stay as they are until dismissed', async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  const [comment, edit] = [saidAs('c1', 'comment', 'long', 'My words'), saidAs('zero', 'edit', 'other', 'My edit')]
  const title = { id: 'm-2', turn: 0, at: clock, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'Title of the version before' }, from: { title: 'Old title' } }
  browser.map.set('legan.drafts.changes.acct_1.before', JSON.stringify({ format: 1, changes: [comment, edit, title] }))
  const kept = () => browser.keep().flatMap(([, text]) => (JSON.parse(text!) as { changes: Data[] }).changes)
  for (let visit = 0; visit < 2; visit++) {
    const page = await openPage(server, browser)
    await turn(30)
    assert.deepEqual(toldOf(page).map(told => told.slice(0, 4)), [['refused', 'comment', 'long', 'My words'], ['refused', 'edit', 'other', 'My edit']])
    page.close()
    assert.deepEqual(kept(), [comment, edit])
  }
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], saidOn(server, 'ISS-1')], ['Title of the version before', ['zero']])
  const page = await openPage(server, browser)
  await turn(30)
  page.answer(page.questions()[0]!.id, false)
  page.close()
  assert.deepEqual(kept(), [edit])
})

test('an edit turned down is told each time, also after the person dismissed the first', async () => {
  const server = zeroSaid()
  const page = await openPage(server, makeBrowser())
  turnsDown(server)
  for (const text of ['Edit one', 'Edit two']) {
    editsZero(page, text)
    await turn(20)
    assert.deepEqual(toldOf(page), [['refused', 'edit', 'long', text, null]])
    page.answer(page.questions()[0]!.id, false)
  }
  assert.deepEqual(page.questions(), [])
})

test('a reply turned down is told as a comment, and a comment with files alone by their names', async () => {
  const server = zeroSaid()
  const page = await openPage(server, makeBrowser())
  turnsDown(server)
  page.store.update({ activity: { ...page.state().activity, 'ISS-1': page.state().activity['ISS-1']!.map(one => ({ ...one, replies: [{ id: 'r1', who: 'me', text: 'My reply', attach: [] }] })) } })
  await turn(20)
  mineSays(page, 'c1', '', { attach: [{ fileId: 'f1', name: 'plan.pdf' }, 'notes.txt'] })
  await turn(20)
  assert.deepEqual(page.questions().map(q => [q.said, (q.mine['value'] as Data[])[0]]), [
    [{ what: 'comment', why: 'long' }, { id: 'r1', kind: 'comment', text: 'My reply' }],
    [{ what: 'comment', why: 'long' }, { id: 'c1', kind: 'comment', text: '', files: 'plan.pdf, notes.txt' }],
  ])
})

for (const refused of [false, true]) test(`a comment stored individually ${refused ? 'keeps its words after a refusal' : 'saves after a reload'}`, async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.offline = true
  mineSays(page, 'individual', 'Words to keep', { issue: 'ISS-1' })
  await turn()
  assert.deepEqual(page.client.waiting(), [{ collection: 'comments', id: 'ISS-1' }])
  page.close()
  assert.ok(keeps(browser, 'Words to keep'))
  if (refused) turnsDown(server)
  const reopened = await openPage(server, browser)
  await turn(30)
  if (refused) {
    assert.deepEqual(reopened.questions().map(q => [q.record, q.said?.what]), [['ISS-1', 'comment']])
    assert.equal(server.get('activity', 'individual'), undefined)
  } else {
    assert.equal(server.get('activity', 'individual')?.['text'], 'Words to keep')
    assert.deepEqual(reopened.questions(), [])
  }
  assert.equal(reopened.client.pendingCount(), 0)
  reopened.close()
})

test('a comment on a new item that is turned down itself is told too', async () => {
  const server = seeded()
  const { mutate } = server
  const page = await openPage(server, makeBrowser())
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-2' && m.collection === 'issues' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  page.net.hold = true
  page.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  page.store.update({ activity: { ...page.state().activity, 'ISS-2': [{ id: 'made', kind: 'event', who: 'me', text: 'created the issue' }, { id: 'c1', kind: 'comment', who: 'me', text: 'Said on mine' }] } })
  await turn(3)
  page.net.hold = false
  await turn(30)
  assert.deepEqual([page.questions().map(q => [q.collection, q.record, q.said?.what]).toSorted(), page.client.pendingCount()], [[['activity', 'ISS-2', 'comment'], ['issues', 'ISS-2', undefined]], 0])
})

for (const what of ['title', 'comment'] as const) for (const how of ['the person dismisses them', 'it logs out here', 'the server logs it out'] as const) test(`the words of a ${what} that wasn’t saved are kept for their account alone and go when ${how}`, async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  const { mutate } = server
  server.mutate = list => list.flatMap(m => (m.id === 'ISS-1' ? [{ mutationId: m.mutationId, status: 'refused' as const, reason: 'too_large' }] : mutate([m]))) as ReturnType<typeof mutate>
  if (what === 'title') page.change('issues', 'ISS-1', { title: 'Words to keep' })
  else mineSays(page, 'c1', 'Words to keep')
  await turn(30)
  assert.equal(page.questions().length, 1)
  page.close()
  const kept = () => [...browser.map].filter(([, text]) => text.includes('Words to keep')).map(([key]) => key)
  assert.match(kept().join(), /^legan\.drafts\.changes\.acct_1\.[^,]+$/)
  const other = await openPage(server, browser, { account: 'acct_2' })
  await turn(10)
  assert.deepEqual([other.questions(), kept().length], [[], 1])
  other.close()
  if (how === 'it logs out here') forgetDrafts(browser.storage as never, 'acct_1')
  else if (how === 'the server logs it out') {
    browser.map.set('legan.left.acct_1', String(Date.now()))
    await sweepDrafts(browser.storage as never, null, { query: async () => ({ held: [] }) } as never, null)
  } else {
    const again = await openPage(server, browser)
    await turn(10)
    again.answer(again.questions()[0]!.id, false)
    again.close()
    const last = await openPage(server, browser)
    await turn(10)
    assert.deepEqual(last.questions(), [])
  }
  assert.deepEqual(kept(), [])
})

for (const reloads of [false, true]) for (const what of ['comment', 'delete'] as const) test(`a ${what} that waits because its request is full${reloads ? ', kept over a reload,' : ''} is saved once beside what others wrote meanwhile`, async () => {
  const server = seeded()
  server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', text: 'zero' }, { id: 'long', text: 'long '.repeat(60_000) }] } }])
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  page.net.hold = true
  page.change('issues', 'ISS-1', { title: 'New' })
  await turn(3)
  page.change('projects', 'p-1', { name: '語'.repeat(1_300_000) })
  await turn(3)
  if (what === 'comment') page.say('ISS-1', 'mine')
  else write(page, unwritten)
  await turn(3)
  if (reloads) {
    page.close()
    page = await openPage(server, browser, { hold: true })
  }
  const { mutate } = server
  let met = 0
  server.mutate = list => {
    const results = mutate(list)
    if (!list.some(m => m.collection === 'projects')) return results
    met++
    assert.equal(list.some(m => m.collection === 'activity'), false, 'the comments wait for the next request')
    server.mutate = mutate
    theirList(server, theirWord)
    page.hear('activity', 'ISS-1')
    return results
  }
  page.net.hold = false
  await turn(60)
  const long = 'long '.repeat(60_000)
  const want = what === 'comment' ? ['zero', long, 'theirs', 'mine'] : [long, 'theirs']
  const short = (texts: unknown[]) => texts.map(text => String(text).slice(0, 8))
  assert.deepEqual([met, short(saidOn(server, 'ISS-1')), short((page.state().activity['ISS-1'] ?? []).map(x => x['text'])), page.client.pendingCount(), page.questions()], [1, short(want), short(want), 0, []])
})

const LEGAN = 'act-legan'
const withLegan = (more: Data = {}) => {
  const server = seeded()
  server.mutate([{ mutationId: 'legan', op: 'put', collection: 'activity', id: LEGAN, data: { issue: 'ISS-1', kind: 'comment', who: 'legan', text: 'from Legan', at: '2026-12-24T10:00:00.000Z', replies: [], attach: [], ...more } }])
  return server
}
const onLegan = (page: Page, fn: (one: Data) => Data) => page.store.update({ activity: { ...page.state().activity, 'ISS-1': (page.state().activity['ISS-1'] ?? []).map(one => (one['id'] === LEGAN ? fn(one) : one)) } })
const answers = (text: string) => (one: Data): Data => ({ ...one, replies: [...(one['replies'] as Data[] | undefined) ?? [], { id: `r-${text}`, who: text, text, attach: [] }] })
const reacts = (who: string, emoji = 'up') => (one: Data): Data => {
  const all = (one['reactions'] ?? {}) as Record<string, string[]>
  const people = all[emoji] ?? []
  return { ...one, reactions: { ...all, [emoji]: people.includes(who) ? people.filter(x => x !== who) : [...people, who] } }
}
const leganNow = (server: Server) => {
  const data = server.get('activity', LEGAN) ?? {}
  return [((data['replies'] ?? []) as Data[]).map(x => x['text']), Object.fromEntries(Object.entries((data['reactions'] ?? {}) as Record<string, string[]>).filter(([, who]) => who.length).map(([emoji, who]) => [emoji, who.toSorted()]))]
}
const byOther = (server: Server, fn: (one: Data) => Data) => {
  const { replies, reactions } = fn(copy(server.get('activity', LEGAN)!))
  server.theirs('activity', LEGAN, copy({ replies, ...(reactions ? { reactions } : {}) }))
}
const linksRun = (server: Server) => server.theirs('activity', LEGAN, { session: 's-1', run: 'run-1', unsent: null })

for (const order of ['the first page', 'the second page'] as const) for (const [what, one, two, want] of [
  ['replies', answers('A'), answers('B'), [['A', 'B'], {}]],
  ['reactions with two emojis', reacts('A', 'up'), reacts('B', 'heart'), [[], { up: ['A'], heart: ['B'] }]],
  ['reactions with one emoji', reacts('A'), reacts('B'), [[], { up: ['A', 'B'] }]],
  ['a reply and a reaction', answers('A'), reacts('B'), [['A'], { up: ['B'] }]],
] as const) test(`two people’s ${what} to one comment of Legan at the same time both stay, ${order} is heard first`, async () => {
  const server = withLegan()
  const pages = [await openPage(server, makeBrowser()), await openPage(server, makeBrowser())]
  for (const page of pages) page.net.hold = true
  onLegan(pages[0]!, one)
  onLegan(pages[1]!, two)
  await turn(3)
  for (const page of order === 'the first page' ? pages : pages.toReversed()) {
    page.net.hold = false
    await turn(30)
  }
  const [replies, reactions] = leganNow(server) as [string[], object]
  assert.deepEqual([replies.toSorted(), reactions, pages.map(page => page.client.pendingCount())], [...want, [0, 0]])
  for (const page of pages) { page.hear('activity', LEGAN); await turn(3) }
  for (const page of pages) assert.deepEqual(((page.state().activity['ISS-1']![0]!['replies'] ?? []) as Data[]).map(x => x['text']), replies)
})

test('replies and reactions written without a connection join what others wrote meanwhile, once and in order', async () => {
  const server = withLegan()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  onLegan(page, answers('mine 1'))
  onLegan(page, reacts('me'))
  onLegan(page, answers('mine 2'))
  await turn(3)
  byOther(server, one => reacts('them')(answers('theirs')(one)))
  linksRun(server)
  page.net.hold = false
  await turn(40)
  assert.deepEqual([leganNow(server), server.get('activity', LEGAN)?.['run'], server.get('activity', LEGAN)?.['text'], page.client.pendingCount()], [[['theirs', 'mine 1', 'mine 2'], { up: ['me', 'them'] }], 'run-1', 'from Legan', 0])
})

test('a reaction taken away takes only that person away, and none that others gave meanwhile', async () => {
  const server = withLegan({ reactions: { up: ['me', 'old'], heart: ['me'] } })
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  onLegan(page, reacts('me'))
  await turn(3)
  byOther(server, reacts('them'))
  page.net.hold = false
  await turn(30)
  assert.deepEqual([leganNow(server), page.client.pendingCount()], [[[], { up: ['old', 'them'], heart: ['me'] }], 0])
})

test('an answer that is lost on the way gives one reply, not two', async () => {
  const server = withLegan()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('landed, 503')
  onLegan(page, answers('mine'))
  await turn(30)
  byOther(server, answers('theirs'))
  page.hear('activity', LEGAN)
  onLegan(page, answers('mine again'))
  await turn(30)
  assert.deepEqual([leganNow(server)[0], page.client.pendingCount()], [['mine', 'theirs', 'mine again'], 0])
})

test('a reply to a comment that is deleted meanwhile becomes a comment of its own, and a reaction to it is not kept', async () => {
  for (const what of ['a reply', 'a reaction'] as const) {
    const server = withLegan()
    server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', kind: 'comment', text: 'zero' }] } }])
    const page = await openPage(server, makeBrowser())
    page.net.hold = true
    onLegan(page, what === 'a reply' ? answers('mine') : reacts('me'))
    await turn(3)
    server.mutate([{ mutationId: 'taken-off', op: 'delete', collection: 'activity', id: LEGAN }])
    page.net.hold = false
    await turn(40)
    assert.deepEqual([what, saidOn(server, 'ISS-1'), !!server.rows.get(`activity/${LEGAN}`)?.deleted, page.client.pendingCount(), page.questions()], [what, what === 'a reply' ? ['zero', 'mine'] : ['zero'], true, 0, []])
  }
})

for (const busy of [false, true]) for (const [who, does, want] of [
  ['another person replied', (server: Server) => byOther(server, answers('theirs')), ['theirs']],
  ['only the server changed another field', linksRun, ['mine']],
  ['nobody was faster', () => {}, ['mine']],
] as const) test(`a page that closes with a reply${busy ? ' behind another request' : ''}: when ${who}, no saved reply is lost`, async () => {
  const server = withLegan()
  const page = await openPage(server, makeBrowser())
  if (busy) {
    page.net.fates.push('cut')
    page.change('issues', 'ISS-1', { title: 'New' })
    await turn(3)
  }
  does(server)
  onLegan(page, answers('mine'))
  void page.client.closing()
  page.crash()
  await turn(10)
  const replies = leganNow(server)[0] as string[]
  assert.deepEqual(want.filter(text => !replies.includes(text)), [])
})

test('a page that closes with two replies to one comment behind another request sends both', async () => {
  const server = withLegan()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('cut')
  page.change('issues', 'ISS-1', { title: 'New' })
  await turn(3)
  onLegan(page, answers('mine 1'))
  onLegan(page, answers('mine 2'))
  onLegan(page, reacts('me'))
  void page.client.closing()
  await turn(10)
  assert.deepEqual(leganNow(server), [['mine 1', 'mine 2'], { up: ['me'] }])
})

test('a reply to a comment of Legan that is turned down is told once under its issue, with its words, and one that waits counts for its issue', async () => {
  const server = withLegan()
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  onLegan(page, answers('My words'))
  await turn(3)
  assert.deepEqual(page.client.waiting().map(({ id }) => id), ['ISS-1'])
  assert.equal(page.client.endsWithPage(), false)
  turnsDown(server)
  page.net.hold = false
  await turn(30)
  assert.deepEqual([page.questions().map(q => q.record), toldOf(page), page.client.pendingCount()], [['ISS-1'], [['refused', 'comment', 'long', 'My words', null]], 0])
})

test('an answer of the server older than the comment the page knows is believed, and the reply goes on that', async () => {
  const server = withLegan()
  server.theirs('activity', LEGAN, { run: 'r1' })
  const page = await openPage(server, makeBrowser())
  const row = server.rows.get(`activity/${LEGAN}`)!
  server.rows.set(`activity/${LEGAN}`, { ...row, rev: 1, data: { ...row.data, replies: [{ id: 'r-old', text: 'old' }] } })
  onLegan(page, answers('mine'))
  await turn(30)
  assert.deepEqual([leganNow(server)[0], page.client.pendingCount()], [['old', 'mine'], 0])
})

for (const busy of [false, true]) test(`two people’s reactions to one issue at the same time both stay${busy ? ', beside other changes to it' : ''}`, async () => {
  const server = seeded()
  const pages = [await openPage(server, makeBrowser()), await openPage(server, makeBrowser())]
  for (const page of pages) page.net.hold = true
  for (const [i, page] of pages.entries()) {
    if (busy) page.change('issues', 'ISS-1', i ? { status: 'done' } : { title: 'New' })
    page.change('issues', 'ISS-1', { reactions: { up: [`p${i}`] } })
    if (busy) page.change('issues', 'ISS-1', i ? { due: 'today' } : { labels: ['one'] })
  }
  await turn(3)
  for (const page of pages) { page.net.hold = false; await turn(30) }
  const { reactions, title, status, labels, due } = server.get('issues', 'ISS-1')!
  assert.deepEqual([reactions, title, status, labels, due, pages.map(page => page.client.pendingCount())], [{ up: ['p0', 'p1'] }, ...(busy ? ['New', 'done', ['one'], 'today'] : ['Old title', 'backlog', undefined, undefined]), [0, 0]])
})

test('a page that closes with a reaction to an issue sends the other changes to it too, before and after', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('cut')
  page.change('projects', 'p-1', { name: 'New' })
  await turn(3)
  page.change('issues', 'ISS-1', { labels: ['one'] })
  page.change('issues', 'ISS-1', { reactions: { up: ['me'] } })
  page.change('issues', 'ISS-1', { reactions: { up: ['me'], heart: ['me'] } })
  page.change('issues', 'ISS-1', { due: 'today' })
  void page.client.closing()
  await turn(10)
  const { reactions, labels, due } = server.get('issues', 'ISS-1')!
  assert.deepEqual([reactions, labels, due], [{ up: ['me'], heart: ['me'] }, ['one'], 'today'])
})

type Listed = 'projects' | 'initiatives' | 'documents'
const rowOn = (page: Page, key: Listed, id: string) => (page.state() as unknown as Record<string, Row[]>)[key]!.find(x => x.id === id)!
const setOn = (page: Page, key: Listed, id: string, field: string, next: (list: Data[]) => Data[]) => page.store.update({ [key]: (page.state() as unknown as Record<string, Row[]>)[key]!.map(x => (x.id === id ? { ...x, [field]: next((x[field] as Data[] | undefined) ?? []) } : x)) })
async function bothChange(server: Server, first: number, changes: ((page: Page) => void)[]) {
  const pages = [await openPage(server, makeBrowser()), await openPage(server, makeBrowser())]
  for (const page of pages) page.net.hold = true
  for (const [i, page] of pages.entries()) changes[i]!(page)
  await turn(3)
  for (const page of first ? pages.toReversed() : pages) { page.net.hold = false; await turn(30) }
  assert.deepEqual(pages.map(page => page.client.pendingCount()), [0, 0])
  return pages
}

for (const [kind, key, id] of [['a project', 'projects', 'p-1'], ['an initiative', 'initiatives', 'in-1']] as const) {
  const comment = (text: string) => (page: Page) => setOn(page, key, id, 'comments', list => [{ id: `c-${text}`, who: text, text }, ...list])
  const start = () => { const server = seeded(); server.put('initiatives', { id: 'in-1', name: 'Goal' }); server.theirs(key, id, { comments: [{ id: 'c-old', who: 'old', text: 'old' }] }); return server }
  const saved = (server: Server) => (server.get(key, id)!['comments'] as Data[]).map(x => x['text'])
  for (const first of [0, 1]) test(`two people’s comments on ${kind} at the same time both stay, the ${first ? 'second' : 'first'} one saved first`, async () => {
    const server = start()
    await bothChange(server, first, [comment('one'), comment('two')])
    assert.deepEqual(saved(server).toSorted(), ['old', 'one', 'two'])
  })
  test(`a comment on ${kind} is added to those the page already has`, async () => {
    const server = start()
    const page = await openPage(server, makeBrowser())
    comment('one')(page)
    await turn(30)
    comment('two')(page)
    await turn(30)
    assert.deepEqual([saved(server), rowOn(page, key, id)['comments']], [['two', 'one', 'old'], server.get(key, id)!['comments']])
  })
}

test('a page that closes with a comment on a project sends it with those that wait, newest first', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('cut')
  page.change('issues', 'ISS-1', { title: 'New' })
  await turn(3)
  for (const text of ['one', 'two']) setOn(page, 'projects', 'p-1', 'comments', list => [{ id: `c-${text}`, text }, ...list])
  page.change('projects', 'p-1', { health: 'On track' })
  void page.client.closing()
  await turn(10)
  const { comments, health } = server.get('projects', 'p-1')!
  assert.deepEqual([(comments as Data[]).map(x => x['text']), health], [['two', 'one'], 'On track'])
})

test('a comment on a new project is saved right after the project', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  page.add('projects', { id: 'p-2', name: 'Made' })
  setOn(page, 'projects', 'p-2', 'comments', list => [{ id: 'c-one', text: 'one' }, ...list])
  await turn(30)
  assert.deepEqual([server.get('projects', 'p-2'), page.client.pendingCount()], [{ id: 'p-2', name: 'Made', comments: [{ id: 'c-one', text: 'one' }] }, 0])
})

const LEFT_KEY = 'legan.drafts.changes.acct_1.left'
const NOW = Date.now()
const theirsOf = (change: Data) => ({ id: 'left', turn: 0, at: NOW, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'From a later version' }, from: { title: 'Old title' }, ...change })
const RESTING: Record<string, unknown> = {
  'a change with a field of a later version': { format: 1, changes: [theirsOf({ sheet: 'Ask' })] },
  'a change of an unknown kind': { format: 1, changes: [theirsOf({ op: 'move' })] },
  'a question of an unknown kind': { format: 1, changes: [theirsOf({ ask: 'moved' })] },
  'a change that another of an unknown kind follows': { format: 1, changes: [theirsOf({ follow: [theirsOf({ sheet: 'Ask' })] })] },
  'changes in a later format': { format: 2, changes: [theirsOf({})] },
  'changes that are not a list': { format: 1, changes: { left: theirsOf({}) } },
  'text that is not JSON': null,
}

for (const [name, saved] of Object.entries(RESTING)) for (const locks of [true, false]) test(`${name} is not shown or sent and stays as it is under its own key through three pages${locks ? '' : ' without locks'}`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const text = saved === null ? 'Ask' : JSON.stringify(saved)
  browser.storage.setItem(LEFT_KEY, text)
  for (let n = 0; n < 3; n++) {
    const page = await openPage(server, browser, { locks })
    assert.equal(page.find('issues', 'ISS-1')?.['title'], 'Old title')
    page.change('projects', 'p-1', { name: `Name ${n}` })
    await turn()
    page.close()
    await turn()
  }
  const page = await openPage(server, browser, { locks })
  await turn()
  assert.deepEqual([browser.map.get(LEFT_KEY), page.posts, page.questions(), server.get('issues', 'ISS-1')?.['title'], server.get('projects', 'p-1')?.['name']], [text, [], [], 'Old title', 'Name 2'])
  assert.equal(page.elsewhere(), false, 'text that cannot be read is counted by itself, not also as changes of another tab')
  page.crash()
})

test('beside a change that cannot be read the others are sent, it stays alone under its key, and a version that knows it takes it over by itself', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const readable = { id: 'known', turn: 0, at: NOW, op: 'patch', collection: 'projects', record: 'p-1', data: { name: 'New name' }, from: { name: 'Old name' } }
  browser.storage.setItem(LEFT_KEY, JSON.stringify({ format: 1, changes: [theirsOf({ sheet: 'x' }), readable] }))
  const page = await openPage(server, browser)
  await turn()
  assert.deepEqual([server.get('projects', 'p-1')?.['name'], browser.map.get(LEFT_KEY)], ['New name', JSON.stringify({ format: 1, changes: [theirsOf({ sheet: 'x' })] })])
  page.close()
  browser.storage.setItem(LEFT_KEY, JSON.stringify({ format: 1, changes: [theirsOf({})] }))
  const later = await openPage(server, browser)
  await turn()
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], browser.map.has(LEFT_KEY)], ['From a later version', false])
  later.crash()
})

test('changes of another tab that can be read are still counted as such, also beside one that cannot', async () => {
  const browser = makeBrowser()
  const page = await openPage(seeded(), browser)
  browser.map.set(LEFT_KEY, JSON.stringify({ format: 1, changes: [theirsOf({ sheet: 'x' }), theirsOf({ id: 'two' })] }))
  assert.deepEqual([page.elsewhere(), page.elsewhere(['left'])], [true, false])
  page.crash()
})

const roomFor = (browser: Browser, more: number) => { browser.full.total = [...browser.map.values()].join('').length + more }

test('on a full device what is kept stays, a change that fits is added, one that does not is said once, and all are still sent', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  page.change('issues', 'ISS-1', { description: 'First'.repeat(60) })
  await turn(3)
  page.tick()
  roomFor(browser, 260)
  page.add('projects', { id: 'p-9', name: 'x'.repeat(300) })
  page.change('issues', 'ISS-1', { status: 'done' })
  await turn(3)
  page.tick()
  assert.deepEqual([keptIn(browser).map(change => Object.keys(change['data'] as Data)[0]), page.saidFull(), page.client.endsWithPage()], [['description', 'status'], 1, true])
  page.change('projects', 'p-1', { name: 'y'.repeat(300) })
  await turn(3)
  page.tick()
  assert.deepEqual([keptIn(browser).length, page.saidFull()], [2, 1])
  page.net.hold = false
  await turn(30)
  assert.deepEqual([server.get('projects', 'p-9')?.['name'], server.get('projects', 'p-1')?.['name'], server.get('issues', 'ISS-1')?.['status']], ['x'.repeat(300), 'y'.repeat(300), 'done'])
  page.tick()
  assert.deepEqual([browser.keep(), page.client.endsWithPage()], [[], false])
  page.net.hold = true
  page.add('projects', { id: 'p-10', name: 'z'.repeat(2000) })
  await turn(3)
  page.tick()
  assert.equal(page.saidFull(), 2)
  page.crash()
})

test('a longer version of a description that does not fit leaves the one that is kept, until there is room', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  const said = () => keptIn(browser).map(change => String((change['data'] as Data)['description']).length)
  page.change('issues', 'ISS-1', { description: 'a'.repeat(400) })
  await turn(3)
  page.tick()
  roomFor(browser, 100)
  page.change('issues', 'ISS-1', { description: 'a'.repeat(900) })
  await turn(3)
  page.tick()
  assert.deepEqual([said(), page.saidFull()], [[400], 1])
  browser.full.total = Infinity
  page.tick()
  page.change('projects', 'p-1', { status: 'done' })
  await turn(3)
  page.tick()
  assert.deepEqual([said()[0], page.client.endsWithPage()], [900, false])
  page.crash()
})

test('a comment on a new work item is not kept without that item', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  page.net.hold = true
  roomFor(browser, 500)
  page.add('issues', { id: 'ISS-2', title: 'x'.repeat(600), status: 'backlog' })
  page.say('ISS-2', 'short')
  page.change('projects', 'p-1', { status: 'done' })
  await turn(3)
  page.tick()
  assert.deepEqual(keptIn(browser).map(change => change['record']), ['p-1'])
  page.crash()
})

test('waiting changes and drafts of one account take 2,000,000 characters together, what cannot be read included, and the documents are not counted', async () => {
  const browser = makeBrowser()
  const big = { [LEFT_KEY]: 'x'.repeat(1_000_000), 'legan.drafts.one.acct_1.composerDrafts.work': JSON.stringify({ composerDrafts: { work: 'y'.repeat(998_000) } }), 'legan.drafts.documents.acct_1.7': 'z'.repeat(1_000_000), 'legan.drafts.changes.acct_2.7': 'z'.repeat(1_000_000) }
  for (const [key, text] of Object.entries(big)) browser.map.set(key, text)
  const page = await openPage(seeded(), browser)
  page.net.hold = true
  page.change('issues', 'ISS-1', { title: 'Fits' })
  page.add('projects', { id: 'p-9', name: 'x'.repeat(2000) })
  await turn(3)
  page.tick()
  const own = browser.keep().filter(([key]) => !(key in big)).flatMap(([, text]) => (JSON.parse(text) as { changes: Data[] }).changes)
  assert.deepEqual([own.map(change => change['record']), page.saidFull()], [['ISS-1'], 1])
  for (const [key, text] of Object.entries(big)) assert.ok(browser.map.get(key) === text, key)
  page.crash()
})

test('a list of a closed tab that found no room beside this tab’s goes from its old place once this tab has written it', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser)
  first.net.hold = true
  first.change('issues', 'ISS-1', { title: 'Theirs' })
  await turn(3)
  first.close()
  const [key, text] = browser.keep()[0]!
  roomFor(browser, 150)
  const page = await openPage(server, browser, { restore: false, hold: true })
  page.change('projects', 'p-1', { name: 'Mine' })
  await turn(3)
  await page.keep()
  await turn(3)
  page.tick()
  assert.deepEqual([browser.map.get(key), page.elsewhere()], [text, true])
  browser.full.total = Infinity
  page.change('issues', 'ISS-1', { status: 'done' })
  await turn(3)
  page.tick()
  assert.deepEqual([browser.map.has(key), page.elsewhere(), keptIn(browser).length], [false, false, 3])
  page.crash()
})

for (const between of ['nothing', 'an edit by someone else'] as const) test(`a list that found no room and is taken by two open tabs is saved once, with ${between} between their requests`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const left = await openPage(server, browser)
  left.net.hold = true
  left.change('issues', 'ISS-1', { title: 'Theirs', status: 'done' })
  left.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' })
  left.say('ISS-1', 'said')
  await turn(3)
  left.close()
  const [key, text] = browser.keep()[0]!
  const ids = (JSON.parse(text) as { changes: Data[] }).changes.map(change => String(change['id']))
  const before = server.log.length
  roomFor(browser, 150)
  const pages: Page[] = []
  for (const name of ['One', 'Two']) {
    const page = await openPage(server, browser, { restore: false, hold: true })
    page.change('projects', 'p-1', { name })
    await turn(3)
    await page.keep()
    await turn(3)
    page.tick()
    assert.equal(browser.map.get(key), text)
    pages.push(page)
  }
  browser.full.total = Infinity
  for (const page of pages) {
    page.net.hold = false
    await turn(60)
    page.tick()
    if (between !== 'nothing' && page === pages[0]) server.theirs('issues', 'ISS-1', { title: 'Newer' })
  }
  const sent = pages.map(page => page.posts.flat().map(({ mutationId }) => mutationId).filter(id => ids.includes(id)).sort())
  assert.deepEqual(sent, [ids.slice().sort(), ids.slice().sort()])
  assert.deepEqual(ids.map(id => server.log.slice(before).filter(change => change.id === id).length), ids.map(() => 1))
  assert.deepEqual([server.get('issues', 'ISS-1')?.['title'], server.get('issues', 'ISS-1')?.['status'], server.get('issues', 'ISS-2')?.['title'], saidOn(server, 'ISS-1')], [between === 'nothing' ? 'Theirs' : 'Newer', 'done', 'Made', ['said']])
  assert.deepEqual(pages.map(page => [page.client.pendingCount(), page.questions().filter(({ record }) => record !== 'p-1')]), [[0, []], [0, []]])
  assert.equal(browser.map.has(key), false)
  for (const page of pages) page.crash()
})

const WAITS: Record<string, { does: (page: Page) => void; stored: number; asks?: true }> = {
  'a changed title': { does: p => p.change('issues', 'ISS-1', { title: 'New' }), stored: 1 },
  'a new work item with its comment': { does: p => { p.add('issues', { id: 'ISS-2', title: 'Made', status: 'backlog' }); p.say('ISS-2', 'Said on it') }, stored: 2 },
  'a comment': { does: p => mineSays(p, 'c1', 'My words'), stored: 1 },
  'a deleted comment': { does: p => p.store.update({ activity: { ...p.state().activity, 'ISS-1': [] } }), stored: 1 },
  'a project’s name': { does: p => p.change('projects', 'p-1', { name: 'New name' }), stored: 1 },
  'a new project': { does: p => p.add('projects', { id: 'p-2', name: 'Made' }), stored: 1 },
  'a document’s title': { does: p => p.change('documents', 'd-1', { title: 'New doc' }), stored: 1 },
  'a new document': { does: p => p.add('documents', { id: 'd-2', title: 'Made', body: ['b'] }), stored: 1 },
  'a change in question': { does: () => {}, stored: 1, asks: true },
}
for (const [what, { does, stored, asks }] of Object.entries(WAITS)) test(`on a full device ${what} that is stored stays as it is when another change finds no room, also after a reload`, async () => {
  const server = zeroSaid()
  const browser = makeBrowser()
  if (asks) browser.map.set('legan.drafts.changes.acct_1.left', JSON.stringify({ format: 1, changes: [{ id: 'q-1', turn: 0, at: clock, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'Mine' }, from: { title: 'Older' }, ask: 'changed' }] }))
  const kept = () => browser.keep().flatMap(([, text]) => (JSON.parse(text!) as { changes: Data[] }).changes)
  let page = await openPage(server, browser)
  page.net.hold = true
  does(page)
  await turn(5)
  page.tick()
  const before = kept()
  assert.deepEqual([before.length, page.questions().length], [stored, asks ? 1 : 0])
  for (const reloads of [false, true]) {
    if (reloads) {
      page.close()
      page = await openPage(server, browser, { hold: true })
    }
    roomFor(browser, 0)
    page.change('issues', 'ISS-1', { status: 'done' })
    page.change('projects', 'p-1', { status: 'done' })
    await turn(5)
    page.tick()
    assert.deepEqual([kept(), page.saidFull()], [before, 1])
  }
  page.crash()
})

test('a write that is refused because the account logged out is not said to be a full device', async () => {
  const browser = makeBrowser()
  const page = await openPage(seeded(), browser)
  page.net.hold = true
  browser.storage.setItem = () => { throw new Error('This account logged out here.') }
  page.change('issues', 'ISS-1', { title: 'New' })
  await turn(3)
  page.tick()
  assert.equal(page.saidFull(), 0)
  page.crash()
})

const PEOPLE = [{ person: 'owner', role: 'Owner' }, { person: 'ann', role: 'Can edit' }, { person: 'bo', role: 'Can edit' }]
const access = (next: (list: Data[]) => Data[]) => (page: Page) => { setOn(page, 'documents', 'd-1', 'access', next) }
const adds = (person: string) => access(list => [...list, { person, role: 'Can edit' }])
const removes = (person: string) => access(list => list.filter(x => x['person'] !== person))
const lowers = (person: string) => access(list => list.map(x => (x['person'] === person ? { ...x, role: 'Can view' } : x)))
for (const [what, one, two, want] of [
  ['two people given access', adds('cy'), adds('di'), { owner: 'Owner', ann: 'Can edit', bo: 'Can edit', cy: 'Can edit', di: 'Can edit' }],
  ['one person given access and another’s taken away', adds('cy'), removes('ann'), { owner: 'Owner', bo: 'Can edit', cy: 'Can edit' }],
  ['two people’s access taken away', removes('ann'), removes('bo'), { owner: 'Owner' }],
  ['one person’s access taken away and another’s made smaller', removes('ann'), lowers('bo'), { owner: 'Owner', bo: 'Can view' }],
  ['one person given access and another’s made smaller', adds('cy'), lowers('bo'), { owner: 'Owner', ann: 'Can edit', bo: 'Can view', cy: 'Can edit' }],
] as const) for (const first of [0, 1]) test(`${what} on one document at the same time: both hold, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { access: PEOPLE })
  await bothChange(server, first, [one, two])
  assert.deepEqual(Object.fromEntries((server.get('documents', 'd-1')!['access'] as Data[]).map(x => [x['person'], x['role']])), want)
})

const lists = (server: Server) => Object.fromEntries((server.get('documents', 'd-1')!['access'] as Data[]).map(x => [x['person'], x['role']]))
const share = (next: (list: Data[]) => Data[], more: Data = { draft: false }) => (page: Page) => {
  page.store.update({ session: { me: 'owner' } })
  const doc = rowOn(page, 'documents', 'd-1')
  page.change('documents', 'd-1', { access: next(accessOf(doc as unknown as Doc, 'owner') as unknown as Data[]), ...more })
}

const sharesWith = (person: string) => share(list => [...list, { person, role: 'Can edit' }])

for (const first of [0, 1]) test(`a document shared for the first time on two pages at once keeps what both did, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { owner: 'owner', draft: true })
  await bothChange(server, first, [sharesWith('cy'), sharesWith('di')])
  assert.deepEqual([lists(server), server.get('documents', 'd-1')?.['draft']], [{ owner: 'Owner', cy: 'Can edit', di: 'Can edit' }, false])
})

for (const first of [0, 1]) test(`a document opened to its list only while a person is taken off it is open to its list only and without that person, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { owner: 'owner', visibility: 'Workspace', access: PEOPLE })
  await bothChange(server, first, [share(list => list, { visibility: 'Restricted', draft: false }), removes('ann')])
  assert.deepEqual([lists(server), server.get('documents', 'd-1')?.['visibility']], [{ owner: 'Owner', bo: 'Can edit' }, 'Restricted'])
})

test('a person taken off a document and given access again on one page has it, with the last role', async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { access: PEOPLE })
  const page = await openPage(server, makeBrowser())
  page.net.hold = true
  for (const act of [removes('ann'), adds('ann'), lowers('bo'), access(list => list.map(x => (x['person'] === 'bo' ? { ...x, role: 'Can edit' } : x))), lowers('ann')]) act(page)
  await turn(3)
  server.theirs('documents', 'd-1', { access: [...PEOPLE, { person: 'cy', role: 'Can view' }] })
  page.net.hold = false
  await turn(30)
  assert.deepEqual([lists(server), page.client.pendingCount()], [{ owner: 'Owner', ann: 'Can view', bo: 'Can edit', cy: 'Can view' }, 0])
})

test('a page that closes sends every change to who has a document', async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { access: PEOPLE })
  const page = await openPage(server, makeBrowser())
  page.net.fates.push('cut')
  page.change('issues', 'ISS-1', { title: 'New' })
  await turn(3)
  for (const act of [removes('ann'), adds('cy'), lowers('bo')]) act(page)
  void page.client.closing()
  await turn(10)
  assert.deepEqual(lists(server), { owner: 'Owner', bo: 'Can view', cy: 'Can edit' })
})

const passes = (person: string) => (page: Page) => {
  page.store.update({ session: { me: 'owner' } })
  page.change('documents', 'd-1', { ...passedTo(rowOn(page, 'documents', 'd-1') as unknown as Doc, person, 'owner') })
}
const owned = () => { const server = seeded(); server.theirs('documents', 'd-1', { owner: 'owner', access: PEOPLE }); return server }
const lost = (page: Page) => page.client.unresolvedConflicts().map(({ mine, server }) => [mine.data?.['owner'], server?.data?.['owner']])

for (const first of [0, 1]) test(`a document passed to two people at once belongs to the first one saved, and the other page is told, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = owned()
  const pages = await bothChange(server, first, [passes('ann'), passes('bo')])
  const [won, other] = first ? ['bo', 'ann'] : ['ann', 'bo']
  assert.deepEqual([server.get('documents', 'd-1')?.['owner'], lists(server)], [won, { [won!]: 'Owner', [other!]: 'Can edit', owner: 'Can edit' }])
  assert.deepEqual([lost(pages[first]!), lost(pages[1 - first]!)], [[], [[other, won]]])
  assert.deepEqual([rowOn(pages[1 - first]!, 'documents', 'd-1')['owner'], rowOn(pages[1 - first]!, 'documents', 'd-1')['access']], [won, server.get('documents', 'd-1')!['access']])
})

for (const first of [0, 1]) test(`a document passed on while another person is given access has one owner and that person, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = owned()
  const pages = await bothChange(server, first, [passes('ann'), adds('cy')])
  assert.deepEqual([server.get('documents', 'd-1')?.['owner'], lists(server), pages.flatMap(lost)], ['ann', { ann: 'Owner', owner: 'Can edit', bo: 'Can edit', cy: 'Can edit' }, []])
})

for (const [what, act, roles] of [['taken off it', removes('ann'), {}], ['given a smaller role', lowers('ann'), { ann: 'Can view' }]] as const) for (const first of [0, 1]) test(`a document passed to a person who is ${what} meanwhile: ${first ? 'the change saved first holds and the other page is told' : 'the new owner saved first holds'}`, async () => {
  const server = owned()
  const pages = await bothChange(server, first, [passes('ann'), act])
  assert.deepEqual([server.get('documents', 'd-1')?.['owner'], lists(server), pages.map(lost)], first
    ? ['owner', { owner: 'Owner', bo: 'Can edit', ...roles }, [[['ann', 'owner']], []]]
    : ['ann', { ann: 'Owner', owner: 'Can edit', bo: 'Can edit' }, [[], []]])
})

test('a document passed on twice on one page belongs to the last person, also when the page closes', async () => {
  for (const closes of [false, true]) {
    const server = owned()
    const page = await openPage(server, makeBrowser())
    if (closes) page.net.fates.push('cut')
    page.change('issues', 'ISS-1', { title: 'New' })
    await turn(3)
    for (const person of ['ann', 'bo']) passes(person)(page)
    if (closes) void page.client.closing()
    await turn(30)
    assert.deepEqual([server.get('documents', 'd-1')?.['owner'], lists(server), lost(page)], ['bo', { bo: 'Owner', ann: 'Can edit', owner: 'Can edit' }, []])
  }
})

const opensTo = (visibility: string) => share(list => list, { visibility, draft: false })
for (const start of [{ visibility: 'Marketing', team: 'mkt' }, { visibility: 'Only you', draft: true }, { visibility: 'Marketing', access: PEOPLE }]) for (const first of [0, 1]) test(`a document from ${start.visibility}${start.access ? ', shared before,' : ''} opened to everyone on one page and to its list only on another is open to its list only, the ${first ? 'second' : 'first'} one saved first`, async () => {
  const server = seeded()
  server.theirs('documents', 'd-1', { owner: 'owner', ...start })
  const pages = await bothChange(server, first, [opensTo('Workspace'), opensTo('Restricted')])
  assert.deepEqual([server.get('documents', 'd-1')?.['visibility'], server.get('documents', 'd-1')?.['draft']], ['Restricted', false])
  opensTo('Workspace')(pages[1 - first]!)
  await turn(30)
  assert.equal(server.get('documents', 'd-1')?.['visibility'], 'Workspace')
})

const withComments = () => {
  const server = seeded()
  server.mutate([{ mutationId: 'zero', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [{ id: 'zero', kind: 'comment', who: 'me', text: 'zero', replies: [{ id: 'r0', who: 'ann', text: 'r0' }], reactions: { up: ['ann', 'me'] } }, { id: 'legan', kind: 'comment', who: 'legan', text: 'From Legan', replies: [] }] } }])
  return server
}
const on = (id: string, change: (one: Words) => Words) => (list: Words[]) => list.map(one => (one.id === id ? change(one) : one))
const upFor = (...who: string[]) => (one: Words): Words => ({ ...one, reactions: { ...one.reactions, up: who } })
const oneOf = (server: Server, id: string) => listOn(server).find(one => one.id === id)
const EDITED = on('zero', one => ({ ...one, text: 'Edited words', edited: true }))
const OWN: Record<string, { mine: (list: Words[]) => Words[]; want: (server: Server) => unknown; is: unknown }> = {
  'an edit': { mine: EDITED, want: s => [oneOf(s, 'zero')?.text, oneOf(s, 'zero')?.['edited']], is: ['Edited words', true] },
  'a reply': { mine: on('zero', replied('mine')), want: s => oneOf(s, 'zero')?.replies?.map(one => one.id).filter(id => id !== 'theirs'), is: ['r0', 'mine'] },
  'a reply to Legan': { mine: on('legan', replied('mine')), want: s => oneOf(s, 'legan')?.replies?.map(one => one.id), is: ['mine'] },
  'a reaction': { mine: on('legan', upFor('me')), want: s => oneOf(s, 'legan')?.reactions?.['up'], is: ['me'] },
  'a reaction taken back': { mine: on('zero', upFor('ann')), want: s => oneOf(s, 'zero')?.reactions?.['up']?.filter(who => who !== 'bob'), is: ['ann'] },
  'an edit, a reply and a reaction together with a new comment': { mine: list => [...on('legan', upFor('me'))(on('zero', replied('mine'))(EDITED(list))), { id: 'new', kind: 'comment', who: 'me', text: 'new', replies: [] }], want: s => [oneOf(s, 'zero')?.text, oneOf(s, 'zero')?.replies?.map(one => one.id).filter(id => id !== 'theirs'), oneOf(s, 'legan')?.reactions?.['up'], listOn(s).filter(one => one.id === 'new').length], is: ['Edited words', ['r0', 'mine'], ['me'], 1] },
}
const OTHERS: Record<string, (list: Words[]) => Words[]> = {
  'nobody else': list => list,
  'somebody who replies, reacts and comments': list => theirWord(on('zero', one => ({ ...replied('theirs')(one), reactions: { up: [...one.reactions?.['up'] ?? [], 'bob'] } }))(list)),
}

for (const [what, { mine, want, is }] of Object.entries(OWN)) for (const [who, others] of Object.entries(OTHERS)) for (const reloads of [1, 2]) test(`${what} without a connection is saved once after ${reloads} reload${reloads > 1 ? 's' : ''}, beside ${who}`, async () => {
  const server = withComments()
  const browser = makeBrowser()
  let page = await openPage(server, browser, { hold: true })
  write(page, mine)
  await turn(3)
  assert.equal(page.client.endsWithPage(), false)
  theirList(server, others)
  for (let n = 0; n < reloads; n++) {
    page.close()
    page = await openPage(server, browser, { hold: true })
    await turn(3)
  }
  const saves = () => server.log.filter(({ k }) => k === 'activity/ISS-1').length
  const before = saves()
  page.net.hold = false
  await turn(60)
  const all = others(listOn(withComments()))
  assert.deepEqual([want(server), page.client.pendingCount(), page.questions(), saves() - before], [is, 0, [], 1])
  assert.deepEqual([oneOf(server, 'zero')?.replies?.some(one => one.id === 'theirs'), listOn(server).some(one => one.id === 'theirs')], [!!all[0]!.replies?.some(one => one.id === 'theirs'), all.some(one => one.id === 'theirs')])
  page.tick()
  assert.deepEqual(browser.keep(), [])
})

test('what is kept of an edit, a reply and a reaction holds the person’s own words, and of the thread only ids and a fingerprint of a long text', async () => {
  const server = withComments()
  theirList(server, on('zero', one => ({ ...one, text: 'before '.repeat(60) })))
  const browser = makeBrowser()
  const page = await openPage(server, browser, { hold: true })
  write(page, list => on('legan', upFor('me'))(on('zero', replied('mine'))(EDITED(list))))
  await turn(3)
  page.tick()
  const [, text] = browser.keep()[0]!
  assert.deepEqual([text.includes('Edited words'), text.includes('before before'), /From Legan|"(r0|ann)"/.test(text)], [true, false, false])
  page.crash()
})

for (const when of ['edited it somewhere else', 'deleted it'] as const) test(`an edit kept over a reload, when somebody ${when} meanwhile, is not written over that: its words are told and stay until dismissed`, async () => {
  const server = withComments()
  const browser = makeBrowser()
  let page = await openPage(server, browser, { hold: true })
  write(page, EDITED)
  await turn(3)
  page.close()
  theirList(server, when === 'deleted it' ? list => list.filter(one => one.id !== 'zero') : on('zero', one => ({ ...one, text: 'Their words' })))
  for (let n = 0; n < 2; n++) {
    page = await openPage(server, browser)
    await turn(40)
    assert.deepEqual([toldOf(page).map(one => one.slice(0, 4)), oneOf(server, 'zero')?.text, page.client.pendingCount()], [[[when === 'deleted it' ? 'gone' : 'refused', 'edit', when === 'deleted it' ? 'deleted' : 'edited', 'Edited words']], when === 'deleted it' ? undefined : 'Their words', 0])
    page.close()
  }
  page = await openPage(server, browser)
  await turn(3)
  page.answer(page.questions()[0]!.id, false)
  page.close()
  assert.deepEqual(browser.keep(), [])
})

test('a reply and a reaction beside an edit that is told are saved all the same', async () => {
  const server = withComments()
  const browser = makeBrowser()
  let page = await openPage(server, browser, { hold: true })
  write(page, list => on('zero', one => upFor('ann')(replied('mine')(one)))(EDITED(list)))
  await turn(3)
  page.close()
  theirList(server, on('zero', one => ({ ...one, text: 'Their words' })))
  page = await openPage(server, browser)
  await turn(40)
  assert.deepEqual([oneOf(server, 'zero')?.text, oneOf(server, 'zero')?.replies?.map(one => one.id), oneOf(server, 'zero')?.reactions?.['up'], toldOf(page).length], ['Their words', ['r0', 'mine'], ['ann'], 1])
  page.crash()
})

test('two edits of one comment, both saved as the page went, ask nothing after the reload', async () => {
  for (const landed of [true, false]) {
    const server = withComments()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { fates: landed ? ['landed'] : ['cut'] })
    write(first, EDITED)
    await turn(3)
    write(first, on('zero', one => ({ ...one, text: 'Edited twice' })))
    await turn(3)
    first.close()
    if (landed) theirList(server, on('zero', one => ({ ...one, text: 'Edited twice' })))
    const page = await openPage(server, browser)
    await turn(40)
    assert.deepEqual([landed, oneOf(server, 'zero')?.text, page.questions(), page.client.pendingCount()], [landed, 'Edited twice', [], 0])
  }
})

test('an edit typed after the reload is newer than the one that was kept', async () => {
  const server = withComments()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { hold: true })
  write(first, EDITED)
  await turn(3)
  first.close()
  const page = await openPage(server, browser, { restore: false, hold: true })
  write(page, on('zero', one => ({ ...one, text: 'Newest words' })))
  await turn(3)
  await page.keep()
  page.net.hold = false
  await turn(40)
  assert.deepEqual([oneOf(server, 'zero')?.text, page.questions(), page.client.pendingCount()], ['Newest words', [], 0])
})

test('an edit of a comment that is itself still waiting, and deleting a commented one with a kept edit, both hold over a reload', async () => {
  for (const deleted of [false, true]) {
    const server = withComments()
    const browser = makeBrowser()
    let page = await openPage(server, browser, { hold: true })
    mineSays(page, 'c1', 'First words')
    await turn(3)
    write(page, on('c1', one => ({ ...one, text: 'Second words', edited: true })))
    await turn(3)
    if (deleted) write(page, list => list.filter(one => one.id !== 'c1'))
    await turn(3)
    page.close()
    page = await openPage(server, browser)
    await turn(40)
    assert.deepEqual([oneOf(server, 'c1')?.text, page.questions(), page.client.pendingCount()], [deleted ? undefined : 'Second words', [], 0])
  }
})

test('a refused reaction does not stay in the browser, and a refused reply is told with its words', async () => {
  for (const [mine, told] of [[on('legan', upFor('me')), []], [on('zero', replied('mine')), [['refused', 'comment', 'other', 'mine']]]] as const) {
    const server = withComments()
    const browser = makeBrowser()
    let page = await openPage(server, browser, { hold: true })
    write(page, mine)
    await turn(3)
    page.close()
    turnsDown(server, 'invalid')
    page = await openPage(server, browser)
    await turn(40)
    page.tick()
    assert.deepEqual([toldOf(page).map(one => one.slice(0, 4)), page.client.pendingCount(), browser.keep().length], [told, 0, told.length])
    page.crash()
  }
})

for (const [what, mine, want] of [
  ['reply', answers('A'), [['B', 'A'], { up: ['B'] }]],
  ['reaction', reacts('A'), [['B'], { up: ['A', 'B'] }]],
  ['reply and a reaction', (one: Data) => reacts('A')(answers('A')(one)), [['B', 'A'], { up: ['A', 'B'] }]],
] as const) for (const reloads of [1, 2]) test(`a ${what} to a comment of Legan without a connection is saved once after ${reloads} reload${reloads > 1 ? 's' : ''}, beside another person’s and a run that starts`, async () => {
  const server = withLegan()
  const browser = makeBrowser()
  let page = await openPage(server, browser, { hold: true })
  onLegan(page, mine)
  await turn(3)
  assert.deepEqual([page.client.endsWithPage(), page.client.waiting().map(({ collection, id }) => `${collection} ${id}`)], [false, [what === 'reaction' ? 'reactions ISS-1' : 'comments ISS-1']])
  byOther(server, one => reacts('B')(answers('B')(one)))
  linksRun(server)
  for (let n = 0; n < reloads; n++) {
    page.close()
    assert.deepEqual(keptIn(browser).map(change => change['record']), ['ISS-1'])
    page = await openPage(server, browser, { hold: true })
    await turn(3)
  }
  page.net.hold = false
  await turn(60)
  page.tick()
  assert.deepEqual([leganNow(server), server.get('activity', LEGAN)?.['run'], server.get('activity', LEGAN)?.['text'], page.client.pendingCount(), page.questions(), browser.keep()], [want, 'run-1', 'from Legan', 0, [], []])
})

test('a kept reply to a comment of Legan that is deleted meanwhile becomes a comment of its own, and a reaction goes with it', async () => {
  for (const [mine, left] of [[answers('A'), ['A']], [reacts('A'), []]] as const) {
    const server = withLegan()
    const browser = makeBrowser()
    let page = await openPage(server, browser, { hold: true })
    onLegan(page, mine)
    await turn(3)
    page.close()
    server.mutate([{ mutationId: 'gone', op: 'delete', collection: 'activity', id: LEGAN }])
    page = await openPage(server, browser)
    await turn(60)
    page.tick()
    assert.deepEqual([saidOn(server, 'ISS-1'), page.client.pendingCount(), page.questions(), browser.keep()], [left, 0, [], []])
  }
})

const THEIRS = on('zero', one => ({ ...one, text: 'Their words' }))
const LATER: Record<string, (server: Server, browser: Browser) => Promise<Page>> = {
  'before the page has the comments': async (server, browser) => {
    const { records, ...rest } = server.snapshot()
    await browser.cache.write({ ...rest, records: records.filter(({ collection }) => collection !== 'activity') } as never)
    theirList(server, THEIRS)
    return openPage(server, browser)
  },
  'before the page has the comments, without a connection at first': async (server, browser) => {
    const { records, ...rest } = server.snapshot()
    await browser.cache.write({ ...rest, records: records.filter(({ collection }) => collection !== 'activity') } as never)
    theirList(server, THEIRS)
    const page = await openPage(server, browser, { snapshot: 'never', hold: true })
    page.net.hold = false
    return page
  },
  'while the page shows an older copy': async (server, browser) => {
    await browser.cache.write(server.snapshot() as never)
    theirList(server, THEIRS)
    return openPage(server, browser, { snapshot: 'never' })
  },
  'while the edit waits, and the page hears of it': async (server, browser) => {
    const page = await openPage(server, browser, { hold: true })
    theirList(server, THEIRS)
    page.hear('activity', 'ISS-1')
    await turn(3)
    page.net.hold = false
    return page
  },
  'while the edit waits, and the page doesn’t hear of it': async (server, browser) => {
    const page = await openPage(server, browser, { hold: true })
    theirList(server, THEIRS)
    page.net.hold = false
    return page
  },
  'while the edit waits behind another comment': async (server, browser) => {
    const page = await openPage(server, browser, { hold: true })
    mineSays(page, 'c1', 'Beside it')
    await turn(3)
    theirList(server, THEIRS)
    page.hear('activity', 'ISS-1')
    page.net.hold = false
    return page
  },
  'while the edit waits, and the page is closed as it hears of it': async (server, browser) => {
    const page = await openPage(server, browser, { hold: true })
    theirList(server, THEIRS)
    page.hear('activity', 'ISS-1')
    page.net.hold = false
    await page.client.closing()
    page.close()
    await turn(3)
    return openPage(server, browser)
  },
  'while the edit waits behind a first one, and the page is closed as it hears of it': async (server, browser) => {
    const before = await openPage(server, browser, { hold: true })
    write(before, on('zero', one => ({ ...one, text: 'Edited twice' })))
    await turn(3)
    before.close()
    const page = await openPage(server, browser, { hold: true })
    theirList(server, THEIRS)
    page.hear('activity', 'ISS-1')
    page.net.hold = false
    await page.client.closing()
    page.close()
    await turn(3)
    return openPage(server, browser)
  },
}
for (const [when, come] of Object.entries(LATER)) for (const beside of [false, true]) test(`a kept edit is not written over newer words that come ${when}${beside ? ', and the reply and the reaction beside it are saved' : ''}`, async () => {
  const server = withComments()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { hold: true })
  write(first, list => (beside ? on('zero', one => upFor('ann')(replied('mine')(one))) : (all: Words[]) => all)(EDITED(list)))
  await turn(3)
  first.close()
  const page = await come(server, browser)
  await turn(60)
  const twice = when.includes('behind a first one')
  assert.equal(server.log.some(({ data }) => /Edited (words|twice)/.test(JSON.stringify(data))), false, 'the edit is never written')
  assert.deepEqual([oneOf(server, 'zero')?.text, toldOf(page).map(one => one.slice(0, 4)), page.client.pendingCount()], ['Their words', [['refused', 'edit', 'edited', twice ? 'Edited twice' : 'Edited words']], 0])
  assert.deepEqual([oneOf(server, 'zero')?.replies?.map(one => one.id), oneOf(server, 'zero')?.reactions?.['up']], beside ? [['r0', 'mine'], ['ann']] : [['r0'], ['ann', 'me']])
  assert.equal((page.state().activity['ISS-1'] as Words[]).find(one => one.id === 'zero')?.text, 'Their words')
  page.close()
  const next = await openPage(server, browser)
  await turn(40)
  assert.deepEqual([oneOf(server, 'zero')?.text, toldOf(next).length], ['Their words', 1])
  next.answer(next.questions()[0]!.id, false)
  next.close()
  assert.deepEqual(browser.keep(), [])
})

test('an edit typed in the page is saved also when somebody else changed those words before it is sent', async () => {
  for (const hears of [false, true]) {
    const server = withComments()
    const page = await openPage(server, makeBrowser(), { hold: true })
    write(page, EDITED)
    await turn(3)
    theirList(server, THEIRS)
    if (hears) page.hear('activity', 'ISS-1')
    page.net.hold = false
    await turn(60)
    assert.deepEqual([oneOf(server, 'zero')?.text, page.questions(), page.client.pendingCount()], ['Edited words', [], 0])
  }
})

test('an edit kept for longer than other changes are asked about is saved when its comment is as it was, and told when it isn’t', async () => {
  for (const changed of [false, true]) {
    const server = withComments()
    const browser = makeBrowser()
    const first = await openPage(server, browser, { hold: true, now: () => 1000 })
    write(first, EDITED)
    await turn(3)
    first.close()
    if (changed) theirList(server, THEIRS)
    const page = await openPage(server, browser, { now: () => 1000 + 5 * OLD_MS })
    await turn(40)
    assert.deepEqual([oneOf(server, 'zero')?.text, toldOf(page).map(one => one[2]), page.client.pendingCount()], changed ? ['Their words', ['edited'], 0] : ['Edited words', [], 0])
  }
})

const editsTo = (page: Page, text: string, reply = false) => write(page, list => on('zero', one => ({ ...(reply ? replied('mine')(one) : one), text, edited: true }))(list))
for (const [when, first, clock] of [
  ['before the one in this tab', 'closed', undefined],
  ['after the one in this tab', 'open', undefined],
  ['at the same moment as the one in this tab', 'open', () => 5000],
] as const) test(`one comment edited in two tabs, in the one that closes ${when}: the edit of the open tab is saved, and ${first === 'closed' ? 'the older words are replaced' : 'the other words are told'}`, async () => {
  const server = withComments()
  const browser = makeBrowser()
  const [open, closed] = [await openPage(server, browser, { hold: true, ...(clock && { now: clock }) }), await openPage(server, browser, { hold: true, ...(clock && { now: clock }) })]
  const edits = [() => editsTo(open, 'Words of the open tab'), () => editsTo(closed, 'Words of the closed tab', true)]
  for (const edit of first === 'closed' ? edits.toReversed() : edits) {
    edit()
    await turn(3)
  }
  closed.close()
  await turn(20)
  open.net.hold = false
  await turn(60)
  assert.deepEqual([oneOf(server, 'zero')?.text, oneOf(server, 'zero')?.replies?.map(one => one.id), open.client.pendingCount()], ['Words of the open tab', ['r0', 'mine'], 0])
  assert.deepEqual(toldOf(open).map(one => one.slice(0, 4)), first === 'closed' ? [] : [['refused', 'edit', 'edited', 'Words of the closed tab']])
})

test('one comment edited in two tabs that both close: one edit is saved and the words of the other are told', async () => {
  for (const same of [false, true]) {
    const server = withComments()
    const browser = makeBrowser()
    const tabs = [await openPage(server, browser, { hold: true, locks: false }), await openPage(server, browser, { hold: true, locks: false })]
    for (const [i, tab] of tabs.entries()) {
      editsTo(tab, same ? 'The same words' : `Words ${i}`)
      await turn(3)
    }
    for (const tab of tabs) tab.close()
    const page = await openPage(server, browser)
    await turn(60)
    const saved = oneOf(server, 'zero')?.text
    assert.deepEqual([[saved, ...toldOf(page).map(one => one[3])].toSorted(), page.client.pendingCount()], [same ? ['The same words'] : ['Words 0', 'Words 1'], 0])
  }
})

test('one comment edited in two tabs that both close: no words go when the page that took them over closes at once', async () => {
  const server = withComments()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser, { hold: true, locks: false }), await openPage(server, browser, { hold: true, locks: false })]
  for (const [i, tab] of tabs.entries()) {
    editsTo(tab, `Words ${i}`)
    await turn(3)
  }
  for (const tab of tabs) tab.close()
  const short = await openPage(server, browser, { hold: true })
  short.net.hold = false
  await short.client.closing()
  short.close()
  const page = await openPage(server, browser)
  await turn(60)
  assert.deepEqual([[oneOf(server, 'zero')?.text, ...toldOf(page).map(one => one[3])].toSorted(), page.client.pendingCount()], [['Words 0', 'Words 1'], 0])
})

const ON_THEIRS: Record<string, { mine: (page: Page) => void; there: (server: Server) => unknown; is: unknown; shown: (page: Page) => unknown }> = {
  'a comment': { mine: p => p.say('ISS-2', 'said on theirs'), there: s => saidOn(s, 'ISS-2'), is: ['t1', 'said on theirs'], shown: p => p.state().activity['ISS-2']?.map(x => x['text']) },
  'a deleted comment': { mine: p => unsay(p, 'ISS-2', 't1'), there: s => saidOn(s, 'ISS-2'), is: [], shown: p => p.state().activity['ISS-2']?.map(x => x['text']) ?? [] },
  'an edited comment': { mine: p => p.store.update({ activity: { ...p.state().activity, 'ISS-2': p.state().activity['ISS-2']!.map(x => ({ ...x, text: 't1 edited' })) } }), there: s => saidOn(s, 'ISS-2'), is: ['t1 edited'], shown: p => p.state().activity['ISS-2']?.map(x => x['text']) },
  'a changed title': { mine: p => p.change('issues', 'ISS-2', { title: 'New title of theirs' }), there: s => s.get('issues', 'ISS-2')?.['title'], is: 'New title of theirs', shown: p => p.find('issues', 'ISS-2')?.['title'] },
  'a new item below it': { mine: p => p.add('issues', { id: 'ISS-3', title: 'Below theirs', status: 'backlog', parent: 'ISS-2' }), there: s => s.get('issues', 'ISS-3')?.['parent'], is: 'ISS-2', shown: p => p.find('issues', 'ISS-3')?.['parent'] },
}
async function minesTaken(browser: Browser) {
  const server = seeded()
  const first = await openPage(server, browser, { hold: true })
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  first.say('ISS-2', 'said on mine')
  await turn(3)
  first.close()
  theirsOn(server, 'ISS-2')
  server.mutate([{ mutationId: 'their-list', op: 'put', collection: 'activity', id: 'ISS-2', data: { value: [{ id: 'act-t1', kind: 'comment', who: 'me', text: 't1' }] } }])
  return server
}
for (const [what, { mine, there, is, shown }] of Object.entries(ON_THEIRS)) for (const reloads of [1, 2, 3]) for (const use of [true, false]) test(`${what} on somebody else’s item, whose number my own new one has too, is saved there after ${reloads} reload${reloads > 1 ? 's' : ''} when mine is ${use ? 'made as new' : 'discarded'}`, async () => {
  const browser = makeBrowser()
  const server = await minesTaken(browser)
  let page = await openPage(server, browser, { hold: true })
  mine(page)
  await turn(3)
  for (let n = 0; n < reloads; n++) {
    page.close()
    page = await openPage(server, browser, { hold: true })
    await turn(3)
    assert.deepEqual([page.find('issues', 'ISS-2')?.['title'] === 'Mine', shown(page), page.questions()], [false, is, []])
  }
  page.net.hold = false
  await turn(40)
  assert.deepEqual(page.questions().map(q => [q.kind, q.mine['title']]), [['taken', 'Mine']])
  page.answer(page.questions()[0]!.id, use, () => 'ISS-7')
  await turn(40)
  assert.deepEqual([there(server), server.get('issues', 'ISS-7')?.['title'], saidOn(server, 'ISS-7'), page.questions(), page.client.pendingCount()], [is, use ? 'Mine' : undefined, use ? ['said on mine'] : [], [], 0])
  page.close()
  assert.deepEqual(browser.keep(), [])
})

for (const use of [true, false]) test(`two new items of one number, made in two tabs, keep each its own comment over two reloads when they are ${use ? 'made as new' : 'discarded'}`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser, { hold: true }), await openPage(server, browser, { hold: true })]
  for (const [i, tab] of tabs.entries()) {
    tab.add('issues', { id: 'ISS-2', title: `Made ${i}`, status: 'backlog' })
    tab.say('ISS-2', `said on ${i}`)
    await turn(3)
  }
  tabs[0]!.close()
  await turn(10)
  tabs[1]!.close()
  theirsOn(server, 'ISS-2')
  let page = await openPage(server, browser, { hold: true })
  page.say('ISS-2', 'said on theirs')
  await turn(3)
  page.close()
  page = await openPage(server, browser)
  await turn(40)
  let next = 7
  while (page.questions().length) {
    page.answer(page.questions()[0]!.id, use, () => `ISS-${next++}`)
    await turn(40)
  }
  const made = ['ISS-7', 'ISS-8'].map(id => `${server.get('issues', id)?.['title']}: ${saidOn(server, id).join()}`).toSorted()
  assert.deepEqual([saidOn(server, 'ISS-2'), made, page.client.pendingCount()], [['said on theirs'], use ? ['Made 0: said on 0', 'Made 1: said on 1'] : ['undefined: ', 'undefined: '], 0])
})

test('my new item stays when I delete somebody else’s with its number, over two reloads', async () => {
  const browser = makeBrowser()
  const server = await minesTaken(browser)
  let page = await openPage(server, browser, { hold: true })
  page.store.update({ issues: page.state().issues.filter(x => x.id !== 'ISS-2'), activity: Object.fromEntries(Object.entries(page.state().activity).filter(([id]) => id !== 'ISS-2')) })
  await turn(3)
  page.close()
  page = await openPage(server, browser, { hold: true })
  await turn(3)
  page.close()
  page = await openPage(server, browser)
  await turn(40)
  assert.deepEqual(page.questions().map(q => [q.kind, q.mine['title']]), [['taken', 'Mine']])
  page.answer(page.questions()[0]!.id, true, () => 'ISS-7')
  await turn(40)
  assert.deepEqual([server.get('issues', 'ISS-7')?.['title'], saidOn(server, 'ISS-7')], ['Mine', ['said on mine']])
})

test('what is kept says which item it belongs to only while two have one number, and no longer once mine is answered', async () => {
  const browser = makeBrowser()
  const server = await minesTaken(browser)
  assert.equal(keeps(browser, 'apart'), false)
  let page = await openPage(server, browser, { hold: true })
  page.say('ISS-2', 'said on theirs')
  page.say('ISS-1', 'said beside')
  page.add('issues', { id: 'ISS-3', title: 'Below theirs', status: 'backlog', parent: 'ISS-2' })
  await turn(3)
  page.close()
  const marks = () => keptIn(browser).map(({ op, collection, record, apart, ask }) => [op, collection, record, apart, ask])
  const want = [['put', 'issues', 'ISS-2', undefined, undefined], ['put', 'activity', 'ISS-2', undefined, undefined], ['put', 'activity', 'ISS-2', { 'ISS-2': 'there' }, 'refused'], ['put', 'activity', 'ISS-1', undefined, undefined], ['put', 'issues', 'ISS-3', { 'ISS-2': 'there' }, undefined]]
  assert.deepEqual(marks().toSorted(), want.toSorted())
  page = await openPage(server, browser, { hold: true })
  await turn(3)
  page.close()
  assert.deepEqual(marks().toSorted(), want.toSorted())
  page = await openPage(server, browser)
  await turn(40)
  page.tick()
  assert.equal(keeps(browser, 'apart'), false)
  page.answer(page.questions()[0]!.id, false)
  page.close()
  assert.deepEqual(browser.keep(), [])
})

for (const [what, act, below] of [
  ['a comment', page => mineSaysOn(page, 'ISS-2', 'said on 0'), undefined],
  ['a title', page => page.change('issues', 'ISS-2', { title: 'Made 0, renamed' }), undefined],
  ['a new item below it', page => page.add('issues', { id: 'ISS-3', title: 'Below 0', status: 'backlog', parent: 'ISS-2' }), null],
] as [string, (page: Page) => void, null | undefined][]) test(`${what} of my own new item, which an earlier version answered for by itself, is never saved on an item with the same number`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const tabs = [await openPage(server, browser, { hold: true }), await openPage(server, browser, { hold: true })]
  for (const [i, tab] of tabs.entries()) {
    tab.add('issues', { id: 'ISS-2', title: `Made ${i}`, status: 'backlog' })
    await turn(3)
  }
  act(tabs[0]!)
  await turn(3)
  tabs[0]!.close()
  await turn(10)
  tabs[1]!.close()
  const [[key, text]] = browser.keep() as [[string, string]]
  const stored = JSON.parse(text) as { changes: Data[] }
  const alone = stored.changes.filter(one => (one['data'] as Data)['title'] !== 'Made 0')
  assert.deepEqual([stored.changes.length - alone.length, alone.filter(one => one['apart']).length], [1, 1])
  browser.map.set(key, JSON.stringify({ ...stored, changes: alone }))
  theirsOn(server, 'ISS-2')
  for (let n = 0; n < 2; n++) {
    const page = await openPage(server, browser)
    await turn(40)
    assert.deepEqual([server.get('issues', 'ISS-2')?.['title'], saidOn(server, 'ISS-2'), server.get('issues', 'ISS-3')?.['parent'], page.client.pendingCount()], ['Someone else’s', [], below, 0])
    const asked = page.questions().filter(q => q.kind === 'refused')
    assert.equal(/said on 0|Made 0, renamed/.test(JSON.stringify(asked)), below === undefined)
    page.close()
  }
})

async function twoOfOneNumber(server: Server, browser: Browser, acts: ((page: Page) => void)[][]) {
  const tabs = [await openPage(server, browser, { hold: true }), await openPage(server, browser, { hold: true })]
  for (const [i, tab] of tabs.entries()) {
    tab.add('issues', { id: 'ISS-2', title: `Made ${i}`, status: 'backlog' })
    await turn(3)
    for (const act of acts[i] ?? []) {
      act(tab)
      await turn(3)
    }
  }
  tabs[0]!.close()
  await turn(10)
  tabs[1]!.close()
}
async function allMadeAsNew(server: Server, page: Page) {
  page.net.hold = false
  await turn(40)
  for (let next = 7; page.questions().length; next++) {
    assert.deepEqual([next < 9, page.questions()[0]!.kind], [true, 'taken'])
    page.answer(page.questions()[0]!.id, true, () => `ISS-${next}`)
    await turn(40)
  }
  assert.equal(page.client.pendingCount(), 0)
  return ['ISS-7', 'ISS-8'].map(id => server.get('issues', id)!).toSorted((a, b) => String(a['title']).localeCompare(String(b['title'])))
}

for (const values of [{ status: 'done' }, { priority: 'high' }, { status: 'done', priority: 'high' }] as Data[]) for (const reloads of [0, 1, 2]) test(`my new item is made with the ${Object.keys(values).join(' and the ')} I gave it, also when somebody else’s item with its number has the same, after ${reloads} more reloads`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  await twoOfOneNumber(server, browser, [[page => page.change('issues', 'ISS-2', values)]])
  server.put('issues', { id: 'ISS-2', title: 'Someone else’s', status: 'backlog', ...values })
  let page = await openPage(server, browser, { hold: true })
  for (let n = 0; n < reloads; n++) {
    await turn(3)
    page.close()
    page = await openPage(server, browser, { hold: true })
  }
  const made = await allMadeAsNew(server, page)
  assert.deepEqual(made.map(({ title, status, priority }) => [title, status, priority]), [['Made 0', values['status'] ?? 'backlog', values['priority']], ['Made 1', 'backlog', undefined]])
  page.close()
  assert.deepEqual(browser.keep(), [])
})

for (const reloads of [0, 1, 2]) test(`two new items of one number keep each its own long description, one written after the other tab closed, after ${reloads} more reloads`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const words = ['First '.repeat(60), 'Second '.repeat(60)]
  const tabs = [await openPage(server, browser, { hold: true }), await openPage(server, browser, { hold: true })]
  for (const [i, tab] of tabs.entries()) tab.add('issues', { id: 'ISS-2', title: `Made ${i}`, status: 'backlog' })
  await turn(3)
  for (const [i, tab] of tabs.entries()) {
    tab.change('issues', 'ISS-2', { description: words[i] })
    await turn(3)
    tab.close()
    await turn(10)
  }
  theirsOn(server, 'ISS-2')
  let page = await openPage(server, browser, { hold: true })
  for (let n = 0; n < reloads; n++) {
    await turn(3)
    page.close()
    page = await openPage(server, browser, { hold: true })
  }
  const made = await allMadeAsNew(server, page)
  assert.deepEqual(made.map(({ title, description }) => [title, description]), [['Made 0', words[0]], ['Made 1', words[1]]])
})

for (const [what, act, there, is] of [
  ['a comment on', page => page.say('ISS-2', 'said on theirs'), server => saidOn(server, 'ISS-2'), ['said on theirs']],
  ['a new item below', page => page.add('issues', { id: 'ISS-3', title: 'Below theirs', status: 'backlog', parent: 'ISS-2' }), server => server.get('issues', 'ISS-3')?.['parent'], 'ISS-2'],
] as [string, (page: Page) => void, (server: Server) => unknown, unknown][]) test(`${what} somebody else’s item goes out as the page closes, also while my new item with its number is on its way`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { hold: true })
  first.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  await turn(3)
  first.close()
  theirsOn(server, 'ISS-2')
  const page = await openPage(server, browser, { fates: ['answered', 'cut'] })
  assert.deepEqual(page.posts.at(-1)?.map(m => [m.collection, m.id]), [['issues', 'ISS-2']])
  act(page)
  await turn(3)
  await page.client.closing()
  assert.deepEqual(there(server), is)
  page.close()
  const next = await openPage(server, browser)
  await turn(40)
  assert.deepEqual([there(server), next.questions().map(q => [q.kind, q.mine['title']])], [is, [['taken', 'Mine']]])
})

test('on a full device a comment on my new item is kept, also when another one with its number finds no room', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const first = await openPage(server, browser, { hold: true })
  const page = await openPage(server, browser, { hold: true })
  first.add('issues', { id: 'ISS-2', title: 'Long '.repeat(240), status: 'backlog' })
  page.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  await turn(3)
  first.tick()
  page.tick()
  roomFor(browser, 50)
  page.say('ISS-2', 'said on mine')
  await turn(3)
  page.tick()
  first.close()
  await turn(10)
  const third = await openPage(server, browser, { hold: true })
  const words = () => keptIn(browser).filter(one => one['collection'] === 'activity').map(one => ((one['data'] as Data)['value'] as Data[]).map(x => x['text']))
  assert.deepEqual(words(), [])
  roomFor(browser, 600)
  page.change('issues', 'ISS-2', { status: 'done' })
  await turn(3)
  page.tick()
  assert.deepEqual(words(), [['said on mine']])
  third.close()
  page.crash()
  browser.full.total = Infinity
  const next = await openPage(server, browser, { hold: true })
  await allMadeAsNew(server, next)
  const [id] = [...server.rows].find(([, row]) => row.data['title'] === 'Mine')!
  assert.deepEqual([saidOn(server, id.slice(7)), server.get('issues', id.slice(7))?.['status']], [['said on mine'], 'done'])
})

const onNew = (page: Page, fn: (list: Words[]) => Words[]) => page.store.update({ activity: { ...page.state().activity, 'ISS-2': fn((page.state().activity['ISS-2'] ?? []) as Words[]) as Data[] } })
const ON_NEW: Record<string, { acts: ((list: Words[]) => Words[])[]; want: unknown }> = {
  'edited': { acts: [on('c1', one => ({ ...one, text: 'Second words', edited: true }))], want: ['Second words', [], []] },
  'edited twice': { acts: [on('c1', one => ({ ...one, text: 'Second words', edited: true })), on('c1', one => ({ ...one, text: 'Last words', edited: true }))], want: ['Last words', [], []] },
  'answered': { acts: [on('c1', replied('mine'))], want: ['First words', ['mine'], []] },
  'edited, answered and given a reaction': { acts: [on('c1', one => ({ ...one, text: 'Second words', edited: true })), on('c1', replied('mine')), on('c1', upFor('me'))], want: ['Second words', ['mine'], ['me']] },
}
for (const [what, { acts, want }] of Object.entries(ON_NEW)) for (const reloads of [0, 1, 2]) for (const between of [false, true]) test(`a comment on a new item, ${what}, is made with its newest words under another number, after ${reloads} reload${reloads === 1 ? '' : 's'}${between ? ', with one before it was changed and one while the question is open' : ''}`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser, { hold: true })
  page.add('issues', { id: 'ISS-2', title: 'Mine', status: 'backlog' })
  onNew(page, list => [...list, { id: 'c1', kind: 'comment', who: 'me', text: 'First words', replies: [] }])
  await turn(3)
  if (between) {
    page.close()
    page = await openPage(server, browser, { hold: true })
    await turn(3)
  }
  for (const act of acts) {
    onNew(page, act)
    await turn(3)
  }
  theirsOn(server, 'ISS-2')
  for (let n = 0; n < reloads; n++) {
    page.close()
    page = await openPage(server, browser, { hold: true })
    await turn(3)
  }
  page.net.hold = false
  await turn(60)
  assert.deepEqual(page.questions().map(q => q.kind), ['taken'])
  if (between) {
    page.close()
    page = await openPage(server, browser)
    await turn(30)
  }
  page.answer(page.questions()[0]!.id, true, () => 'ISS-7')
  await turn(60)
  const made = ((server.get('activity', 'ISS-7')?.['value'] ?? []) as Words[])
  assert.deepEqual([made.map(one => [one.text, (one.replies ?? []).map(x => x.id), one.reactions?.['up'] ?? []]), page.questions(), page.client.pendingCount()], [[want], [], 0])
  page.close()
  assert.deepEqual(browser.keep(), [])
})

for (const [key, id, name, other] of THINGS) for (const [landed, meanwhile] of [[false, 'nobody touched it'], [false, 'others changed it'], [false, 'others deleted it'], [true, 'nobody touched it']] as const) for (const reload of [false, true]) test(`${key}: a delete that was the first thing done without a connection${landed ? ', and reached the server,' : ''} is undone, ${meanwhile}${reload ? ', sent after a reload' : ''}: it is there without a question`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  await turn(20)
  if (landed) page.net.fates.push('landed, 503')
  page.net.status = 503
  const undo = key === 'issues' ? removeAndUndo(page, id) : takeAndUndo(page, key, id)
  await turn(6)
  assert.equal(!!server.rows.get(`${key}/${id}`)?.deleted, landed)
  if (meanwhile === 'others changed it') server.theirs(key, id, { [other]: 'started' })
  if (meanwhile === 'others deleted it') server.mutate([{ mutationId: 'away', op: 'delete', collection: key, id }])
  undo()
  await turn(6)
  if (reload) {
    page.close()
    page = await openPage(server, browser, { status: 503 })
  }
  page.change(key, id, { [name]: 'My words' })
  await turn(3)
  page.net.status = 200
  await turn(60)
  const row = server.rows.get(`${key}/${id}`)
  assert.deepEqual([row?.deleted, row?.data[name], row?.data[other] === 'started', page.find(key, id)?.[name], page.questions(), page.client.pendingCount()], [false, 'My words', meanwhile === 'others changed it', 'My words', [], 0])
})

for (const [key, id, name] of THINGS) for (const reload of [false, true]) test(`${key}: a delete that was saved is undone without a connection${reload ? ', sent after a reload' : ''}: it is there without a question`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  await turn(20)
  const undo = takeAndUndo(page, key, id)
  await turn(20)
  assert.equal(server.rows.get(`${key}/${id}`)?.deleted, true)
  page.net.status = 503
  undo()
  await turn(6)
  if (reload) {
    page.close()
    page = await openPage(server, browser, { status: 503 })
  }
  page.net.status = 200
  await turn(60)
  const row = server.rows.get(`${key}/${id}`)
  assert.deepEqual([row?.deleted, String(row?.data[name]).startsWith('Old'), !!page.find(key, id), page.questions(), page.client.pendingCount()], [false, true, true, [], 0])
})

const LATE = ['before the Undo leaves', 'right after the Undo is saved', 'long after the Undo is saved'] as const
for (const [key, id, name, other] of THINGS) for (const arrives of LATE) for (const reload of ['no reload', 'a reload before the Undo leaves', 'a reload after the Undo is saved'] as const) for (const meanwhile of ['nobody touched it', 'others changed it', 'others deleted it'] as const) test(`${key}: a delete whose request seemed lost arrives ${arrives}, ${reload}, ${meanwhile}: what was brought back stays, with its words`, async () => {
  const server = seeded()
  if (key === 'issues') server.mutate([{ mutationId: 'words', op: 'put', collection: 'activity', id, data: { value: [{ id: 'act-old', text: 'old words' }] } }])
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  await turn(20)
  const first = page
  page.net.fates.push('late, 503')
  page.net.status = 503
  const undo = key === 'issues' ? removeAndUndo(page, id) : takeAndUndo(page, key, id)
  await turn(1)
  const arrive = () => { for (const go of first.late.splice(0)) go() }
  if (meanwhile === 'others changed it') server.theirs(key, id, { [other]: 'started' })
  if (meanwhile === 'others deleted it') server.mutate([{ mutationId: 'away', op: 'delete', collection: key, id }])
  await turn(6)
  assert.equal(first.late.length, 1)
  undo()
  await turn(3)
  if (reload === 'a reload before the Undo leaves') { page.close(); page = await openPage(server, browser, { status: 503 }) }
  if (arrives === 'before the Undo leaves') arrive()
  if (arrives === 'right after the Undo is saved') {
    const { mutate } = server
    server.mutate = list => { const results = mutate(list); if (list.some(m => m.op === 'put' && m.id === id)) arrive(); return results }
  }
  page.net.status = 200
  await turn(40)
  if (reload === 'a reload after the Undo is saved') { page.close(); page = await openPage(server, browser) }
  await turn(20)
  arrive()
  page.reread()
  await turn(40)
  const row = server.rows.get(`${key}/${id}`)
  const isTheirs = meanwhile === 'others changed it' && arrives !== 'before the Undo leaves'
  assert.deepEqual([row?.deleted, String(row?.data[name]).startsWith('Old'), isTheirs ? row?.data[other] : 'started', !!page.find(key, id), page.questions(), page.client.pendingCount()], [false, true, 'started', true, [], 0])
  if (key === 'issues') assert.deepEqual([saidOn(server, id), (page.state().activity[id] ?? []).map(x => x['text'])], [['old words'], ['old words']])
})

test(`${ROUNDS} random rounds of deleting and undoing with requests that arrive late: nothing brought back is lost`, async () => {
  const wrong: string[] = []
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const { chance, of } = dice(seed * 6271)
    const server = seeded()
    const browser = makeBrowser()
    let page = await openPage(server, browser)
    await turn(20)
    page.say('ISS-1', 'first')
    await turn(20)
    const late: (() => void)[] = []
    const steps: string[] = []
    const words = ['first']
    const values = { status: 'backlog' }
    let count = 0
    page.net.status = 503
    for (let i = 0; i < 7; i++) {
      const what: string = of(['undo', 'undo', 'undo', 'say', 'theirs', 'reload', 'late', 'online'])
      steps.push(what)
      if (what === 'undo') {
        if (chance(0.7)) page.net.fates.push('late, 503')
        const undo = removeAndUndo(page, 'ISS-1')
        await turn(of([3, 6]))
        undo()
      }
      if (what === 'say') { const text = `words ${++count}`; words.push(text); page.say('ISS-1', text) }
      if (what === 'theirs' && !server.rows.get('issues/ISS-1')?.deleted) { values.status = `theirs ${++count}`; server.theirs('issues', 'ISS-1', { status: values.status }) }
      if (what === 'reload') { page.close(); late.push(...page.late.splice(0)); page = await openPage(server, browser, { status: 503 }) }
      if (what === 'late') { late.push(...page.late.splice(0)); if (late.length) late.splice(Math.floor(late.length / 2), 1)[0]!() }
      if (what === 'online') { page.net.status = 200; await turn(of([2, 8, 30])); page.net.status = 503 }
      if (chance(0.7)) await turn(3)
    }
    page.net.status = 200
    await turn(40)
    for (const go of [...late, ...page.late.splice(0)]) go()
    page.reread()
    await turn(60)
    const row = server.rows.get('issues/ISS-1')
    const got = [row?.deleted, row?.data['title'], saidOn(server, 'ISS-1'), !!page.find('issues', 'ISS-1'), page.questions().length, page.client.pendingCount()]
    if (JSON.stringify(got) !== JSON.stringify([false, 'Old title', words, true, 0, 0])) wrong.push(`${seed}: ${steps.join(', ')} | ${JSON.stringify(got)} and not ${JSON.stringify(words)}`)
    page.crash()
  }
  assert.deepEqual(wrong, [])
})

for (const [key, id] of THINGS) test(`${key}: the page hears of the late delete while the Undo waits: that is not taken for the Undo, and the page saves its copy again afterwards`, async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser)
  await turn(20)
  page.net.fates.push('late, 503')
  page.net.status = 503
  const undo = takeAndUndo(page, key, id)
  await turn(6)
  undo()
  await turn(3)
  const sent = page.posts.flat().find(m => m.op === 'delete' && m.id === id)!.mutationId
  page.late.splice(0)[0]!()
  page.hear(key, id, sent)
  await turn(3)
  assert.deepEqual([!!page.find(key, id), page.client.pendingCount() > 0], [true, true])
  page.net.status = 200
  await turn(40)
  await new Promise(resolve => setTimeout(resolve, 1_700))
  const copy = (await browser.cache.read()) as { records: { collection: string; id: string; rev: number; deleted: boolean }[] }
  const [kept] = copy.records.filter(row => row.collection === key && row.id === id)
  const row = server.rows.get(`${key}/${id}`)
  assert.deepEqual([row?.deleted, kept?.deleted, kept?.rev, page.questions(), page.client.pendingCount()], [false, false, row?.rev, [], 0])
})

for (const when of ['before the delete is saved', 'after the delete is saved', 'after the delete is saved without an answer'] as const) for (const reload of [false, true]) test(`a comment that others write ${when} stays beside the comments that an Undo brings back${reload ? ', sent after a reload' : ''}`, async () => {
  const server = seeded()
  const old = { id: 'act-old', text: 'old words' }
  const theirs = { id: 'act-theirs', text: 'their words' }
  server.mutate([{ mutationId: 'words', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: [old] } }])
  const browser = makeBrowser()
  let page = await openPage(server, browser)
  await turn(20)
  const isSaved = when !== 'before the delete is saved'
  if (when === 'after the delete is saved without an answer') page.net.fates.push('late, 503')
  if (when !== 'after the delete is saved') page.net.status = 503
  const undo = removeAndUndo(page, 'ISS-1')
  await turn(when === 'after the delete is saved' ? 20 : 6)
  for (const go of page.late.splice(0)) go()
  assert.equal(server.rows.get('activity/ISS-1')?.deleted, isSaved)
  server.mutate([{ mutationId: 'theirs', op: 'put', collection: 'activity', id: 'ISS-1', data: { value: isSaved ? [theirs] : [old, theirs] } }])
  page.net.status = 503
  undo()
  await turn(6)
  if (reload) {
    page.close()
    page = await openPage(server, browser, { status: 503 })
  }
  page.net.status = 200
  await turn(60)
  assert.deepEqual([server.rows.get('issues/ISS-1')?.deleted, saidOn(server, 'ISS-1').sort(), page.questions(), page.client.pendingCount()], [false, ['old words', 'their words'], [], 0])
})

test('past what a device may keep, the changes that fit are written in one write', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser, { hold: true })
  for (let i = 0; i < 26; i++) page.add('projects', { id: `p-${10 + i}`, name: `${i} `.padEnd(100_000, 'đ') })
  await turn(3)
  page.tick()
  assert.deepEqual([keptIn(browser).map(change => Number.parseInt(String((change['data'] as Data)['name']), 10)), browser.writes.count, page.saidFull()], [Array.from({ length: 19 }, (_, i) => i), 1, 1])
  page.crash()
})

test('on a device with little room of its own, the changes that fit are found in few writes', async () => {
  const server = seeded()
  const browser = makeBrowser()
  const page = await openPage(server, browser, { hold: true })
  for (let i = 0; i < 400; i++) page.add('projects', { id: `p-${1000 + i}`, name: `Dự án ${1000 + i}` })
  browser.full.total = 30_000
  await turn(3)
  page.tick()
  const kept = keptIn(browser)
  const fit = Math.floor((browser.full.total - JSON.stringify({ format: 1, changes: [] }).length + 1) / (JSON.stringify(kept[0]).length + 1))
  assert.deepEqual([kept.map(change => change['record']), browser.writes.count < 24, page.saidFull()], [Array.from({ length: fit }, (_, i) => `p-${1000 + i}`), true, 1])
  page.crash()
})

test(`${ROUNDS} random rounds on a device with little room: what is kept is what one write for each change would keep`, async () => {
  const wrong: string[] = []
  const words = ['Tiếng Việt ', 'đường phố ', 'plain words ', '👋🏽 ', 'x']
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const { chance, of } = dice(seed * 104_729)
    const names = Array.from({ length: of([3, 12, 40, 90]) }, () => of(words).repeat(of([1, 2, 5, 9, 30, 31])).slice(0, of([7, 60, 200])))
    const first = of([0, 0, 1, 5])
    const room = of([0, 30, 150, 400, 2500])
    const whole = chance(0.5)
    const play = async (limited: boolean) => {
      const server = seeded()
      const browser = makeBrowser()
      const page = await openPage(server, browser, { hold: true })
      names.slice(0, first).forEach((name, i) => page.add('projects', { id: `p-${100 + i}`, name }))
      await turn(3)
      page.tick()
      const size = browser.keep()[0]?.[1].length ?? 0
      if (limited && whole) browser.full.total = size + room
      if (limited && !whole) browser.full.at = size + room
      names.slice(first).forEach((name, i) => page.add('projects', { id: `p-${100 + first + i}`, name }))
      await turn(3)
      page.tick()
      const kept = keptIn(browser)
      const full = page.saidFull()
      page.crash()
      return { kept, full, size }
    }
    const all = await play(false)
    const sizes = all.kept.map(change => JSON.stringify(change).length)
    const fits: number[] = sizes.slice(0, first).map((_, i) => i)
    const sizeOf = (list: number[]) => (list.length ? JSON.stringify({ format: 1, changes: [] }).length + list.reduce((sum, i) => sum + sizes[i]!, 0) + list.length - 1 : 0)
    let least = Infinity
    for (let i = first; i < sizes.length; i++) {
      if (sizes[i]! < least && sizeOf([...fits, i]) <= all.size + room) fits.push(i)
      else least = Math.min(least, sizes[i]!)
    }
    const { kept, full } = await play(true)
    const got = [kept.map(change => change['record']), full]
    const want = [fits.map(i => `p-${100 + i}`), fits.length < sizes.length ? 1 : 0]
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`seed ${seed}: kept ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
  }
  assert.deepEqual(wrong, [])
})

async function changedAway(data: Data, meanwhile: (server: Server, browser: Browser) => void = () => {}, start: Data = {}) {
  const server = seeded()
  server.theirs('issues', 'ISS-1', { ...due('2027-01-20', 'Jan 20', 20), project: null, ...start })
  const browser = makeBrowser()
  const first = await openPage(server, browser, { fates: ['cut'] })
  first.change('issues', 'ISS-1', data)
  await turn()
  first.close()
  meanwhile(server, browser)
  const before = server.log.filter(e => e.k === 'issues/ISS-1').length
  const next = await openPage(server, browser)
  await turn(30)
  const issue = () => server.get('issues', 'ISS-1')
  return { server, browser, next, issue, saves: () => server.log.filter(e => e.k === 'issues/ISS-1').length - before }
}
const dayOf = (issue: Data | undefined) => TOGETHER['issues']!.fields.map(f => issue?.[f])
const valuesOf = (day: Data) => TOGETHER['issues']!.fields.map(f => day[f])

const NEWS: Record<string, { mine: Data; theirs: Data }> = {
  'due date': { mine: DAY, theirs: due('2027-02-03', 'Feb 3', 34) },
  project: { mine: { project: 'p-1' }, theirs: { project: 'p-2' } },
}
for (const [field, { mine, theirs }] of Object.entries(NEWS)) {
  const has = (issue: Data | undefined, data: Data) => Object.keys(data).map(f => [f, issue?.[f]]).every(([f, value]) => value === data[f as string])

  test(`a ${field} changed without a connection is saved once and nothing is asked when nobody else changed it`, async () => {
    const { next, issue, saves } = await changedAway(mine)
    assert.deepEqual([has(issue(), mine), saves(), next.questions(), next.client.pendingCount()], [true, 1, [], 0])
  })

  test(`a ${field} somebody else changed meanwhile stays, one question comes, and only “use mine” puts the own one in its place`, async () => {
    for (const use of [false, true]) {
      const { next, issue, server } = await changedAway(mine, s => { s.theirs('issues', 'ISS-1', theirs) })
      assert.deepEqual([has(issue(), theirs), next.questions().map(q => [q.kind, q.mine])], [true, [['changed', mine]]])
      next.answer(next.questions()[0]!.id, use)
      await turn(30)
      assert.deepEqual([has(server.get('issues', 'ISS-1'), use ? mine : theirs), next.questions(), next.client.pendingCount()], [true, [], 0])
    }
  })

  test(`a ${field} that is already the own one on the server asks nothing and stays`, async () => {
    const { next, issue } = await changedAway(mine, s => { s.theirs('issues', 'ISS-1', mine) })
    assert.deepEqual([has(issue(), mine), next.questions(), next.client.pendingCount()], [true, [], 0])
  })

  test(`a ${field} of an issue deleted elsewhere brings no issue back, and one of an issue that is still there is saved`, async () => {
    const away = await changedAway(mine, s => { s.mutate([{ mutationId: 'del', op: 'delete', collection: 'issues', id: 'ISS-1' }]) })
    assert.deepEqual([away.server.rows.get('issues/ISS-1')?.deleted, away.next.find('issues', 'ISS-1'), away.next.questions().map(q => q.kind)], [true, undefined, ['gone']])
    const there = await changedAway(mine)
    assert.deepEqual([has(there.next.find('issues', 'ISS-1'), mine), there.next.questions()], [true, []])
  })

  test(`a ${field} is gone from the device after a logout, and without one it is saved`, async () => {
    const out = await changedAway(mine, (_, browser) => { forgetDrafts(browser.storage, 'acct_1') })
    assert.deepEqual([has(out.issue(), mine), out.saves(), out.browser.keep()], [false, 0, []])
    const stayed = await changedAway(mine)
    assert.deepEqual([has(stayed.issue(), mine), stayed.saves()], [true, 1])
  })
}

test('a due date is saved and asked about whole, so the text of one day never stands beside another day', async () => {
  const was = due('2026-01-22', 'Jan 22', -350)
  const theirs = due('2027-02-03', 'Feb 3', 34)
  const asked = await changedAway(DAY, s => { s.theirs('issues', 'ISS-1', theirs) }, was)
  assert.deepEqual([dayOf(asked.issue()), asked.next.questions().map(q => q.mine)], [valuesOf(theirs), [DAY]])
  asked.next.answer(asked.next.questions()[0]!.id, true)
  await turn(30)
  assert.deepEqual(dayOf(asked.issue()), valuesOf(DAY))
  const renamed = await changedAway(DAY, s => { s.theirs('issues', 'ISS-1', due('2026-01-22', 'Jan 22, 2026', -350)) }, was)
  assert.deepEqual([dayOf(renamed.issue()), renamed.next.questions()], [valuesOf(DAY), []])
  const sameDay = await changedAway(DAY, s => { s.theirs('issues', 'ISS-1', due('2027-01-22', 'Jan 22, 2027', 22)) })
  assert.deepEqual([sameDay.issue()?.['dueDate'], sameDay.next.questions()], ['2027-01-22', []])
})

test('a due date changed on an open page is sent whole over a newer text of the old day, and asks about a newer day', async () => {
  for (const [theirs, day, count] of [[due('2026-01-22', 'Jan 22, 2026', -350), DAY, 0], [due('2027-02-03', 'Feb 3', 34), due('2027-02-03', 'Feb 3', 34), 1]] as const) {
    const server = seeded()
    server.theirs('issues', 'ISS-1', due('2026-01-22', 'Jan 22', -350))
    const page = await openPage(server, makeBrowser())
    server.theirs('issues', 'ISS-1', theirs)
    page.change('issues', 'ISS-1', DAY)
    await turn(30)
    assert.deepEqual([dayOf(server.get('issues', 'ISS-1')), page.questions().length], [valuesOf(day), count])
  }
})

test('a due date taken off without a connection is kept, and asks when somebody else set another day', async () => {
  const none = { due: null, dueFull: null, dueSort: null, dueDate: null }
  const alone = await changedAway(none)
  assert.deepEqual([dayOf(alone.issue()), alone.next.questions()], [valuesOf(none), []])
  const met = await changedAway(none, s => { s.theirs('issues', 'ISS-1', DAY) })
  assert.deepEqual([dayOf(met.issue()), met.next.questions().map(q => q.mine)], [valuesOf(DAY), [none]])
})

test('a change the page before kept is read, and what this page keeps has the same form', async () => {
  const before = { id: 'old-1', turn: 0, at: Date.now(), op: 'patch', collection: 'issues', record: 'ISS-1', data: { status: 'done', project: 'p-1' }, from: { status: 'backlog', project: null } }
  const { next, issue } = await changedAway(DAY, (_, browser) => { browser.map.set('legan.drafts.changes.acct_1.older', JSON.stringify({ format: 1, changes: [before] })) })
  assert.deepEqual([issue()?.['status'], issue()?.['project'], issue()?.['dueDate'], next.questions()], ['done', 'p-1', '2027-01-22', []])
  const browser = makeBrowser()
  const page = await openPage(seeded(), browser, { fates: ['cut'] })
  page.change('issues', 'ISS-1', DAY)
  await turn()
  page.close()
  const { format, changes } = JSON.parse(browser.keep()[0]![1]) as { format: number; changes: Data[] }
  assert.deepEqual([format, changes.map(change => Object.keys(change).toSorted()), changes[0]!['data']], [1, [Object.keys(before).toSorted()], DAY])
})

const LIST = 'a list that is joined with what others add, which the kept form can’t say yet'
const MADE = 'set once, when the issue is made'
const NOT_PEOPLE = 'written by Legan or the server, not by a person'
const FIELDS: Record<keyof Issue, 'kept' | { not: string }> = {
  title: 'kept', description: 'kept', status: 'kept', priority: 'kept', assignee: 'kept', project: 'kept', due: 'kept', dueFull: 'kept', dueSort: 'kept', dueDate: 'kept',
  labels: { not: LIST }, links: { not: LIST }, files: { not: LIST }, reactions: { not: LIST },
  parent: { not: MADE }, importedPrivate: { not: 'letting Legan read an imported issue is a yes that is never given late' }, delegate: { not: 'giving work to Legan starts a run, which is asked for again and not repeated by itself' },
  build: { not: 'the agent and model for one run, chosen again when it starts' }, subscribed: { not: 'a small choice of one person, one click to make again' }, reviewers: { not: 'changed in a review and not on the issue' },
  declined: { not: 'the reason typed when a request is declined; the status beside it is kept' }, drafts: { not: NOT_PEOPLE },
  id: { not: MADE }, team: { not: MADE }, creator: { not: MADE }, created: { not: MADE }, createdAt: { not: MADE }, source: { not: MADE },
  changedAt: { not: NOT_PEOPLE }, finishedAt: { not: NOT_PEOPLE }, draft: { not: NOT_PEOPLE }, outside: { not: NOT_PEOPLE }, web: { not: NOT_PEOPLE }, agentWords: { not: NOT_PEOPLE }, document: { not: NOT_PEOPLE },
}
test('every field of an issue is named as kept when the page closes, or as not kept with the reason', async () => {
  const kept = Object.entries(FIELDS).flatMap(([field, how]) => (how === 'kept' ? [field] : []))
  assert.deepEqual(kept.toSorted(), [...ASKED['issues']!].toSorted())
  for (const field of Object.keys(FIELDS).filter(one => one !== 'id')) {
    const { issue } = await changedAway({ [field]: 'changed' })
    assert.equal(issue()?.[field] === 'changed', kept.includes(field), field)
  }
})

test('an issue reopened without a connection, finished again meanwhile by somebody else, opens without a question', async () => {
  const { next, issue } = await changedAway({ status: 'todo', finishedAt: null }, server => server.theirs('issues', 'ISS-1', { finishedAt: '2026-12-11T09:00:00.000Z' }), { status: 'done', finishedAt: '2026-12-07T09:00:00.000Z' })
  assert.deepEqual([issue()?.['status'], next.questions(), next.client.pendingCount()], ['todo', [], 0])
})

test('an issue reopened without a connection and canceled meanwhile asks about the status and not about the time it was finished', async () => {
  const { next, issue } = await changedAway({ status: 'todo', finishedAt: null }, server => server.theirs('issues', 'ISS-1', { status: 'canceled', finishedAt: '2026-12-11T09:00:00.000Z' }), { status: 'done', finishedAt: '2026-12-07T09:00:00.000Z' })
  assert.deepEqual([issue()?.['status'], next.questions().map(q => [q.kind, q.mine])], ['canceled', [['changed', { status: 'todo', finishedAt: null }]]])
})

const FINISHED = '2026-12-07T09:00:00.000Z'

test('an issue finished again by Undo without a connection arrives with the time it was finished first', async () => {
  const { next, issue } = await changedAway({ status: 'done', finishedAt: FINISHED }, () => {}, { status: 'todo' })
  assert.deepEqual([issue()?.['status'], issue()?.['finishedAt'], next.questions(), next.client.pendingCount()], ['done', FINISHED, [], 0])
})

test('an issue finished again by Undo and moved meanwhile by somebody else keeps the time it was finished first when the own status is chosen', async () => {
  const { next, issue } = await changedAway({ status: 'done', finishedAt: FINISHED }, server => server.theirs('issues', 'ISS-1', { status: 'in-progress' }), { status: 'todo' })
  const [question] = next.questions()
  assert.deepEqual([issue()?.['status'], question?.mine], ['in-progress', { status: 'done', finishedAt: FINISHED }])
  next.answer(question!.id, true)
  await turn(30)
  assert.deepEqual([issue()?.['status'], issue()?.['finishedAt'], next.questions()], ['done', FINISHED, []])
})

function hideTakenNumbers(server: Server, count: number) {
  for (let i = 2; i < count + 2; i++) theirsOn(server, `ISS-${i}`)
  const mutate = server.mutate
  server.mutate = list => mutate(list).map(answer => answer.status === 'conflict' ? { ...answer, record: null } : answer)
}

const numbersOn = (page: Page) => issueIdSource({
  teams: [], issues: page.state().issues, askedChanges: page.questions(), issueNumbers: page.state().issueNumbers,
})

for (const restore of [false, true]) test(`a hidden number conflict keeps the comment and link when choosing the next number ${restore ? 'with saved changes' : 'before saved changes load'}`, async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser(), { restore })
  hideTakenNumbers(server, 1)
  make(page, 'ISS-2', 'Mine')
  page.say('ISS-2', 'My comment')
  page.change('issues', 'ISS-1', { links: ['ISS-2'] })
  await turn(30)
  if (!restore) await page.keep()
  await turn(30)
  assert.deepEqual(page.questions().map(q => [q.kind, q.record]), [['taken', 'ISS-2']])
  page.answer(page.questions()[0]!.id, true, numbersOn(page))
  await turn(30)
  assert.equal(server.get('issues', 'ISS-2')?.['title'], 'Someone else’s')
  assert.equal(server.get('issues', 'ISS-3')?.['title'], 'Mine')
  assert.deepEqual(saidOn(server, 'ISS-2'), [])
  assert.deepEqual(saidOn(server, 'ISS-3'), ['My comment'])
  assert.deepEqual(server.get('issues', 'ISS-1')?.['links'], ['ISS-3'])
  assert.deepEqual(page.questions(), [])
})

test('after 30 hidden number conflicts the 31st try saves the item', async () => {
  const server = seeded()
  const page = await openPage(server, makeBrowser())
  hideTakenNumbers(server, 30)
  make(page, 'ISS-2', 'Mine')
  for (let i = 2; i < 32; i++) {
    await turn(30)
    assert.deepEqual(page.questions().map(q => [q.kind, q.record]), [['taken', `ISS-${i}`]])
    page.answer(page.questions()[0]!.id, true, numbersOn(page))
  }
  await turn(30)
  const tries = page.posts.flat().filter(m => m.collection === 'issues' && m.op === 'put')
  assert.deepEqual(tries.map(m => m.id), Array.from({ length: 31 }, (_, i) => `ISS-${i + 2}`))
  assert.equal(server.get('issues', 'ISS-32')?.['title'], 'Mine')
  assert.deepEqual(page.questions(), [])
})

test('the team count in the snapshot skips 30 hidden numbers on the first try', async () => {
  const server = seeded()
  const snapshot = server.snapshot()
  hideTakenNumbers(server, 30)
  server.snapshot = () => ({ ...snapshot, numbers: { ISS: 31 } })
  const page = await openPage(server, makeBrowser())
  make(page, numbersOn(page)(null), 'Mine')
  await turn(30)
  assert.deepEqual(page.posts.flat().filter(m => m.collection === 'issues').map(m => m.id), ['ISS-32'])
  assert.equal(server.get('issues', 'ISS-32')?.['title'], 'Mine')
})
