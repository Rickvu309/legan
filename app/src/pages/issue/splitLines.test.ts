import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linesToSplit, unsplit } from './splitLines.ts'

test('two to a hundred pasted lines can be split, one line or a longer text cannot', () => {
  assert.deepEqual(linesToSplit('- Draft\r\n\r\n- Review\n'), ['Draft', 'Review'])
  assert.deepEqual(linesToSplit('Draft\n\n'), [])
  assert.equal(linesToSplit('Draft\n'.repeat(100)).length, 100)
  assert.deepEqual(linesToSplit('Draft\n'.repeat(101)), [])
  assert.deepEqual(linesToSplit('Draft\n' + 'x'.repeat(100_000)), [])
})

test('Undo puts the pasted title back where the split titles were', () => {
  assert.deepEqual(unsplit(['Before', 'Draft', 'Review', 'After'], ['Draft', 'Review'], 'Draft Review'), { subs: ['Before', 'Draft Review', 'After'], at: 1 })
  assert.deepEqual(unsplit(['Draft', 'Draft', 'Draft'], ['Draft', 'Draft'], 'Draft Draft'), { subs: ['Draft Draft', 'Draft'], at: 0 })
})

test('Undo leaves the titles above the paste as they are, also one that reads like a pasted line', () => {
  assert.deepEqual(unsplit(['Draft', 'Draft the plan', 'Review'], ['Draft', 'Review'], 'Draft Review', ['Draft']), { subs: ['Draft', 'Draft the plan', 'Draft Review'], at: 2 })
  assert.deepEqual(unsplit(['Draft', 'Draft', 'Review'], ['Draft', 'Review'], 'Draft Review', ['Draft']), { subs: ['Draft', 'Draft Review'], at: 1 })
  assert.deepEqual(unsplit(['Draft', 'Review'], ['Draft', 'Review'], 'Draft Review', ['Removed since']), { subs: ['Draft Review'], at: 0 })
})

test('Undo takes out only the titles that still read as they were split', () => {
  assert.deepEqual(unsplit(['New', 'Draft the plan', 'Review', 'Book a room'], ['Draft', 'Review'], 'Draft Review').subs, ['New', 'Draft the plan', 'Draft Review', 'Book a room'])
  assert.deepEqual(unsplit(['Draft the plan'], ['Draft', 'Review'], 'Draft Review').subs, ['Draft the plan', 'Draft Review'])
  assert.deepEqual(unsplit([], ['Draft', 'Review'], 'Draft Review'), { subs: ['Draft Review'], at: 0 })
})
