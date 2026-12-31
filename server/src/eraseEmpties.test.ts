import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { identity, testSignIn } from './modules/identity/index.ts'
import { createApp, migrate, startModules, type AccountId, type Module, type Platform, type Tx } from './platform/index.ts'
import { countAccount, eraseAccount, NO_MIGRATIONS, testPlatform } from './platform/testing/index.ts'

const letters: Module = {
  name: 'letters',
  migrations: NO_MIGRATIONS,
  start: () => ({ erase: { lock: 'select pg_advisory_xact_lock(1)', empties: [{ table: 'letters_sent', where: 'workspace_id = (select id from erasing)', set: { workspace_id: null, made_by: 'gone' } }] } }),
}
const MODULES = [identity, letters]
const LOOKS = /from letters_sent where .*for no key update skip locked/
const NOW = { settleMs: 0, stopMs: 0 }

type Watch = { start?: (n: number) => unknown; after?: (sql: string, n: number) => unknown; end?: (n: number) => unknown }

async function setup(t: TestContext) {
  const platform = await testPlatform()
  const holders: { release: () => void; done: Promise<void> }[] = []
  t.after(async () => {
    for (const { release } of holders) release()
    await Promise.allSettled(holders.map(({ done }) => done))
    await platform.close()
  })
  const { db, files, log } = platform
  await migrate(db, MODULES)
  await db.query('create table letters_sent (id text primary key, account_id text not null, workspace_id text, made_by text, words text)')
  const app = createApp(MODULES, platform)
  const handles = startModules(MODULES, platform)
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const person = async (name: string) => {
    const { accountId, headers } = await testSignIn(app, platform)
    const made = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name }) })
    assert.equal(made.status, 201)
    return accountId
  }
  const [gone, other] = [await person('Studio'), await person('Workshop')]
  const put = (id: string, account: AccountId, workspace: AccountId | null, tx: Pick<Tx, 'query'> = db) =>
    tx.query('insert into letters_sent values ($1, $2, $3, $3, $4)', [id, account, workspace, 'Plan'])
  await put('own', gone, gone)
  await put('theirs', other, gone)
  await put('second', other, gone)
  await put('apart', other, other)
  await put('none', other, null)
  await files.put(`${gone}/file_1`, Buffer.from('Plan'))
  const file = join(platform.config.filesDir, gone, 'file_1')
  const rows = async () => (await db.query<{ id: string }>('select id, account_id, workspace_id, made_by, words from letters_sent order by id')).rows
  const row = (id: string, workspace: string | null, words = 'Plan', madeBy = workspace) => ({ id, account_id: other, workspace_id: workspace, made_by: madeBy, words })
  const emptied = (id: string, words = 'Plan') => row(id, null, words, 'gone')
  const erase = ({ start, after, end }: Watch = {}, options = NOW, removeFolder = files.removeFolder) => {
    let n = 0
    const watched: Platform['db'] = {
      ...db,
      async tx(work, limits) {
        let mine = 0
        try {
          return await db.tx(tx => work({
            ...tx,
            async query(sql: string, params?: readonly unknown[]) {
              if (!mine && sql.includes('pg_advisory_xact_lock')) {
                mine = ++n
                await start?.(mine)
              }
              const answer = await tx.query(sql, params)
              await after?.(sql, mine)
              return answer
            },
          } as typeof tx), limits)
        } finally {
          if (mine) await end?.(mine)
        }
      },
    }
    return eraseAccount({ db: watched, log, files: { ...files, removeFolder } }, handles, gone, options)
  }
  const hold = async (work: (tx: Tx) => Promise<unknown>, then: (tx: Tx) => Promise<unknown> = async () => {}) => {
    const held = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const done = db.tx(async tx => {
      await work(tx)
      held.resolve()
      await release.promise
      await then(tx)
    })
    const holder = { release: () => release.resolve(), done }
    holders.push(holder)
    await Promise.race([held.promise, done])
    return holder
  }
  const count = () => countAccount(platform, handles, gone)
  return { platform, db, service, gone, other, put, file, rows, row, emptied, erase, hold, count }
}

const holdRow = (id: string) => (tx: Tx) => tx.query('select id from letters_sent where id = $1 for no key update', [id])

test('rows of other people keep standing without the erased workspace, and a second erase changes nothing', async t => {
  const c = await setup(t)
  const before = await c.count()
  assert.deepEqual(before.emptied, { letters_sent: 2 })
  assert.equal(before.rows['letters_sent'], 1)
  const found = await c.erase()
  const signedOut = Object.keys(before.rows).filter(table => !(table in found.rows))
  assert.ok(signedOut.every(table => table.startsWith('identity_')), signedOut.join(', '))
  assert.deepEqual(found, { ...before, rows: Object.fromEntries(Object.entries(before.rows).filter(([table]) => table in found.rows)) })
  const left = [c.row('apart', c.other), c.row('none', null), c.emptied('second'), c.emptied('theirs')]
  assert.deepEqual(await c.rows(), left)
  assert.deepEqual(await c.count(), { rows: {}, rawMails: 0 })
  await c.erase()
  assert.deepEqual(await c.rows(), left)
})

