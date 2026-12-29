import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'
import { isOwn } from './own.ts'
import { applyInParts } from './parts.ts'
import { syncRead } from './read.ts'

const VALUES = 'storeValues'
const FAVORITES = [VALUES, 'favorites'] as const
const SETTINGS = [VALUES, 'settings'] as const
const OWN: readonly (readonly [collection: string, id: string])[] = [
  ...['settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred'].map(id => [VALUES, id] as const),
  ['homeDocumentViews', 'home'],
  ['drafts', 'launch'],
  ['storeOrder', 'inbox'],
]

type Data = Record<string, unknown>
type Person = { name: string; id: AccountId; headers: Record<string, string> }
type Sent = { mutationId: string; op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Data; baseRev?: number }
type Row = { collection: string; id: string; data: Data | null }

const storedId = (id: string, { id: person }: Person) => `${id}\u001f${person}`
const valueOf = ({ name }: Person, id: string) => ({ value: { preferences: { chosen: `${name} ${id}` } } })
const listsOf = (who: Person): Row[] => OWN.map(([collection, id]) => ({ collection, id, data: valueOf(who, id) }))
const inOrder = (rows: readonly Row[]) => rows.map(({ collection, id, data }) => JSON.stringify([collection, id, data])).toSorted()

async function setup(t: TestContext) {
  const workspaceOf = new Map<AccountId, AccountId>()
  const home = (person: AccountId) => workspaceOf.get(person) ?? person
  const held: { records?: WorkspaceHandle } = {}
  const joined: Module = {
    name: 'joined',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      held.records = use(workspace)
      const handle = use(identity)
      const { requireAccount, requireReader } = handle
      handle.requireAccount = async c => home(await requireAccount(c))
      handle.requireReader = async c => {
        const { person } = await requireReader(c)
        return { workspace: home(person), person }
      }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, joined])
  t.after(() => platform.close())
  const { db } = platform
  const records = held.records!
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const person = async (name: string): Promise<Person> => {
    const { accountId, headers } = await testSignIn(app, platform)
    return { name, id: accountId, headers }
  }
  const owner = await person('Kestrel')
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [admin, member, guest] = [await person('Avocet'), await person('Merlin'), await person('Plover')]
  const members = membersFor(db, owner.id)
  await members.allowSeveral()
  const join = async (who: Person, role: 'Admin' | 'Member' | 'Guest') => {
    await members.join(who.id, role)
    workspaceOf.set(who.id, owner.id)
  }
  const everybodyJoins = async () => {
    for (const [who, role] of [[admin, 'Admin'], [member, 'Member'], [guest, 'Guest']] as const) await join(who, role)
  }
  const store = (collection: string, id: string, data: Data | null, by: Person | null = null, rev = 1) => db.query(
    `with written as (
       insert into workspace_records(account_id, collection, id, data, rev, deleted, person) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (account_id, collection, id) do update set data = excluded.data, rev = excluded.rev, deleted = excluded.deleted
       returning *)
     insert into workspace_changes(account_id, collection, id, data, rev, person, op, mutation_id, origin, created_at)
     select account_id, collection, id, data, rev, person, $8, $9, 'browser', now() from written`,
    [owner.id, collection, id, data, rev, !data, by?.id ?? null, data ? 'put' : 'delete', [collection, id, rev].join(':')],
  )
  const storeLists = async (...all: Person[]) => {
    for (const who of all) for (const { collection, id, data } of listsOf(who)) await store(collection, who === owner ? id : storedId(id, who), data, who)
  }
  const readerOf = (who: Person) => ({ workspace: owner.id, person: who.id })
  const sync = (who: Person, sources?: Parameters<typeof syncRead>[3]) => {
    const reads = syncRead(db, people, readerOf(who), sources)
    return {
      snapshot: async () => (await reads.snapshot())!.value.records,
      async changes() {
        const page = await reads.changes('fresh', 200)
        assert.ok(!page.resync)
        return page.changes
      },
    }
  }
  const ask = async (who: Person, path: string, init: RequestInit = {}) => {
    const response = await app.request(`/api${path}`, { headers: who.headers, ...init })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    return text
  }
  const send = async (who: Person, ...mutations: Sent[]) => {
    const text = await ask(who, '/sync/mutations', { method: 'POST', body: JSON.stringify({ mutations }) })
    return { text, results: (JSON.parse(text) as { results: MutationResult[] }).results }
  }
  const plainRows = async () => (await db.query<Row & { rev: string }>('select collection, id, data, rev from workspace_records where account_id = $1 and id <> all($2::text[]) and position(chr(31) in id) = 0 order by collection, id', [owner.id, ['open', 'closed']])).rows
  return { db, records, owner, admin, member, guest, members, join, everybodyJoins, store, storeLists, readerOf, sync, ask, send, plainRows }
}

let sent = 0
const put = (who: Person, [collection, id]: readonly [string, string], more: Partial<Sent> = {}): Sent => ({ mutationId: `own-${++sent}`, op: 'put', collection, id, data: valueOf(who, id), ...more })
const statuses = (results: readonly MutationResult[]) => results.map(result => (result.status === 'refused' ? `refused:${result.reason}` : result.status))

test('a snapshot and the change pages hold each person’s own lists, under the ids a page knows', async t => {
  const { owner, admin, member, guest, everybodyJoins, storeLists, sync } = await setup(t)
  await everybodyJoins()
  await storeLists(owner, admin, member)
  for (const who of [owner, admin, member, guest]) {
    const expected = inOrder(who === guest ? [] : listsOf(who))
    assert.deepEqual(inOrder(await sync(who).snapshot()), expected, `${who.name}: snapshot`)
    assert.deepEqual(inOrder(await sync(who).changes()), expected, `${who.name}: changes`)
  }
})

