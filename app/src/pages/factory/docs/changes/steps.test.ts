import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { test } from 'node:test'
import type { DecideResult, SuggestedChange } from '../../../../../../shared/index.ts'
import type { DocContent } from '../content.ts'
import { asksFor, nextWaiting, partsOf, placeIn, readOut, saidFor, stepTo, textOf, wordsFor, written } from './steps.ts'

const open = { state: 'open', decidedAt: null } as const
const edit: SuggestedChange = { id: 'edit', ...open, part: 'body', before: { id: 'a', type: 'p', text: 'One.' }, after: { id: 'a', type: 'p', text: 'One and a half.' }, follows: null }
const gone: SuggestedChange = { id: 'gone', ...open, part: 'body', before: { id: 'b', type: 'h', text: 'Later' }, after: null, follows: 'a' }
const added: SuggestedChange = { id: 'added', ...open, part: 'criteria', before: null, after: { id: 'k', text: 'Sent once.' }, follows: null }
const result = (outcome: DecideResult['outcome'], message: string | null = null): DecideResult => ({ suggestion: 's', change: 'c', outcome, record: null, message })

test('after a decision the next change takes the place of the one that left', () => {
  assert.deepEqual(placeIn(['a', 'c'], { id: 'b', at: 1 }), { id: 'c', at: 1 })
  assert.deepEqual(placeIn(['a', 'b'], { id: 'c', at: 2 }), { id: 'b', at: 1 })
  assert.deepEqual(placeIn([], { id: 'c', at: 2 }), { id: null, at: 0 })
})

test('the open change stays the open one when another one arrives above it', () => {
  assert.deepEqual(placeIn(['new', 'a', 'b'], { id: 'a', at: 0 }), { id: 'a', at: 1 })
})

test('next after the last change is the first, and the other way round', () => {
  assert.equal(stepTo(['a', 'b', 'c'], 2, 1).id, 'a')
  assert.equal(stepTo(['a', 'b', 'c'], 0, -1).id, 'c')
  assert.equal(stepTo([], 0, 1).id, null)
})

test('changes of one suggestion are asked for together', () => {
  const offered = [edit, gone].map(change => ({ suggestion: { id: 's1' }, change }))
  assert.deepEqual(asksFor([...offered, { suggestion: { id: 's2' }, change: added }]), [{ suggestion: 's1', changes: ['edit', 'gone'] }, { suggestion: 's2', changes: ['added'] }])
})

test('undo puts back only the parts that accepting wrote', () => {
  const before: DocContent = { title: 'Reminders', body: [{ id: 'a', type: 'p', text: 'One.' }], criteria: [] }
  const after: DocContent = { ...before, body: [{ id: 'a', type: 'p', text: 'Two.' }] }
  const parts = written(before, after, isDeepStrictEqual)
  assert.deepEqual(parts, ['body'])
  assert.deepEqual(partsOf(before, parts), { body: before.body })
})

test('the buttons say what happens to the text', () => {
  assert.deepEqual(wordsFor(edit), { accept: 'Accept: replaces the paragraph', reject: 'Reject: keeps the paragraph as it is' })
  assert.deepEqual(wordsFor(gone), { accept: 'Accept: removes this heading', reject: 'Reject: keeps this heading' })
  assert.deepEqual(wordsFor(added), { accept: 'Accept: adds this criterion', reject: 'Reject: leaves this criterion out' })
  assert.equal(readOut(gone, 1, 7), '2 of 7. Removes the heading: Later')
  assert.equal(textOf(added), 'Sent once.')
})

test('a refused change is said in the server’s words, and a mixed answer in numbers', () => {
  assert.deepEqual(saidFor('accept', [result('accepted')]), { done: 1, words: 'Change accepted', failed: false })
  assert.deepEqual(saidFor('accept', [result('blocked', 'REQ-8 is archived. Restore it first.')]), { done: 0, words: 'REQ-8 is archived. Restore it first.', failed: true })
  assert.equal(saidFor('accept', [result('accepted'), result('accepted'), result('stale')]).words, '2 accepted, 1 couldn’t be')
  assert.equal(saidFor('reject', [result('rejected'), result('rejected')]).words, '2 changes rejected')
})

test('the next document is the first one below with suggestions, then from the top', () => {
  const records = ['a', 'b', 'c'].map(id => ({ id, key: id, title: id }))
  assert.equal(nextWaiting(records, 'b', new Map([['a', 1], ['b', 2], ['c', 3]]))?.id, 'c')
  assert.equal(nextWaiting(records, 'c', new Map([['a', 1]]))?.id, 'a')
  assert.equal(nextWaiting(records, 'a', new Map([['a', 1]])), null)
})
