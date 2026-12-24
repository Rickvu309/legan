import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readForm, writeForm } from './form.ts'

test('the fields of new feedback come back, a damaged draft opens empty, and empty fields keep nothing', () => {
  const form = { from: 'Lan', source: 'Email', type: 'bug' as const }
  assert.deepEqual(readForm(writeForm(form)), form)
  const empty = { from: '', source: '', type: 'other' as const }
  assert.deepEqual(readForm('{'), empty)
  assert.deepEqual(readForm('null'), empty)
  assert.deepEqual(readForm(JSON.stringify({ from: 4, type: 'great' })), empty)
  assert.equal(writeForm(empty), '')
})
