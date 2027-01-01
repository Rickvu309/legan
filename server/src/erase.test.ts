import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { identity, testSignIn } from './modules/identity/index.ts'
import { membersFor } from './modules/identity/testing/members.ts'
import { modules } from './modules.ts'
import { createApp, migrate, newId, runErase, startModules, type AccountId, type Module, type ModuleHandle } from './platform/index.ts'
import { countAccount, eraseAccount, keptTables, NO_MIGRATIONS, outboxMessages, ownsAddress, testPlatform, type TestPlatform } from './platform/testing/index.ts'

const planted = (table: string, where: string): Module => ({ name: 'planted', migrations: NO_MIGRATIONS, start: () => ({ erase: { rows: { [table]: where } } }) })

const emptying = (where: string): Module => ({
  name: 'letters',
  migrations: NO_MIGRATIONS,
  start: () => ({ erase: { empties: [{ table: 'letters_sent', where, set: { workspace_id: null, made_by: 'gone' } }] } }),
})

const NOW = { settleMs: 0, stopMs: 0 }

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

type Column = { table: string; name: string; type: string; generated: boolean }

async function columnsOf({ db }: TestPlatform): Promise<Column[]> {
  const { rows } = await db.query<Column>(
    `select c.table_name as "table", c.column_name as name, c.data_type as type,
       (c.is_identity = 'YES' or c.is_generated = 'ALWAYS' or coalesce(c.column_default, '') like 'nextval(%') as generated
     from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE' order by c.table_name, c.ordinal_position`,
  )
  return rows
}

