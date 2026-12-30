import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate, newId, type ModuleHandle, type Tx } from './platform/index.ts'
import { countAccount, emptyRows, testPlatform } from './platform/testing/index.ts'

const EMPTIES = [{ table: 'letters_sent', where: 'workspace_id = (select id from erasing)', set: { workspace_id: null, made_by: 'gone' } }]
const letters: ModuleHandle = { erase: { empties: EMPTIES } }
const emptied = (id: string, words: string) => ({ id, workspace_id: null, made_by: 'gone', words })

async function setup(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [])
  await db.query('create table letters_sent (id text primary key, account_id text, workspace_id text, made_by text, words text)')
  const [gone, other] = [newId('acct'), newId('acct')]
  await db.query("insert into letters_sent values ('apart', $2, $2, $2, 'Plan'), ('first', $2, $1, $1, 'Plan'), ('none', $2, null, null, 'Plan'), ('second', $2, $1, $1, 'Notes')", [gone, other])
  const rows = async () => (await db.query('select id, workspace_id, made_by, words from letters_sent order by id')).rows
  const empty = (tx: Tx) => emptyRows(tx, { empties: EMPTIES }, [gone, []])
  const apart = { id: 'apart', workspace_id: other, made_by: other, words: 'Plan' }
  const none = { id: 'none', workspace_id: null, made_by: null, words: 'Plan' }
  return { platform, db, gone, other, rows, empty, apart, none }
}

test('the rows a rule finds stay and lose only the values it names', async t => {
  const c = await setup(t)
  assert.equal(await c.db.tx(c.empty), true)
  const left = [c.apart, emptied('first', 'Plan'), c.none, emptied('second', 'Notes')]
  assert.deepEqual(await c.rows(), left)
  assert.equal(await c.db.tx(c.empty), true)
  assert.deepEqual(await c.rows(), left)
})

test('nothing is asked of the database without a rule', async () => {
  const tx = { query: () => assert.fail('the database was asked') } as unknown as Tx
  assert.equal(await emptyRows(tx, { empties: [] }, ['acct_gone', []]), true)
})

test('while somebody holds one of the rows none is emptied, the others stay free, and a later try empties all', async t => {
  const c = await setup(t)
  const before = await c.rows()
  await c.db.tx(async holder => {
    await holder.query("select 1 from letters_sent where id = 'first' for no key update")
    await c.db.tx(async tx => {
      const from = performance.now()
      assert.equal(await c.empty(tx), false)
      const tookMs = performance.now() - from
      assert.ok(tookMs > 500 && tookMs < 5000, `it looked for ${Math.round(tookMs)} ms`)
      await c.db.query("select 1 from letters_sent where id = 'second' for no key update nowait")
      assert.equal((await tx.query('select 1')).rowCount, 1)
    })
    assert.deepEqual(await c.rows(), before)
  })
  assert.equal(await c.db.tx(c.empty), true)
  assert.deepEqual((await c.rows()).filter(row => row['workspace_id'] === c.gone), [])
})

test('rows to empty are counted apart from the rows to delete, and a row that is deleted counts there only', async t => {
  const c = await setup(t)
  await c.db.query("insert into letters_sent values ('own', $1, $1, $1, 'Plan')", [c.gone])
  assert.deepEqual(await countAccount(c.platform, [letters], c.gone), { rows: { letters_sent: 1 }, rawMails: 0, emptied: { letters_sent: 2 } })
  assert.equal((await countAccount(c.platform, [letters], newId('acct'))).emptied, undefined)
})
