import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newMigration, ownedTables } from './new.mjs'

function repoWith(t, merged, local = []) {
  const root = mkdtempSync(join(tmpdir(), 'legan-new-migration-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  const folder = join(root, 'server/src/modules/runs/migrations')
  mkdirSync(folder, { recursive: true })
  mkdirSync(join(root, 'server/src/modules/files'), { recursive: true })
  writeFileSync(join(root, 'server/src/modules/runs/pack.yml'), 'layer: server-runs\nowns_tables: [runs_runs, runs_events]\n')
  writeFileSync(join(root, 'server/src/modules/files/pack.yml'), 'layer: server-files\n')
  for (const file of merged) writeFileSync(join(folder, file), 'select 1;\n')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'merged')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  for (const file of local) writeFileSync(join(folder, file), 'select 1;\n')
  return { root, folder }
}

test('it writes the number after every merged migration and names the tables to list', t => {
  const { root, folder } = repoWith(t, ['001_runs.sql', '002_a.sql', '002_b.sql'])
  const made = newMigration({ root, module: 'runs', name: 'kept_logs' })
  assert.equal(made.file, 'server/src/modules/runs/migrations/003_kept_logs.sql')
  assert.equal(made.after, '002_b.sql')
  assert.deepEqual(made.owns, ['runs_runs', 'runs_events'])
  assert.equal(made.prefix, 'runs_')
  assert.equal(readFileSync(join(folder, '003_kept_logs.sql'), 'utf8'), '')
})

test('a new migration already on the branch counts, so two in a row get two numbers', t => {
  const { root } = repoWith(t, ['001_runs.sql'], ['002_mine.sql'])
  assert.equal(newMigration({ root, module: 'runs', name: 'next' }).file.split('/').at(-1), '003_next.sql')
})

test('a merged migration this worktree has not pulled yet still counts', t => {
  const { root, folder } = repoWith(t, ['001_runs.sql', '002_theirs.sql'])
  rmSync(join(folder, '002_theirs.sql'))
  assert.equal(newMigration({ root, module: 'runs', name: 'mine' }).file.split('/').at(-1), '003_mine.sql')
})

test('it refuses while the branch holds a new migration that sorts at or before a merged one', t => {
  const { root, folder } = repoWith(t, ['001_runs.sql', '002_theirs.sql'], ['002_mine.sql'])
  assert.throws(() => newMigration({ root, module: 'runs', name: 'later' }), error => error.code === 1 && /002_mine\.sql is new but sorts at or before 002_theirs\.sql/.test(error.message))
  assert.equal(existsSync(join(folder, '003_later.sql')), false)
})

test('the first migration of a module is 001, and a bad module or name is a setup problem', t => {
  const { root } = repoWith(t, [])
  assert.equal(newMigration({ root, module: 'files', name: 'files' }).file, 'server/src/modules/files/migrations/001_files.sql')
  assert.throws(() => newMigration({ root, module: 'nope', name: 'x' }), error => error.code === 2 && /no server module nope; it is one of platform, files, runs/.test(error.message))
  assert.throws(() => newMigration({ root, module: 'runs', name: 'Bad-Name' }), error => error.code === 2)
  assert.throws(() => newMigration({ root, module: '../runs', name: 'x' }), error => error.code === 2)
})

test('owns_tables reads both the inline and the block list form', () => {
  assert.deepEqual(ownedTables('owns_tables: [a_x, a_y]\n'), ['a_x', 'a_y'])
  assert.deepEqual(ownedTables('layer: l\nowns_tables:\n  - c_one\n  - c_two\npublic: [index.ts]\n'), ['c_one', 'c_two'])
  assert.deepEqual(ownedTables('layer: l\n'), [])
})
