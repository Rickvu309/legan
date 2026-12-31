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
  assert.deepEqual(check(r), [`${runs}001_runs.sql has merged and was edited.`])
  r.commit('edit')
  assert.deepEqual(check(r), [`${runs}001_runs.sql has merged and was edited.`])
  reset()
  r.commit('restore')
  assert.deepEqual(check(r), [])
})

test('fails when a merged migration is deleted, also in the platform folder', () => {
  r.remove('server/src/platform/migrations/001_outbox.sql')
  assert.deepEqual(check(r), ['server/src/platform/migrations/001_outbox.sql has merged and was deleted.'])
  reset()
})

test('fails when a new migration sorts before or at a merged one', () => {
  r.write(`${runs}002_audit.sql`, 'alter table runs_runs add column lease text;\n')
  assert.deepEqual(check(r), [`${runs}002_audit.sql is new but sorts before or at 002_events.sql, which has merged. Number it after 002_events.sql.`])
  r.remove(`${runs}002_audit.sql`)
})

test('fails when a new migration needs the computers and does not lock their table first', () => {
  const machines = 'server/src/modules/machines/migrations/'
  const lock = 'lock table machines_computers in exclusive mode;\n'
  const hours = 'create table machines_hours (machine_id text references machines_computers (id));\n'
  const problemsOf = (path, sql) => {
    r.write(path, sql)
    const found = check(r)
    r.remove(path)
    return found.map(problem => problem.split(' needs ')[0])
  }
  const file = `${machines}030_hours.sql`
  assert.deepEqual([hours, `${hours}${lock}`, 'alter table machines_hubs add column at timestamptz;\n'].map(sql => problemsOf(file, sql)), [[file], [file], [file]])
  assert.deepEqual(problemsOf(`${runs}003_hours.sql`, hours), [`${runs}003_hours.sql`])
  assert.deepEqual([`${lock}${hours}`, 'create table machines_words (id text primary key);\n'].map(sql => problemsOf(file, sql)), [[], []])
})
