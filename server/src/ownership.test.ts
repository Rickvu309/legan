import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { serverPacks, tableProblems, writerProblems, type PackData } from './testing/ownership.ts'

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

test('internal workspace reads have a known set of callers', () => {
  const sources = serverPacks(root).flatMap(module => module.sources).filter(source => !source.file.endsWith('.test.ts'))
  const calls = sources.flatMap(({ file, text }) => [...text.matchAll(/\.forLegan\s*\(/g)].map(() => file))
  assert.deepEqual(calls, [])
})

test('only the erase empties rows that stay', () => {
  const sources = serverPacks(root).flatMap(module => module.sources).filter(source => !source.file.endsWith('.test.ts'))
  const naming = (name: RegExp) => sources.flatMap(({ file, text }) => [...text.matchAll(name)].map(() => file))
  assert.deepEqual([...new Set(naming(/\bemptyRows\b/g))].toSorted(), ['server/src/platform/erase.ts', 'server/src/platform/testing/index.ts'])
  assert.deepEqual(naming(/\bemptyRows\s*\(/g), ['server/src/platform/erase.ts', 'server/src/platform/erase.ts'])
})

test('only workspace creation writes members in product code', () => {
  const packs = serverPacks(root)
  const members = packs.flatMap(one => one.ownsTables).filter(table => table.endsWith('_members'))
  assert.equal(members.length, 1)
  const writes = packs.flatMap(one => one.sources).filter(({ file }) => !file.endsWith('.test.ts') && !file.includes('/testing/')).flatMap(({ file, text }) =>
    [...text.matchAll(new RegExp(`\\b(insert\\s+into|delete\\s+from|update|merge\\s+into|truncate)\\s+${members[0]}\\b`, 'gi'))].map(match => `${file} ${match[1]}`))
  assert.deepEqual(writes, ['server/src/modules/identity/index.ts insert into'])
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
    "mods/alpha/migrations/002.sql:1 names beta_notes, a table of mods/beta; call mods/beta's public functions instead",
  ])
})

