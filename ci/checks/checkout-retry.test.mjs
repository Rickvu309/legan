import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { check } from './checkout-retry.mjs'
import { repo } from './fixtures/repo.mjs'

const yaml = createRequire(new URL('../../app/package.json', import.meta.url))('yaml')
const { jobs } = yaml.parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
const steps = jobs.server.steps
const failed = "steps.checkout.outcome == 'failure'"

test('a stalled server checkout has two minutes per attempt and a final Git fallback', () => {
  const [first, cleanup, retry] = steps
  assert.equal(first['timeout-minutes'], 2)
  assert.equal(first['continue-on-error'], true)
  assert.equal(cleanup.if, failed)
  assert.deepEqual(retry, { uses: first.uses, id: 'retry', if: failed, 'timeout-minutes': 2, 'continue-on-error': true })
})

test('a second checkout starts without stale locks or partial files and leaves outside files alone', t => {
  const cleanup = steps[1]
  assert.equal(cleanup.run, 'shopt -s dotglob nullglob && rm -rf -- ./*')
  const r = repo({ 'work/.git/index.lock': '', 'work/partial/file': '', 'work/.hidden': '', outside: 'keep' })
  t.after(r.cleanup)
  const cwd = join(r.root, 'work')
  symlinkSync('../outside', join(cwd, 'link'))
  execFileSync('bash', ['-ec', cleanup.run], { cwd })
  assert.deepEqual(readdirSync(cwd), [])
  assert.equal(readFileSync(join(r.root, 'outside'), 'utf8'), 'keep')
})

test('each job with a checkout requires a clean retry and a bounded Git fallback with matching inputs', t => {
  const path = '.github/workflows/build.yml'
  const r = repo({ [path]: '' })
  t.after(r.cleanup)
  const [first, cleanup, retry, fallback] = jobs.changes.steps
  const problems = steps => {
    r.write(path, yaml.stringify({ on: { pull_request: {} }, jobs: { build: { steps } } }))
    return check(r)
  }
  assert.deepEqual(problems([first, cleanup, retry, fallback]), [])
  assert.deepEqual(problems([{ run: 'true' }]), [])
  for (const steps of [
    [first], [first, retry], [first, cleanup, retry],
    [first, cleanup, { ...retry, with: { ref: 'other' } }, fallback],
    [first, cleanup, retry, fallback, retry],
    ...[{ if: failed }, { 'timeout-minutes': 5 }, { 'continue-on-error': true }, { run: 'true' }, { env: { DEPTH: 1 } }]
      .map(change => [first, cleanup, retry, { ...fallback, ...change }]),
  ]) assert.equal(problems(steps).length, 1)
})

function fixture(t) {
  const r = repo({ 'ci/title.mjs': 'base', other: 'base' })
  t.after(r.cleanup)
  const cwd = join(r.root, 'work')
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  const source = (...args) => git(r.root, ...args)
  source('config', 'uploadpack.allowFilter', 'true')
  source('switch', '-qc', 'topic')
  r.write('ci/title.mjs', 'topic')
  r.commit('topic')
  const head = source('rev-parse', 'HEAD')
  source('switch', '-qc', 'merge', 'main')
  source('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-ff', 'topic', '-m', 'merge')
  const merge = source('rev-parse', 'HEAD')
  r.write('work/.git/index.lock', '')
  r.write('work/stale', '')
  function run(job, sha, extra = {}) {
    const fallback = job.steps[3]
    assert.equal(fallback.if, "steps.retry.outcome == 'failure'")
    assert.equal(fallback['timeout-minutes'], 1)
    execFileSync('bash', ['-eo', 'pipefail', '-c', fallback.run], {
      cwd, stdio: 'pipe',
      env: { PATH: process.env.PATH, GITHUB_SERVER_URL: 'file://', GITHUB_REPOSITORY: r.root.slice(1), GITHUB_SHA: sha, ...fallback.env, PR_HEAD: '', ...extra },
    })
    assert.equal(git(cwd, 'rev-parse', 'HEAD'), sha)
    assert.equal(git(cwd, 'status', '--porcelain'), '')
  }
  return { run, head, merge, base: r.base, cwd, git: (...args) => git(cwd, ...args) }
}

test('Git fetches the exact pushed commit at depth one even when the branch has moved', t => {
  const { run, base, git, cwd } = fixture(t)
  run(jobs.server, base)
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'true')
  assert.equal(readFileSync(join(cwd, 'other'), 'utf8'), 'base')
})

test('Git preserves full history and origin/main for comparisons', t => {
  const { run, head, base, git } = fixture(t)
  run(jobs.site, head)
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'false')
  assert.equal(git('merge-base', 'origin/main', 'HEAD'), base)
})

