import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from './client.ts'
import type { ClientOptions, Mutation, Outcome } from './client.ts'
import { keepChanges } from './kept.ts'
import type { Data } from './records.ts'

type Row = Data & { id: string }
type State = Record<string, Row[]>

const turn = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise(resolve => globalThis.setImmediate(resolve)) }

function makeServer(collection: string, data: Row) {
  const rows = new Map([[`${collection}/${data.id}`, { collection, id: data.id, data, rev: 1, deleted: false }]])
  const done = new Map<string, Outcome>()
  const log: Mutation[] = []
  function one(m: Mutation): Outcome {
    const k = `${m.collection}/${m.id}`
    const row = rows.get(k)
    const conflict: Outcome = { status: 'conflict', record: structuredClone(row ?? null) }
    if (m.baseRev !== undefined && m.baseRev !== (row?.rev ?? 0)) return conflict
    if (m.op === 'patch' && (!row || row.deleted)) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    if (Object.entries(m.from ?? {}).some(([f, from]) => ![from, m.data?.[f]].some(value => JSON.stringify(value ?? null) === JSON.stringify(row?.data[f] ?? null)))) return conflict
    const next = { collection: m.collection, id: m.id, data: { ...(m.op === 'patch' && row!.data), ...m.data } as Row, rev: (row?.rev ?? 0) + 1, deleted: m.op === 'delete' }
    rows.set(k, structuredClone(next))
    log.push(m)
    return { status: 'applied', seq: log.length, record: structuredClone(next) }
  }
  const mutate = (list: Mutation[]) => list.map(m => {
    const first = done.get(m.mutationId)
    if (first) return { mutationId: m.mutationId, status: 'duplicate' as const, first }
    done.set(m.mutationId, one(m))
    return { mutationId: m.mutationId, ...done.get(m.mutationId)! }
  })
  const olderTab = (data: Data) => mutate([{ mutationId: `older-${log.length}`, op: 'patch', collection, id: [...rows.values()][0]!.id, data }])
  const get = (id = data.id, from = collection): Data => rows.get(`${from}/${id}`)!.data
  return { rows, log, mutate, olderTab, get, collection, id: data.id }
}

type Server = ReturnType<typeof makeServer>

async function openPage(server: Server) {
  const kept = new Map<string, string>()
  const net = { hold: false }
  let held = 0
  let state: State = {}
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (patch: Data) => { state = { ...state, ...patch } as State; for (const fn of Array.from(listeners)) fn() },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => structuredClone({ seq: 1, records: [...server.rows.values()] }) }
    if (net.hold && !init.keepalive) return ++held > 500 ? new Promise<never>(() => {}) : { status: 503, ok: false, json: async () => ({}) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Mutation[] }
    const results = server.mutate(mutations)
    return { status: 200, ok: true, json: async () => ({ results }) }
  }
  class Stream {
    onerror = null
    addEventListener(type: string, fn: (event: { data: string }) => void) { if (type === 'ready') queueMicrotask(() => fn({ data: '{}' })) }
    close() {}
  }
  const defaults = () => ({ issues: [], projects: [], initiatives: [], documentTemplates: [], teams: [], people: [], favorites: [] })
  store.update(defaults())
  const client = createClient({ store, fetch, EventSource: Stream, defaults, every: () => () => {}, visible: () => () => {}, sleep: () => turn(2) })
  const storage = { get length() { return kept.size }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } }
  client.keep(queue => keepChanges(queue, { storage, account: 'acct_1', later: fn => { queueMicrotask(fn); return () => {} } }))
  await client.start()
  await turn()
  server.log.length = 0
  const row = () => (server.collection === 'storeValues' ? { id: server.id, value: state[server.id] } : state[server.collection]!.find(x => x.id === server.id)) as Row
  const change = (next: (row: Row) => Data) => {
    const data = next(row())
    store.update(server.collection === 'storeValues' ? { [server.id]: data['value'] } : { [server.collection]: state[server.collection]!.map(x => (x.id === server.id ? { ...x, ...data } : x)) })
  }
  return { client, net, change, row, kept: () => [...kept.values()].join('') }
}

