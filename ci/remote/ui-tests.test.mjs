import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { noUiTest, uiTestTitles, uiTestsNamed } from './ui-tests.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'legan-ui-tests-'))
after(() => rmSync(scratch, { recursive: true, force: true }))
mkdirSync(join(scratch, 'ci/verify/core'), { recursive: true })
writeFileSync(join(scratch, 'ci/verify/core/a.ui-test.mjs'), "test('a film holds a click', async t => {})\ntest(\"width narrows\", () => {})\n  test('nested is not a ui test name', () => {})\n")
writeFileSync(join(scratch, 'ci/verify/core/a.test.mjs'), "test('not a ui test', () => {})\n")

test('the names are the top-level tests of the ui test files only', () => {
  assert.deepEqual(uiTestTitles(scratch), ['a film holds a click', 'width narrows'])
})

test('a pattern matches names like node --test-name-pattern, case-sensitive, and a broken pattern matches none', () => {
  assert.deepEqual(uiTestsNamed('film', scratch), ['a film holds a click'])
  assert.deepEqual(uiTestsNamed('Film', scratch), [])
  assert.deepEqual(uiTestsNamed('(', scratch), [])
  assert.match(noUiTest('Film', scratch), /No ui test is named like "Film"[^]*\n {2}width narrows$/)
})

test('the real ui tests include the film tests the repeat command is for', () => {
  assert.ok(uiTestsNamed('^a film draws a persistent entrance').length === 1)
})
