import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block, Criterion } from '../../../../../shared/index.ts'
import { listNumbers } from './documentBlocks.ts'
import { documentContent } from './documentPages.ts'
import { compareRevisions, comparedWith, comparisonSentence, numbersOf } from './revisionCompare.ts'

const ol = (id: string, text: string): Block => ({ id, type: 'ol', text })
const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const content = (criteria: Criterion[], title = 'Alert email', body: Block[] = [p('p-1', 'Send the email.')]) => ({ title, body, criteria })
const a = { id: 'a', text: 'Arrives in one minute' }, b = { id: 'b', text: 'Names the kiosk' }, c = { id: 'c', text: 'Opens on a phone' }
const rows = [4, 3, 2, 1].map(n => ({ n, at: '2026-12-20T10:00:00Z', note: 'Approved by you' }))
const seen = (list: ReturnType<typeof compareRevisions>['criteria']) => list.map(e => [e.kind, e.block.id])

test('now compares with the approved revision even when a newer one exists', () => {
  assert.equal(comparedWith('now', rows, 2), 2)
  assert.equal(comparedWith('now', rows, null), 4)
  assert.equal(comparedWith('now', [], null), null)
})

test('a revision compares with the one before it, and the first with nothing', () => {
  assert.equal(comparedWith(4, rows, 2), 3)
  assert.equal(comparedWith(1, rows, 2), null)
})

test('a reworded criterion is a word change, even when nothing in it stayed', () => {
  const { criteria, total } = compareRevisions(content([a, b]), content([a, { id: 'b', text: 'Shows a map' }]))
  assert.deepEqual(criteria[1], { kind: 'changed', block: ol('b', 'Shows a map'), parts: [{ kind: 'del', text: 'Names the kiosk' }, { kind: 'ins', text: 'Shows a map' }] })
  assert.equal(total, 1)
})

test('a moved criterion is not removed and added, and the new order is reported', () => {
  const { criteria, total, moved } = compareRevisions(content([a, b, c]), content([c, a, b]))
  assert.deepEqual(seen(criteria), [['same', 'c'], ['same', 'a'], ['same', 'b']])
  assert.equal(total, 0)
  assert.equal(moved, true)
})

test('removed criteria stay where they were, with no number, and adding or removing is not a new order', () => {
  const { criteria, moved } = compareRevisions(content([a, b, c]), content([b, { id: 'd', text: 'New' }]))
  assert.deepEqual(seen(criteria), [['removed', 'a'], ['same', 'b'], ['removed', 'c'], ['added', 'd']])
  assert.deepEqual(numbersOf(criteria), [undefined, 1, undefined, 2])
  assert.equal(moved, false)
})

test('the title, the body and the criteria all count as changes', () => {
  const { title, total } = compareRevisions(content([a]), content([a, b], 'Alert message', [p('p-9', 'Send the short email.')]))
  assert.equal(title.kind, 'changed')
  assert.equal(total, 3)
})

test('with nothing to compare, everything reads as unchanged', () => {
  const { title, body, criteria, total } = compareRevisions(null, content([a, b]))
  assert.deepEqual([title, ...body, ...criteria].map(e => e.kind), ['same', 'same', 'same', 'same'])
  assert.equal(total, 0)
})

test('numbered lines restart after other text', () => {
  const { body } = compareRevisions(null, content([], 'Steps', [ol('1', 'One'), ol('2', 'Two'), p('3', 'Then'), ol('4', 'Again')]))
  assert.deepEqual(numbersOf(body), [1, 2, undefined, 1])
})

test('the sentence names what is compared', () => {
  const now = { pick: 'now', base: 2, approved: 2, highlight: true, total: 3, moved: false } as const
  assert.equal(comparisonSentence(now), 'What changed since revision 2, the approved one.')
  assert.equal(comparisonSentence({ ...now, approved: null }), 'What changed since revision 2.')
  assert.equal(comparisonSentence({ ...now, total: 0, moved: true }), 'Same words as revision 2, the approved one. The criteria are in a new order.')
  assert.equal(comparisonSentence({ ...now, pick: 3 }), 'What revision 3 changed from revision 2.')
  assert.equal(comparisonSentence({ ...now, pick: 1, base: null, total: 0 }), 'Revision 1 is the first one.')
  assert.equal(comparisonSentence({ ...now, highlight: false }), 'The text as it is now.')
})

test('numbered lines count on from the number their list starts with', () => {
  const steps: Block[] = [ol('1', 'One'), p('2', 'Between'), { id: '3', type: 'ol', start: 2, text: 'Two' }, ol('4', 'Three')]
  const { body } = compareRevisions(null, content([], 'Steps', steps))
  assert.deepEqual(numbersOf(body), [1, undefined, 2, 3])
  assert.deepEqual(listNumbers(steps), [1, 0, 2, 3])
  const { blocks } = documentContent({ title: 'Steps', body: steps }, { workspace: { name: 'Legan' }, issues: [], documents: [] })
  assert.deepEqual(blocks.flatMap(b => ('mark' in b ? [b.mark] : [])), ['1.', '2.', '3.'])
})

test('a numbered line taken out of the text leaves the numbers of the others as they are', () => {
  assert.deepEqual(numbersOf([{ kind: 'same', block: ol('1', 'One') }, { kind: 'removed', block: ol('2', 'Gone') }, { kind: 'same', block: ol('3', 'Two') }]), [1, undefined, 2])
})

test('titles and criteria count canonically equivalent letters as unchanged', () => {
  const version = (text: string) => content([{ id: 'a', text }], text)
  assert.equal(compareRevisions(version('Ghế'.normalize('NFD')), version('Ghế')).total, 0)
})
