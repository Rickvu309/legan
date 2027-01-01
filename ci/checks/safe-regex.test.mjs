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

test('regular expressions retain source offsets and flags across subsequent parses', async () => {
  const { regexLiterals } = await import('../parse.mjs')
  const src = "const title = 'café 🐦'\nconst r = /[a/]+/mi\nconst s = /a\\/b/u\nconst c = total / 2"
  const found = regexLiterals('x.ts', src, 'ts')
  assert.deepEqual(regexLiterals('empty.js', "const x = '/abc/'", 'js'), [])
  assert.deepEqual(found, [
    { start: src.indexOf('/['), pattern: '[a/]+', flags: 'im' },
    { start: src.indexOf('/a'), pattern: 'a\\/b', flags: 'u' },
  ])
  assert.match(scanSource('app/src/x.tsx', "const a = <i>café 🐦</i>\nconst b = /(a+)+$/mi")[0], /x\.tsx:2 .*\/im has/)
})
