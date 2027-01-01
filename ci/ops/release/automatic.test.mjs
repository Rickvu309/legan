import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sha256 } from '../data/files.mjs'
import { checkedBackup, planRelease, release, reviewProblem } from './automatic.mjs'
import { makeRepo } from './harness.mjs'
import { losses } from './schema.mjs'

test('compare the whole gap from each live component, including migrations and address changes', t => {
  const repo = makeRepo({ backendOrigin: 'https://api.example.org' })
  t.after(repo.remove)
  const { first, work, commit } = repo
  const live = { site: first, backend: first }
  const docs = commit({ 'docs-site/content/intro.md': 'Welcome' })
  assert.equal(planRelease(work, live, docs).due, false)
  assert.equal(planRelease(work, { docs: first }, docs).due, true)
  const app = commit({ 'app/index.ts': 'export {}' })
  assert.deepEqual(planRelease(work, live, app).expected, { site: app, backend: first })
  const folder = 'server/src/modules/files/migrations/'
  const additive = commit({ [folder + '002_add.sql']: 'alter table files add column tag text;' })
  const plan = planRelease(work, { ...live, site: app }, additive)
  assert.deepEqual(plan, { due: true, backup: true, expected: { site: app, backend: additive }, review: [] })
  const unsafe = commit({ [folder + '003_drop.sql']: 'drop table files;' })
  const last = commit({ 'site/wrangler.jsonc': '{}' })
  assert.deepEqual(planRelease(work, live, last).review, [folder + '003_drop.sql drops a table'])
  assert.match(reviewProblem(planRelease(work, live, last), 'auto', last), new RegExp('drops a table.*approve and commit ' + last))
  assert.equal(reviewProblem(planRelease(work, live, last), 'approve', last), null)
  assert.throws(() => planRelease(work, { ...live, site: unsafe }, first))
  assert.throws(() => planRelease(work, live, '--help', true))
  assert.throws(() => planRelease(work, live, last, true))
})

test('only a migration that can lose data or break writes waits for a person', () => {
  for (const sql of [
    'create table a (id text); create index a_id on a (id);',
    "alter table a add column kind text not null default 'x', add constraint a_kind check (kind <> '');",
    'alter table a add column at timestamptz, add constraint a_at check (kind is null or (at is not null and size = 1));',
    'alter table a add column n int generated always as identity not null;',
    'lock table a in exclusive mode; update a set kind = id where kind is null;',
    "insert into a values ('delete from a; truncate a');",
    'create function f(x text) returns text language plpgsql as $$ begin delete from a; execute x; end $$;',
    'create trigger t after insert on a for each row execute function f();',
    'alter table a drop constraint a_kind;',
    'create table b (a_id text references a on delete cascade);',
  ]) assert.deepEqual(losses(sql), [], sql)
  for (const [sql, why] of [
    ['drop table a;', 'drops a table'],
    ['alter table a drop column kind;', 'drops a column'],
    ['alter table a rename to b;', 'renames a table or column'],
    ['with old as (delete from a returning *) insert into b select * from old;', 'deletes rows'],
    ['truncate a;', 'deletes rows'],
    ['alter table a alter column kind type int using kind::int;', 'changes the type of a column'],
    ['alter table a add column size int not null;', 'adds a required column with no default'],
    ["alter table a add column kind text default 'x', add size int not null;", 'adds a required column with no default'],
    ['do $$ begin alter table a drop column kind; end $$;', 'drops a column'],
    ["do $$ begin execute 'drop table a'; end $$;", 'runs generated SQL'],
    ['create function f() returns int language sql as $$ select 1 $$; do $$ begin delete from a; end $$;', 'deletes rows'],
  ]) assert.ok(losses(sql).includes(why), sql)
})

function scenario() {
  let state = { live: { site: 'old' }, paused: false }
  let live = state.live
  const calls = []
  const run = options => release({
    operation: 'auto', target: 'next',
    store: {
      state: () => state,
      write: next => { state = next; calls.push(next.paused ? 'pause' : 'ready') },
      restore: () => calls.push('restore'),
      save: () => calls.push('save'),
    },
    read: () => live,
    plan: () => ({ due: true, expected: { site: 'next' }, review: [] }),
    isOlder: sha => sha === 'rolled back',
    prepare: () => calls.push('prepare'),
    perform: () => { calls.push('deploy'); live = { site: 'next' } },
    say: () => {},
    ...options,
  })
  return { run, calls, state: () => state }
}

test('prepare first, pause before mutating, advance only after verifying, and stay paused after rollback', async () => {
  const { run, calls, state } = scenario()
  await run({ operation: 'plan' })
  assert.equal(await run({ plan: () => ({ due: false, review: [] }) }), 'none')
  assert.deepEqual(calls, [])
  assert.equal(await run(), 'released')
  assert.deepEqual(calls, ['restore', 'prepare', 'pause', 'deploy', 'save', 'ready'])
  assert.equal(state().live.site, 'next')
  calls.length = 0
  assert.equal(await run({ operation: 'rollback' }), 'paused')
  assert.equal(calls[0], 'pause')
  assert.equal(state().paused, true)
  calls.length = 0
  for (const operation of ['auto', 'release']) assert.equal(await run({ operation }), 'paused')
  assert.deepEqual(calls, [])
})

test('a failure before production changed leaves later releases running', async () => {
  for (const options of [
    { prepare: () => { throw new Error('Cloudflare did not answer') } },
    { plan: () => ({ due: true, review: ['migration'] }) },
  ]) {
    const { run, calls, state } = scenario()
    await assert.rejects(run(options))
    assert.equal(state().paused, false)
    assert.ok(!calls.includes('deploy'))
    assert.equal(await run(), 'released')
  }
})

test('a failure after production changed, an unverified result or a rollback by hand pauses until a person resumes', async () => {
  for (const options of [
    { perform: () => { throw new Error('cut off') } },
    { perform: () => {} },
    { read: () => ({ site: 'rolled back' }) },
  ]) {
    const { run, state } = scenario()
    await assert.rejects(run(options))
    assert.equal(state().paused, true)
    assert.equal(await run(), 'paused')
    assert.equal(await run({ operation: 'resume' }), 'released')
    assert.equal(state().paused, false)
  }
})

test('a newer version that someone released by hand is taken over', async () => {
  const { run, state } = scenario()
  assert.equal(await run({ read: (() => { let asked = 0; return () => ({ site: asked++ ? 'next' : 'by hand' }) })() }), 'released')
  assert.equal(state().live.site, 'next')
})

test('a named backup must exist, be recent and still match the volume digest', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-check-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const name = 'legan-' + new Date().toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z.dump'
  const path = join(folder, name)
  writeFileSync(path, 'good')
  const report = { ok: true, path, name, bytes: 4, sha256: (await sha256(path)).sha256 }
  assert.equal(await checkedBackup(report, folder), name)
  await assert.rejects(checkedBackup({ ...report, ok: false }, folder))
  writeFileSync(path, 'lost')
  await assert.rejects(checkedBackup(report, folder), /checksum/)
})