type Change = (row: Row) => Data
type Order = 0 | 1

async function both(server: Server, first: Order, changes: [Change, Change]) {
  const pages = [await openPage(server), await openPage(server)] as const
  for (const page of pages) page.net.hold = true
  pages.forEach((page, i) => page.change(changes[i]!))
  await turn(3)
  for (const page of first ? pages.toReversed() : pages) { page.net.hold = false; await turn() }
  assert.deepEqual(pages.map(page => page.client.pendingCount()), [0, 0])
  return server.get()
}

const listOf = (row: Data, field: string) => (row[field] ?? []) as Row[]
const nameOf = (item: unknown) => (typeof item === 'string' ? item : (item as Data)['id'] ?? (item as Data)['fileId'])
const last = (field: string, item: unknown, also: Data = {}): Change => row => ({ [field]: [...listOf(row, field), item], ...also })
const first = (field: string, item: unknown): Change => row => ({ [field]: [item, ...listOf(row, field)] })
const without = (field: string, id: string): Change => row => ({ [field]: listOf(row, field).filter(item => nameOf(item) !== id) })
const edited = (field: string, id: string, data: Data): Change => row => ({ [field]: listOf(row, field).map(item => (item.id === id ? { ...item, ...data } : item)) })
const ORDERS: Order[] = [0, 1]

const LISTS: [string, string, (name: string) => unknown, typeof last | typeof first][] = [
  ['projects', 'activity', id => ({ id, text: id }), first],
  ['initiatives', 'activity', id => ({ id, text: id }), first],
  ['projects', 'milestones', id => ({ id, name: id }), last],
  ['documentTemplates', 'fields', id => ({ id, label: id }), last],
  ['issues', 'labels', id => id, last],
  ['issues', 'files', fileId => ({ fileId, name: fileId }), last],
  ['issues', 'links', id => id, last],
  ['projects', 'labels', id => id, last],
  ['projects', 'resources', id => id, last],
  ['projects', 'files', id => ({ id, name: id }), first],
  ['initiatives', 'projects', id => id, last],
  ['projects', 'members', id => id, last],
  ['teams', 'members', id => id, last],
  ['people', 'teams', id => id, last],
]

for (const [collection, field, make, add] of LISTS) for (const order of ORDERS) test(`${collection}, ${field}: what two pages add at the same moment is all there, the ${order ? 'second' : 'first'} page saved first`, async () => {
  const saved = await both(makeServer(collection, { id: 'x', [field]: [make('old')] }), order, [add(field, make('one')), add(field, make('two'))])
  assert.deepEqual(listOf(saved, field).map(nameOf), add === first ? [order ? 'one' : 'two', order ? 'two' : 'one', 'old'] : ['old', order ? 'two' : 'one', order ? 'one' : 'two'])
})

for (const [collection, field, make, add] of LISTS.filter(([, field]) => field !== 'activity')) for (const order of ORDERS) test(`${collection}, ${field}: one page removes an item while the other adds one, the ${order ? 'addition' : 'removal'} saved first`, async () => {
  const saved = await both(makeServer(collection, { id: 'x', [field]: [make('old'), make('stays')] }), order, [without(field, 'old'), add(field, make('new'))])
  assert.deepEqual(listOf(saved, field).map(nameOf).toSorted(), ['new', 'stays'])
})

const milestone = { id: 'm', name: 'Beta', done: false, date: '' }

