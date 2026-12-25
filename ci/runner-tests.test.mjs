import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { SECONDS, parts, testFiles } from './runner-tests.mjs'

const root = resolve(import.meta.dirname, '..')

test('the parts of the runner tests hold every file once, whatever the platform and the number of parts', () => {
  const files = testFiles()
  assert.ok(files.length > 50)
  for (const platform of ['linux', 'win32', 'darwin']) {
    for (const count of [1, 2, 3, 4]) {
      const divided = parts(files, count, platform)
      assert.equal(divided.length, count)
      assert.deepEqual(divided.flat().sort(), files, `${platform} in ${count}`)
      assert.deepEqual(parts(files, count, platform), divided)
    }
  }
})

test('a part starts its longest file first, and a file with no recorded time is still in one part', () => {
  const [first] = parts(['a.test.mjs', 'runner.test.mjs', 'poll.test.mjs'], 1, 'win32')
  assert.deepEqual(first, ['runner.test.mjs', 'poll.test.mjs', 'a.test.mjs'])
})

test('the parts run the files that the test script of the runner runs, and every recorded time names one', () => {
  assert.equal(JSON.parse(readFileSync(join(root, 'runner/package.json'), 'utf8')).scripts.test, 'node --test --test-concurrency=4 "test/*.test.mjs"')
  const files = testFiles()
  for (const [platform, seconds] of Object.entries(SECONDS)) {
    assert.deepEqual(Object.keys(seconds).filter(name => !files.includes(`${name}.test.mjs`)), [], platform)
  }
})
