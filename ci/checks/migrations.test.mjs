import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { check } from './migrations.mjs'
import { repo } from './fixtures/repo.mjs'

const runs = 'server/src/modules/runs/migrations/'
const merged = {
  [`${runs}001_runs.sql`]: 'create table runs_runs (id text primary key);\n',
  [`${runs}002_events.sql`]: 'create table runs_events (id text primary key);\n',
  'server/src/platform/migrations/001_outbox.sql': 'create table platform_outbox (id bigint);\n',
}
const r = repo(merged)
after(r.cleanup)
const BACK = 'Restore it with git checkout origin/main -- <file>, and put the change in a new migration.'
const reset = () => {
  for (const [path, text] of Object.entries(merged)) r.write(path, text)
}

test('passes with no change and with a new migration numbered after the last one', () => {
  assert.deepEqual(check(r), [])
  r.write(`${runs}003_leases.sql`, 'alter table runs_runs add column lease text;\n')
  assert.deepEqual(check(r), [])
  r.remove(`${runs}003_leases.sql`)
})

test('passes for the first migration of a new module', () => {
  r.write('server/src/modules/notes/migrations/001_notes.sql', 'create table notes_notes (id text);\n')
  assert.deepEqual(check(r), [])
  r.remove('server/src/modules/notes/migrations/001_notes.sql')
})

test('fails when a merged migration is edited, committed or not', () => {
  r.write(`${runs}001_runs.sql`, 'create table runs_runs (id text primary key, state text);\n')
  assert.deepEqual(check(r), [`${runs}001_runs.sql has merged and was edited. ${BACK}`])
  r.commit('edit')
  assert.deepEqual(check(r), [`${runs}001_runs.sql has merged and was edited. ${BACK}`])
  reset()
  r.commit('restore')
  assert.deepEqual(check(r), [])
})

test('fails when a merged migration is deleted, also in the platform folder', () => {
  r.remove('server/src/platform/migrations/001_outbox.sql')
  assert.deepEqual(check(r), [`server/src/platform/migrations/001_outbox.sql has merged and was deleted. ${BACK}`])
  reset()
})

test('fails when a new migration sorts before or at a merged one', () => {
  r.write(`${runs}002_audit.sql`, 'alter table runs_runs add column lease text;\n')
  assert.deepEqual(check(r), [`${runs}002_audit.sql is new but sorts before or at 002_events.sql, which has merged. Number it after 002_events.sql.`])
  r.remove(`${runs}002_audit.sql`)
})

test('fails when a new migration of machines, or one that names the computers, does not lock their table first', () => {
  const lock = 'lock table machines_computers in exclusive mode;'
  const file = 'server/src/modules/machines/migrations/030_hours.sql'
  const problemsOf = (path, sql) => {
    r.write(path, sql)
    const found = check(r)
    r.remove(path)
    return found
  }
  const must = why => [`${why}, so its first line must be "${lock}" A report takes that table first, and any other order can end in a deadlock during a deploy.`]
  const index = 'create index machines_hubs_at on machines_hubs (at);\n'
  for (const sql of [index, `${index}${lock}\n`, 'create table machines_words (id text primary key);\n']) assert.deepEqual(problemsOf(file, sql), must(`${file} is a migration of machines`))
  const hours = 'create table runs_hours (machine_id text references machines_computers (id));\n'
  assert.deepEqual(problemsOf(`${runs}003_hours.sql`, hours), must(`${runs}003_hours.sql names machines_computers`))
  assert.deepEqual([problemsOf(file, `${lock}\n\n${index}`), problemsOf(`${runs}003_hours.sql`, `${lock}\n\n${hours}`)], [[], []])
})
