import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Queryable } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from './index.ts'
import { readLastChanges } from './read.ts'

const FACTORY = ['requirements', 'blueprints', 'workOrders', 'workAttempts', 'workReviews', 'workDeliveries', 'agentSessions']

test('the last change of a record is found through an index, also for the Factory and for chats', async t => {
  const { platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const account = newId('acct')
  await db.query(`insert into workspace_changes (account_id, collection, id, op, rev, data, origin, mutation_id, created_at)
    select $1, one, 'r' || n, 'put', 1, '{}', 'browser', one || n, now() from unnest($2::text[]) one, generate_series(1, 1000) n`, [account, FACTORY])
  await db.query('analyze workspace_changes')
  for (const collection of FACTORY) {
    const plans: string[] = []
    const explained = { query: async (sql: string, given: unknown[]) => {
      const { rows } = await db.query<Record<string, string>>(`explain ${sql}`, given)
      plans.push(rows.map(row => Object.values(row)[0]).join('\n'))
      return db.query(sql, given)
    } } as Queryable
    const changed = await readLastChanges(explained, account, collection, ['r7', 'r8'])
    assert.deepEqual([...changed.keys()].toSorted(), ['r7', 'r8'])
    assert.match(plans.join(), /Index Scan[^\n]* workspace_changes_factory/, collection)
  }
})

test('workspace writes can continue while the indexes are made', async t => {
  const { platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  await db.tx(async tx => {
    await tx.query(`create index check_workspace_changes_projects on workspace_changes (account_id, id, seq desc) where collection = 'projects';`)
    await tx.query(`create index check_workspace_changes_factory on workspace_changes (account_id, collection, id, seq desc) where collection in ('requirements', 'blueprints', 'workOrders', 'workAttempts', 'workReviews', 'workDeliveries', 'agentSessions');`)
    await db.tx(other => other.query('lock table workspace_changes in row exclusive mode nowait'))
  })
})
