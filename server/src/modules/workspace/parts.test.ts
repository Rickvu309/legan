import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Mutation, type MutationResult, type WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'
import { inParts } from './parts.ts'

let handle: WorkspaceHandle | undefined
let failsAt: number | null = null
const probe: Module = {
  name: 'probe',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    handle = use(workspace)
    handle.policy('partNotes', {
      owner: 'probe', reads: 'owner',
      rewrite: async ({ next, past }) => {
        if (next['n'] === failsAt) throw new Error('This change cannot be saved now.')
        return { ...next, places: (await past(['place'])).map(one => one['place']) }
      },
    })
    handle.policy('partKept', { owner: 'probe', reads: 'owner', undeletedFields: ['description'], undeleted: async (_tx, _accountId, _id, last) => last })
    handle.policy('partFilled', { owner: 'probe', reads: 'owner', rewrite: async ({ next }) => ({ ...next, added: 'x'.repeat(15_000) }) })
    return {}
  },
}
const { app, platform } = await testApp([identity, workspace, probe])
after(() => platform.close())
const records = handle!

const patches = (count: number, collection = 'issues'): Mutation[] => Array.from({ length: count }, (_, n) => ({ mutationId: `p-${n}`, collection, id: 'LEG-1', op: 'patch', data: { n } }))

async function person(collection = 'issues', bytes = LIMITS.recordBytes) {
  const { accountId, headers } = await testSignIn(app, platform)
  const post = (mutations: readonly unknown[]) => app.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations }) })
  const send = async (mutations: readonly unknown[]) => {
    const res = await post(mutations)
    assert.equal(res.status, 200)
    return ((await res.json()) as { results: MutationResult[] }).results
  }
  const [first] = await send([{ mutationId: 'first', collection, id: 'LEG-1', op: 'put', data: { description: 'x'.repeat(bytes - 5_000) } }])
  assert.equal(first?.status, 'applied')
  const stored = async () => (await platform.db.query<{ n: number; unit: string }>(`select (data ->> 'n')::int as n, xmin::text as unit from workspace_changes where account_id = $1 and op = 'patch' order by seq`, [accountId])).rows
  return { accountId, post, send, stored }
}

function smaller(t: TestContext) {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 500_000, answerBytes: 2_000_000 })
}

const upTo = (count: number) => Array.from({ length: count }, (_, n) => n)

test('an ordinary request is saved as one unit', async () => {
  const { send, stored } = await person('issues', 10_000)
  await send(patches(100))
  const rows = await stored()
  assert.deepEqual(rows.map(row => row.n), upTo(100))
  assert.equal(new Set(rows.map(row => row.unit)).size, 1)
})

test('the work of a change does not grow with the changes before it in the same request', async t => {
  const { accountId } = await person('issues', 10_000)
  const parse = t.mock.method(JSON, 'parse')
  await records.mutate(accountId, 'browser', patches(100))
  assert.ok(parse.mock.callCount() < 20)
})

test('what a record held before is read once for all its changes in a request', async () => {
  const { accountId } = await person('partNotes', 10_000)
  let reads = 0
  const results = await platform.db.tx(tx => records.mutate(accountId, 'browser', upTo(20).map(n => ({ mutationId: `m-${n}`, collection: 'partNotes', id: 'LEG-1', op: 'patch', data: { place: `place ${n}` } })), {
    tx: {
      ...tx,
      query: (sql, params) => {
        if (sql.includes('from workspace_changes') && sql.includes('jsonb_each')) reads++
        return tx.query(sql, params)
      },
    },
  }))
  const last = results.at(-1)
  assert.deepEqual(last?.status === 'applied' && last.record.data?.['places'], [undefined, ...upTo(19).map(n => `place ${n}`)])
  assert.equal(reads, 1)
})

test('when a later part fails the parts before it stay, and the same request again saves the rest in order', async t => {
  smaller(t)
  const { post, send, stored } = await person('partNotes')
  failsAt = 70
  assert.equal((await post(patches(100, 'partNotes'))).status, 500)
  failsAt = null
  const kept = (await stored()).length
  assert.ok(kept > 0 && kept <= 70)
  const results = await send(patches(100, 'partNotes'))
  assert.deepEqual(results.map(one => one.status), upTo(100).map(n => (n < kept ? 'duplicate' : 'applied')))
  assert.deepEqual(results.map(one => one.mutationId), upTo(100).map(n => `p-${n}`))
  assert.deepEqual((await stored()).map(row => row.n), upTo(100))
})

test('a request with a change that has no valid key is refused before any part is saved', async t => {
  smaller(t)
  const { post, stored } = await person()
  const res = await post([...patches(99), { ...patches(1)[0], mutationId: 'not a key' }])
  assert.equal(res.status, 400)
  assert.deepEqual(await stored(), [])
})

test('up to 100 changes are always answered in full, and more are all saved even when the answer is too large to write out', async t => {
  smaller(t)
  LIMITS.answerBytes = 1_000_000
  const some = await person()
  assert.equal((await some.send(patches(100))).length, 100)
  const many = await person()
  for (let round = 0; round < 2; round++) {
    const res = await many.post(patches(150))
    const { error } = (await res.json()) as { error: { code: string } }
    assert.deepEqual([res.status, error.code], [413, 'answer_too_large'])
    assert.deepEqual((await many.stored()).map(row => row.n), upTo(150))
  }
})

type Change = Partial<Mutation>
const LARGE = { description: 'x'.repeat(15_000) }