for (const order of ORDERS) {
  const saved = order ? ', the second page saved first' : ', the first page saved first'
  test(`a milestone marked done and given a date at the same moment is done and has the date${saved}`, async () => {
    const { milestones } = await both(makeServer('projects', { id: 'x', milestones: [milestone] }), order, [edited('milestones', 'm', { done: true }), edited('milestones', 'm', { date: 'Jan 5' })])
    assert.deepEqual(milestones, [{ ...milestone, done: true, date: 'Jan 5' }])
  })
  test(`the same value changed twice has the value saved last${saved}`, async () => {
    const { milestones } = await both(makeServer('projects', { id: 'x', milestones: [milestone] }), order, [edited('milestones', 'm', { date: 'Jan 1' }), edited('milestones', 'm', { date: 'Jan 2' })])
    assert.equal((milestones as Row[])[0]!['date'], order ? 'Jan 1' : 'Jan 2')
  })
  test(`a milestone removed while its date changes is removed${saved}`, async () => {
    const { milestones } = await both(makeServer('projects', { id: 'x', milestones: [milestone] }), order, [without('milestones', 'm'), edited('milestones', 'm', { date: 'Jan 5' })])
    assert.deepEqual(milestones, [])
  })
  for (const [collection, field, word] of [['projects', 'milestones', 'name'], ['documentTemplates', 'fields', 'label'], ['documentTemplates', 'fields', 'placeholder']] as const) test(`an item of ${field} whose ${word} one page changes while the other removes it stays, with the new words${saved}`, async () => {
    const result = await both(makeServer(collection, { id: 'x', [field]: [{ id: 'a', [word]: 'Old' }, { id: 'b', [word]: 'Other' }] }), order, [without(field, 'a'), edited(field, 'a', { [word]: 'New' })])
    assert.deepEqual(listOf(result, field).toSorted((x, y) => x.id.localeCompare(y.id)), [{ id: 'a', [word]: 'New' }, { id: 'b', [word]: 'Other' }])
  })
  for (const [collection, key] of [['projects', 'id'], ['issues', 'fileId']] as const) test(`${collection}, files: a file one page removes while the other hears that its text was read is removed${saved}`, async () => {
    const read: Change = row => ({ files: listOf(row, 'files').map(item => (item[key] === 'f' ? { ...item, text: 'ok', lineCount: 2 } : item)) })
    const { files } = await both(makeServer(collection, { id: 'x', files: [{ [key]: 'f', name: 'Plan', text: 'waiting' }, { [key]: 'g', name: 'Other', text: 'ok' }] }), order, [without('files', 'f'), read])
    assert.deepEqual(files, [{ [key]: 'g', name: 'Other', text: 'ok' }])
  })
  test(`everything a file has stays when two pages change the list${saved}`, async () => {
    const file = { id: 'f', name: 'Plan', kind: 'pdf', later: { from: 'a newer version' } }
    const { files } = await both(makeServer('projects', { id: 'x', files: [file] }), order, [edited('files', 'f', { usedByLegan: true }), first('files', { id: 'g', name: 'New' })])
    assert.deepEqual(files, [{ id: 'g', name: 'New' }, { ...file, usedByLegan: true }])
  })
  for (const [collection, twice] of [['projects', [{ id: 'f', fileId: 'plan', name: 'Plan' }, { id: 'g', fileId: 'plan', name: 'Plan' }]], ['issues', [{ fileId: 'plan', name: 'Plan' }, { fileId: 'plan', name: 'Plan' }]]] as const) test(`${collection}, files: a file that is there twice stays twice when two pages add others${saved}`, async () => {
    const { files } = await both(makeServer(collection, { id: 'x', files: twice }), order, [last('files', { id: 'one', name: 'One' }), last('files', { id: 'two', name: 'Two' })])
    assert.deepEqual([(files as Row[]).slice(0, 2), (files as Row[]).slice(2).map(nameOf).toSorted()], [twice, ['one', 'two']])
  })
  test(`a file whose kind one page sets while the other adds a file is there once, with the kind${saved}`, async () => {
    const { files } = await both(makeServer('projects', { id: 'x', files: [{ id: 'f', name: 'Plan', kind: null }] }), order, [edited('files', 'f', { kind: 'pdf' }), last('files', { id: 'g', name: 'New' })])
    assert.deepEqual(files, [{ id: 'f', name: 'Plan', kind: 'pdf' }, { id: 'g', name: 'New' }])
  })
  test(`items without an id all stay when two pages add others${saved}`, async () => {
    const old = [{ name: 'Alpha', date: 'Jan 1' }, { name: 'Beta', date: 'Jan 2' }]
    const { milestones } = await both(makeServer('projects', { id: 'x', milestones: old }), order, [last('milestones', { id: 'one', name: 'One' }), last('milestones', { id: 'two', name: 'Two' })])
    assert.deepEqual([(milestones as Row[]).slice(0, 2), (milestones as Row[]).slice(2).map(nameOf).toSorted()], [old, ['one', 'two']])
  })
  test(`a template’s name and its fields from two pages are all saved${saved}`, async () => {
    const template = { id: 'x', name: 'Letter', summary: 'Old', fields: [{ id: 'old', label: 'Old' }] }
    const result = await both(makeServer('documentTemplates', template), order, [last('fields', { id: 'one', label: 'One' }, { name: 'Memo' }), last('fields', { id: 'two', label: 'Two' }, { summary: 'New' })])
    assert.deepEqual([result['name'], result['summary'], listOf(result, 'fields').map(nameOf).toSorted()], ['Memo', 'New', ['old', 'one', 'two']])
  })
  test(`favorites from two pages are all there, also two of the same id and another kind${saved}`, async () => {
    const { value } = await both(makeServer('storeValues', { id: 'favorites', value: [{ kind: 'team', id: 't' }] } as Row), order, [last('value', { kind: 'team-issues', id: 't' }), last('value', { kind: 'issue', id: 'i' })])
    assert.deepEqual((value as Row[]).map(({ kind, id }) => `${String(kind)} ${id}`).toSorted(), ['issue i', 'team t', 'team-issues t'])
  })
}

