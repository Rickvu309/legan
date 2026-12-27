import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { keepBuilt } from '../git.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { REMOVE } from './remove.mjs'

function built(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-refs-'))
  t.after(() => rmSync(dir, REMOVE))
  const { folder, first } = repository(dir)
  const head = commit(folder, { 'second.txt': 'second' })
  run(folder, 'branch', 'legan/live', head)
  run(folder, 'branch', 'legan/new', head)
  run(folder, 'update-ref', 'refs/legan/live', first)
  const kept = () => run(folder, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/legan/').split('\n')
  return { folder, head, first, kept }
}

test('saving a build prunes stale tips together and never follows a symbolic ref to a branch', async t => {
  const { folder, head, first, kept } = built(t)
  const input = Array.from({ length: 80 }, (_, n) => `create refs/legan/gone-${n} ${first}\n`).join('')
  execFileSync('git', ['update-ref', '--stdin'], { cwd: folder, input })
  run(folder, 'symbolic-ref', 'refs/legan/old', 'refs/heads/main')
  await keepBuilt(folder, 'legan/new', head)
  assert.equal(run(folder, 'rev-parse', 'refs/heads/main'), head)
  assert.deepEqual(kept(), [`refs/legan/live ${first}`, `refs/legan/new ${head}`])
})

test('a locked stale tip does not block the other deletions or the new build', async t => {
  const { folder, head, first, kept } = built(t)
  run(folder, 'update-ref', 'refs/legan/busy', first)
  run(folder, 'update-ref', 'refs/legan/gone', first)
  writeFileSync(join(folder, '.git/refs/legan/busy.lock'), '')
  await keepBuilt(folder, 'legan/new', head)
  assert.deepEqual(kept(), [`refs/legan/busy ${first}`, `refs/legan/live ${first}`, `refs/legan/new ${head}`])
})
