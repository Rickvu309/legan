import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { check, ownPackage, packageDirs, runnerDefaults, testArgs } from './lanes.mjs'
import { repo } from './fixtures/repo.mjs'

const scripts = values => JSON.stringify({ scripts: values })
const SERVER_RUNNER = "const userArgs = process.argv.slice(2)\nconst testArgs = ['--test', ...(userArgs.length > 0 ? userArgs : ['src/**/*.test.ts'])]\n"
const r = repo({
  'ci/a.test.mjs': '',
  'ci/dev/stack.test.mjs': '',
  'ci/verify/core/drive.ui-test.mjs': '',
  '.agents/skills/tool/bin/tool.test.mjs': '',
  'app/package.json': scripts({ 'test:contracts': "node --test 'scripts/**/*.test.mjs' 'src/**/*.test.mjs' 'src/**/*.test.js'" }),
  'app/scripts/a.test.mjs': '',
  'app/src/lib/files/deep/b.test.mjs': '',
  'app/src/lib/remote/c.test.js': '',
  'cli/package.json': scripts({ test: 'node --test test/cli.test.js', 'test:stories': "node ../app/scripts/heavy-slot.mjs 'npm --prefix cli run test:stories' -- node --test test/stories.test.js" }),
  'cli/test/cli.test.js': '',
  'cli/test/stories.test.js': '',
  'runner/package.json': scripts({ test: 'node --test --test-concurrency=4 "test/*.test.mjs"' }),
  'runner/test/run.test.mjs': '',
  'server/package.json': scripts({ test: 'node scripts/test.mjs' }),
  'server/scripts/test.mjs': SERVER_RUNNER,
  'server/src/modules/work/a.test.ts': '',
  'services/cache/package.json': scripts({ test: "node --test 'src/*.test.mjs'" }),
  'services/cache/src/worker.test.mjs': '',
  'packages/ui/package.json': scripts({ test: 'node --test lib/*.test.mjs' }),
  'packages/ui/lib/a.test.mjs': '',
  'ci/nx/package.json': scripts({ test: 'node --test anything/*.test.mjs' }),
})
after(r.cleanup)

test('passes when a glob of some lane matches every test file', () => {
  assert.deepEqual(check(r), [])
})

test('names each test file that no lane runs, tracked or not, and the lists it was checked against', () => {
  r.write('ci/ops/release/deep/x.test.mjs', '')
  r.write('app/src/x.spec.ts', '')
  r.write('cli/test/new.test.js', '')
  r.write('site/worker/w.test.mjs', '')
  r.write('server/test/old.test.ts', '')
  r.commit('orphans')
  r.write('runner/other/y.test.mjs', '')
  assert.deepEqual(check(r), [
    'app/src/x.spec.ts is run by no lane: no glob in app/package.json test:contracts matches it.',
    'ci/ops/release/deep/x.test.mjs is run by no lane: no glob in ci/tests.mjs or ci/remote/ui-tests.mjs matches it.',
    'cli/test/new.test.js is run by no lane: no glob in cli/package.json test, cli/package.json test:stories matches it.',
    'runner/other/y.test.mjs is run by no lane: no glob in runner/package.json test matches it.',
    'server/test/old.test.ts is run by no lane: no glob in server/package.json test matches it.',
    'site/worker/w.test.mjs is run by no lane: no glob in ci/tests.mjs or ci/remote/ui-tests.mjs matches it.',
  ])
})

test('a package.json at any depth is a lane of its own folder, except under node_modules and the pinned Nx tools in ci/nx', () => {
  assert.deepEqual(packageDirs(['app/package.json', 'services/cache/package.json', 'apps/web/package.json', 'packages/ui/package.json', 'ci/nx/package.json', 'app/node_modules/x/package.json', 'package.json', 'app/src/a.mjs']), ['app', 'apps/web', 'packages/ui', 'services/cache'])
  assert.equal(ownPackage(['app', 'services/cache'], 'services/cache/src/a.test.mjs'), 'services/cache')
  assert.equal(ownPackage(['services', 'services/cache'], 'services/cache/src/a.test.mjs'), 'services/cache', 'the nearest package owns a file')
  assert.equal(ownPackage(['app'], 'ci/a.test.mjs'), null)
  r.write('services/cache/other/x.test.mjs', '')
  r.write('packages/ui/test/y.test.mjs', '')
  r.write('ci/nx/anything/z.test.mjs', '')
  r.write('services/new/src/n.test.mjs', '')
  r.write('services/new/package.json', scripts({ test: "node --test 'src/*.test.mjs'" }))
  assert.deepEqual(check(r).filter(line => /^(services|packages|ci\/nx)\//.test(line)), [
    'ci/nx/anything/z.test.mjs is run by no lane: no glob in ci/tests.mjs or ci/remote/ui-tests.mjs matches it.',
    'packages/ui/test/y.test.mjs is run by no lane: no glob in packages/ui/package.json test matches it.',
    'services/cache/other/x.test.mjs is run by no lane: no glob in services/cache/package.json test matches it.',
  ])
  for (const path of ['services/cache/other/x.test.mjs', 'packages/ui/test/y.test.mjs', 'ci/nx/anything/z.test.mjs', 'services/new/src/n.test.mjs', 'services/new/package.json']) r.remove(path)
})

test('reads the files a node --test command runs, past flags, quotes and a wrapper', () => {
  assert.deepEqual(testArgs("node --test --test-concurrency=4 \"test/*.test.mjs\" 'src/**/*.test.js' plain.test.mjs && echo done"), ['test/*.test.mjs', 'src/**/*.test.js', 'plain.test.mjs'])
  assert.deepEqual(testArgs("node ../app/scripts/heavy-slot.mjs 'npm test' -- node --test test/stories.test.js"), ['test/stories.test.js'])
  assert.deepEqual(testArgs('vitest run'), [])
})

test('reads the default list of the real server test runner, so a change to its shape fails here and not silently', () => {
  const runner = readFileSync(join(import.meta.dirname, '../../server/scripts/test.mjs'), 'utf8')
  assert.deepEqual(runnerDefaults(runner), ['src/**/*.test.ts'])
})
