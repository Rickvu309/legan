import { historyFixture } from './testing/historyFixture.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, WORKSPACE_LIMITS, type Mutation } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const id = identity.start(platform, () => {
  throw new Error('identity uses no other module')
})
const ws = workspace.start(platform, <H extends object>() => id as unknown as H)
ws.policy('documents', { owner: 'documents', reads: 'document', titleField: 'title', strictFields: ['body'] })
ws.policy('agentSessions', { owner: 'runs', reads: 'sources', titleField: 'title' })

const MOST = 500
const LONG = `${'a'.repeat(MOST - 1)}😀 and more`
const CUT = 'a'.repeat(MOST - 1)
const TITLED = [['documents', 'title'], ['issues', 'title'], ['projects', 'name'], ['agentSessions', 'title']] as const

let n = 0
const send = async (a: AccountId, ...mutations: Omit<Mutation, 'mutationId'>[]) => (await ws.mutate(a, 'browser', mutations.map(m => ({ ...m, mutationId: `m-${++n}` }) as Mutation))).map(r => r.status)
const read = async (a: AccountId, collection: string, record = 'one') => {
  const { changedAt: _changedAt, finishedAt: _finishedAt, ...data } = (await ws.get<string>(a, collection, record))?.data ?? {}
  return data
}
const storedAsBefore = async (a: AccountId, collection: string, data: Record<string, unknown>) => {
  await send(a, { collection, id: 'one', op: 'put', data: {} })
  const params = [a, collection, JSON.stringify(data)]
  await platform.db.query('update workspace_records set data = $3 where account_id = $1 and collection = $2', params)
  await historyFixture(platform.db, 'update workspace_changes set data = $3 where account_id = $1 and collection = $2', params)
}

test('the limit of a title is 500, and a title at the limit stays whole', async () => {
  assert.equal(WORKSPACE_LIMITS.titleChars, MOST)
  for (const [collection, field] of TITLED) {
    const a = newId('acct')
    await send(a, { collection, id: 'one', op: 'put', data: { [field]: 'b'.repeat(MOST) } })
    assert.deepEqual(await read(a, collection), { [field]: 'b'.repeat(MOST) })
  }
})

test('a longer title is cut between characters, and the record and its other fields are stored', async () => {
  for (const [collection, field] of TITLED) {
    const a = newId('acct')
    assert.deepEqual(await send(a, { collection, id: 'one', op: 'put', data: { [field]: LONG, status: 'todo' } }), ['applied'])
    assert.deepEqual(await read(a, collection), { [field]: CUT, status: 'todo' })
    assert.deepEqual(await send(a, { collection, id: 'one', op: 'patch', data: { [field]: 'c'.repeat(MOST + 1), status: 'done' } }), ['applied'])
    assert.deepEqual(await read(a, collection), { [field]: 'c'.repeat(MOST), status: 'done' })
  }
})

test('the server’s own writes are cut the same way, and a collection without a title keeps its text', async () => {
  const a = newId('acct')
  const [made] = await ws.mutate(a, 'server:documents', [{ mutationId: 'documents:one', collection: 'documents', id: 'one', op: 'put', data: { title: LONG } } as Mutation])
  assert.equal(made?.status === 'applied' && made.record.data?.['title'], CUT)
  await send(a, { collection: 'labels', id: 'one', op: 'put', data: { title: LONG, name: LONG } })
  assert.deepEqual(await read(a, 'labels'), { title: LONG, name: LONG })
})

test('a longer title that is already stored stays while other fields change, when the whole record comes back and when a delete is undone', async () => {
  for (const [collection, field] of TITLED) {
    const a = newId('acct')
    await storedAsBefore(a, collection, { [field]: LONG, status: 'todo' })
    await send(a, { collection, id: 'one', op: 'patch', data: { status: 'doing' } })
    assert.deepEqual(await read(a, collection), { [field]: LONG, status: 'doing' })
    await send(a, { collection, id: 'one', op: 'put', data: { [field]: LONG, status: 'done' } })
    assert.deepEqual(await read(a, collection), { [field]: LONG, status: 'done' })
    await send(a, { collection, id: 'one', op: 'delete' })
    assert.deepEqual(await send(a, { collection, id: 'one', op: 'put', data: { [field]: LONG, status: 'done' } }), ['applied'])
    assert.deepEqual(await read(a, collection), { [field]: LONG, status: 'done' })
    await send(a, { collection, id: 'one', op: 'patch', data: { [field]: `${LONG}!` } })
    assert.deepEqual(await read(a, collection), { [field]: CUT, status: 'done' })
  }
})

test('a long title sent again after its answer was lost is the same change', async () => {
  const a = newId('acct')
  await send(a, { collection: 'issues', id: 'one', op: 'put', data: { title: 'Old' } })
  const change = { collection: 'issues', id: 'one', op: 'patch', data: { title: LONG }, from: { title: 'Old' } } as const
  assert.deepEqual(await send(a, change, change), ['applied', 'applied'])
  assert.deepEqual(await read(a, 'issues'), { title: CUT })
})
