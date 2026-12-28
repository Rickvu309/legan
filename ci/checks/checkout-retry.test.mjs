import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { check } from './checkout-retry.mjs'
import { repo } from './fixtures/repo.mjs'

const yaml = createRequire(new URL('../../app/package.json', import.meta.url))('yaml')
const { jobs } = yaml.parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
const steps = jobs.server.steps
const failed = "steps.checkout.outcome == 'failure'"

test('a stalled server checkout has two minutes per attempt and only the first failure is tolerated', () => {
  const [first, cleanup, retry] = steps
  assert.equal(first['timeout-minutes'], 2)
  assert.equal(first['continue-on-error'], true)
  assert.equal(cleanup.if, failed)
  assert.deepEqual(retry, { uses: first.uses, if: failed, 'timeout-minutes': 2 })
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

test('a workflow cannot omit cleanup, change retry inputs, ignore the second failure or try a third time', t => {
  const path = '.github/workflows/build.yml'
  const r = repo({ [path]: '' })
  t.after(r.cleanup)
  const [first, cleanup, retry] = jobs.changes.steps
  const problems = steps => {
    r.write(path, yaml.stringify({ jobs: { build: { steps } } }))
    return check(r)
  }
  assert.deepEqual(problems([first, cleanup, retry]), [])
  for (const steps of [
    [first], [first, retry], [first, cleanup, { ...retry, with: { ref: 'other' } }],
    [first, cleanup, { ...retry, 'continue-on-error': true }], [first, cleanup, retry, retry],
  ]) assert.equal(problems(steps).length, 1)
})
