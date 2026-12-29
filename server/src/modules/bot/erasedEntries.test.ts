import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId, startModules } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { MODULES } from './testing/chat.ts'

test('entries of other people keep every other value and say only that its workspace was erased', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, MODULES)
  const handles = startModules(MODULES, platform)
  const [gone, other, third] = [newId('acct'), newId('acct'), newId('acct')]
  const put = (id: string, account: string, workspace: string | null) => db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at, workspace_id)
     values ($1, $2, $1, 'message', 'person', 'own', 'telegram', $4, jsonb_build_object('note', $4::text), now(), now(), $3)`, [id, account, workspace, `Words of ${gone}`])
  await put('own', gone, gone)
  await put('theirs', other, gone)
  await put('thirds', third, gone)
  await put('apart', other, other)
  await put('mine-elsewhere', gone, other)
  await put('none', other, null)
  const rows = async () => (await db.query<Record<string, unknown> & { id: string }>('select * from bot_entries order by id')).rows
  const before = await rows()
  const found = await countAccount(platform, handles, gone)
  assert.deepEqual(found.emptied, { bot_entries: 2 })
  assert.equal(found.rows['bot_entries'], 2)
  await eraseAccount(platform, handles, gone, { settleMs: 0, stopMs: 0 })
  const expected = before.filter(row => row['account_id'] !== gone).map(row => (row['workspace_id'] === gone ? { ...row, workspace_id: 'erased' } : row))
  assert.equal(expected.length, 4)
  assert.deepEqual(await rows(), expected)
  assert.deepEqual(await countAccount(platform, handles, gone), { rows: {}, rawMails: 0 })
  await eraseAccount(platform, handles, gone, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await rows(), expected)
})