test('one record, a list, the ids and the past of a person’s own lists are theirs alone', async t => {
  const { records, owner, admin, member, guest, everybodyJoins, storeLists, readerOf } = await setup(t)
  await everybodyJoins()
  await storeLists(owner, admin, member)
  const collections = [...new Set(OWN.map(([collection]) => collection))]
  for (const who of [owner, admin, member, guest]) {
    const reader = readerOf(who)
    const own = who === guest ? [] : listsOf(who)
    for (const [collection, id] of OWN) {
      const data = own.length ? valueOf(who, id) : null
      const record = await records.get<string>(reader, collection, id)
      assert.deepEqual(record && [record.id, record.data], data && [id, data], `${who.name}: ${id}`)
      assert.deepEqual(await records.past(reader, collection, id, ['value']), data ? [data] : [], `${who.name}: past of ${id}`)
      for (const other of [admin, member].filter(one => one !== who)) assert.equal(await records.get<string>(reader, collection, storedId(id, other)), null, `${who.name}: ${id} of ${other.name}`)
    }
    for (const collection of collections) {
      const expected = own.filter(row => row.collection === collection)
      assert.deepEqual(inOrder(await records.list<string>(reader, collection)), inOrder(expected), `${who.name}: list of ${collection}`)
      assert.deepEqual((await records.everyId(reader, collection)).toSorted(), expected.map(row => row.id).toSorted(), `${who.name}: ids of ${collection}`)
    }
    assert.deepEqual(inOrder(await records.list<string>(reader, VALUES, { ids: ['favorites'] })), inOrder(own.filter(row => row.id === 'favorites')), `${who.name}: one id`)
  }
})

test('a read that names only the workspace finds the row under the plain id and nobody else’s', async t => {
  const { records, owner, admin, member, everybodyJoins, storeLists } = await setup(t)
  await everybodyJoins()
  await storeLists(owner, admin, member)
  for (const { collection, id, data } of listsOf(owner)) assert.deepEqual((await records.get<string>(owner.id, collection, id))?.data, data, id)
  assert.deepEqual(inOrder(await records.list<string>(owner.id, VALUES)), inOrder(listsOf(owner).filter(row => row.collection === VALUES)))
  assert.deepEqual(inOrder((await records.snapshot(owner.id)).records), inOrder(listsOf(owner)))
})

test('lists saved before they had a person are read by the owner only, not by an admin', async t => {
  const { records, owner, admin, member, guest, everybodyJoins, store, readerOf, sync } = await setup(t)
  await everybodyJoins()
  for (const { collection, id, data } of listsOf(owner)) await store(collection, id, data)
  for (const who of [owner, admin, member, guest]) {
    const expected = inOrder(who === owner ? listsOf(owner) : [])
    assert.deepEqual(inOrder(await sync(who).snapshot()), expected, `${who.name}: snapshot`)
    assert.deepEqual(inOrder(await sync(who).changes()), expected, `${who.name}: changes`)
    assert.equal((await records.get<string>(readerOf(who), ...SETTINGS)) !== null, who === owner, `${who.name}: settings`)
  }
})

test('lists saved before they had a person follow the role of owner, not the account of the workspace', async t => {
  const { owner: first, admin: next, members, everybodyJoins, store, sync } = await setup(t)
  await everybodyJoins()
  for (const { collection, id, data } of listsOf(first)) await store(collection, id, data)
  await members.setRole(first.id, 'Member')
  await members.setRole(next.id, 'Owner')
  assert.deepEqual(inOrder(await sync(next).snapshot()), inOrder(listsOf(first)))
  assert.deepEqual(inOrder(await sync(first).snapshot()), [])
  const later = { collection: VALUES, id: 'settings', data: { value: { preferences: { chosen: 'later' } } } }
  await store(VALUES, storedId('settings', first), later.data, first)
  assert.deepEqual(inOrder(await sync(first).snapshot()), inOrder([later]))
  assert.deepEqual(inOrder(await sync(next).snapshot()), inOrder(listsOf(first)))
})

const notice = (who: Person, id: string) => ({ collection: 'inbox', id, data: { title: `${who.name} ${id}` } })
const bindings: Parameters<typeof syncRead>[3] = async (_tx, _scope, batch) => new Map(batch.map(row => [row, { documents: [row.id === 'one' ? 'closed' : 'open'] }]))

test('a change of one person is checked against their own record, not another’s with the same id', async t => {
  const { owner, member, everybodyJoins, store, sync } = await setup(t)
  await everybodyJoins()
  await store('documents', 'open', { owner: owner.id, visibility: 'Workspace' })
  await store('documents', 'closed', { owner: owner.id, visibility: 'Restricted' })
  for (const id of ['one', 'two', 'three']) {
    await store('inbox', id, notice(owner, id).data, owner)
    await store('inbox', storedId(id, member), notice(member, id).data, member)
  }
  await store('inbox', storedId('two', member), null, member, 2)
  await store('inbox', 'three', null, owner, 2)
  for (const [who, ids] of [[owner, ['one', 'two']], [member, ['one', 'three']]] as const) {
    const expected = inOrder(ids.map(id => notice(who, id)))
    const reads = sync(who, bindings)
    assert.deepEqual(inOrder((await reads.changes()).filter(change => change.collection === 'inbox')), expected, `${who.name}: changes`)
    assert.deepEqual(inOrder((await reads.snapshot()).filter(record => record.collection === 'inbox')), expected, `${who.name}: snapshot`)
  }
})

