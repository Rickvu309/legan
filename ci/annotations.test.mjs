import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cwdOfStep, emitAnnotations, escapeData, escapeProperty, formatAnnotation, parseCheckFaults, parseStepFaults } from './annotations.mjs'

test('escapes data and property characters according to GitHub Actions workflow command rules', () => {
  assert.equal(escapeData('100% done\r\nnext line'), '100%25 done%0D%0Anext line')
  assert.equal(escapeProperty('a:b,c%d\r\ne'), 'a%3Ab%2Cc%25d%0D%0Ae')
  assert.equal(
    formatAnnotation({ file: './src/a:b,c.ts', line: 12, col: 4, title: 'check:lint,1', message: '100%\nfailed' }),
    '::error file=src/a%3Ab%2Cc.ts,line=12,col=4,title=check%3Alint%2C1::100%25%0Afailed',
  )
})

test('emits annotations only under GITHUB_ACTIONS=true, deduplicates, and caps at limit', () => {
  const lines = []
  const items = Array.from({ length: 30 }, (_, i) => ({ file: 'ci/a.mjs', line: i + 1, message: `err ${i + 1}` }))
  assert.equal(emitAnnotations(items, { env: {}, write: line => lines.push(line) }), 0)
  assert.deepEqual(lines, [])

  const dupes = [items[0], items[0], ...items]
  assert.equal(emitAnnotations(dupes, { env: { GITHUB_ACTIONS: 'true' }, write: line => lines.push(line) }), 25)
  assert.equal(lines.length, 25)
  assert.equal(lines[0], '::error file=ci/a.mjs,line=1::err 1')
  assert.equal(lines[24], '::error file=ci/a.mjs,line=25::err 25')
})

test('parses check fault lines while ignoring non-location summary messages', () => {
  const parsed = parseCheckFaults([
    'server/src/example.ts:12  tx-concurrent  Promise.all() runs tx.query()',
    'app/src/people.js:1 names the old seed persona.',
    'ci/foo.mjs:4:9: bad token',
    'Dockerfile:3  # note',
    'STRICT.documents differs: client=[body] vs server=[body, slides]',
    'http://localhost:8080 failed',
  ], { title: 'checks' })
  assert.deepEqual(parsed, [
    { level: 'error', file: 'server/src/example.ts', line: 12, title: 'checks', message: 'tx-concurrent  Promise.all() runs tx.query()' },
    { level: 'error', file: 'app/src/people.js', line: 1, title: 'checks', message: 'names the old seed persona.' },
    { level: 'error', file: 'ci/foo.mjs', line: 4, col: 9, title: 'checks', message: 'bad token' },
    { level: 'error', file: 'Dockerfile', line: 3, title: 'checks', message: '# note' },
  ])
})

test('parses tsc and oxlint errors from failing step output with package cwd resolution', () => {
  const tscOutput = [
    '\u001b[96msrc/main.ts\u001b[0m(14,7): error TS2322: Type \'string\' is not assignable to type \'number\'.',
    '../shared/types.ts(3,1): error TS2304: Cannot find name \'Foo\'.',
  ].join('\n')
  assert.deepEqual(parseStepFaults(tscOutput, { cwd: 'app', title: 'typecheck' }), [
    { level: 'error', file: 'app/src/main.ts', line: 14, col: 7, title: 'typecheck', message: "TS2322: Type 'string' is not assignable to type 'number'." },
    { level: 'error', file: 'shared/types.ts', line: 3, col: 1, title: 'typecheck', message: "TS2304: Cannot find name 'Foo'." },
  ])

  const oxlintOutput = [
    '',
    '  ! eslint(no-debugger): `debugger` statement is not allowed',
    '   ,-[src/index.ts:3:1]',
    ' 3 | debugger;',
    '   `----',
    '',
    '  × eslint(no-const-assign): Unexpected re-assignment of `const` variable x.',
    '   ╭─[server/src/app.ts:9:2]',
  ].join('\n')
  assert.deepEqual(parseStepFaults(oxlintOutput, { cwd: 'server', title: 'lint' }), [
    { level: 'error', file: 'server/src/index.ts', line: 3, col: 1, title: 'lint', message: 'eslint(no-debugger): `debugger` statement is not allowed' },
    { level: 'error', file: 'server/src/app.ts', line: 9, col: 2, title: 'lint', message: 'eslint(no-const-assign): Unexpected re-assignment of `const` variable x.' },
  ])

  assert.equal(cwdOfStep({ cwd: '/repo/app', cmd: 'bun run --silent typecheck' }, '/repo'), 'app')
  assert.equal(cwdOfStep({ cwd: '/repo', cmd: 'bun run --cwd server --silent typecheck' }, '/repo'), 'server')
  assert.equal(cwdOfStep({ cwd: '/repo', cmd: 'node ci/comments.mjs' }, '/repo'), '')
})
