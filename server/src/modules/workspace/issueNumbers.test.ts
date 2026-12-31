import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { testApp, untilWaiting } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from './index.ts'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const people = identity.start(platform, () => { throw new Error() })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const { accountId } = await testSignIn(app, platform)
  let n = 0
  const write = async (op: 'put' | 'delete', collection: string, ids: readonly string[], data: object = {}, tx?: Tx) => {
    const results = await records.mutate<string>(accountId, 'browser', ids.map(id => ({ mutationId: `w-${++n}`, op, collection, id, ...(op === 'put' && { data: { title: id, ...data } }) } as const)), { ...(tx && { tx }) })
    assert.deepEqual(results.map(({ status }) => status), ids.map(() => 'applied'))
  }
  const next = (team: string | null, besides?: string[]) => platform.db.tx(tx => records.nextIssueId(tx, accountId, team, besides))
  return { platform, records, accountId, write, next }
}

test('the next number of a team counts deleted issues and those named besides, and no number of another team or too large to count on from', async t => {
  const { write, next } = await setup(t)
  await write('put', 'teams', ['ops'], { name: 'Operations', key: 'OPS', members: [] })
  await write('put', 'teams', ['bare'], { name: 'Bare', members: [] })
  assert.deepEqual([await next('ops'), await next(null), await next('bare'), await next('nowhere')], ['OPS-1', 'ISS-1', 'ISS-1', 'ISS-1'])
  await write('put', 'issues', ['OPS-2', 'OPS-9', 'OP-40', 'OPS-X-50', 'OPS-60b', 'ISS-3', 'OPS-9007199254740991', 'OPS-9007199254740992'])
  assert.deepEqual([await next('ops'), await next(null)], ['OPS-10', 'ISS-4'])
  await write('delete', 'issues', ['OPS-9'])
  assert.equal(await next('ops'), 'OPS-10')
  assert.equal(await next('ops', ['OPS-10', 'OPS-11', 'ISS-90']), 'OPS-12')
  await write('put', 'issues', ['OPS-9007199254740990'])
  await assert.rejects(next('ops'), { code: 'no_free_number', message: 'No free issue number is left for OPS.' })
})

test('while one issue is being made, the next number is asked for only after it is stored', async t => {
  const { platform, records, accountId, write, next } = await setup(t)
  let other: Promise<string> | undefined
  await platform.db.tx(async tx => {
    const id = await records.nextIssueId(tx, accountId, null)
    other = next(null)
    await untilWaiting(platform, 1)
    await write('put', 'issues', [id], {}, tx)
  })
  assert.equal(await other, 'ISS-2')
})
