import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTestArgs, orderFiles, testConcurrency } from './test-contracts.mjs'

test('orderFiles schedules known slow contract tests before fast alphabetical ones and deduplicates', () => {
  const ordered = orderFiles([
    'scripts/a.test.mjs',
    'src/lib/remote/index.test.ts',
    'src/lib/remote/manyApps.test.ts',
    'src/lib/remote/index.test.ts',
    'src/a.test.ts',
  ])
  assert.deepEqual(ordered, [
    'src/lib/remote/index.test.ts',
    'src/lib/remote/manyApps.test.ts',
    'scripts/a.test.mjs',
    'src/a.test.ts',
  ])
})

test('testConcurrency scales cleanly across runner sizes within safe bounds', () => {
  assert.equal(testConcurrency(2), 6)
  assert.equal(testConcurrency(4), 8)
  assert.equal(testConcurrency(8), 10)
})

test('buildTestArgs forwards explicit user args unchanged and expands defaults with concurrency', () => {
  assert.deepEqual(buildTestArgs(['src/a.test.ts']), ['--test', 'src/a.test.ts'])
  const defaults = buildTestArgs([], undefined, 4)
  assert.equal(defaults[0], '--test')
  assert.equal(defaults[1], '--test-concurrency=8')
  assert.equal(defaults[2], 'src/lib/remote/index.test.ts')
  assert.ok(defaults.includes('scripts/test-contracts.test.mjs'))
})
