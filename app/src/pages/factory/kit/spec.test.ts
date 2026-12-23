import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markOf } from './spec.ts'

const record = (id: string, more: object = {}) => ({ id, title: 'Remind clients', body: [{ id: 'p1', type: 'p', text: 'Send one email.' }], criteria: [{ id: 'c1', text: 'One email.' }], ...more })

test('an edited record gets a new mark, and the old object keeps its own', () => {
  const before = record('a')
  const mark = markOf(before)
  const edits = [{ title: 'Remind them' }, { body: [{ id: 'p1', type: 'p', text: 'Send two emails.' }] }, { criteria: [] }, { requirements: ['rqm-1'] }]
  const marks = edits.map(edit => markOf({ ...before, ...edit }))
  assert.equal(new Set([mark, ...marks]).size, edits.length + 1)
  assert.equal(markOf(before), mark)
  assert.deepEqual(edits.map(edit => markOf({ ...before, ...edit })), marks)
})

test('the mark follows the content, not the object, its other fields or who asked first', () => {
  const one = record('a')
  assert.equal(markOf(one), markOf(record('b', { updatedAt: 'later' })))
  assert.equal(markOf(record('a', { archivedAt: 'now', body: one.body })), markOf(one))
  const shared = one.body
  const [first, second] = [{ ...one, title: 'One', body: shared }, { ...one, title: 'Two', body: shared }]
  assert.notEqual(markOf(first), markOf(second))
  assert.equal(markOf(first), markOf(record('c', { title: 'One' })))
  assert.equal(markOf({ title: 'No text' }), markOf({ title: ' No text ', body: [] }))
})