test('Git checks out the sparse merge and rejects a different pull request head', t => {
  const { run, merge, head, base, git, cwd } = fixture(t)
  run(jobs.title, merge, { PR_HEAD: head })
  assert.deepEqual(readdirSync(cwd), ['.git', 'ci'])
  assert.equal(readFileSync(join(cwd, 'ci/title.mjs'), 'utf8'), 'topic')
  assert.equal(git('rev-list', '--count', 'HEAD'), '1')
  assert.throws(() => run(jobs.title, merge, { PR_HEAD: base }), { status: 1 })
})

test('Git keeps both parents for the pull request comparison at depth two', t => {
  const { run, merge, head, base, git } = fixture(t)
  run(jobs.changes, merge, { PR_HEAD: head, DEPTH: 2 })
  assert.equal(git('rev-parse', 'HEAD^1'), base)
  assert.equal(git('rev-parse', 'HEAD^2'), head)
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'true')
})

test('comments checkout keeps origin/main, the merge base and every pull request commit', t => {
  const r = repo({ 'ci/title.mjs': 'base', other: 'base' })
  t.after(r.cleanup)
  const cwd = join(r.root, 'work')
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  const source = (...args) => git(r.root, ...args)
  source('switch', '-qc', 'topic')
  r.write('one', 'one')
  r.commit('first topic\n\nDestructive-migration: one.sql')
  r.write('two', 'two')
  r.commit('second topic')
  r.write('three', 'three')
  r.commit('third topic')
  const head = source('rev-parse', 'HEAD')
  source('switch', '-qc', 'merge', 'main')
  source('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-ff', 'topic', '-m', 'merge')
  const merge = source('rev-parse', 'HEAD')
  r.write('work/.git/index.lock', '')
  const fallback = jobs.comments.steps[3]
  const run = (sha, extra = {}) => execFileSync('bash', ['-eo', 'pipefail', '-c', fallback.run], {
    cwd, stdio: 'pipe',
    env: { PATH: process.env.PATH, GITHUB_SERVER_URL: 'file://', GITHUB_REPOSITORY: r.root.slice(1), GITHUB_SHA: sha, GITHUB_EVENT_NAME: 'pull_request', PR_HEAD: head, ...extra },
  })
  run(merge)
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), merge)
  assert.equal(git(cwd, 'merge-base', 'origin/main', 'HEAD'), r.base)
  assert.equal(git(cwd, 'rev-parse', '--is-shallow-repository'), 'false')
  assert.match(git(cwd, 'log', '--format=%B', `${r.base}..HEAD`), /Destructive-migration: one\.sql/)
  assert.equal(git(cwd, 'log', '--format=%s', `${r.base}..HEAD`).split('\n').filter(Boolean).length, 4)
  assert.throws(() => run(merge, { PR_HEAD: r.base }), { status: 1 })
})

test('comments checkout fails when a pull request parent commit is missing', t => {
  const r = repo({ 'ci/title.mjs': 'base', other: 'base' })
  t.after(r.cleanup)
  const cwd = join(r.root, 'work')
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  const source = (...args) => git(r.root, ...args)
  source('switch', '-qc', 'topic')
  r.write('one', 'one')
  r.commit('first topic\n\nDestructive-migration: one.sql')
  r.write('two', 'two')
  r.commit('second topic')
  r.write('three', 'three')
  r.commit('third topic')
  const head = source('rev-parse', 'HEAD')
  source('switch', '-qc', 'merge', 'main')
  source('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '--no-ff', 'topic', '-m', 'merge')
  const merge = source('rev-parse', 'HEAD')
  mkdirSync(cwd)
  git(cwd, 'init', '-q')
  git(cwd, 'remote', 'add', 'origin', r.root)
  git(cwd, 'fetch', '--no-tags', '--depth=2', 'origin', merge)
  git(cwd, 'checkout', '-q', '--detach', 'FETCH_HEAD')
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD^1')
  assert.equal(git(cwd, 'rev-parse', 'HEAD^2'), head)
  assert.equal(git(cwd, 'rev-list', '--count', `${r.base}..HEAD`), '2')
  assert.throws(() => git(cwd, 'cat-file', '-e', `${head}^`))
  const fallback = jobs.comments.steps[3]
  const check = fallback.run.slice(fallback.run.indexOf('base=$(git merge-base origin/main HEAD)'))
  assert.throws(() => execFileSync('bash', ['-eo', 'pipefail', '-c', check], { cwd, stdio: 'pipe' }), { status: 1 })
})

test('comments checkout on main keeps the pushed commit as origin/main', t => {
  const { run, base, git } = fixture(t)
  run(jobs.comments, base, { GITHUB_EVENT_NAME: 'push' })
  assert.equal(git('rev-parse', 'HEAD'), base)
  assert.equal(git('rev-parse', 'origin/main'), base)
  assert.equal(git('merge-base', 'origin/main', 'HEAD'), base)
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'true')
})