test('a migration that alters or indexes another module table fails', () => {
  assert.deepEqual(tableProblems([alpha([], ['alter table beta_notes add column x text;\ncreate index alpha_on_beta on beta_notes (x);']), beta]), [
    "mods/alpha/migrations/002.sql:1 names beta_notes, a table of mods/beta; call mods/beta's public functions instead",
    "mods/alpha/migrations/002.sql:2 names beta_notes, a table of mods/beta; call mods/beta's public functions instead",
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

test('SQL comments do not count as table names, but a table named inside an EXECUTE string does', () => {
  assert.deepEqual(tableProblems([alpha([], ['-- from beta_notes\n/* join beta_notes */\nselect 1;']), beta]), [])
  assert.deepEqual(tableProblems([alpha([], ["do $$ begin execute 'delete from beta_notes'; end $$;"]), beta]), [
    "mods/alpha/migrations/002.sql:1 names beta_notes, a table of mods/beta; call mods/beta's public functions instead",
  ])
})

const OWN_FORMS: Record<string, string> = {
  'for update': 'select * from alpha_items for update;',
  'for no key update': 'select * from alpha_items for no key update;',
  'for share': 'select * from alpha_items for share;',
  'for key share': 'select * from alpha_items for key share;',
  'for update of a nowait': 'select * from alpha_items a for update of a nowait;',
  'for update skip locked': 'select * from alpha_items for update skip locked;',
  'lock table': 'lock table alpha_items in share row exclusive mode;',
  'lock': 'lock alpha_items;',
  'on conflict do nothing': 'insert into alpha_items (id) values (1) on conflict do nothing;',
  'on conflict do update': 'insert into alpha_items (id) values (1) on conflict (id) do update set id = excluded.id where alpha_items.id < excluded.id;',
  'on conflict on constraint': 'insert into alpha_items (id) values (1) on conflict on constraint alpha_items_pkey do update set id = 1;',
  'merge': 'merge into alpha_items t using (select 1 as id) s on t.id = s.id when matched then update set id = 1 when not matched then insert (id) values (s.id) when matched then delete;',
  'data-modifying with': 'with moved as (delete from alpha_items returning *) insert into alpha_items select * from moved;',
  'update from': 'update alpha_items set id = 1 from (select 1) x;',
  'delete using': 'delete from alpha_items using (select 1) x;',
  'on update cascade': 'alter table alpha_items add constraint alpha_items_self foreign key (id) references alpha_items (id) on update cascade on delete restrict;',
  'trigger before update of': 'create trigger alpha_touch before insert or update of id on alpha_items for each row execute function alpha_touched();',
  'grant update': 'grant select, update on alpha_items to public;',
  'select into a variable': 'do $$ declare k text; begin select id into k from alpha_items; perform 1 from alpha_items for update; end $$;',
  'loop over rows for update': 'do $$ declare r record; begin for r in select * from alpha_items for update loop update alpha_items set id = r.id; end loop; end $$;',
  'from a set-returning function': 'insert into alpha_items select x::text from generate_series(1, 3) x;',
  'extract from': 'select extract(epoch from now());',
  'schema-qualified': 'select * from public.alpha_items;',
}

const FOREIGN_FORMS: Record<string, string> = {
  'join': 'select * from alpha_items a join beta_notes b on true;',
  'for update of': 'select * from alpha_items a, beta_notes b for update of b;',
  'lock table': 'lock table beta_notes;',
  'lock': 'lock beta_notes;',
  'insert on conflict': 'insert into beta_notes (id) values (1) on conflict do nothing;',
  'merge into': 'merge into beta_notes t using alpha_items s on t.id = s.id when matched then do nothing;',
  'merge using': 'merge into alpha_items t using beta_notes s on t.id = s.id when matched then do nothing;',
  'delete using': 'delete from alpha_items using beta_notes b where b.id = alpha_items.id;',
  'update from': 'update alpha_items set id = 1 from beta_notes;',
  'schema-qualified': 'select * from public.beta_notes;',
  'quoted': 'select * from "beta_notes";',
  'trigger on': 'create trigger alpha_watch after update on beta_notes for each row execute function alpha_touched();',
  'PL/pgSQL row lock': 'do $$ begin perform 1 from beta_notes for update; end $$;',
  'unlisted table after using': 'delete from alpha_items using beta_secret s;',
}

test('every Postgres locking and upsert form on its own tables passes', () => {
  for (const [form, sql] of Object.entries(OWN_FORMS)) assert.deepEqual(tableProblems([alpha([], [sql]), beta]), [], form)
})

test('every Postgres locking and upsert form on another module table fails', () => {
  for (const [form, sql] of Object.entries(FOREIGN_FORMS)) assert.equal(tableProblems([alpha([], [sql]), beta]).length, 1, form)
})

test('row locks and upserts in SQL and PL/pgSQL do not count as table names', () => {
  const plpgsql = 'create function alpha_tidy() returns void language plpgsql as $$\ndeclare held record;\nbegin\n  for held in select id from alpha_items for update loop\n    insert into alpha_items (id) values (held.id) on conflict (id) do update set id = excluded.id;\n  end loop;\nend\n$$;\nselect id from alpha_items for no key update;'
  assert.deepEqual(tableProblems([alpha([], [plpgsql]), beta]), [])
})

test('every server module writes records as itself and claims collections only for itself', () => {
  assert.deepEqual(writerProblems(serverPacks(root)), [])
})

test('a module that writes as another module, or claims a collection for one, fails', () => {
  const sources = ["records.mutate(id, 'server:beta', [])", "records.policy('notes', { owner: 'beta' })", "records.mutate(id, 'server:alpha', [])"]
  assert.deepEqual(writerProblems([alpha(sources)]), [
    'mods/alpha/file0.ts:1 writes as server:beta; a module writes and claims only as itself, server:alpha',
    'mods/alpha/file1.ts:1 claims a collection for beta; a module writes and claims only as itself, server:alpha',
  ])
})