test('an owner alone again retains their lists with a shared cursor, and a person who returns finds their lists', async t => {
  const { records, owner, member, members, join, store, storeLists, sync, ask } = await setup(t)
  await storeLists(owner)
  const answers = async () => {
    const page = await records.changesSince(owner.id, 0, { person: owner.id })
    assert.ok(!page.resync)
    return { snapshot: await ask(owner, '/sync/snapshot'), changes: page.changes, pages: await sync(owner).changes() }
  }
  const before = await answers()
  assert.deepEqual(inOrder(before.changes), inOrder(listsOf(owner)))
  await join(member, 'Member')
  await storeLists(member)
  const desk = { collection: 'computers', id: 'desk', data: { name: 'Desk' } }
  await store(desk.collection, desk.id, desk.data, member)
  await members.leave(member.id)
  const later = await answers()
  const { seq, ...prior } = JSON.parse(before.snapshot)
  const { seq: cursor, ...now } = JSON.parse(later.snapshot)
  assert.equal(typeof seq, 'number')
  assert.equal(typeof cursor, 'string')
  assert.deepEqual({ ...later, snapshot: now }, { ...before, snapshot: prior })
  await join(member, 'Member')
  assert.deepEqual(inOrder(await sync(member).snapshot()), inOrder([...listsOf(member), desk]))
})

test('one person alone gets the recorded answers, and each saved change adds one row', async t => {
  const { db, owner, ask, send, plainRows } = await setup(t)
  const favorites = '{"collection":"storeValues","id":"favorites","data":{"value":["one"]},"rev":1,"deleted":false}'
  const asked: [Sent, string][] = [
    [{ mutationId: 'a1', op: 'put', collection: VALUES, id: 'favorites', data: { value: ['one'] }, baseRev: 0 }, `{"mutationId":"a1","status":"applied","seq":1,"record":${favorites}}`],
    [{ mutationId: 'a2', op: 'put', collection: VALUES, id: 'favorites', data: { value: ['two'] }, baseRev: 0 }, `{"mutationId":"a2","status":"conflict","record":${favorites}}`],
    [{ mutationId: 'a1', op: 'put', collection: VALUES, id: 'favorites', data: { value: ['one'] }, baseRev: 0 }, `{"mutationId":"a1","status":"duplicate","first":{"status":"applied","seq":1,"record":${favorites}}}`],
    [{ mutationId: 'a2', op: 'put', collection: VALUES, id: 'favorites', data: { value: ['two'] }, baseRev: 0 }, `{"mutationId":"a2","status":"duplicate","first":{"status":"conflict","record":${favorites}}}`],
    [{ mutationId: 'a3', op: 'patch', collection: VALUES, id: 'settings', data: { value: {} } }, '{"mutationId":"a3","status":"refused","reason":"not_found","message":"No record has this id."}'],
    [{ mutationId: 'a4', op: 'put', collection: 'drafts', id: 'launch', data: { value: { text: 'Soon' } } }, '{"mutationId":"a4","status":"applied","seq":2,"record":{"collection":"drafts","id":"launch","data":{"value":{"text":"Soon"}},"rev":1,"deleted":false}}'],
    [{ mutationId: 'a5', op: 'delete', collection: 'drafts', id: 'launch' }, '{"mutationId":"a5","status":"applied","seq":3,"record":{"collection":"drafts","id":"launch","data":null,"rev":2,"deleted":true}}'],
  ]
  for (const [mutation, answer] of asked) assert.equal((await send(owner, mutation)).text, `{"results":[${answer}]}`)
  assert.equal(await ask(owner, '/sync/snapshot'), `{"seq":3,"records":[${favorites}],"numbers":{}}`)
  assert.deepEqual((await plainRows()).map(({ collection, id, rev }) => [collection, id, rev]), [['drafts', 'launch', '2'], [VALUES, 'favorites', '1']])
  const { rows } = await db.query<{ records: string; changes: string }>('select (select count(*) from workspace_records) as records, (select count(*) from workspace_changes) as changes')
  assert.deepEqual(rows, [{ records: '2', changes: '3' }])
})

const chosen = (who: Person) => ({ chosen: `${who.name} settings` })

test('a change of settings by one person leaves another’s settings and their revision as they were', async t => {
  const { owner, member, everybodyJoins, sync, send, plainRows } = await setup(t)
  await everybodyJoins()
  const seenBy = async (who: Person) => {
    const row = (await sync(who).snapshot()).find(({ collection, id }) => collection === VALUES && id === 'settings')
    return row && [(row.data as { value: { preferences: unknown } }).value.preferences, row.rev]
  }
  assert.deepEqual(statuses((await send(owner, put(owner, SETTINGS))).results), ['applied'])
  const before = await plainRows()
  assert.deepEqual(await seenBy(owner), [chosen(owner), 1])
  const [first] = (await send(member, put(member, SETTINGS, { baseRev: 0 }))).results
  assert.equal(first?.status, 'applied')
  assert.deepEqual([first.record.id, first.record.rev], ['settings', 1])
  assert.deepEqual(await plainRows(), before)
  assert.deepEqual([await seenBy(owner), await seenBy(member)], [[chosen(owner), 1], [chosen(member), 1]])
  const changed = { value: { preferences: { chosen: 'again' } } }
  assert.deepEqual(statuses((await send(owner, put(owner, SETTINGS, { data: changed }))).results), ['applied'])
  assert.deepEqual([await seenBy(owner), await seenBy(member)], [[{ chosen: 'again' }, 2], [chosen(member), 1]])
})