async function answersTo(t: TestContext, changes: readonly Change[], collection = 'issues'): Promise<{ statuses: number[]; units: number; largest: number }> {
  smaller(t)
  const { accountId, post } = await person(collection)
  const sent = changes.map((one, n) => ({ mutationId: `c-${n}`, collection, id: 'LEG-1', ...one }))
  const statuses = [(await post(sent)).status, (await post(sent)).status]
  const { rows } = await platform.db.query<{ bytes: number }>('select sum(octet_length(data::text))::int as bytes from workspace_changes where account_id = $1 group by xmin::text', [accountId])
  return { statuses, units: rows.length - 1, largest: Math.max(...rows.map(row => row.bytes ?? 0)) }
}

const numbers = (count: number, one: Change = {}): Change[] => upTo(count).map(n => ({ op: 'patch', data: { n }, ...one }))

const AFTER: Record<string, Change[]> = {
  'nothing else': numbers(150),
  'a delete that is refused': [{ op: 'delete', baseRev: 9 }, ...numbers(150)],
  'a put that is refused': [{ op: 'put', baseRev: 9, data: {} }, ...numbers(150)],
  'a delete with the id of the change before it': [{ op: 'patch', mutationId: 'k', data: { n: 0 } }, { op: 'delete', mutationId: 'k' }, ...numbers(149)],
  'a patch that is refused and names the longest field': [{ op: 'put', id: 'LEG-2', data: LARGE }, { op: 'patch', id: 'LEG-2', baseRev: 9, data: { description: '' } }, ...numbers(150, { id: 'LEG-2' })],
}

for (const [first, changes] of Object.entries(AFTER)) {
  test(`changes to a large record are counted in full after ${first}`, async t => {
    const { statuses, units, largest } = await answersTo(t, changes)
    assert.deepEqual([statuses, units], [[413, 413], 5])
    assert.ok(largest <= LIMITS.partBytes + LIMITS.recordBytes)
  })
}

test('a refused change is counted with the record in its answer, the first time and when it is sent again', async t => {
  assert.deepEqual((await answersTo(t, numbers(300, { baseRev: 9 }))).statuses, [413, 413])
})

test('a refused change that is sent again is counted with what its record holds by then', async t => {
  smaller(t)
  const { post, send } = await person()
  const again = upTo(300).map(n => ({ mutationId: `c-${n}`, collection: 'issues', id: 'LEG-2', op: 'patch', baseRev: 9, data: { n } }))
  await send([{ mutationId: 'small', collection: 'issues', id: 'LEG-2', op: 'put', data: {} }])
  await send(again)
  const grown = { mutationId: 'grown', collection: 'issues', id: 'LEG-2', op: 'put', data: LARGE }
  assert.equal((await post([grown, ...again])).status, 413)
})

test('a change whose id is in the request twice is counted with the record of the first one', async t => {
  const twice = numbers(300, { mutationId: 'k', id: 'LEG-2' })
  assert.deepEqual((await answersTo(t, [{ op: 'patch', mutationId: 'k', data: { n: 0 } }, ...twice])).statuses, [413, 413])
})

test('changes are counted in full where the server adds to what was sent', async t => {
  const { units, largest } = await answersTo(t, [{ op: 'put', id: 'LEG-2', data: { n: 0 } }, ...numbers(149, { id: 'LEG-2' })], 'partFilled')
  assert.ok(units >= 5)
  assert.ok(largest <= LIMITS.partBytes + LIMITS.recordBytes)
})

test('changes are counted in full for a record that is made again and gets back what it held', async t => {
  smaller(t)
  const { post, send, stored } = await person('partKept')
  await send([{ mutationId: 'gone', collection: 'partKept', id: 'LEG-1', op: 'delete' }])
  assert.equal((await post([{ mutationId: 'again', collection: 'partKept', id: 'LEG-1', op: 'put', data: {} }, ...patches(149, 'partKept')])).status, 413)
  assert.ok(new Set((await stored()).map(row => row.unit)).size >= 5)
})

const change = (n: number, id: string, op: 'put' | 'patch' | 'delete' = 'patch', data: Record<string, unknown> = { n }): Mutation => ({ mutationId: `m-${n}`, collection: 'issues', id, op, data })

test('parts keep every change in its place and hold no more than their room', () => {
  const none = { known: new Map<string, number>(), conflicts: new Map<string, string>(), records: new Map<string, number>() }
  const split = (mutations: Mutation[], sizes: Partial<typeof none>, room = 1000) => inParts(mutations, { ...none, ...sizes }, room).map(part => part.map(m => m.mutationId))
  const large = new Map([['issues\0a', 600], ['issues\0b', 600]])
  assert.deepEqual(split([change(1, 'a'), change(2, 'b'), change(3, 'a')], { records: large }), [['m-1'], ['m-2'], ['m-3']])
  assert.deepEqual(split([change(1, 'c'), change(2, 'c')], { records: large }), [['m-1', 'm-2']])
  assert.deepEqual(split([change(1, 'a'), change(2, 'a')], { known: new Map([['m-1', 0], ['m-2', 0]]), records: large }), [['m-1', 'm-2']])
  assert.deepEqual(split([change(1, 'a'), change(2, 'c')], { known: new Map([['m-1', 5000]]), records: large }), [['m-1'], ['m-2']])
  assert.deepEqual(split([change(1, 'a', 'delete'), change(2, 'a'), change(3, 'a')], { records: large }), [['m-1'], ['m-2'], ['m-3']])
  const saves = Array.from({ length: 5 }, (_, n) => change(n, 'c', 'patch', { text: 'x'.repeat(150) }))
  assert.equal(split(saves, {}).length, 1)
})
