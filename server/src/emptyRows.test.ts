import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate, newId, type ModuleHandle, type Row, type Tx } from './platform/index.ts'
import { countAccount, emptyRows, eraseAccount, testPlatform } from './platform/testing/index.ts'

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
  const empty = (tx: Tx) => emptyRows(tx, { empties: EMPTIES }, [gone, [], platform.clock.now()])
  const apart = { id: 'apart', workspace_id: other, made_by: other, words: 'Plan' }
  const none = { id: 'none', workspace_id: null, made_by: null, words: 'Plan' }
  return { platform, db, gone, other, rows, empty, apart, none }
}

test('the rows a rule finds stay and lose only the values it names', async t => {
  const c = await setup(t)
  assert.deepEqual(await c.db.tx(c.empty), { letters_sent: 2 })
  const left = [c.apart, emptied('first', 'Plan'), c.none, emptied('second', 'Notes')]
  assert.deepEqual(await c.rows(), left)
  assert.deepEqual(await c.db.tx(c.empty), {})
  assert.deepEqual(await c.rows(), left)
})

test('nothing is asked of the database without a rule', async () => {
  const tx: Tx = { query: () => assert.fail('the database was asked'), beforeCommit: () => assert.fail('a check was added'), afterCommit: () => assert.fail('a callback was added') }
  assert.deepEqual(await emptyRows(tx, { empties: [] }, [newId('acct'), [], new Date()]), {})
})

test('while somebody holds one of the rows none is emptied, the others stay free, and a later try empties all', async t => {
  const c = await setup(t)
  const before = await c.rows()
  await c.db.tx(async holder => {
    await holder.query("select 1 from letters_sent where id = 'first' for no key update")
    await c.db.tx(async tx => {
      const from = performance.now()
      assert.equal(await c.empty(tx), null)
      const tookMs = performance.now() - from
      assert.ok(tookMs > 500 && tookMs < 5000, `it looked for ${Math.round(tookMs)} ms`)
      await c.db.query("select 1 from letters_sent where id = 'second' for no key update nowait")
      assert.equal((await tx.query('select 1')).rowCount, 1)
    })
    assert.deepEqual(await c.rows(), before)
  })
  assert.deepEqual(await c.db.tx(c.empty), { letters_sent: 2 })
  assert.deepEqual((await c.rows()).filter(row => row['workspace_id'] === c.gone), [])
})

test('rows to empty are counted apart from the rows to delete, and a row that is deleted counts there only', async t => {
  const c = await setup(t)
  await c.db.query("insert into letters_sent values ('own', $1, $1, $1, 'Plan')", [c.gone])
  assert.deepEqual(await countAccount(c.platform, [letters], c.gone), { rows: { letters_sent: 1 }, rawMails: 0, emptied: { letters_sent: 2 } })
  assert.equal((await countAccount(c.platform, [letters], newId('acct'))).emptied, undefined)
})

test('a newly matching row held as the update starts cannot block or partially empty the batch', async t => {
  const c = await setup(t)
  await c.db.tx(async holder => {
    await c.db.tx(async tx => {
      let changed = false
      const watched: Tx = {
        ...tx,
        async query<R extends Row>(sql: string, params?: readonly unknown[]) {
          if (!changed && sql.includes('update letters_sent set')) {
            changed = true
            await c.db.query("update letters_sent set workspace_id = $1 where id = 'apart'", [c.gone])
            await holder.query("select 1 from letters_sent where id = 'apart' for update")
          }
          return tx.query<R>(sql, params)
        },
      }
      const from = performance.now()
      assert.equal(await c.empty(watched), null)
      assert.ok(performance.now() - from < 3000)
      assert.equal(changed, true)
      assert.equal((await tx.query('select 1 from letters_sent where workspace_id = $1', [c.gone])).rowCount, 3)
      await c.db.query("select 1 from letters_sent where id = 'first' for no key update nowait")
    }, { lockMs: 3500 })
  })
  assert.deepEqual(await c.db.tx(c.empty), { letters_sent: 3 })
  assert.equal((await c.rows()).filter(row => row['workspace_id'] !== null).length, 0)
})

test('a busy pass rolls back its counts and committed passes add up', async t => {
  const c = await setup(t)
  await c.db.query("insert into letters_sent values ('own', $1, $1, $1, 'Plan')", [c.gone])
  await c.db.query(`create function late_letter() returns trigger language plpgsql as $$ begin
    insert into letters_sent values ('late', old.account_id, null, null, 'Notes');
    return null;
  end $$`)
  await c.db.query("create trigger late_letter after delete on letters_sent for each row when (old.id = 'own') execute function late_letter()")
  const locked = Promise.withResolvers<void>()
  const unlock = Promise.withResolvers<void>()
  const holder = c.db.tx(async tx => {
    await tx.query("select 1 from letters_sent where id = 'second' for update")
    locked.resolve()
    await unlock.promise
  })
  await locked.promise
  let passes = 0
  try {
    const result = await eraseAccount(c.platform, [letters], c.gone, {
      settleMs: 0, stopMs: 0,
      step(name) {
        if (name === 'deleting the files and looking for late writes' && ++passes === 1) unlock.resolve()
      },
    })
    assert.equal(passes, 3)
    assert.deepEqual(result, { rows: { letters_sent: 2 }, emptied: { letters_sent: 2 }, rawMails: 0 })
    assert.deepEqual(await c.rows(), [c.apart, emptied('first', 'Plan'), c.none, emptied('second', 'Notes')])
  } finally {
    unlock.resolve()
    await holder
  }
})
