import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { migrate, newId, runErase, startModules, type AccountId, type Module, type ModuleHandle } from './platform/index.ts'
import { countAccount, eraseAccount, keptTables, NO_MIGRATIONS, ownsAddress, testPlatform, type TestPlatform } from './platform/testing/index.ts'

const greedy = (names: readonly string[]): Module => ({ name: 'greedy', migrations: NO_MIGRATIONS, start: () => ({ erase: { rows: Object.fromEntries(names.map(name => [name, 'true'])) } }) })

const NOW = { settleMs: 0, stopMs: 0 }

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

type Column = { table: string; name: string; type: string; generated: boolean }

async function columnsOf({ db }: TestPlatform): Promise<Column[]> {
  const { rows } = await db.query<Column>(
    `select c.table_name as "table", c.column_name as name, c.data_type as type,
       (c.is_identity = 'YES' or coalesce(c.column_default, '') like 'nextval(%') as generated
     from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE' order by c.table_name, c.ordinal_position`,
  )
  return rows
}

function valueOf({ type, name }: Column, accountId: string, n: number): unknown {
  if (type === 'text') return name.endsWith('_key') ? `${accountId}-file` : accountId
  if (type === 'jsonb') return JSON.stringify({ accountId, address: accountId, parsed: { from: { address: accountId } } })
  if (type === 'bytea') return Buffer.from(accountId)
  if (type === 'boolean') return false
  if (type === 'ARRAY') return [accountId]
  if (type.startsWith('timestamp')) return new Date('2026-12-16T10:00:00.000Z')
  if (['integer', 'bigint', 'smallint', 'double precision'].includes(type)) return n
  throw new Error(`Teach valueOf in server/src/erase.test.ts a value of type ${type}.`)
}

async function fillEveryTable(platform: TestPlatform, skip: readonly string[], accounts: readonly AccountId[]) {
  const { db } = platform
  const { rows: limits } = await db.query<{ name: string; table: string }>(
    "select f.conname as name, c.relname as table from pg_constraint f join pg_class c on c.oid = f.conrelid where f.contype = 'c' and f.connamespace = 'public'::regnamespace",
  )
  for (const { name, table } of limits) await db.query(`alter table ${table} drop constraint ${name}`)
  const columns = await columnsOf(platform)
  const tables = [...new Set(columns.map(column => column.table))].filter(table => !skip.includes(table))
  await db.tx(async tx => {
    await tx.query("set local session_replication_role = 'replica'")
    for (const [i, accountId] of accounts.entries()) {
      for (const table of tables) {
        const mine = columns.filter(column => column.table === table && !column.generated)
        await tx.query(`insert into ${table} (${mine.map(column => column.name).join(', ')}) values (${mine.map((_, c) => `$${c + 1}`).join(', ')})`, mine.map(column => valueOf(column, accountId, i + 1)))
      }
    }
  })
  return tables
}

const rowsNaming = async ({ db }: TestPlatform, table: string, accountId: AccountId): Promise<string[]> =>
  (await db.query<{ row: string }>(`select t::text as row from ${table} t where strpos(t::text, $1) > 0 or strpos(t::text, $2) > 0 order by 1`, [accountId, Buffer.from(accountId).toString('hex')])).rows.map(row => row.row)

async function setup(t: test.TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, modules)
  const handles: ModuleHandle[] = startModules(modules, platform)
  return { platform, handles }
}

test('erasing one account of two leaves nothing with its id in any table and the other whole', async t => {
  const { platform, handles } = await setup(t)
  const [gone, stays] = [newId('acct'), newId('acct')]
  const tables = await fillEveryTable(platform, keptTables(handles), [gone, stays])
  for (const id of [gone, stays]) await platform.files.put(`${id}/file_1`, Buffer.from(id))
  const before = new Map<string, string[]>()
  for (const table of tables) {
    assert.equal((await rowsNaming(platform, table, gone)).length, 1, `${table} was not filled`)
    before.set(table, await rowsNaming(platform, table, stays))
  }

  const found = await countAccount(platform, handles, gone)
  assert.deepEqual(Object.keys(found.rows).toSorted(), tables, 'the count names every table')
  for (const table of tables) assert.equal((await rowsNaming(platform, table, gone)).length, 1, `counting changed ${table}`)

  await eraseAccount(platform, handles, gone, NOW)
  for (const table of tables) {
    assert.deepEqual(await rowsNaming(platform, table, gone), [], `${table} still names the erased account`)
    assert.deepEqual(await rowsNaming(platform, table, stays), before.get(table), `${table} lost something of the other account`)
  }
  assert.equal(existsSync(join(platform.config.filesDir, gone)), false)
  assert.equal(existsSync(join(platform.config.filesDir, stays, 'file_1')), true)

  await eraseAccount(platform, handles, gone, NOW)
  for (const table of tables) assert.deepEqual(await rowsNaming(platform, table, stays), before.get(table), `a second run changed ${table}`)
})

