import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { serverPacks, tableProblems, type PackData } from './testing/ownership.ts'

const root = resolve(import.meta.dirname, '../..')

const pack = (prefix: string, ownsTables: string[], migrations: string[], sources: string[] = []): PackData => ({
  name: `mods/${prefix}`,
  prefix,
  ownsTables,
  migrations: migrations.map((text, i) => ({ file: `mods/${prefix}/migrations/00${i + 1}.sql`, text })),
  sources: sources.map((text, i) => ({ file: `mods/${prefix}/file${i}.ts`, text })),
})

const alpha = (sources: string[] = [], migrations: string[] = []) =>
  pack('alpha', ['alpha_items'], ['create table alpha_items (id text primary key);', ...migrations], sources)
const beta = pack('beta', ['beta_notes'], ['create table beta_notes (id text primary key, item text not null);\ncreate index beta_notes_item on beta_notes (item);'])

test('every server table has one owning module, its prefix, and no other module names it', () => {
  const packs = serverPacks(root)
  assert.ok(packs.filter(p => p.ownsTables.length > 0).length >= 8, 'the check must see the platform and every module')
  assert.deepEqual(tableProblems(packs), [])
})

test('a clean pair of modules passes', () => {
  assert.deepEqual(tableProblems([alpha(["db.query('select id from alpha_items')"]), beta]), [])
})

test('a module that queries another module table fails', () => {
  assert.deepEqual(tableProblems([alpha(["db.query('select n.id from alpha_items a join beta_notes n on n.item = a.id')"]), beta]), [
    "mods/alpha/file0.ts:1 names beta_notes, a table of mods/beta; call mods/beta's public functions instead",
  ])
})

test('a foreign key into another module table fails', () => {
  assert.deepEqual(tableProblems([alpha([], ['create table alpha_links (note text references beta_notes (id));']), beta]).toSorted(), [
    'mods/alpha creates table alpha_links but its pack.yml does not list it under owns_tables',
    'mods/alpha/migrations/002.sql:1 names beta_notes, which is not a table of mods/alpha; a migration touches only its own module\'s tables',
  ])
})

test('a migration that alters or indexes another module table fails', () => {
  assert.deepEqual(tableProblems([alpha([], ['alter table beta_notes add column x text;\ncreate index alpha_on_beta on beta_notes (x);']), beta]), [
    'mods/alpha/migrations/002.sql:1 names beta_notes, which is not a table of mods/alpha; a migration touches only its own module\'s tables',
    'mods/alpha/migrations/002.sql:2 names beta_notes, which is not a table of mods/alpha; a migration touches only its own module\'s tables',
  ])
})

test('a table without the module prefix, or missing from owns_tables, fails', () => {
  assert.deepEqual(tableProblems([pack('alpha', ['alpha_items'], ['create table alpha_items (id text);\ncreate table shared (id text);\ncreate sequence counter;'])]), [
    'mods/alpha/migrations/001.sql:2 creates table shared; name it alpha_… because mods/alpha owns it',
    'mods/alpha/migrations/001.sql:3 creates sequence counter; name it alpha_… because mods/alpha owns it',
    'mods/alpha creates table shared but its pack.yml does not list it under owns_tables',
  ])
})

test('owns_tables that lists a dropped or never created table fails', () => {
  assert.deepEqual(tableProblems([pack('alpha', ['alpha_items', 'alpha_gone'], ['create table alpha_items (id text);\ncreate table alpha_gone (id text);', 'drop table alpha_gone;'])]), [
    'mods/alpha/pack.yml lists alpha_gone under owns_tables but no migration of mods/alpha creates it',
  ])
})

test('a module that names an unlisted table carrying another module prefix fails', () => {
  assert.deepEqual(tableProblems([alpha(["db.query('insert into beta_secret (id) values ($1)')"]), beta]), [
    'mods/alpha/file0.ts:1 names beta_secret, which carries the prefix of mods/beta; call mods/beta\'s public functions instead',
  ])
})

test('SQL comments and string values do not count as table names', () => {
  assert.deepEqual(tableProblems([alpha([], ["-- from beta_notes\ninsert into alpha_items (id) values ('from beta_notes');"]), beta]), [])
})

test('row locks and upserts in SQL and PL/pgSQL do not count as table names', () => {
  const plpgsql = 'create function alpha_tidy() returns void language plpgsql as $$\ndeclare held record;\nbegin\n  for held in select id from alpha_items for update loop\n    insert into alpha_items (id) values (held.id) on conflict (id) do update set id = excluded.id;\n  end loop;\nend\n$$;\nselect id from alpha_items for no key update;'
  assert.deepEqual(tableProblems([alpha([], [plpgsql]), beta]), [])
})
