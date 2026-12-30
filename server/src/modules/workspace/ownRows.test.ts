import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from './index.ts'
import { syncRead } from './read.ts'

const VALUES = 'storeValues'
const FAVORITES = [VALUES, 'favorites'] as const
const SETTINGS = [VALUES, 'settings'] as const
const OWN: readonly (readonly [collection: string, id: string])[] = [
  ...['settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred'].map(id => [VALUES, id] as const),
  ['homeDocumentViews', 'home'],
  ['drafts', 'launch'],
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
  return { db, records, owner, admin, member, guest, everybodyJoins, store, readerOf, sync, ask, send, plainRows }
}

let sent = 0
const put = (who: Person, [collection, id]: readonly [string, string], more: Partial<Sent> = {}): Sent => ({ mutationId: `own-${++sent}`, op: 'put', collection, id, data: valueOf(who, id), ...more })
const statuses = (results: readonly MutationResult[]) => results.map(result => (result.status === 'refused' ? `refused:${result.reason}` : result.status))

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

const fromModule = (id: string, i: number) => ({ mutationId: `probe:${i}`, op: 'put' as const, collection: 'probeValues', id, data: {} })

test('an id with a control character is refused for a person alone from a page and from a module, and saves nothing', async t => {
  const { db, records, owner, member, send } = await setup(t)
  records.policy('probeValues', { owner: 'probe', reads: 'owner' })
  const ids = [storedId('favorites', member), storedId('favorites', owner), '\u001ffavorites', 'favorites\u001f', 'favor\u0000ites', 'favorites\u007f']
  const { results } = await send(owner, ...ids.map(id => put(owner, [VALUES, id])))
  assert.deepEqual(statuses(results), ids.map(() => 'refused:invalid_id'))
  assert.deepEqual(statuses(await records.mutate<string>(owner.id, 'server:probe', ids.map(fromModule))), ids.map(() => 'refused:invalid_id'))
  assert.deepEqual((await db.query('select id from workspace_records')).rows, [])
  assert.deepEqual(statuses(await records.mutate<string>(owner.id, 'server:probe', [fromModule('favorites', 9)])), ['applied'])
  assert.deepEqual(statuses((await send(owner, put(owner, FAVORITES))).results), ['applied'])
})
