import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, WORKSPACE_LIMITS, type Change, type Mutation } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const id = identity.start(platform, () => {
  throw new Error('identity uses no other module')
})
const ws = workspace.start(platform, <H extends object>() => id as unknown as H)

test('one request reads the stored team membership once', async () => {
  const account = newId('acct')
  const team = { collection: 'teams', id: 'one' }
  const [created] = await ws.mutate(account, 'browser', [{ ...team, mutationId: 'start', op: 'put', data: { members: ['first'] } }])
  assert.equal(created?.status, 'applied')
  const changes = Array.from({ length: 32 }, (_, i): Mutation => ({ ...team, mutationId: `add-${i}`, op: 'patch', data: { members: ['first', `new-${i}`] } }))
  let reads = 0
  await platform.db.tx(async tx => {
    const counted: Tx = {
      ...tx,
      query(sql, params) {
        if (/from\s+workspace_changes\b/i.test(sql) && params?.[1] === team.collection && params[2] === team.id) reads++
        return tx.query(sql, params)
      },
    }
    const results = await ws.mutate(account, 'browser', changes, { tx: counted })
    assert.deepEqual(results.map(result => result.status), changes.map(() => 'applied'))
  })
  assert.equal(reads, 1)
})

const collections = ['teams', 'projects']
const details = { name: 'Original', description: 'x'.repeat(WORKSPACE_LIMITS.recordBytes), files: [{ id: 'one', outside: true }] }

async function stored() {
  const account = newId('acct')
  const data = { id: 'middle', name: 'Middle Member', first: 'Middle', initials: 'MM', color: 'blue', email: '', title: '', role: 'Member' as const, teams: ['one'], online: false, lastSeen: '', localTime: '' }
  const [person] = await ws.mutate(account, 'browser', [{ mutationId: 'join', op: 'put', collection: 'people', id: 'middle', data }])
  assert.ok(person?.status === 'applied')
  for (const collection of collections) {
    await platform.db.query(
      'insert into workspace_records (account_id, collection, id, data, rev, deleted) values ($1, $2, $3, $4, 1, false)',
      [account, collection, 'one', JSON.stringify({ ...details, members: ['last', 'middle', 'first'] })],
    )
  }
  return { account, cursor: person.seq }
}

test('who leaves the workspace is taken out of every team and project, and listening pages hear it', async t => {
  const { account, cursor } = await stored()
  const heard = Promise.withResolvers<void>()
  const stop = await ws.subscribe(account, heard.resolve)
  t.after(stop)
  const [result] = await ws.mutate(account, 'browser', [{ mutationId: 'leave', op: 'delete', collection: 'people', id: 'middle' }])
  assert.equal(result?.status, 'applied')
  assert.equal(await ws.get(account, 'people', 'middle'), null)
  const timer = setTimeout(() => heard.reject(new Error('No change received')), 5000)
  t.after(() => clearTimeout(timer))
  await heard.promise
  const page = await ws.changesSince(account, cursor)
  assert.ok(!page.resync)
  assert.equal(page.changes.length, 3)
  for (const collection of collections) {
    const expected = { ...details, members: ['last', 'first'] }
    assert.deepEqual((await ws.get(account, collection, 'one'))?.data, expected)
    const change: Change | undefined = page.changes.find(one => one.collection === collection && one.id === 'one')
    assert.equal(change?.op, 'patch')
    assert.deepEqual(change?.data, expected)
  }
})

test('an edit from a page and one from the server keep the limit of a record', async () => {
  const { account } = await stored()
  for (const collection of collections) {
    const before = await ws.get(account, collection, 'one')
    for (const origin of ['browser', 'server:workspace'] as const) {
      const [result] = await ws.mutate(account, origin, [{ mutationId: `workspace:${collection}:${origin}`, op: 'patch', collection, id: 'one', data: { name: 'A longer name' } }])
      assert.ok(result?.status === 'refused')
      assert.equal(result.reason, 'too_large')
      assert.deepEqual(await ws.get(account, collection, 'one'), before)
    }
  }
})