for (const order of ORDERS) test(`favorites: one page removes one while the other adds one, the ${order ? 'addition' : 'removal'} saved first`, async () => {
  const { value } = await both(makeServer('storeValues', { id: 'favorites', value: [{ kind: 'issue', id: 'old' }, { kind: 'issue', id: 'stays' }] } as Row), order, [without('value', 'old'), last('value', { kind: 'issue', id: 'new' })])
  assert.deepEqual(value, [{ kind: 'issue', id: 'stays' }, { kind: 'issue', id: 'new' }])
})

for (const order of ORDERS) test(`a person joins a team while another page takes somebody out and names a new lead: all of it holds, the ${order ? 'second' : 'first'} page saved first`, async () => {
  const team = { id: 'x', members: ['ann', 'bo'], lead: 'bo', joined: false }
  const saved = await both(makeServer('teams', team), order, [last('members', 'me', { joined: true }), row => ({ ...without('members', 'bo')(row), lead: 'ann' })])
  assert.deepEqual(saved, { id: 'x', members: ['ann', 'me'], lead: 'ann', joined: true })
})

test('the first favorite of an account is saved', async () => {
  const server = makeServer('storeValues', { id: 'favorites' })
  server.rows.clear()
  const page = await openPage(server)
  page.change(() => ({ value: [{ kind: 'issue', id: 'i' }] }))
  await turn()
  assert.deepEqual([server.get()['value'], page.client.pendingCount()], [[{ kind: 'issue', id: 'i' }], 0])
})

test('a file put back is in its old place', async () => {
  const files = ['a', 'b', 'c'].map(id => ({ id, name: id }))
  const server = makeServer('projects', { id: 'x', files })
  const page = await openPage(server)
  page.change(without('files', 'b'))
  await turn()
  page.change(() => ({ files }))
  await turn()
  assert.deepEqual([server.get()['files'], page.row()['files']], [files, files])
})

const saveTemplate = last('fields', { id: 'one', label: 'One' }, { name: 'Memo' })
const oldTemplate = { id: 'x', name: 'Letter', fields: [{ id: 'old', label: 'Old' }] }

test('a list and the other fields saved with it are one write', async () => {
  const server = makeServer('documentTemplates', oldTemplate)
  const page = await openPage(server)
  page.change(saveTemplate)
  await turn()
  assert.deepEqual(server.log.map(({ data }) => Object.keys(data!).toSorted()), [['fields', 'name']])
})

