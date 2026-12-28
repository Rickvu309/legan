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

async function stored(account: AccountId, collection: string, members: string[], extra: number) {
  const data = { lead: 'a', name: 'Original', members, description: '' }
  data.description = 'x'.repeat(WORKSPACE_LIMITS.recordBytes + extra - Buffer.byteLength(JSON.stringify(data)))
  await platform.db.query(
    'insert into workspace_records (account_id, collection, id, data, rev, deleted) values ($1, $2, $3, $4, 1, false)',
    [account, collection, 'one', JSON.stringify(data)],
  )
  return data
}

for (const collection of ['teams', 'projects']) {
  test(`${collection}: a departing lead leaves the members in place`, async () => {
    for (const extra of [0, 100]) {
      const account = newId('acct')
      const person: Mutation = { mutationId: 'join', collection: 'people', id: 'a', op: 'put', data: { id: 'a' } }
      const [joined] = await ws.mutate(account, 'browser', [person])
      assert.equal(joined?.status, 'applied')
      const before = await stored(account, collection, ['b'], extra)
      const [left] = await ws.mutate(account, 'browser', [{ mutationId: 'leave', op: 'delete', collection: 'people', id: 'a' }])
      assert.equal(left?.status, 'applied')
      assert.equal(await ws.get(account, 'people', 'a'), null)
      const record = await ws.get(account, collection, 'one')
      assert.equal(record?.data?.['lead'], null)
      assert.deepEqual(record?.data, { ...before, lead: null })
    }
  })

  for (const origin of ['browser', 'server:workspace'] as const) {
    for (const [kind, data] of [['edits', { name: 'A longer name' }], ['edits to the members and the lead', { members: ['b', 'c', 'd', 'e'], lead: null }]] as const) {
      test(`${collection}: ${kind} from ${origin} keep the size limit of a record`, async () => {
        const account = newId('acct')
        await stored(account, collection, ['a', 'b'], 100)
        const before = await ws.get(account, collection, 'one')
        const [result] = await ws.mutate(account, origin, [{ mutationId: 'workspace:edit', collection, id: 'one', op: 'patch', data }])
        assert.ok(result?.status === 'refused')
        assert.equal(result.reason, 'too_large')
        assert.deepEqual(await ws.get(account, collection, 'one'), before)
      })
    }
  }
}