test('a new table without an account_id column stops the count and the erase until someone says what it holds', async t => {
  const { platform, handles } = await setup(t)
  await platform.db.query('create table later_things (id text primary key)')
  const sentence = /^Error: Table later_things has no account_id column, so say in the erase rules of its module's index\.ts how to find an account's rows \(rows\) or why it holds nothing of an account \(keeps\)\.$/
  await assert.rejects(countAccount(platform, handles, newId('acct')), sentence)
  await assert.rejects(eraseAccount(platform, handles, newId('acct'), NOW), sentence)
})

test('an erase that stops before the rows are deleted leaves them all, and the next run ends it', async t => {
  const { platform, handles } = await setup(t)
  const accountId = newId('acct')
  await fillEveryTable(platform, keptTables(handles), [accountId])
  const all = Object.keys((await countAccount(platform, handles, accountId)).rows)
  await platform.db.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'stopped here'; end $$`)
  const last = all.toSorted().at(-1) ?? ''
  await platform.db.query(`create trigger refuse before delete on ${last} for each row execute function refuse()`)
  await assert.rejects(eraseAccount(platform, handles, accountId, NOW), /stopped here/)
  const left = Object.keys((await countAccount(platform, handles, accountId)).rows)
  assert.ok(left.length > all.length - 6, `only what closes the doors is gone, not ${all.filter(table => !left.includes(table)).join(', ')}`)
  await platform.db.query(`drop trigger refuse on ${last}`)
  await eraseAccount(platform, handles, accountId, NOW)
  assert.deepEqual((await countAccount(platform, handles, accountId)).rows, {})
})

test('only an address of the account confirms it', async t => {
  const { platform, handles } = await setup(t)
  const [one, other] = [newId('acct'), newId('acct')]
  await fillEveryTable(platform, keptTables(handles), [one, other])
  assert.equal(await ownsAddress(platform, handles, one, hash(one)), true)
  assert.equal(await ownsAddress(platform, handles, one, hash(other)), false)
})

test('the rehearsal stops when a rule deletes rows of another account, and names the tables it cannot compare', async t => {
  const live = await testPlatform()
  await live.db.query('create database legan_erase_rehearsal')
  const copy = await testPlatform({ database: 'legan_erase_rehearsal' })
  t.after(async () => {
    await copy.close()
    await live.db.query('drop database legan_erase_rehearsal with (force)')
    await live.close()
  })
  await migrate(copy.db, modules)
  const handles: ModuleHandle[] = startModules(modules, copy)
  const [first, second, third, stays] = [newId('acct'), newId('acct'), newId('acct'), newId('acct')]
  const tables = await fillEveryTable(copy, keptTables(handles), [first, second, third, stays])
  const owned = new Set((await columnsOf(copy)).filter(column => column.name === 'account_id').map(column => column.table))
  const env = { DATABASE_URL: live.config.databaseUrl.reveal().replace('@/', '@localhost/'), SITE_ORIGIN: 'https://legan.test' }

  const [wiped = ''] = owned
  await assert.rejects(runErase([...modules, greedy([wiped])], env, ['rehearse', first]), new RegExp(`^Error: The rehearsal changed rows of other accounts in ${wiped}\\.`))
  const people = handles.flatMap(handle => (handle.erase?.signIn ? Object.keys(handle.erase.rows ?? {}) : []))
  await assert.rejects(runErase([...modules, greedy(people)], env, ['rehearse', second]), /^Error: The rehearsal changed rows of other accounts in .*the list of accounts\./)

  const left = async () => Promise.all(tables.map(async table => [table, await rowsNaming(copy, table, stays)]))
  const before = await left()
  const answer = await runErase(modules, env, ['rehearse', third])
  assert.equal(answer.outcome, 'erased')
  assert.deepEqual(answer.notCompared, tables.filter(table => !owned.has(table)))
  assert.deepEqual(await left(), before, 'a correct rehearsal leaves the other account whole')
})
