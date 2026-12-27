import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { HALVED, PARTS, filesOf, partsOf, runnable } from './static-lane.mjs'
import { testFiles, testMap } from './tests.mjs'

const root = resolve(import.meta.dirname, '..')
const read = path => readFileSync(join(root, path), 'utf8')
const files = testFiles(root)

test('a run starts every part of the static lane once, and no part whose tests the diff does not reach', () => {
  assert.equal(new Set(PARTS).size, PARTS.length)
  assert.deepEqual(partsOf(files), PARTS)
  assert.deepEqual(partsOf(['ci/title.test.mjs']), ['checks', 'tests'])
  assert.deepEqual(partsOf(['ci/dev/land.test.mjs']), ['checks', 'dev-tests'])
  assert.deepEqual(partsOf([]), ['checks'])
  assert.ok(PARTS.every(runnable))
  assert.ok(!runnable('no-such-part'))
})

test('the lane without --only is its parts and nothing else, so no step is lost or runs twice', () => {
  const run = read('ci/run.mjs')
  const body = run.slice(run.indexOf('\nconst STATIC = {\n'), run.indexOf('\nconst STEPS = {\n'))
  assert.deepEqual([...body.matchAll(/^ {2}'?([\w-]+)'?:/gm)].map(([, part]) => part), PARTS)
  assert.deepEqual([...body.matchAll(/ciSteps\('([^']+)'\)/g)].map(([, part]) => part), PARTS.filter(part => part !== 'checks'))
  assert.ok(run.includes('\n  static: only ? STATIC[only] : Object.values(STATIC).flat(),\n'))
  const steps = [...body.matchAll(/(?:inApp|atRoot)\('([^']+)'/g)].map(([, name]) => name)
  assert.equal(new Set(steps).size, steps.length, steps.join(' '))
})

test('every test file of the lane is in one part', () => {
  assert.deepEqual([...files].sort(), testMap(root).flatMap(group => group.tests.map(({ test }) => test)).sort())
  assert.deepEqual(PARTS.flatMap(part => filesOf(part, files)).sort(), [...files].sort())
  for (const part of PARTS) assert.equal(filesOf(part, files).length > 0, part !== 'checks', part)
})

test('a halved part runs its files twice with one pattern, once for the names it matches and once for the rest', () => {
  const run = read('ci/run.mjs')
  assert.ok(run.includes("`node --test --test-name-pattern='${half}' ${files}`"))
  assert.ok(run.includes("`node --test --test-skip-pattern='${half}' ${files}`"))
  for (const [part, { half }] of Object.entries(HALVED)) {
    const names = filesOf(part, files).flatMap(file => [...read(file).matchAll(/^ *(?:test|describe)\((['"`])(.+?)\1/gm)].map(([, , name]) => name))
    const named = names.filter(name => new RegExp(half).test(name)).length
    assert.ok(named > 0 && named < names.length, `${part}: ${named} of ${names.length}`)
    for (const file of filesOf(part, files)) assert.doesNotMatch(read(file), /\bt\.test\(/, `${file} nests a test in a test, and a nested name that matches the pattern inside a parent that does not would run in neither half`)
    if (half.startsWith('^')) for (const file of filesOf(part, files)) assert.doesNotMatch(read(file), /\b(?:describe|suite)\(/, `${file} nests tests, and ${half} is checked against the whole path of a name`)
  }
})

test('Node runs every test once over the two halves, nested ones too', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-halves-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'nested.test.mjs')
  writeFileSync(file, `import { describe, test } from 'node:test'
const say = name => test(name, () => console.log('ran ' + name))
say('one HALF')
say('two')
describe('outer', () => {
  say('three HALF')
  say('four')
  describe('inner HALF', () => {
    say('five')
    describe('deep', () => say('six'))
  })
  describe('other', () => say('seven'))
})
`)
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'))
  const ran = flag => [...spawnSync(process.execPath, [`--test-${flag}-pattern=HALF`, file], { encoding: 'utf8', env }).stdout.matchAll(/^(?:# )?ran (.+)$/gm)].map(([, name]) => name)
  const [named, rest] = [ran('name'), ran('skip')]
  assert.deepEqual(named.sort(), ['five', 'one HALF', 'six', 'three HALF'])
  assert.deepEqual(rest.sort(), ['four', 'seven', 'two'])
})

test('the static job takes its parts from the change map', () => {
  const workflow = read('.github/workflows/ci.yml')
  const start = workflow.indexOf('\n  static:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  assert.ok(job.includes('part: ${{ fromJSON(needs.changes.outputs.lanes).static }}'))
  assert.ok(job.includes('run: exec node ci/run.mjs static --only "$PART"'))
  assert.ok(job.includes('PART: ${{ matrix.part }}'))
  assert.ok(job.includes('fail-fast: false'))
  assert.match(job, /if: matrix\.part == 'dev-tests' \|\| matrix\.part == 'move-tests'\s+uses: actions\/setup-node@\w+\s+with:\s+node-version-file: \.node-version/)
  assert.match(job, /if: matrix\.part != 'dev-tests' && matrix\.part != 'move-tests'\s+uses: \.\/\.github\/actions\/setup-app/)
})