test('the first lists a new page sends are saved for their person and answer with nothing of the owner’s', async t => {
  const { owner, member, everybodyJoins, sync, send, plainRows } = await setup(t)
  await everybodyJoins()
  await send(owner, ...OWN.map(key => put(owner, key)))
  const before = await plainRows()
  assert.equal(before.length, OWN.length)
  const again = await send(owner, put(owner, FAVORITES, { baseRev: 0 }))
  assert.deepEqual(statuses(again.results), ['conflict'])
  assert.ok(again.text.includes(owner.name))
  const { text, results } = await send(member, ...OWN.map(key => put(member, key, { baseRev: 0 })))
  assert.equal(text.includes(owner.name), false)
  assert.deepEqual(statuses(results), OWN.map(() => 'applied'))
  assert.deepEqual(results.map(result => (result.status === 'applied' ? [result.record.collection, result.record.id, result.record.rev] : null)), OWN.map(([collection, id]) => [collection, id, 1]))
  const later = await send(member, ...OWN.map(key => put(member, key)))
  assert.equal(later.text.includes(owner.name), false)
  assert.deepEqual(await plainRows(), before)
  const kept = JSON.stringify(await sync(member).snapshot())
  assert.deepEqual([kept.includes(member.name), kept.includes(owner.name)], [true, false])
})

const answered = (who: Person, ...status: string[]) => ({ status, id: 'favorites', names: [who.name] })
const saved = (who: Person) => put(who, FAVORITES, { mutationId: 'shared-1' })
const late = (who: Person) => put(who, FAVORITES, { mutationId: 'shared-2', baseRev: 7 })

test('two people who send the same request id each get their own answer, also when they repeat it', async t => {
  const { owner, admin, member, everybodyJoins, send } = await setup(t)
  await everybodyJoins()
  const people = [owner, admin, member]
  const says = async (who: Person, request: Sent) => {
    const { text, results } = await send(who, request)
    const [result] = results
    assert.ok(result)
    const first = result.status === 'duplicate' ? result.first : result
    assert.ok(first.status !== 'refused' && first.record, text)
    return { status: [result.status, first.status], id: first.record.id, names: people.filter(({ name }) => text.includes(name)).map(({ name }) => name) }
  }
  for (const who of people) assert.deepEqual(await says(who, saved(who)), answered(who, 'applied', 'applied'), who.name)
  for (const who of people) assert.deepEqual(await says(who, saved(who)), answered(who, 'duplicate', 'applied'), `${who.name}: again`)
  for (const who of people) assert.deepEqual(await says(who, late(who)), answered(who, 'conflict', 'conflict'), `${who.name}: late`)
  for (const who of people) assert.deepEqual(await says(who, late(who)), answered(who, 'duplicate', 'conflict'), `${who.name}: late again`)
})

const fromModule = (id: string, i: number) => ({ mutationId: `probe:${i}`, op: 'put' as const, collection: 'probeValues', id, data: {} })

test('an id with a control character is refused from a page and from a module, and saves nothing', async t => {
  const { db, records, owner, member, everybodyJoins, send } = await setup(t)
  await everybodyJoins()
  records.policy('probeValues', { owner: 'probe', reads: 'owner' })
  const ids = [storedId('favorites', member), storedId('favorites', owner), '\u001ffavorites', 'favorites\u001f', 'favor\u0000ites', 'favorites\u007f']
  for (const who of [owner, member]) {
    const { results } = await send(who, ...ids.map(id => put(who, [VALUES, id])))
    assert.deepEqual(statuses(results), ids.map(() => 'refused:invalid_id'), who.name)
  }
  assert.deepEqual(statuses(await records.mutate<string>(owner.id, 'server:probe', ids.map(fromModule))), ids.map(() => 'refused:invalid_id'))
  assert.deepEqual((await db.query('select id from workspace_records')).rows, [])
  assert.deepEqual(statuses(await records.mutate<string>(owner.id, 'server:probe', [fromModule('favorites', 9)])), ['applied'])
  assert.deepEqual(statuses((await send(owner, put(owner, FAVORITES))).results), ['applied'])
})

test('a request id belongs to one of a person’s own records, and a repeat gives the record as they saved it', async t => {
  const { owner, member, everybodyJoins, send, plainRows } = await setup(t)
  await everybodyJoins()
  await send(owner, ...OWN.map(key => put(owner, key)))
  const before = await plainRows()
  for (const who of [member, owner]) {
    const first = put(who, FAVORITES, { mutationId: 'one-record' })
    const other = put(who, SETTINGS, { mutationId: 'one-record' })
    assert.deepEqual(statuses((await send(who, first, first, other)).results), ['applied', 'duplicate', 'refused:invalid_mutation'], who.name)
    const { results, text } = await send(who, first, other)
    assert.deepEqual(statuses(results), ['duplicate', 'refused:invalid_mutation'], who.name)
    assert.deepEqual([text.includes(owner.name), text.includes(member.name)], [who === owner, who === member])
    if (who === member) assert.deepEqual(await plainRows(), before)
  }
})