test('Undo takes a list and the other fields saved with it back, and leaves what another page added', async () => {
  const server = makeServer('documentTemplates', oldTemplate)
  const page = await openPage(server)
  page.net.hold = true
  page.change(saveTemplate)
  await turn(3)
  server.olderTab({ fields: [...oldTemplate.fields, { id: 'two', label: 'Two' }] })
  page.change(() => ({ name: oldTemplate.name, fields: oldTemplate.fields }))
  page.net.hold = false
  await turn()
  assert.deepEqual([server.get()['name'], listOf(server.get(), 'fields').map(nameOf)], ['Letter', ['old', 'two']])
})

const renamed: Change = row => ({ name: 'New', milestones: [...listOf(row, 'milestones'), { id: 'n', name: 'Launch' }] })
const project = { id: 'x', name: 'Old', milestones: [milestone] }
const arrived = [['New'], ['m', 'n'], 0]
const seen = (server: Server, page: Awaited<ReturnType<typeof openPage>>) => [[server.get()['name']], listOf(server.get(), 'milestones').map(nameOf), page.client.pendingCount()]

test('a project’s name and a milestone changed together both arrive once the page is online again', async () => {
  const server = makeServer('projects', project)
  const page = await openPage(server)
  page.net.hold = true
  page.change(renamed)
  await turn()
  assert.equal(server.log.length, 0)
  page.net.hold = false
  await turn()
  assert.deepEqual(seen(server, page), arrived)
})

for (const wait of [0, 3]) test(`a project’s name and a milestone changed together both arrive when the page closes ${wait ? 'while it sends' : 'right after'}`, async () => {
  const server = makeServer('projects', project)
  const page = await openPage(server)
  page.net.hold = true
  page.change(renamed)
  await turn(wait)
  void page.client.closing()
  await turn()
  assert.deepEqual([server.get()['name'], listOf(server.get(), 'milestones').map(nameOf)], ['New', ['m', 'n']])
})

test('a project deleted before a change of its name and a milestone arrives stays deleted', async () => {
  const server = makeServer('projects', project)
  const page = await openPage(server)
  page.net.hold = true
  page.change(renamed)
  await turn(3)
  server.mutate([{ mutationId: 'gone', op: 'delete', collection: 'projects', id: 'x' }])
  page.net.hold = false
  await turn()
  assert.deepEqual([server.rows.get('projects/x')!.deleted, server.log.length, page.client.pendingCount()], [true, 1, 0])
})

for (const [collection, field, make] of LISTS) test(`${collection}, ${field}: a change that waits is not kept in the browser`, async () => {
  const page = await openPage(makeServer(collection, { id: 'x', [field]: [make('old')] }))
  page.net.hold = true
  page.change(last(field, make('one')))
  await turn()
  assert.equal(page.kept(), '')
})

test('of a project’s name and a milestone changed together, the browser keeps the name', async () => {
  const page = await openPage(makeServer('projects', project))
  page.net.hold = true
  page.change(renamed)
  await turn()
  const { changes } = JSON.parse(page.kept()) as { changes: Data[] }
  assert.deepEqual(changes.map(({ op, collection, record, data, from }) => ({ op, collection, record, data, from })), [{ op: 'patch', collection: 'projects', record: 'x', data: { name: 'New' }, from: { name: 'Old' } }])
})

for (const olderFirst of [true, false]) test(`a tab from before saves its whole list ${olderFirst ? 'first: what the new page adds comes to it' : 'last: its list is the one saved'}`, async () => {
  const server = makeServer('issues', { id: 'x', labels: ['old'] })
  const page = await openPage(server)
  page.net.hold = olderFirst
  page.change(last('labels', 'new'))
  await turn()
  server.olderTab({ labels: ['old', 'older'] })
  page.net.hold = false
  await turn()
  assert.deepEqual([server.get()['labels'], page.client.pendingCount()], [olderFirst ? ['old', 'older', 'new'] : ['old', 'older'], 0])
})
