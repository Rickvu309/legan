import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId, type Tx } from '../../platform/index.ts'
import { testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation, type Policy } from './index.ts'
import { LIMITS } from './limits.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
await platform.db.query('create table saved_text (account_id text, id text, data jsonb)')

const signedIn = identity.start(platform, () => { throw new Error('Unexpected module') })
const records = workspace.start(platform, <H extends object>() => signedIn as unknown as H)

type Data = Record<string, unknown>
type Written = NonNullable<Policy['written']>
type Entries = Parameters<Written>[2]

const observed = new Map<AccountId, { tx: Tx; entries: Entries }[]>()
const policy: Policy = {
  owner: 'probe',
  reads: 'owner',
  refuses: async (_tx, _accountId, _id, _before, next) => next['refuse'] ? { reason: 'invalid_mutation', text: 'Cannot save.' } : null,
  async written(tx, { workspace: accountId }, entries) {
    observed.get(accountId)?.push({ tx, entries })
  },
}
records.policy('notes', policy)
records.policy('plain', { owner: 'probe', reads: 'owner' })
records.policy('taken', { owner: 'probe', reads: 'owner', takes: async () => ({ status: 'refused', reason: 'not_found' }) })
const failing: typeof policy = {
  ...policy,
  async written(tx, { workspace: accountId }, [entry]) {
    assert.ok(entry)
    const live = await records.get(accountId, 'failing', entry.id, { tx })
    assert.deepEqual(live?.data, entry.after)
    const changes = await tx.query('select data from workspace_changes where account_id = $1', [accountId])
    assert.deepEqual(changes.rows, [{ data: entry.after }])
    await tx.query('insert into saved_text values ($1, $2, $3)', [accountId, entry.id, entry.after])
    throw new Error('Cannot save text now.')
  },
}
records.policy('failing', failing)

function account() {
  const id = newId('acct')
  const calls: { tx: Tx; entries: Entries }[] = []
  observed.set(id, calls)
  return { id, calls, send: (...changes: Mutation[]) => records.mutate(id, 'browser', changes) }
}

let counter = 0
const change = (id: string, op: Mutation['op'], data?: Data, collection = 'notes'): Mutation =>
  ({ mutationId: `m-${++counter}`, collection, id, op, ...(data && { data }) })

test('one call receives each live record with its first before and final after in the write transaction', async () => {
  const { id, calls } = account()
  await records.mutate(id, 'server:probe', [{ ...change('a', 'put', { text: 'old', other: true }), mutationId: 'probe:a' }])
  await platform.db.tx(async tx => {
    await records.mutate(id, 'browser', [
      change('a', 'patch', { text: 'middle' }),
      change('b', 'put', { text: 'new' }),
      change('a', 'patch', { text: 'last' }),
      change('b', 'patch', { other: false }),
      change('c', 'put', { text: 'soon deleted' }),
      change('c', 'delete'),
    ], { tx })
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.tx, tx)
    assert.deepEqual(calls[0]?.entries, [
      { id: 'a', before: { text: 'old', other: true }, after: { text: 'last', other: true } },
      { id: 'b', before: null, after: { text: 'new', other: false } },
    ])
  })
})

test('only fresh applied browser writes to the registered collection reach the rule', async () => {
  const { id, calls, send } = account()
  const put = change('a', 'put', { text: 'saved' })
  const repeat = { ...put, data: { text: 'ignored' } }
  assert.deepEqual((await send(put, repeat)).map(result => result.status), ['applied', 'duplicate'])
  assert.deepEqual(calls.map(call => call.entries), [[{ id: 'a', before: null, after: { text: 'saved' } }]])
  calls.length = 0

  assert.deepEqual((await send(
    repeat,
    change('a', 'patch', { refuse: true }),
    { ...change('a', 'patch', { text: 'conflict' }), baseRev: 0 },
    change('plain', 'put', {}, 'plain'),
  )).map(result => result.status), ['duplicate', 'refused', 'conflict', 'applied'])
  assert.equal(calls.length, 0)
  assert.deepEqual((await send(change('a', 'delete'))).map(result => result.status), ['applied'])
  assert.equal(calls.length, 0)
  await records.mutate(id, 'server:probe', [{ ...change('server', 'put', {}), mutationId: 'probe:server' }])
  assert.equal(calls.length, 0)

  await send(change('a', 'put', { text: 'back' }))
  assert.deepEqual(calls.map(call => call.entries), [[{ id: 'a', before: null, after: { text: 'back' } }]])
})

