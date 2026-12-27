import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeRegex, scanSource } from './safe-regex.mjs'

test('flags classic catastrophic backtracking patterns', () => {
  for (const bad of ['(a+)+', '(.+)*', '([a-z]+)+$', '(\\w+\\s*)+', '(a|aa)+', '(?:ab|abc)+']) {
    assert.ok(analyzeRegex(bad), `expected ReDoS risk for /${bad}/`)
  }
})

test('allows linear delimiter-separated patterns used across the codebase', () => {
  for (const good of [
    '^[a-z0-9]+(?:-[a-z0-9]+)*$',
    '^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,}$',
    '^((?:[^\\n]*\\n)*?)Output:$',
    '^(?:[A-Za-z_]\\w*=\\S* +)*',
    '\\d+(?:[.,]\\d+)+',
  ]) {
    assert.equal(analyzeRegex(good), null, `expected safe regex for /${good}/`)
  }
})

test('scanSource reports ReDoS regex literals with file and line', () => {
  const hits = scanSource('server/src/example.ts', 'export const bad = /(a+)+$/\n')
  assert.equal(hits.length, 1)
  assert.match(hits[0], /redos-regex/)
})
