import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { failingLines } from './failing-lines.mjs'

const read = name => failingLines(readFileSync(join(import.meta.dirname, 'failing-lines', `${name}.txt`), 'utf8'))

test('a failing server test gives its file, its name and the assertion, from the node --test summary', () => {
  assert.deepEqual(read('server-test'), [{
    title: 'server: npm --prefix server run -s check',
    lines: [
      'test at src/modules/channels/export.test.ts:94:1',
      '✖ when the linked document was edited while the agent worked, the reply keeps the working file and says why (1133.43228ms)',
      'AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:',
    ],
  }])
})

test('a thrown error in a check script gives the error line alone, not the log around it', () => {
  assert.deepEqual(read('windows-thrown'), [{
    title: 'windows: node runner/install/check-windows.mjs',
    lines: ["Error: EPERM, Permission denied: 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\legan-install-check-2TJWXk'"],
  }])
  assert.deepEqual(read('install-timeout'), [{
    title: 'install: node runner/install/check.mjs',
    lines: ['Error: Timed out waiting for the runner to update itself'],
  }])
})

test('a check that lists its failures gives the list, not the passing tests before it', () => {
  assert.deepEqual(read('site-check'), [{
    title: 'site: npm --prefix site run check',
    lines: ['1 site check failure(s):', '- / at 320px: layout shift 0.0015 on load'],
  }])
})

test('a job that does not run ci/run.mjs gives the last lines of its failing step', () => {
  assert.deepEqual(read('comments-job'), [{
    title: 'node ci/comments.mjs',
    lines: [
      'app/src/pages/org/org.css:168  /* planted to prove the comments job fails ci */',
      '1 comment. Legan bans comments: name things so the code reads without one, and put the reason in the commit message.',
    ],
  }])
})

test('a step that reports its own error gives that error, not its script', () => {
  const [found] = read('ci-summary')
  assert.deepEqual(found.lines, ['Failed: windows. Read the log with: gh run view 50044408620 --log-failed'])
})

test('a long list of failures is cut to twelve lines', () => {
  const log = ['fail  server     1.0s  npm test', ...Array.from({ length: 20 }, (_, i) => `    Error: number ${i}`)].join('\n')
  const [found] = failingLines(log)
  assert.equal(found.lines.length, 12)
  assert.equal(found.lines.at(-1), '… 9 more lines')
})

test('a lane with two failing steps keeps the lines under each step', () => {
  const log = ['fail  static     9.0s  npm run -s lint; npm run -s check:tokens', '  step lint (3.0s): npm run -s lint', '    Error: one', '  step check:tokens (1.0s): npm run -s check:tokens', '    Error: two', 'Skipped for this change: ui.'].join('\n')
  assert.deepEqual(failingLines(log)[0].lines, ['Error: one', 'Error: two'])
})

test('a warning printed by a passing test is not a failing line', () => {
  assert.deepEqual(read('windows-cycle'), [{
    title: 'windows: node runner/install/check-windows.mjs',
    lines: ['RangeError: Invalid array length'],
  }])
})
