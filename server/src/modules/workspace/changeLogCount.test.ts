import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { workspace } from './index.ts'
import { inventory } from './policy.ts'

const root = join(import.meta.dirname, '../../../..')
const platform = await testPlatform()
const { db } = platform
const dir = mkdtempSync(join(tmpdir(), 'legan-change-log-'))
after(async () => {
  rmSync(dir, { recursive: true, force: true })
  await platform.close()
})
await migrate(db, [workspace])

const PSQL = `#!${process.execPath}
import { readFileSync } from 'node:fs'
import pg from ${JSON.stringify(import.meta.resolve('pg'))}
const client = new pg.Client({ options: process.env.PGOPTIONS })
await client.connect()
let sql = ''
let state = '00000'
for (const line of readFileSync(0, 'utf8').split('\\n')) {
  if (line.startsWith('\\\\echo ')) {
    console.log(line.slice(6).replace(':SQLSTATE', state))
    continue
  }
  sql += line + '\\n'
  if (!line.endsWith(';')) continue
  try {
    const { rows } = await client.query({ text: sql, rowMode: 'array' })
    for (const row of rows) console.log(row.join(' '))
    state = '00000'
  } catch (error) {
    console.error('ERROR:  ' + error.code)
    state = error.code
  }
  sql = ''
}
await client.end()
`
const RAILWAY = `#!/bin/sh
[ "$1 $2 $3 $4" = 'ssh --service postgres --' ] || exit 9
command=\${5%| sh}
[ "$command" != "$5" ] || exit 9
sh -c "$command" | sed "$CHANGED" | sh
`
const hasPsql = spawnSync('psql', ['--version']).status === 0
for (const [name, text] of Object.entries({ railway: RAILWAY, ...(hasPsql ? {} : { 'psql.mjs': PSQL, psql: `#!/bin/sh\nexec '${process.execPath}' '${join(dir, 'psql.mjs')}'\n` }) })) writeFileSync(join(dir, name), text, { mode: 0o755 })

type Said = { ok: boolean; counts: Record<string, unknown>; missing: string[]; steps: { status: string; name: string; detail: string }[] }

async function count(changed = ''): Promise<{ code: number; text: string; said: Said }> {
  const url = new URL(platform.config.databaseUrl.reveal().replace('@/', '@socket/'))
  const env = {
    PATH: [dir, dirname(process.execPath), process.env['PATH']].join(delimiter),
    HOME: dir,
    CHANGED: changed,
    PGHOST: url.searchParams.get('host') ?? url.hostname,
    PGPORT: url.searchParams.get('port') ?? url.port,
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
  }
  const { promise, resolve } = Promise.withResolvers<{ code: number; stdout: string; text: string }>()
  execFile(process.execPath, [join(root, 'ci/ops.mjs'), 'changelog', '--json'], { cwd: dir, env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stdout, text: stdout + stderr }))
  const { code, stdout, text } = await promise
  assert.match(stdout, /^\{.*\}\n$/, text)
  return { code, text, said: JSON.parse(stdout) as Said }
}

const SECRET = 'planted-text'
const UNKNOWN = `${SECRET}' "x"\nold 7 7`
const AGE = { old: '90 days 1 minute', recent: '89 days 23 hours 59 minutes' }

type Row = { account: string; collection: string; id: string; rev: number; age: keyof typeof AGE; origin: string; mutation: string; current: boolean; taken: boolean }
const rows: Row[] = []

async function change(account: string, collection: string, id: string, rev: number, head: { rev: number; deleted?: boolean } | null, { age = 'old', origin = 'browser', taken = false }: Partial<Pick<Row, 'age' | 'origin' | 'taken'>> = {}) {
  const row = { account, collection, id, rev, age, origin, mutation: `${SECRET}-${rows.length}`, current: head?.rev === rev, taken }
  rows.push(row)
  await db.query('insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, now() - $9::interval)', [account, collection, id, 'put', { text: SECRET }, rev, origin, row.mutation, AGE[age]])
  if (head) await db.query('insert into workspace_records (account_id, collection, id, data, rev, deleted) values ($1, $2, $3, $4, $5, $6) on conflict do nothing', [account, collection, id, { text: SECRET }, head.rev, head.deleted ?? false])
}

const NUMBERS = 3 * 8
const DATA = 1 + 4 + 2 * 4 + 'text'.length + SECRET.length
const size = (row: Row) => NUMBERS + DATA + [row.account, row.collection, row.id, 'put', row.origin, row.mutation].reduce((sum, text) => sum + text.length + 1, 0)
const bytes = (some: Row[]) => some.reduce((sum, row) => sum + size(row), 0)

