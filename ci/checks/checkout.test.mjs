import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { changedSince, mergeBase } from '../diff.mjs'
import { check, partialJobs } from './checkout.mjs'
import { repo } from './fixtures/repo.mjs'

const workflow = (paths, run, cone = false) => `on: push
jobs:
  watch:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v5
        with:
          sparse-checkout: |
${paths.map(path => `            ${path}\n`).join('')}          sparse-checkout-cone-mode: ${cone}
      - run: ${run}
`
const problems = (t, files) => {
  const r = repo(files)
  t.after(r.cleanup)
  return check(r)
}

test('a script that loads a module which names a file outside the partial checkout fails, as red-main did after #1286', t => {
  assert.deepEqual(problems(t, {
    '.github/workflows/watch.yml': workflow(['ci'], 'node ci/watch.mjs settle main | tee out'),
    'ci/watch.mjs': "import { NAMES } from './names.mjs'\n",
    'ci/names.mjs': "import { list } from './list.mjs'\nexport const NAMES = list\n",
    'ci/list.mjs': "import { readFileSync } from 'node:fs'\nconst LIST = 'server/list.json'\nexport const list = JSON.parse(readFileSync(LIST, 'utf8'))\n",
    'server/list.json': '[]',
  }), ['watch.yml watch: node ci/watch.mjs needs server/list.json, named in ci/list.mjs, and the checkout does not hold it.'])
})

test('a script, a module or a package that the checkout does not hold fails, and a folder or a file in the list holds what it names', t => {
  const files = {
    'ci/watch.mjs': "import './part.mjs'\nimport { parse } from 'yaml'\nimport { join } from 'path'\nimport { x } from '../lib/x.mjs'\n",
    'ci/part.mjs': '',
    'lib/x.mjs': '',
  }
  assert.deepEqual(problems(t, { ...files, '.github/workflows/watch.yml': workflow(['ci/watch.mjs', '/lib/'], 'node ci/watch.mjs') }), [
    'watch.yml watch: node ci/watch.mjs needs ci/part.mjs, named in ci/watch.mjs, and the checkout does not hold it.',
    'watch.yml watch: node ci/watch.mjs needs the package yaml, imported in ci/watch.mjs, and the job installs none.',
  ])
  assert.match(problems(t, { ...files, '.github/workflows/watch.yml': workflow(['lib'], 'node ci/watch.mjs') })[0], /node ci\/watch\.mjs needs ci\/watch\.mjs and the checkout/)
})

test('a list this check cannot read fails instead of passing', t => {
  for (const [paths, cone] of [[['ci/*'], false], [['ci'], true]]) assert.match(problems(t, { '.github/workflows/watch.yml': workflow(paths, 'node ci/watch.mjs', cone), 'ci/watch.mjs': '' })[0], /reads only a plain list/)
})

test('the sparse jobs are read with the scripts they run', () => {
  const jobs = Object.fromEntries(partialJobs(join(import.meta.dirname, '../..')).map(({ job, scripts }) => [job, scripts]))
  for (const name of ['settle', 'report', 'culprit']) assert.deepEqual(jobs[`red-main.yml ${name}`], ['ci/culprit.mjs'])
  assert.deepEqual(jobs['red-main.yml rerun'], ['ci/not-yours.mjs'])
  for (const lane of ['stories', 'parity']) assert.deepEqual(jobs['ci.yml ' + lane], ['ci/halt.mjs', 'ci/run.mjs'])
  assert.deepEqual(jobs['ci.yml title'], ['ci/title.mjs'])
  assert.deepEqual(jobs['ci.yml pr-body'], ['ci/pr-body.mjs'])
  assert.deepEqual(jobs['ci.yml ci'], ['ci/verdict.mjs'])
  assert.deepEqual(jobs['description.yml recheck'], ['ci/recheck.mjs'])
  assert.deepEqual(jobs['metrics.yml report'], ['ci/metrics.mjs'])
  assert.deepEqual(jobs['shaky.yml list'], ['ci/shaky.mjs'])
})

test('change selection and the PR body check use the tested main even when main advanced after the event', t => {
  const yaml = createRequire(new URL('../../app/package.json', import.meta.url))('yaml')
  const { jobs } = yaml.parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  const steps = jobs.changes.steps
  assert.equal(steps[0].with['fetch-depth'], "${{ github.event_name == 'pull_request' && github.base_ref == 'main' && 2 || 0 }}")
  const step = steps.find(s => s.run?.includes('git update-ref'))
  assert.deepEqual(step, jobs['pr-body'].steps.find(s => s.run?.includes('git update-ref')))
  assert.equal(step.if, "github.event_name == 'pull_request' && github.base_ref == 'main'")
  assert.equal(step.env.PR_HEAD, '${{ github.event.pull_request.head.sha }}')
  const r = repo({ 'initial.txt': 'base' })
  t.after(r.cleanup)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: r.root, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('switch', '-c', 'feature')
  r.write('feature.txt', 'change')
  r.commit('feature')
  const head = git('rev-parse', 'HEAD')
  git('switch', 'main')
  r.write('newer.txt', 'later')
  r.commit('newer base')
  const base = git('rev-parse', 'HEAD')
  git('switch', '-c', 'preview')
  git('merge', '--no-edit', 'feature')
  const cwd = join(r.root, 'checkout')
  git('clone', '--no-local', '--depth', '2', '--single-branch', r.root, cwd)
  const prepare = sha => execFileSync('bash', ['-ec', step.run], { cwd, env: { ...process.env, PR_HEAD: sha }, stdio: 'pipe' })
  assert.throws(() => prepare(r.base))
  prepare(head)
  assert.equal(mergeBase(cwd), base)
  assert.deepEqual(changedSince(cwd, base), [{ status: 'A', path: 'feature.txt' }])
})