test('a change the owner saved before anybody joined is still known when it is repeated', async t => {
  const { owner, everybodyJoins, send } = await setup(t)
  const [saves, meets] = [put(owner, FAVORITES, { mutationId: 'kept-1' }), put(owner, FAVORITES, { mutationId: 'kept-2', baseRev: 7 })]
  assert.deepEqual(statuses((await send(owner, saves, meets)).results), ['applied', 'conflict'])
  await everybodyJoins()
  const { results } = await send(owner, saves, meets, put(owner, SETTINGS, { mutationId: 'kept-1' }))
  assert.deepEqual(statuses(results), ['duplicate', 'duplicate', 'refused:invalid_mutation'])
  assert.deepEqual(results.slice(0, 2).map(result => result.status === 'duplicate' && [result.first.status, result.first.status !== 'refused' && result.first.record?.data]), [['applied', valueOf(owner, 'favorites')], ['conflict', valueOf(owner, 'favorites')]])
})

test('a person takes away a list of their own, and nobody else’s goes with it', async t => {
  const { db, owner, admin, member, guest, everybodyJoins, sync, send, plainRows } = await setup(t)
  await everybodyJoins()
  const people = [owner, admin, member, guest]
  for (const who of people) assert.deepEqual(statuses((await send(who, put(who, ['drafts', 'launch']), put(who, FAVORITES))).results), ['applied', 'applied'], who.name)
  const before = await plainRows()
  const takes: Sent = { mutationId: 'takes', op: 'delete', collection: 'drafts', id: 'launch' }
  const { results } = await send(member, takes, { ...takes, mutationId: 'takes-again' }, put(member, ['drafts', 'launch'], { baseRev: 9 }))
  assert.deepEqual(statuses(results), ['applied', 'refused:deleted', 'conflict'])
  for (const result of results) assert.ok(result.status !== 'duplicate' && 'record' in result && result.record?.id === 'launch')
  assert.deepEqual(await plainRows(), before)
  for (const who of people) {
    const drafts = (await sync(who).snapshot()).filter(row => row.collection === 'drafts')
    assert.deepEqual(inOrder(drafts), inOrder(who === member ? [] : [{ collection: 'drafts', id: 'launch', data: valueOf(who, 'launch') }]), who.name)
  }
  const { rows } = await db.query<{ person: string }>("select distinct person from workspace_records where account_id = $1 and position(chr(31) in id) = 0", [owner.id])
  assert.deepEqual(rows, [{ person: owner.id }])
})

test('an empty change of a person’s own list keeps its number, also when it is repeated', async t => {
  const { db, owner, member, everybodyJoins, store, send } = await setup(t)
  await everybodyJoins()
  await store(...FAVORITES, { value: ['owner'] }, owner, 7)
  await send(member, put(member, FAVORITES))
  const empty: Sent = { mutationId: 'empty', op: 'patch', collection: VALUES, id: 'favorites', data: {} }
  const record = { collection: VALUES, id: 'favorites', data: valueOf(member, 'favorites'), rev: 1, deleted: false }
  for (const sends of [[empty], [empty, empty]]) for (const result of (await send(member, ...sends)).results) {
    assert.deepEqual((result.status === 'duplicate' ? result.first : result).record, record)
  }
  assert.equal((await db.query("select 1 from workspace_changes where account_id = $1 and person = $2", [owner.id, member.id])).rows.length, 1)
})

test('the other values of the workspace stay the owner’s to change', async t => {
  const { owner, admin, member, guest, everybodyJoins, send, plainRows, db } = await setup(t)
  await everybodyJoins()
  const others = ['workspace', 'agent', 'computer', 'channels', 'pins', 'reviewsPending', 'importJob', 'unheard'].map(id => [VALUES, id] as const)
  assert.deepEqual(statuses((await send(owner, ...others.map(key => put(owner, key)))).results), others.map(() => 'applied'))
  const before = await plainRows()
  for (const who of [admin, member, guest]) {
    const { results, text } = await send(who, ...others.map(key => put(who, key)), ...others.map(key => put(who, key, { baseRev: 0 })), put(who, ['storeOrder', 'issues']))
    assert.deepEqual(new Set(statuses(results)), new Set(['refused:not_found']), who.name)
    assert.equal(text.includes(owner.name), false)
  }
  assert.deepEqual(await plainRows(), before)
  assert.equal((await db.query('select 1 from workspace_records where position(chr(31) in id) > 0')).rows.length, 0)
})

const states = (who: Person) => [1, 2, 3].map(n => ({ value: `${who.name} ${n}` }))

test('the last state and the states up to a number are those of a person’s own list', async t => {
  const { records, owner, member, everybodyJoins, send, readerOf } = await setup(t)
  await everybodyJoins()
  for (const who of [member, owner]) for (const data of states(who)) await send(who, put(who, FAVORITES, { data }))
  for (const who of [member, owner]) {
    const past = (options: Parameters<WorkspaceHandle['past']>[4]) => records.past(readerOf(who), ...FAVORITES, ['value'], options)
    assert.deepEqual([await past({}), await past({ lastOnly: true }), await past({ upTo: 2 }), await past({ upTo: 2, lastOnly: true })], [states(who), states(who).slice(2), states(who).slice(0, 2), states(who).slice(1, 2)], who.name)
  }
})

