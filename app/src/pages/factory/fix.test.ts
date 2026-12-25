import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixOf, hasSteps } from './fix.ts'

test('the demo writes a fix exactly as the server does', () => {
  const server = readFileSync(join(import.meta.dirname, '../../../../server/src/modules/factory/fix.ts'), 'utf8')
  assert.equal(readFileSync(join(import.meta.dirname, 'fix.ts'), 'utf8'), server)
})

test('a fix without steps, reason or criterion still says what failed and how to know it works', () => {
  const fix = fixOf({ result: { note: '', step: null, files: [], tested: { title: 'x'.repeat(400), preconditions: '', steps: [] } }, testCase: { id: 't1', key: 'TC-1', criterion: null }, run: { key: 'TR-1', title: 'Release' }, criteria: [] })
  assert.equal(Array.from(fix.title).length, 300)
  assert.deepEqual(fix.body.map(block => 'text' in block ? block.text : ''), ['TC-1 failed in TR-1 Release.'])
  assert.equal(fix.criteria.length, 1)
})

const PAID = 'A client who has paid gets no reminder.'
const QUIET = 'No reminder goes out at night.'
const tested = { title: 'A paid invoice gets no reminder', preconditions: 'One unpaid invoice.', steps: [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }, { id: 's2', action: 'Run the job.', expected: 'No email goes out.' }], also: QUIET }
const facts = { result: { note: 'It went out.', step: 's2', files: [{ fileId: 'f', name: 'inbox.png', size: 1 }], tested }, testCase: { id: 't1', key: 'TC-1', criterion: 'c1' }, run: { key: 'TR-1', title: 'Release' }, criteria: [{ id: 'c1', text: PAID }] }
const wordsIn = (fix: ReturnType<typeof fixOf>) => fix.body.map(block => 'text' in block ? block.text : '')

test('a fix keeps how the work is tested to itself: it has the criteria and the reason, and no step, precondition or expected result', () => {
  const fix = fixOf(facts)
  assert.deepEqual(wordsIn(fix), ['TC-1 failed in TR-1 Release.', 'It went out.', 'Evidence', 'inbox.png'])
  assert.deepEqual(fix.criteria.map(one => one.text), [PAID, QUIET])
  assert.equal(fix.tests, undefined)
})

test('a fix with the steps has all of them, and says so', () => {
  const fix = fixOf(facts, { steps: true })
  assert.deepEqual(wordsIn(fix), ['TC-1 failed in TR-1 Release at step 2.', 'It went out.', 'Before you start', 'One unpaid invoice.', 'Steps', 'Pay the invoice. Expected: It shows as paid.', 'Run the job. Expected: No email goes out. It failed here.', 'Evidence', 'inbox.png'])
  assert.deepEqual(fix.criteria.map(one => one.text), [PAID, QUIET, 'No email goes out.'])
  assert.deepEqual(fix.tests, { cases: ['t1'], how: 'included' })
})

test('a test case with nothing to include never says that it was included', () => {
  const empty = { ...tested, preconditions: ' ', steps: [] }
  assert.equal(hasSteps(empty), false)
  assert.equal(fixOf({ ...facts, result: { ...facts.result, step: null, tested: empty } }, { steps: true }).tests, undefined)
})
