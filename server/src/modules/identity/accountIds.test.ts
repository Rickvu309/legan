import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from './index.ts'

test('accounts with a workspace are read in pages without a gap, as ids only', async t => {
  let handle: IdentityHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(identity)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  assert.ok(handle)
  const made: AccountId[] = []
  for (let i = 0; i < 5; i++) {
    const { accountId, headers } = await testSignIn(app, platform, `person-${i}@legan.test`)
    if (i === 4) break
    const named = await app.request('/api/auth/workspace', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: `Office ${i}`, slug: `office-${i}` }) })
    assert.ok(named.ok, await named.text())
    made.push(accountId)
  }
  const read: AccountId[] = []
  for (let page = await handle.accountIds({ limit: 3 }); page.length; page = await handle.accountIds({ after: page.at(-1) as AccountId, limit: 3 })) read.push(...page)
  assert.deepEqual(read, made.toSorted())
})
