import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { LOCK_ORDER } from './modules/runs/testing/locks.ts'
import { migrate, newId, startModules } from './platform/index.ts'
import { eraseAccount, testPlatform } from './platform/testing/index.ts'

test('erasure takes the pairing lock, computers, conversation and runs in order before deleting rows', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, modules)
  const handles = startModules(modules, platform)
  const stop = platform.recordLocks([
    { kind: 'pairing', sql: /pg_advisory_xact_lock\(hashtextextended\('machines:pair:'/ },
    ...LOCK_ORDER.filter(lock => lock.kind === 'computers').map(({ kind, sql }) => ({ kind, sql })),
    { kind: 'conversation', sql: /pg_advisory_xact_lock\(hashtextextended\('bot:'/ },
    ...LOCK_ORDER.filter(lock => lock.kind === 'runs').map(({ kind, sql }) => ({ kind, sql })),
    { kind: 'delete', sql: /with erasing.*delete from/ },
  ])
  await eraseAccount(platform, handles, newId('acct'), { settleMs: 0, stopMs: 0 })
  const deletions = stop().filter(tx => tx.kinds.includes('delete'))
  assert.deepEqual(deletions.map(tx => tx.kinds), [['pairing', 'computers', 'conversation', 'runs', 'delete']])
})
