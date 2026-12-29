import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { repo } from './fixtures/repo.mjs'
import { check } from './tests-in-test-files.mjs'

test('two test files that share a test definition get the helper and its line', t => {
  const helper = "import { test } from 'node:test'\nexport function cases() {\n  test('shared', () => {})\n}"
  const caller = "import { cases } from './helper.ts'\ncases()"
  const project = repo({
    'server/src/testing/helper.ts': helper,
    'server/src/testing/one.test.ts': caller,
    'server/src/testing/two.test.ts': caller,
    'server/src/testing/own.test.ts': helper,
  })
  t.after(project.cleanup)
  assert.deepEqual(check(project), ['server/src/testing/helper.ts:3  test()'])
})

test('two callers of a shared subtest get the helper line even without a node:test import', t => {
  const caller = "import test from 'node:test'\nimport { shared } from './helper.mjs'\n"
  const project = repo({
    'helper.mjs': "export function shared(t, run) {\n  return t.test('shared', run)\n}",
    'a.test.mjs': caller + "test('a', t => shared(t, () => {}))",
    'b.test.mjs': caller + "test('b', t => shared(t, () => { throw new Error('failed') }))",
  })
  t.after(project.cleanup)
  assert.deepEqual(check(project), ['helper.mjs:2  t.test()'])
})

test('default, renamed and namespace imports can register tests in helpers', t => {
  const project = repo({
    'one.mjs': "import run from 'node:test'\nrun.only('one', () => {})",
    'two.ts': "import { test as example } from 'node:test'\nexample('two', () => {})",
    'three.js': "import * as node from 'node:test'\nnode.test('three', () => {})",
    'four.cjs': "const { it } = require('node:test')\nit('four', () => {})",
  })
  t.after(project.cleanup)
  assert.deepEqual(check(project), ['four.cjs:2  it()', 'one.mjs:2  run.only()', 'three.js:2  node.test()', 'two.ts:2  example()'])
})

test('helpers can use a test context, hooks and mocks without defining tests', t => {
  const project = repo({
    'helper.ts': "import { test, after, type TestContext } from 'node:test'\nafter(() => test.mock.reset())\nexport function fake(t: TestContext) { return t.mock.fn() }",
    'other.js': "import { test } from './other-library.js'\ntest('other')",
    'match.mjs': "export const matches = text => /shared/.test(text)",
    'example.mjs': "const text = \"import test from 'node:test'; test('example')\"",
    'check.ui-test.mjs': "import test from 'node:test'\ntest('check', () => {})",
  })
  t.after(project.cleanup)
  assert.deepEqual(check(project), [])
})

test('the repository keeps Node test definitions in test files', () => {
  assert.deepEqual(check({ root: resolve(import.meta.dirname, '../..') }), [])
})
