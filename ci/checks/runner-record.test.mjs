import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { check } from './runner-record.mjs'

test('a file that a runner test reads outside runner/ must be in the key of the record and in the inputs of the cached test', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-runner-record-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const workflow = refs => write('.github/workflows/ci.yml', `jobs:\n  server:\n    steps:\n      - run: a=$(git rev-parse HEAD:server)\n  runner:\n    env:\n      LEGAN_REAL_PROCESS_TESTS: '1'\n    steps:\n      - run: |\n          trees=$(git rev-parse ${refs.map(ref => `HEAD:${ref}`).join(' ')})\n          echo $(sha256sum <<< "$trees $LEGAN_REAL_PROCESS_TESTS")\n\n  site:\n    steps: []\n`)
  const inputs = paths => write('ci/nx/projects.json', JSON.stringify({ projects: [{ name: 'runner', targets: { test: { inputs: ['toolchain', '{workspaceRoot}/runner/**/*', ...paths.map(path => `{workspaceRoot}/${path}`), { env: 'LEGAN_REAL_PROCESS_TESTS' }] } } }] }))
  const always = ['runner', '.node-version', '.bun-version', 'ci/runner-tests.mjs']
  for (const path of ['shared/router.ts', 'server/src/x.ts', 'package.json']) write(path, '')
  write('runner/test/a.test.mjs', `read('../../shared/router.ts')\nrun('touch ../../ran')\nread('../hub.mjs')\n`)
  workflow([...always, 'shared/router.ts'])
  inputs(['shared/router.ts'])
  assert.deepEqual(check({ root }), [])

  write('runner/test/b.test.mjs', `read(new URL('../../server/src/x.ts', import.meta.url))\n`)
  assert.deepEqual(check({ root }), ['The key of the runner job does not name server/src/x.ts.', 'The input list of the runner test does not name {workspaceRoot}/server/src/x.ts.'])

  workflow([...always, 'shared/router.ts', 'server/src/x.ts', 'server/src/old.ts'])
  inputs(['shared/router.ts', 'server/src/x.ts'])
  assert.deepEqual(check({ root }), ['The key of the runner job names server/src/old.ts, which no runner test reads.'])

  workflow([...always, 'shared/router.ts', 'server/src/x.ts'])
  write('runner/test/c.test.mjs', `read('../../package.json')\n`)
  assert.deepEqual(check({ root }), ['The key of the runner job does not name package.json.', 'The input list of the runner test does not name {workspaceRoot}/package.json.'])
  for (const pieces of [`join(dirname, '..', '..', 'shared/router.ts')`, `resolve(dirname, '../..')`]) {
    write('runner/test/c.test.mjs', pieces)
    assert.deepEqual(check({ root }), ["runner/test/c.test.mjs builds a path out of runner/ in pieces. Write it whole, as '../../shared/router.ts', so this check can read it."])
  }
  rmSync(join(root, 'runner/test/c.test.mjs'))

  for (const [path, from, to, fault] of [
    ['.github/workflows/ci.yml', "PROCESS_TESTS: '1'", "PROCESS_TESTS: '0'", /^The runner job does not set LEGAN_REAL_PROCESS_TESTS/],
    ['.github/workflows/ci.yml', '$trees $LEGAN_REAL_PROCESS_TESTS', '$trees', /^The key of the runner job does not name \$LEGAN_REAL_PROCESS_TESTS/],
    ['ci/nx/projects.json', '"env":"LEGAN_REAL_PROCESS_TESTS"', '"env":"OTHER"', /^The input list of the runner test does not name \{ "env": "LEGAN_REAL_PROCESS_TESTS" \}/],
  ]) {
    const whole = readFileSync(join(root, path), 'utf8')
    assert.ok(whole.includes(from))
    write(path, whole.replace(from, to))
    const faults = check({ root })
    assert.equal(faults.length, 1, faults.join('\n'))
    assert.match(faults[0], fault)
    write(path, whole)
  }

  write('.github/workflows/ci.yml', 'jobs:\n  runner:\n    steps: []\n  site:\n    steps:\n      - run: a=$(git rev-parse HEAD:site)\n')
  assert.deepEqual(check({ root }), ['The runner job in .github/workflows/ci.yml has no git rev-parse line for its record.'])
})