test('a long batch of a person’s own lists is saved whole, and its repeat is known', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const { owner, member, everybodyJoins, send, plainRows, sync } = await setup(t)
  await everybodyJoins()
  await send(owner, put(owner, FAVORITES))
  await send(member, put(member, FAVORITES, { data: { value: 'x'.repeat(15_000) } }))
  const before = await plainRows()
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 100_000 })
  const batch = Array.from({ length: 40 }, (_, n) => put(member, FAVORITES, { op: 'patch', data: { more: n } }))
  assert.deepEqual(new Set(statuses((await send(member, ...batch)).results)), new Set(['applied']))
  assert.deepEqual(new Set(statuses((await send(member, ...batch)).results)), new Set(['duplicate']))
  assert.equal((await sync(member).snapshot())[0]?.data?.['more'], 39)
  assert.deepEqual(await plainRows(), before)
})

test('a read for one person gives the plain ids, and an id with a person in it finds nothing', async t => {
  const { records, owner, admin, member, everybodyJoins, storeLists, readerOf } = await setup(t)
  await everybodyJoins()
  await storeLists(owner, admin, member)
  const page = await records.changesSince(owner.id, 0, { person: member.id })
  assert.ok(!page.resync)
  assert.deepEqual([inOrder((await records.snapshot(owner.id, member.id)).records), inOrder(page.changes)], [inOrder(listsOf(member)), inOrder(listsOf(member))])
  for (const who of [owner, member]) {
    const id = storedId('favorites', member)
    assert.deepEqual(await records.list(readerOf(who), VALUES, { ids: [id] }), [], who.name)
    assert.deepEqual(await records.past(readerOf(who), VALUES, id, ['value']), [], who.name)
    assert.equal(isOwn({ collection: VALUES, id }, who.id), who === member)
  }
})

test('a later state of an old list without a person does not stand before a person’s own', async t => {
  const { records, member, everybodyJoins, store, readerOf } = await setup(t)
  await everybodyJoins()
  await store(VALUES, storedId('favorites', member), { value: 'own' }, member)
  await store(...FAVORITES, { value: 'old' }, null, 2)
  for (const options of [{}, { lastOnly: true }]) assert.deepEqual(await records.past(readerOf(member), ...FAVORITES, ['value'], options), [{ value: 'own' }])
})

test('a request is remembered under the id that was sent', async t => {
  const { db, member, everybodyJoins, send } = await setup(t)
  await everybodyJoins()
  const marked = storedId('favorites', member)
  const { results } = await send(member, put(member, FAVORITES), put(member, FAVORITES, { baseRev: 9 }), put(member, ['drafts', marked]))
  assert.deepEqual(statuses(results), ['applied', 'conflict', 'refused:invalid_id'])
  const { rows } = await db.query<{ status: string; id: string }>('select status, id from workspace_mutations order by status')
  assert.deepEqual(rows, [{ status: 'applied', id: 'favorites' }, { status: 'conflict', id: 'favorites' }, { status: 'refused', id: marked }])
})

test('a long batch is cut by the size of a person’s own record, also when it is sent again', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const { db, records, member, everybodyJoins, store, readerOf } = await setup(t)
  await everybodyJoins()
  await store(VALUES, storedId('favorites', member), { value: 'x'.repeat(15_000) }, member)
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 500_000, answerBytes: 2_000_000 })
  const batch = Array.from({ length: 40 }, () => put(member, FAVORITES, { op: 'patch', data: {}, baseRev: 9 }))
  const parts = async () => {
    let count = 0
    await applyInParts(db, new Map(), readerOf(member), batch, async () => (count++, []))
    return count
  }
  assert.ok(await parts() > 1)
  assert.deepEqual(new Set(statuses((await records.mutateInParts(readerOf(member), batch))!)), new Set(['conflict']))
  assert.ok(await parts() > 1)
})

const shared = (enabled: boolean) => ({
  workspace: { timeZone: enabled ? 'Asia/Tokyo' : 'UTC' },
  features: { documents: { access: enabled ? 'Restricted' : 'Workspace' }, factory: { enabled } },
})
const personal = (who: Person) => ({ username: { mv: who.name }, notifications: { draftReady: false }, preferences: chosen(who) })
const privateSettings = (who: Person, enabled: boolean) => ({
  ...personal(who), ...shared(enabled), agent: { enabled, teams: [who.name] }, security: { domains: [who.name] }, billing: { plan: who.name }, unknown: who.name,
})
const expectedSettings = (who: Person, enabled: boolean) => ({ value: {
  ...personal(who), ...shared(enabled),
  workspace: { fiscalMonth: 'January', region: '', ...shared(enabled).workspace },
  agent: { enabled, assigners: 'Team members', feedback: false, approver: 'Issue owner', teams: [], sources: 'Linked only', sendThrough: 'Drafts only', draftsUsed: 0 },
  security: { emailCode: true, google: true, domains: [], invite: 'Admins', session: '30 days' },
  billing: { plan: 'Free', paymentMethod: 'No card on file', billingEmail: '', renews: '' },
} })

test('H11 first settings have a complete workspace before the Owner saves anything', async t => {
  const { owner, member, everybodyJoins, send, sync } = await setup(t)
  await everybodyJoins()
  const [first] = (await send(member, put(member, SETTINGS, { baseRev: 0 }))).results
  assert.equal(first?.status, 'applied')
  const defaults = { fiscalMonth: 'January', timeZone: '', region: '' }
  assert.ok(first.record.data)
  assert.deepEqual((first.record.data['value'] as Data)['workspace'], defaults)
  await send(owner, put(owner, SETTINGS))
  const workspaceOf = async () => ((await sync(member).snapshot())[0]!.data!['value'] as Data)['workspace']
  assert.deepEqual(await workspaceOf(), defaults)
  await send(owner, put(owner, SETTINGS, { data: { value: { workspace: { region: 'North' } } } }))
  assert.deepEqual(await workspaceOf(), { ...defaults, region: 'North' })
})

