import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { repo } from '../repos.mjs'
import { build, checkAgain } from '../work.mjs'
import { builder, plainly, SLOW_BUILD, UNIX } from './builder.mjs'
import { commit, repository, run } from './git-fixture.mjs'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-base-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const { bare, folder, key, first } = repository(dir)
  assert.equal(await repo(home, ['add', folder], () => {}), 0)
  const current = branch => run(bare, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`)
  run(folder, 'switch', '-qc', 'release/current')
  const next = commit(folder, { 'version.txt': 'second' })
  run(folder, 'push', '-q', 'origin', 'release/current')
  const starts = []
  let saved
  const context = {
    id: 'base', home, repo: home.readRepos()[0], signal: t.signal, limitMs: 20000, contained: plainly.contained,
    agent: 'claude', agentEnded: () => null, emit: () => {}, onAgent: () => {}, onSpent: () => {}, onDone: () => {},
    onBuilt: built => { saved = built }, log: () => {}, send: async () => ({ fileId: 'f' }),
    runAgent: async ({ cwd, base, onLine }) => {
      starts.push(base)
      writeFileSync(join(cwd, 'answer.txt'), String(starts.length))
      onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' }))
      return { code: 0, signal: null, stderr: '' }
    },
  }
  const attempt = async from => (await build({ action: 'build', order: 'wo1', key: 'WO-1', attempt: starts.length + 1, title: 'Answer', repository: key, from }, context)).evidence
  return { current, first, next, starts, attempt, again: async () => (await checkAgain(saved, context)).evidence, parent: head => run(folder, 'rev-parse', `${head}^`) }
}

test('each new build and its comparison use the remote default branch', UNIX, async t => {
  const b = await fixture(t)
  b.current('release/current')
  const one = await b.attempt()
  assert.deepEqual([one.base, b.parent(one.head), b.starts[0]], [b.next, b.next, b.next])
  assert.deepEqual(one.fits, { branch: 'release/current', commit: b.next, answer: 'yes' })
  b.current('main')
  assert.deepEqual((await b.again()).fits, one.fits)
  const two = await b.attempt(one.head)
  assert.deepEqual([two.base, b.parent(two.head), b.starts[1]], [b.next, b.next, one.head])
  assert.deepEqual(two.fits, { branch: 'main', commit: b.first, answer: 'yes' })
  const three = await b.attempt()
  assert.deepEqual([three.base, b.parent(three.head), b.starts[2]], [b.first, b.first, b.first])
})

test('a new build needs a confirmed default branch', UNIX, async t => {
  const b = await fixture(t)
  b.current('upcoming')
  await assert.rejects(b.attempt(), { reason: 'fetch_failed', message: 'The remote origin of git.example.com/acme/app has no default branch now. Set one on its Git server, then build again.' })
  assert.deepEqual(b.starts, [])
})

test('a build starts from what the default branch has now, although its folder was laid out for what was seen before', UNIX, async t => {
  const b = await builder(t)
  run(b.folder, 'rm', '-q', 'src/sum.js')
  const moved = commit(b.folder, { 'src/total.js': 'new\n' }, 'Moved')
  run(b.folder, 'push', '-q', 'origin', 'main')
  run(b.folder, 'update-ref', 'refs/remotes/origin/main', b.first)
  const done = await b.last(b.order("if (fs.existsSync('src/sum.js') || fs.readFileSync('src/total.js', 'utf8') !== 'new\\n') throw new Error('old files'); fs.writeFileSync('src/total.js', 'newer\\n'); done('Done.')"), SLOW_BUILD)
  assert.equal(done.type, 'done', done.error)
  assert.equal(done.evidence.base, moved)
  assert.deepEqual(done.evidence.files.map(file => file.path), ['src/total.js'])
})
