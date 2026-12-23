import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixOf } from './fix.ts'

test('the demo writes a fix exactly as the server does', () => {
  const server = readFileSync(join(import.meta.dirname, '../../../../server/src/modules/factory/fix.ts'), 'utf8')
  assert.equal(readFileSync(join(import.meta.dirname, 'fix.ts'), 'utf8'), server)
})

test('a fix without steps, reason or criterion still says what failed and how to know it works', () => {
  const fix = fixOf({ result: { note: '', step: null, files: [], tested: { title: 'x'.repeat(400), preconditions: '', steps: [] } }, testCase: { key: 'TC-1', criterion: null }, run: { key: 'TR-1', title: 'Release' }, criteria: [] })
  assert.equal(Array.from(fix.title).length, 300)
  assert.deepEqual(fix.body.map(block => 'text' in block ? block.text : ''), ['TC-1 failed in TR-1 Release.'])
  assert.equal(fix.criteria.length, 1)
})