test('a row that somebody holds is tried again while the other rows stay free', async t => {
  const c = await setup(t)
  const holder = await c.hold(holdRow('theirs'), tx => tx.query("update letters_sent set words = 'Later' where id = 'theirs'"))
  let looks = 0
  let transactions = 0
  await c.erase({
    start: n => { transactions = n },
    async after(sql) {
      if (LOOKS.test(sql)) looks++
      if (!/^rollback to savepoint/i.test(sql) || looks !== 2) return
      await c.db.query("select id from letters_sent where id = 'second' for no key update nowait")
      holder.release()
      await holder.done
    },
  })
  assert.equal(looks, 3)
  assert.equal(transactions, 1)
  assert.deepEqual(await c.rows(), [c.row('apart', c.other), c.row('none', null), c.emptied('second'), c.emptied('theirs', 'Later')])
})

test('a pass that gives up lets a waiting writer finish and leaves the files, and the next pass ends the erase', async t => {
  const c = await setup(t)
  const holder = await c.hold(holdRow('theirs'), tx => tx.query("update letters_sent set words = 'Later' where id in ('own', 'theirs')"))
  const removed: number[] = []
  let ended = 0
  let transactions = 0
  await c.erase({
    async start(n) {
      transactions = n
      if (n !== 2) return
      assert.ok(performance.now() - ended >= 290, 'the next pass begins after a pause')
      await holder.done
      assert.equal(existsSync(c.file), true)
      assert.equal((await c.rows()).find(({ id }) => id === 'own') !== undefined, true)
    },
    after(sql, n) {
      if (n === 1 && LOOKS.test(sql)) holder.release()
    },
    end(n) {
      if (n === 1) ended = performance.now()
    },
  }, { settleMs: 300, stopMs: 0 }, async () => {
    removed.push((await c.rows()).filter(({ id }) => id === 'own').length)
  })
  assert.equal(transactions, 2)
  assert.ok(removed.length)
  assert.ok(removed.every(rows => rows === 0), 'files go only after the rows that name them')
  assert.deepEqual(await c.rows(), [c.row('apart', c.other), c.row('none', null), c.emptied('second'), c.emptied('theirs', 'Later')])
})

test('a row that stays held ends the erase with an error, everything stays, and the next run ends it', async t => {
  const c = await setup(t)
  await c.service.erase?.close?.(c.gone, () => {})
  const state = async () => ({ letters: await c.rows(), count: await c.count() })
  const before = await state()
  const holder = await c.hold(holdRow('theirs'))
  let transactions = 0
  let looks = 0
  let began = 0
  let tookMs = 0
  await assert.rejects(c.erase({
    start: n => { transactions = n },
    after(sql, n) {
      if (n !== 1 || !LOOKS.test(sql)) return
      if (!looks++) began = performance.now()
    },
    end(n) {
      if (n === 1) tookMs = performance.now() - began
    },
  }), /^Error: Something still writes for this account after 5 passes\. Run the erase again\.$/)
  assert.equal(transactions, 5)
  assert.ok(looks > 1)
  assert.ok(tookMs > 500 && tookMs < 2000, `the tries of one pass took ${Math.round(tookMs)} ms`)
  assert.deepEqual(await state(), before)
  assert.equal(existsSync(c.file), true)
  holder.release()
  await holder.done
  await c.erase()
  assert.deepEqual(await c.rows(), [c.row('apart', c.other), c.row('none', null), c.emptied('second'), c.emptied('theirs')])
  assert.equal(existsSync(c.file), false)
})

test('a row that one rule deletes and another empties counts only among the deleted rows', async t => {
  const c = await setup(t)
  await c.db.query('create table cards_sent (id text primary key, sender text, workspace_id text)')
  await c.db.query("insert into cards_sent values ('both', $1, $1), ('emptied', $2, $1), ('apart', $2, $2)", [c.gone, c.other])
  const cards: Module = {
    name: 'cards',
    migrations: NO_MIGRATIONS,
    start: () => ({ erase: {
      rows: { cards_sent: 'sender = (select id from erasing)' },
      empties: [{ table: 'cards_sent', where: 'workspace_id = (select id from erasing)', set: { workspace_id: null } }],
    } }),
  }
  const handles = startModules([...MODULES, cards], c.platform)
  const found = await eraseAccount(c.platform, handles, c.gone, NOW)
  assert.equal(found.rows['cards_sent'], 1)
  assert.deepEqual(found.emptied, { letters_sent: 2, cards_sent: 1 })
  assert.deepEqual((await c.db.query('select * from cards_sent order by id')).rows, [
    { id: 'apart', sender: c.other, workspace_id: c.other }, { id: 'emptied', sender: c.other, workspace_id: null },
  ])
})