function valueOf({ type, name }: Column, accountId: string, n: number): unknown {
  if (type === 'text') return name.endsWith('_key') ? `${accountId}-file` : accountId
  if (type === 'tsvector') return `'${accountId}'`
  if (type === 'jsonb') return JSON.stringify({ accountId, address: accountId, parsed: { from: { address: accountId } } })
  if (type === 'bytea') return Buffer.from(accountId)
  if (type === 'uuid') return '00000000-0000-4000-8000-000000000000'
  if (type === 'boolean') return false
  if (type === 'ARRAY') return [accountId]
  if (type === 'date' || type.startsWith('timestamp')) return new Date('2026-12-16T10:00:00.000Z')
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

test('the rehearsal stops when a rule deletes a row that is not the account’s, in any table, and names it', async t => {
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
  const owned = new Set((await columnsOf(copy)).filter(column => column.name === 'account_id').map(column => column.table))
  const env = { DATABASE_URL: live.config.databaseUrl.reveal().replace('@/', '@localhost/'), SITE_ORIGIN: 'https://legan.test' }
  const kept = keptTables(handles)
  const shared = [...new Set((await columnsOf(copy)).map(column => column.table))].filter(table => !owned.has(table) && !kept.includes(table))
  assert.ok(shared.length >= 6)
  const [first, second, third, stays, nobody, ...others] = Array.from({ length: 5 + 2 * shared.length }, () => newId('acct'))
  assert.ok(first && second && third && stays && nobody)
  const tables = await fillEveryTable(copy, kept, [first, second, third, stays, nobody, ...others])
  const refuses = (module: Module | null, id: AccountId, table: string) =>
    assert.rejects(runErase(module ? [...modules, module] : modules, env, ['rehearse', id]), new RegExp(`^Error: The rehearsal deleted rows that are not this account's in (\\w+, )*${table}[.,]`), table)

  const people = handles.flatMap(handle => (handle.erase?.signIn ? Object.keys(handle.erase.rows ?? {}) : []))
  for (const [i, table] of shared.entries()) {
    const [gone, stranger] = others.slice(2 * i)
    assert.ok(gone && stranger)
    if (people.includes(table)) await membersFor(copy.db, stranger).clearInvitations()
    const own = `strpos(${table}::text, (select id from erasing)) > 0`
    await refuses(planted(table, `${own} or strpos(${table}::text, '${stranger}') > 0`), gone, table)
  }

  const [wiped = ''] = owned
  await refuses(planted(wiped, 'true'), first, wiped)

  const parents = new Set((await copy.db.query<{ name: string }>("select confrelid::regclass::text as name from pg_constraint where contype = 'f'")).rows.map(row => row.name))
  await membersFor(copy.db, nobody).clearInvitations()
  for (const table of people) await copy.db.query(`delete from ${table} where strpos(${table}::text, $1) > 0`, [nobody])
  const last = shared.findLast(table => !people.includes(table) && !parents.has(table)) ?? ''
  assert.equal((await rowsNaming(copy, last, nobody)).length, 1)
  await copy.db.query(`create function also() returns trigger language plpgsql as $$ begin delete from ${last} where strpos(${last}::text, '${nobody}') > 0; return null; end $$`)
  await copy.db.query(`create trigger also after delete on ${last} for each statement when (pg_trigger_depth() = 0) execute function also()`)
  await refuses(null, second, last)
  await copy.db.query(`drop trigger also on ${last}`)

  const left = async () => Promise.all(tables.map(async table => [table, await rowsNaming(copy, table, stays)]))
  const before = await left()
  const mail = handles.find(handle => handle.erase?.files)?.erase?.files
  assert.ok(mail)
  const inboundId = newId('inb')
  const key = 'channels/email/letter.eml'
  await live.files.put(key, Buffer.from('Letter'))
  await copy.db.tx(async tx => {
    await tx.query("set local session_replication_role = 'replica'")
    await tx.query(`update ${mail.table} set id = $1, ${mail.column} = $2 where account_id = $3`, [inboundId, key, third])
  })
  const result = await runErase(modules, { ...env, FILES_DIR: live.config.filesDir }, ['rehearse', third])
  assert.equal(result.outcome, 'erased')
  assert.equal(result.rawMails, 1)
  assert.equal(existsSync(join(live.config.filesDir, key)), true)
  assert.equal((await outboxMessages(copy)).some(message => message.key === inboundId), false)
  assert.deepEqual(await left(), before, 'a correct rehearsal leaves the other account whole')
})

test('the rehearsal compares every row that stays with what emptying should leave', async t => {
  const live = await testPlatform()
  await live.db.query('create database legan_erase_rehearsal')
  const copy = await testPlatform({ database: 'legan_erase_rehearsal' })
  t.after(async () => {
    await copy.close()
    await live.db.query('drop database legan_erase_rehearsal with (force)')
    await live.close()
  })
  const own = 'workspace_id = (select id from erasing)'
  await migrate(copy.db, [identity])
  await copy.db.query('create table letters_sent (id text primary key, account_id text not null, workspace_id text, made_by text, words text)')
  const app = createApp([identity], copy)
  const env = { DATABASE_URL: live.config.databaseUrl.reveal().replace('@/', '@localhost/'), SITE_ORIGIN: 'https://legan.test' }
  const other = newId('acct')
  const written = async () => {
    const { accountId: gone } = await testSignIn(app, copy)
    await copy.db.query(`insert into letters_sent values ($1 || '-own', $1, $1, $1, 'Plan'), ($1 || '-theirs', $2, $1, $1, 'Plan'), ($1 || '-apart', $2, $2, $2, 'Plan')`, [gone, other])
    return gone
  }
  const rehearse = async (where: string) => runErase([identity, emptying(where)], env, ['rehearse', await written()])
  const answer = await rehearse(own)
  assert.equal(answer.outcome, 'erased')
  assert.deepEqual(answer.emptied, { letters_sent: 1 })
  assert.equal(answer.rows?.['letters_sent'], 1)

  const sentence = /^Error: The rehearsal changed more than the values to empty in letters_sent\. Correct the erase rule of the module that owns the table\.$/
  await assert.rejects(rehearse('workspace_id is not null'), sentence)
  await copy.db.query(`create function also() returns trigger language plpgsql as $$ begin new.words := 'Other'; return new; end $$`)
  await copy.db.query('create trigger also before update on letters_sent for each row execute function also()')
  await assert.rejects(rehearse(own), sentence)
})

test('a database connection that dies between two queries still ends in an answer that says why', () => {
  const dies = `const write = process.stdout.write.bind(process.stdout)
    process.stdout.write = (...said) => {
      if (String(said[0]).startsWith('erase-step')) process.nextTick(() => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })
      return write(...said)
    }`
  const ran = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(dies)}`, 'src/erase.ts', 'count', newId('acct')], {
    cwd: join(import.meta.dirname, '..'),
    env: { PATH: process.env['PATH'], DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', SITE_ORIGIN: 'https://legan.test' },
    encoding: 'utf8',
  })
  assert.equal(ran.status, 1)
  assert.equal(ran.stdout.trim().split('\n').at(-1), 'erase {"outcome":"failed","message":"read ECONNRESET"}')
})