test('H11 a long batch of small settings stays in one part for the Owner alone', async t => {
  const { db, owner, readerOf } = await setup(t)
  const batch = Array.from({ length: 40 }, () => put(owner, SETTINGS))
  for (const writer of [owner.id, readerOf(owner)]) {
    const sizes: number[] = []
    await applyInParts(db, new Map(), writer, batch, async part => (sizes.push(part.length), []))
    assert.deepEqual(sizes, [40])
  }
})

test('H11 a member’s long batch reserves room for the shared settings', async t => {
  const { db, member, everybodyJoins, readerOf } = await setup(t)
  await everybodyJoins()
  const batch = Array.from({ length: 40 }, () => put(member, SETTINGS))
  const sizes: number[] = []
  await applyInParts(db, new Map(), readerOf(member), batch, async part => (sizes.push(part.length), []))
  assert.deepEqual(sizes, [25, 15])
})

test('H11 a full settings write keeps personal fields and takes shared fields only from the Owner', async t => {
  const { owner, member, admin, everybodyJoins, send, sync, plainRows } = await setup(t)
  await everybodyJoins()
  const value = privateSettings(owner, false)
  await send(owner, put(owner, SETTINGS, { data: { value: { ...value, features: { ...value.features, factory: { enabled: false, accountsOnSeen: true } } } } }))
  const before = await plainRows()
  for (const who of [member, admin]) {
    assert.deepEqual(await sync(who).snapshot(), [])
    const data = { unknown: true, value: privateSettings(who, true) }
    for (const op of ['put', 'patch'] as const) {
      const [result] = (await send(who, put(who, SETTINGS, { op, data }))).results
      assert.equal(result?.status, 'applied')
      assert.deepEqual(result.record.data, expectedSettings(who, false))
      assert.deepEqual((await sync(who).snapshot())[0]?.data, result.record.data)
    }
  }
  assert.deepEqual(await plainRows(), before)
  await send(member, put(member, SETTINGS, { data: { value: { features: { factory: { accountsOnSeen: true } } } } }))
  await send(owner, put(owner, SETTINGS, { data: { value: shared(true) } }))
  const factory = async (who: Person) => ((await sync(who).snapshot())[0]!.data!['value'] as ReturnType<typeof shared>).features.factory
  assert.deepEqual(await factory(member), { enabled: true, accountsOnSeen: true })
  for (const who of [admin, owner]) assert.deepEqual(await factory(who), { enabled: true })
})

test('H11 only shared changes advance existing personal settings in snapshots and changes', async t => {
  const { owner, member, admin, guest, everybodyJoins, send, sync, records } = await setup(t)
  await everybodyJoins()
  const save = (enabled: boolean) => send(owner, put(owner, SETTINGS, { data: { value: privateSettings(owner, enabled) } }))
  await save(false)
  for (const who of [member, admin]) await send(who, put(who, SETTINGS, { data: { value: personal(who) } }))
  await save(true)
  await send(owner, put(owner, SETTINGS, { data: { value: { ...privateSettings(owner, true), billing: { plan: 'new' } } } }))
  for (const who of [member, admin]) {
    const rows = await sync(who).changes()
    assert.deepEqual(rows.map(row => [row.rev, row.data]), [[1, expectedSettings(who, false)], [2, expectedSettings(who, true)]])
    assert.deepEqual((await sync(who).snapshot()).map(row => [row.rev, row.data]), [[2, expectedSettings(who, true)]])
  }
  assert.deepEqual(await sync(guest).snapshot(), [])
  await send(member, put(member, SETTINGS, { data: { value: privateSettings(member, false) } }))
  assert.deepEqual(await records.trueSince(owner.id, ...SETTINGS, ['value', 'features', 'factory', 'enabled'], 2), { rev: 3, now: true, from: 2 })
  assert.deepEqual((await records.get<string>(owner.id, ...SETTINGS))?.data?.['value'], { ...privateSettings(owner, true), billing: { plan: 'new' } })
})

const factorySetting = (who: Person, enabled: boolean) => put(who, SETTINGS, { data: { value: shared(enabled) } })

test('H11 a member cannot open the factory in the same batch as their settings write', async t => {
  const { records, member, owner, everybodyJoins, send } = await setup(t)
  await everybodyJoins()
  records.policy('drafts', { owner: 'probe', reads: 'owner', openWhile: settings => (settings as ReturnType<typeof shared>).features.factory.enabled })
  await send(owner, factorySetting(owner, false))
  const write = () => put(member, ['drafts', 'factory'])
  assert.deepEqual(statuses((await send(member, factorySetting(member, true), write())).results), ['applied', 'refused:switched_off'])
  await send(owner, factorySetting(owner, true))
  assert.deepEqual(statuses((await send(member, factorySetting(member, false), write())).results), ['applied', 'applied'])
})

const bound: Parameters<typeof syncRead>[3] = async (_tx, _scope, batch) => new Map(batch.map(row => [row, { documents: [], allowWithoutDocuments: true }]))
const inbox = (rows: readonly Row[]) => rows.filter(row => row.collection === 'inbox')
const runNotice = (who: Person, outcome: 'done' | 'working' = 'done', id = 'session') => ({
  mutationId: `runs:${id}:${outcome}`, id, person: who.id,
  notice: { outcome, session: id, issue: null, run: who.name, at: '2026-12-01T00:00:00Z' },
})