test('changelog gives the exact counts of a real database, with a row on each side of every condition', async () => {
  const [main, reversed, ordered] = [newId('acct'), newId('acct'), newId('acct')]
  const newer = { rev: 2 }
  for (const collection of ['inbox', 'labels', 'savedViews', 'storeValues']) await change(main, collection, 'one', 1, newer, { taken: true })
  await change(main, 'labels', 'settings', 1, newer, { taken: true })
  await change(main, 'storeValues', 'settings', 1, newer)
  await change(main, 'projects', 'one', 1, newer)
  await change(main, 'labels', 'server', 1, newer, { origin: 'server:workspace' })
  await change(main, 'labels', 'recent', 1, newer, { age: 'recent' })
  await change(main, 'labels', 'deleted', 1, { rev: 2, deleted: true })
  await change(main, 'labels', 'without-record', 1, null)
  await change(main, 'labels', 'one', 2, newer)
  for (const collection of [UNKNOWN, 'Labels', 'constructor']) await change(main, collection, 'one', 1, { rev: 1 })
  for (const collection of Object.keys(inventory)) await change(main, collection, 'known', 1, { rev: 1 }, { age: 'recent' })
  await change(reversed, 'labels', 'one', 2, newer)
  await change(reversed, 'labels', 'one', 1, newer)
  await change(ordered, 'labels', 'one', 1, newer, { taken: true })
  await change(ordered, 'labels', 'one', 2, newer)
  await db.query("insert into workspace_mutations (account_id, mutation_id, collection, id, status, created_at) select account_id, mutation_id, collection, id, 'applied', created_at from workspace_changes where rev = 1")
  const { rows: [sizes] } = await db.query<Record<string, string>>("select pg_table_size('workspace_changes') as a, pg_indexes_size('workspace_changes') as b, pg_table_size('workspace_mutations') as c, pg_indexes_size('workspace_mutations') as d")

  const { code, text, said } = await count()
  assert.equal(code, 0, text)
  const names = [...Object.keys(inventory), 'other']
  const inName = (name: string) => rows.filter(row => (Object.hasOwn(inventory, row.collection) ? row.collection : 'other') === name)
  assert.deepEqual(said.counts, {
    size: { changes: { table: Number(sizes?.['a']), indexes: Number(sizes?.['b']) }, mutations: { table: Number(sizes?.['c']), indexes: Number(sizes?.['d']) } },
    rows: { changes: rows.length, mutations: rows.filter(row => row.rev === 1).length },
    collections: Object.fromEntries(names.map(name => [name, { changes: inName(name).length, bytes: bytes(inName(name)), current: inName(name).filter(row => row.current).length }])),
    old: { changes: 6, bytes: bytes(rows.filter(row => row.taken)) },
    workspaces: { workspaces: 3, most: rows.filter(row => row.account === main).length, oldestDays: 90 },
  })
  assert.equal(inName('other').length, 3)
  for (const hidden of [SECRET, 'constructor', 'Labels', main, 'without-record']) assert.ok(!text.includes(hidden), hidden)
})

const mutations = async () => (await db.query<{ n: string }>('select count(*) as n from workspace_mutations')).rows[0]?.n

test('the database refuses a write in the session of changelog, and the other counts go on', async () => {
  const before = await mutations()
  const { code, said } = await count(`s/^\\\\echo done size /delete from workspace_mutations;\\n&/`)
  assert.equal(code, 1)
  assert.deepEqual([said.missing, Object.keys(said.counts)], [['size'], ['rows', 'collections', 'old', 'workspaces']])
  assert.equal(said.steps[0]?.detail, 'not counted: the database answered 25006')
  assert.equal(await mutations(), before)
})

test('a count that takes too long is named, and the other counts go on', async () => {
  const { code, said } = await count('s/statement_timeout=60s/statement_timeout=2s/; s/(select count(\\*) from workspace_mutations)/(select count(*) from workspace_mutations, pg_sleep(60))/')
  assert.equal(code, 1)
  assert.deepEqual([said.missing, Object.keys(said.counts)], [['rows'], ['size', 'collections', 'old', 'workspaces']])
  assert.equal(said.steps.find(step => step.name === 'rows')?.detail, 'not counted: took too long')
})

test('changelog does not wait behind a table that is locked', async () => {
  const { code, said } = await db.tx(async tx => {
    await tx.query('lock table workspace_mutations in access exclusive mode')
    return count('s/lock_timeout=2s/lock_timeout=100ms/')
  })
  assert.equal(code, 1)
  assert.deepEqual(said.missing, ['size', 'rows'])
  assert.equal(said.steps.find(step => step.name === 'rows')?.detail, 'not counted: the table was locked')
})