test('a throwing rule rolls back the record, change, mutation key, and owner write', async () => {
  const { id, send } = account()
  const put = change('a', 'put', { text: 'pending' }, 'failing')
  await assert.rejects(send(put), { message: 'Cannot save text now.' })
  assert.equal(await records.get(id, 'failing', 'a'), null)
  for (const table of ['workspace_changes', 'workspace_mutations', 'saved_text']) {
    assert.deepEqual((await platform.db.query(`select 1 from ${table} where account_id = $1`, [id])).rows, [])
  }
})

test('ordinary writes on either side of a takes collection reach the rule together', async () => {
  const { calls, send } = account()
  const results = await send(change('a', 'put', { n: 1 }), change('special', 'put', {}, 'taken'), change('a', 'patch', { n: 2 }))
  assert.deepEqual(results.map(result => result.status), ['applied', 'refused', 'applied'])
  assert.deepEqual(calls.map(call => call.entries), [[{ id: 'a', before: null, after: { n: 2 } }]])
})

test('each transaction of mutateInParts delivers its own before and after', async t => {
  const { id, calls } = account()
  const partBytes = LIMITS.partBytes
  LIMITS.partBytes = 100
  t.after(() => { LIMITS.partBytes = partBytes })
  const first = { text: 'x'.repeat(80) }
  const last = { text: 'y'.repeat(80) }
  const results = await records.mutateInParts(id, [change('a', 'put', first), change('a', 'patch', last)])
  assert.deepEqual(results?.map(result => result.status), ['applied', 'applied'])
  assert.deepEqual(calls.map(call => call.entries), [[{ id: 'a', before: null, after: first }], [{ id: 'a', before: first, after: last }]])
  assert.notEqual(calls[0]?.tx, calls[1]?.tx)
})

test('the rule is told which person of the workspace wrote', async t => {
  const { app, platform: { db }, platform: shared } = await testApp([identity, workspace])
  t.after(() => shared.close())
  const people = identity.start(shared, () => { throw new Error('Unexpected module') })
  const kept = workspace.start(shared, <H extends object>() => people as unknown as H)
  const { accountId: first, headers } = await testSignIn(app, shared)
  const { accountId: second } = await testSignIn(app, shared, 'second@example.test')
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(db, first)
  await members.allowSeveral()
  await members.join(second, 'Owner')
  const told: Parameters<Written>[1][] = []
  kept.policy('notes', { owner: 'probe', reads: 'owner', written: async (_tx, writer) => void told.push(writer) })
  for (const person of [first, second]) {
    const results = await kept.mutate({ workspace: first, person }, 'browser', [change('a', 'put', { text: person })])
    assert.deepEqual(results.map(result => result.status), ['applied'])
  }
  assert.deepEqual(told, [{ workspace: first, person: first }, { workspace: first, person: second }])
})

async function queries(collection: string) {
  const { id } = account()
  const sqls: string[] = []
  await platform.db.tx(tx => records.mutate(id, 'browser', [change('a', 'put', { text: 'first' }, collection), change('a', 'patch', { text: 'last' }, collection)], {
    tx: { ...tx, query: (sql, params) => { sqls.push(sql); return tx.query(sql, params) } },
  }))
  return sqls
}

test('browser saves use the same seven workspace queries with and without a written rule', async () => {
  const plain = await queries('plain')
  assert.deepEqual(plain.map(sql => sql.trim().split(/\s+/).slice(0, 3).join(' ')), [
    'select pg_advisory_xact_lock(hashtextextended(\'workspace:\' ||',
    'select m.mutation_id, m.status,',
    'select r.collection, r.id,',
    'insert into workspace_records',
    'insert into workspace_changes',
    'insert into workspace_mutations',
    'select pg_notify($1, $2)',
  ])
  assert.deepEqual(await queries('notes'), plain)
})