test('H12 a bound old notice without a person follows the Owner role', async t => {
  const { owner, admin, member, members, everybodyJoins, store, sync } = await setup(t)
  await store('inbox', 'old', { line: 'old' })
  await everybodyJoins()
  const counts = () => Promise.all([owner, admin, member].map(async who => inbox(await sync(who, bound).snapshot()).length))
  assert.deepEqual(await counts(), [1, 0, 0])
  await members.setRole(owner.id, 'Member')
  await members.setRole(admin.id, 'Owner')
  assert.deepEqual(await counts(), [0, 1, 0])
})

test('H13 two runs in one session keep separate notices and unread counts', async t => {
  const { records, owner, admin, member, everybodyJoins, sync } = await setup(t)
  await everybodyJoins()
  const notify = (who: Person, outcome: 'done' | 'working') => records.notify(owner.id, 'server:runs', runNotice(who, outcome))
  const seen = async (who: Person) => inbox(await sync(who, bound).snapshot()).map(row => [row.id, row.data?.['run'], row.data?.['read']])
  assert.equal((await notify(owner, 'done'))?.status, 'applied')
  assert.equal(await notify(member, 'working'), null)
  assert.equal((await notify(member, 'done'))?.status, 'applied')
  assert.equal((await notify(member, 'working'))?.status, 'applied')
  assert.deepEqual(await seen(member), [['session', member.name, true]])
  assert.deepEqual(await seen(owner), [['session', owner.name, false]])
  assert.deepEqual(await seen(admin), [])
})

test('H13 notice preferences and membership are checked for the named person', async t => {
  const { records, owner, member, members, everybodyJoins, send, sync } = await setup(t)
  await everybodyJoins()
  const save = (who: Person, draftReady: boolean) => send(who, put(who, SETTINGS, { data: { value: { notifications: { draftReady } } } }))
  const notify = (id: string) => records.notify(owner.id, 'server:runs', runNotice(member, 'done', id))
  await save(owner, false)
  assert.equal((await notify('first'))?.status, 'applied')
  await save(member, false)
  await save(owner, true)
  assert.equal(await notify('second'), null)
  await save(member, true)
  assert.deepEqual(inbox(await sync(member, bound).snapshot()).map(row => row.id), ['first'])
  await members.leave(member.id)
  assert.equal(await notify('third'), null)
})

test('H13 an unbound own notice stays hidden on read, patch, conflict and repeat', async t => {
  const { member, everybodyJoins, store, sync, send } = await setup(t)
  await everybodyJoins()
  await store('inbox', storedId('session', member), { line: 'sealed', read: false }, member)
  assert.equal(inbox(await sync(member, bound).snapshot()).length, 1)
  assert.deepEqual(await sync(member).snapshot(), [])
  assert.deepEqual(await sync(member).changes(), [])
  const patch = put(member, ['inbox', 'session'], { op: 'patch', data: { read: true } })
  const conflict = { ...patch, mutationId: 'late', baseRev: 0 }
  for (const [index, request] of [patch, conflict, patch, conflict].entries()) {
    const { results, text } = await send(member, request)
    assert.equal(text.includes('sealed'), false)
    assert.equal(results[0]?.status, index === 0 ? 'applied' : 'refused')
  }
  assert.equal(inbox(await sync(member, bound).snapshot())[0]?.data?.['read'], true)
})

test('H13 a notice disappears when its document closes and returns on reopening', { todo: 'move to main with run sources and issue access' }, async t => {
  const { owner, member, everybodyJoins, records, sync, store } = await setup(t)
  await everybodyJoins()
  await records.notify(owner.id, 'server:runs', runNotice(member))
  const count = async () => inbox(await sync(member).snapshot()).length
  for (const visibility of ['Workspace', 'Restricted', 'Workspace']) {
    await store('documents', 'source', { owner: owner.id, visibility })
    assert.equal(await count(), visibility === 'Workspace' ? 1 : 0)
  }
})

test('H13 the Owner retains notices after a member joins', { todo: 'move to main with run sources' }, async t => {
  const { owner, member, join, records, sync } = await setup(t)
  const { id, mutationId, notice: done } = runNotice(owner)
  await records.notify(owner.id, 'server:runs', { id, mutationId, notice: done })
  const before = inbox(await sync(owner).snapshot())
  assert.equal(before.length, 1)
  await join(member, 'Member')
  assert.deepEqual(inbox(await sync(owner).snapshot()), before)
})

test('D20 private drafts do not reserve team ids but shared issues do, including after deletion', async t => {
  const { member, admin, everybodyJoins, store, send } = await setup(t)
  await everybodyJoins()
  for (const state of ['live', 'gone']) {
    const draft = put(member, ['drafts', state], { data: { team: state } })
    assert.deepEqual(statuses((await send(member, draft)).results), ['applied'])
    await store('issues', state, { team: `shared-${state}` })
    if (state === 'gone') {
      assert.deepEqual(statuses((await send(member, { collection: 'drafts', id: state, mutationId: 'remove', op: 'delete' })).results), ['applied'])
      await store('issues', state, null, null, 2)
    }
  }
  const make = (id: string) => put(admin, ['teams', id], { data: { name: id, access: 'invite', members: [admin.id] } })
  assert.deepEqual(statuses((await send(admin, ...['live', 'gone', 'shared-live', 'shared-gone', 'free'].map(make))).results), ['applied', 'applied', 'refused:not_found', 'refused:not_found', 'applied'])
})
