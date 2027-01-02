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
  const next = (team: string | null) => platform.db.tx(tx => records.nextIssueId(tx, accountId, team))
  return { platform, records, accountId, write, next }
}

test('the next number of a team counts deleted issues, and no number of another team or too large to count on from', async t => {
  const { write, next } = await setup(t)
  await write('put', 'teams', ['ops'], { name: 'Operations', key: 'OPS', members: [] })
  await write('put', 'teams', ['bare'], { name: 'Bare', members: [] })
  assert.deepEqual([await next('ops'), await next(null), await next('bare'), await next('nowhere')], ['OPS-1', 'ISS-1', 'ISS-1', 'ISS-1'])
  await write('put', 'issues', ['OPS-2', 'OPS-9', 'OP-40', 'OPS-X-50', 'OPS-60b', 'ISS-3', 'OPS-9007199254740991', 'OPS-9007199254740992'])
  assert.deepEqual([await next('ops'), await next(null)], ['OPS-10', 'ISS-4'])
  await write('delete', 'issues', ['OPS-9'])
  assert.equal(await next('ops'), 'OPS-10')
  await write('put', 'issues', ['OPS-9007199254740990'])
  await assert.rejects(next('ops'), { code: 'no_free_number', message: 'No free issue number is left for OPS.' })
})

test('many numbers in one transaction go on from each other and from what it wrote itself, and the issues are read once for each key', async t => {
  const { platform, records, accountId, write } = await setup(t)
  await write('put', 'teams', ['ops', 'also'], { key: 'OPS', members: [] })
  await write('put', 'issues', ['OPS-4', 'ISS-9007199254740989'])
  await platform.db.tx(async tx => {
    const asked = t.mock.method(tx, 'query')
    const next = (team: string | null) => records.nextIssueId(tx, accountId, team)
    const made: string[] = []
    for (let at = 0; at < 200; at++) made.push(await next(at % 2 ? 'ops' : 'also'))
    assert.deepEqual(made, Array.from({ length: 200 }, (_, at) => `OPS-${at + 5}`))
    assert.equal(asked.mock.callCount(), 4)
    await write('put', 'issues', ['OPS-300', 'ISS-400'], {}, tx)
    assert.deepEqual([await next('ops'), await next(null), await next(null)], ['OPS-301', 'ISS-9007199254740990', 'ISS-9007199254740991'])
    await assert.rejects(next(null), { code: 'no_free_number' })
  })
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

test('numbers requested together are distinct', async t => {
  const { platform, records, accountId } = await setup(t)
  await platform.db.tx(async tx => {
    const ids = await Promise.all([1, 2].map(() => records.nextIssueId(tx, accountId, null)))
    assert.deepEqual(ids, ['ISS-1', 'ISS-2'])
  })
})

test('a check for later work looks at a bounded number of records', async t => {
  const { platform, records, accountId } = await setup(t)
  await platform.db.tx(async tx => {
    await tx.query(`insert into workspace_records (account_id, collection, id, rev, data, deleted)
      select $1, 'issues', 'id-' || n, 1, '{}', false from generate_series(1, 20000) n`, [accountId])
    await tx.query('analyze workspace_records')
    const real = tx.query
    const explain = { ...tx, query: async (sql: string, args: unknown[]) => {
      const plan = await real('explain analyze ' + sql, args)
      assert.doesNotMatch(JSON.stringify(plan.rows), /Rows Removed by Filter: 20000/)
      return real(sql, args)
    } } as Tx
    await records.forAgents.hasWork(explain, accountId, 'projects', 'missing')
  })
})
