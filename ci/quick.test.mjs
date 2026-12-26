import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quickPlan } from './quick.mjs'

const base = 'server/src/modules/base'
const child = 'server/src/modules/child'
const leaf = 'server/src/modules/leaf'
const other = 'server/src/modules/other'
const packs = { [base]: [], [child]: [base], [leaf]: [child], [other]: [] }
const first = `${base}/a.test.ts`
const second = `${base}/b.test.ts`
const direct = `${child}/child.test.ts`
const transitive = `${leaf}/leaf.test.ts`
const platform = 'server/src/platform/http.test.ts'
const root = 'server/src/main.test.ts'
const files = [first, second, direct, transitive, `${other}/other.test.ts`, platform, root, `${base}/a.ts`, 'server/src/platform/http.ts', 'ci/quick.test.mjs']
const plan = (...paths) => quickPlan(paths, { files, packs })
const step = ({ steps }) => steps.find(s => s.name === 'server tests')
const shared = (...paths) => ({ name: 'server tests', cwd: 'server', cmd: 'node scripts/test.mjs ' + paths.map(p => p.slice(7)).join(' ') })

test('a single server test runs directly and keeps the checks of the server', () => {
  const run = plan(first)
  assert.deepEqual(step(run), { name: 'server tests', cwd: 'server', cmd: 'node --test src/modules/base/a.test.ts' })
  assert.ok(run.steps.some(s => s.name === 'server lint'))
  assert.ok(run.steps.some(s => s.name === 'server tsc'))
  assert.ok(run.skipped.some(reason => reason.includes('other server tests')))
})

test('edits to several server tests run just those files together, once each', () => {
  const run = plan(platform, direct, first, root, direct, 'ci/quick.test.mjs')
  assert.deepEqual(step(run), shared(root, first, direct, platform))
  assert.equal(run.steps.find(s => s.name === 'ci tests').cmd, 'node --test ci/quick.test.mjs')
  assert.equal(step(plan('ci/quick.test.mjs')), undefined)
})

test('source changes and deleted tests keep the module and its dependents', () => {
  for (const paths of [[`${base}/a.ts`], [first, `${base}/a.ts`], [first, `${base}/gone.test.ts`], [first, 'server/package.json'], [first, 'shared/router.ts'], [first, 'runner/api.mjs']]) {
    const run = plan(...paths)
    assert.deepEqual(step(run), shared(first, second, direct, transitive))
    assert.ok(run.skipped.includes('server tests of other: they do not depend on what changed'))
  }
})

test('a platform edit keeps the test next to it together with any affected module tests', () => {
  const run = plan('server/src/platform/http.ts', first)
  assert.deepEqual(step(run), shared(first, second, direct, transitive, platform))
  assert.ok(run.skipped.some(reason => reason.includes('every module uses the platform')))
  assert.equal(step(plan('server/src/platform/http.ts')).cmd, 'node --test src/platform/http.test.ts')
})
