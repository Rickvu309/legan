import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { check, destructive, marked } from './destructive.mjs'
import { repo } from './fixtures/repo.mjs'

test('finds drops and renames of tables and columns', () => {
  assert.deepEqual(destructive('drop table runs_old;'), ['drops a table'])
  assert.deepEqual(destructive('DROP TABLE IF EXISTS runs_old;'), ['drops a table'])
  assert.deepEqual(destructive('alter table runs_runs drop column state;'), ['drops a column'])
  assert.deepEqual(destructive('alter table runs_runs\n  drop state;'), ['drops a column'])
  assert.deepEqual(destructive('alter table runs_runs add column a text, drop column if exists b;'), ['drops a column'])
  assert.deepEqual(destructive('alter table runs_runs rename column state to status;'), ['renames a table or column'])
  assert.deepEqual(destructive('alter table runs_runs rename to runs_all;'), ['renames a table or column'])
})

test('leaves additive and constraint changes alone', () => {
  assert.deepEqual(destructive('create table runs_runs (id text primary key);'), [])
  assert.deepEqual(destructive('alter table runs_runs add column lease text;'), [])
  assert.deepEqual(destructive('alter table runs_runs drop constraint runs_runs_key;'), [])
  assert.deepEqual(destructive('alter table runs_runs alter column state drop default, alter column state drop not null;'), [])
  assert.deepEqual(destructive("insert into runs_runs (id) values ('drop table x');"), [])
  assert.deepEqual(destructive('drop index runs_runs_state;'), [])
})

test('reads Destructive-migration lines from commit messages', () => {
  assert.deepEqual([...marked('feat: x\n\nDestructive-migration: a/b.sql\nCo-Authored-By: x\n')], ['a/b.sql'])
  assert.deepEqual([...marked('mentions Destructive-migration: a/b.sql inline')], [])
})

const file = 'server/src/modules/runs/migrations/002_drop.sql'
const r = repo({ 'server/src/modules/runs/migrations/001_runs.sql': 'create table runs_runs (id text, state text);\n' })
after(r.cleanup)

test('fails a new destructive migration until a commit marks it', () => {
  r.write(file, 'alter table runs_runs drop column state;\n')
  assert.deepEqual(check(r), [`${file} drops a column with no "Destructive-migration: ${file}" line in a commit message.`])
  r.commit('feat(runs): drop state\n\nDestructive-migration: server/src/modules/runs/migrations/001_runs.sql')
  assert.equal(check(r).length, 1)
  r.write(file, 'alter table runs_runs drop column state;\nalter table runs_runs drop column id;\n')
  r.commit(`fix(runs): drop id too\n\nDestructive-migration: ${file}`)
  assert.deepEqual(check(r), [])
})
