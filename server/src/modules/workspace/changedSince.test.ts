import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Mutation } from './index.ts'

type Kind = 'issues' | 'projects'

async function desk(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => assert.fail('identity uses no other module'))
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  let n = 0
  const place = async () => (await testSignIn(app, platform)).accountId
  const write = async (at: AccountId, collection: Kind, op: Mutation['op'], data?: Record<string, unknown>) => {
    const [result] = await records.mutate<string>(at, 'browser', [{ mutationId: `write-${++n}`, op, collection, id: 'one', ...(data && { data }) } as Mutation<string>])
    assert.equal(result?.status, 'applied')
  }
  const since = (at: AccountId, collection: Kind, expected: number) => db.tx(tx => records.forAgents.changedSince(tx, at, collection, 'one', expected))
  return { place, write, since }
}

test('what changed since a revision is told by the names of the fields that are different now, with the present revision', async t => {
  const { place, write, since } = await desk(t)
  const [mine, theirs] = [await place(), await place()]
  for (const collection of ['issues', 'projects'] as const) {
    await write(mine, collection, 'put', { id: 'one', status: 'todo', priority: 'low', labels: ['a', 'b'], lead: null })
    await write(theirs, collection, 'put', { id: 'one', status: 'done' })
    assert.equal(await since(mine, collection, 1), null)
    await write(mine, collection, 'patch', { status: 'active' })
    await write(mine, collection, 'patch', { labels: ['b', 'a'], summary: 'Short' })
    assert.deepEqual(await since(mine, collection, 1), { rev: 3, fields: ['labels', 'status', 'summary'] })
    assert.deepEqual(await since(mine, collection, 2), { rev: 3, fields: ['labels', 'summary'] })
    assert.equal(await since(mine, collection, 3), null)
    assert.equal(await since(theirs, collection, 1), null)
  }
})

test('a field that is gone counts as changed, and one that was put back or was only empty does not', async t => {
  const { place, write, since } = await desk(t)
  const mine = await place()
  await write(mine, 'projects', 'put', { id: 'one', name: 'Plan', status: 'planned', lead: null, summary: 'Short' })
  await write(mine, 'projects', 'patch', { status: 'active' })
  await write(mine, 'projects', 'patch', { status: 'planned' })
  assert.deepEqual(await since(mine, 'projects', 1), { rev: 3, fields: [] })
  await write(mine, 'projects', 'put', { id: 'one', name: 'Plan', status: 'planned' })
  assert.deepEqual(await since(mine, 'projects', 1), { rev: 4, fields: ['summary'] })
})

test('a revision that never was is told apart from one that changed, and a record that is gone has no answer', async t => {
  const { place, write, since } = await desk(t)
  const mine = await place()
  assert.equal(await since(mine, 'issues', 1), null)
  await write(mine, 'issues', 'put', { id: 'one', status: 'todo' })
  assert.deepEqual(await since(mine, 'issues', 9), { rev: 1, fields: null })
  await write(mine, 'issues', 'delete')
  assert.equal(await since(mine, 'issues', 1), null)
})
