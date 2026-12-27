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
const withDatabase = "import { testApp } from '../../platform/testing/index.ts'"
const plan = (...paths) => quickPlan(paths, { files, packs, read: () => withDatabase })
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

test('editing runner tests alongside a server test keeps both focused on the edited files', () => {
  const runner = 'runner/test/builds.test.mjs'
  const select = (...more) => quickPlan([first, runner, ...more], { files: [...files, runner], packs, read: () => withDatabase })
  const run = select()
  assert.deepEqual(step(run), step(plan(first)))
  assert.equal(run.steps.find(s => s.name === 'runner tests').cmd, 'node --test test/builds.test.mjs')
  assert.deepEqual(step(select(direct)), shared(first, direct))
  for (const path of ['runner/test/removed.test.mjs', 'runner/test/only-made-up.cjs', 'runner/api.mjs', 'shared/router.ts', `${base}/a.ts`, `${base}/gone.test.ts`]) {
    assert.deepEqual(step(select(path)), shared(first, second, direct, transitive), path)
  }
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

test('quick runs a database-free group directly and leaves mixed groups on the shared database', () => {
  const sources = {
    [first]: "import { test } from 'node:test'",
    [second]: "import { prep } from './prep.ts'",
    [direct]: "import { setup } from './testing/setup.ts'",
    [platform]: "import { testPlatform } from './testing/index.ts'",
  }
  const run = (...paths) => step(quickPlan(paths, { files, packs, read: path => sources[path] }))
  assert.equal(run(first, second).cmd, 'node --test src/modules/base/a.test.ts src/modules/base/b.test.ts')
  assert.deepEqual(run(direct, first, direct), shared(first, direct))
  assert.deepEqual(run(direct, first, platform), shared(first, direct, platform))
})

test('a test in the testing directory can use a database through a sibling', () => {
  const sibling = 'server/src/platform/testing/databases.test.ts'
  const read = path => path === sibling ? "import { testPlatform } from './index.ts'" : ''
  const run = quickPlan([first, sibling], { files: [...files, sibling], packs, read })
  assert.deepEqual(step(run), shared(first, sibling))
})

test('quick checks the runner version first for additions, edits and deletions, including the installer', () => {
  const plan = (path, files) => quickPlan([path], { files, packs: {} }).steps.map(step => step.cmd)
  const check = 'node runner/install/release-check.mjs'
  for (const path of ['runner/git.mjs', 'runner/package.json', 'runner/install/install.sh']) {
    assert.equal(plan(path, [path])[0], check)
    assert.equal(plan(path, [])[0], check)
  }
  for (const path of ['runner/test/git.test.mjs', 'runner/bench/run.mjs', 'server/readme.md']) {
    assert.ok(!plan(path, [path]).includes(check))
  }
})

test('quick keeps separate TypeScript build information in each package and bypasses it with --fresh', () => {
  const checks = fresh => quickPlan(['shared/types.ts'], { files, packs, fresh }).steps.filter(s => s.name.endsWith(' tsc'))
  assert.deepEqual(checks(false).map(s => s.cwd), ['server', 'app'])
  for (const check of checks(false)) assert.equal(check.cmd, 'bun run --silent typecheck --incremental --tsBuildInfoFile ./node_modules/.cache/legan-quick.tsbuildinfo')
  assert.deepEqual(checks(true).map(s => s.cmd), ['bun run --silent typecheck', 'bun run --silent typecheck'])
})
