import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Block, Slide } from '../../../../shared/index.ts'
import { coverOf, editedFrom, explains, kindOf, outcomeOf, previewLines, resultLine, placeOf, textVersion } from './resultCard.ts'

const said = { changes: null, restorer: null }
const doc = { id: 'doc-a', title: 'Q1 review', kind: 'document' as const }
const block = (type: string, text: string, id = text): Block => ({ id, type, text } as Block)

test('names each outcome the run line shows', () => {
  assert.equal(outcomeOf({ ...doc, did: 'Linked' }), 'linked')
  assert.equal(outcomeOf({ ...doc, n: 1, created: true, applied: true }), 'created')
  assert.equal(outcomeOf({ ...doc, n: 2, created: false, applied: true }), 'updated')
  assert.equal(outcomeOf({ ...doc, n: 2, applied: false }), 'kept')
  assert.equal(outcomeOf({ ...doc, n: 2, applied: true, restored: { from: 1, by: null } }), 'restored')
  assert.equal(outcomeOf({ ...doc, n: 2, applied: false, used: { by: null } }), 'used')
})

test('words the line with the kind, the outcome and the version', () => {
  assert.deepEqual(resultLine({ ...doc, did: 'Linked' }, said), ['Document', 'Linked'])
  assert.deepEqual(resultLine({ ...doc, kind: 'deck', n: 1, created: true, applied: true }, said), ['Deck', 'Created', 'Version 1'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: true }, { ...said, changes: 2 }), ['Document', 'Updated', '2 changes', 'Version 2'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: true }, { ...said, changes: 1 }), ['Document', 'Updated', '1 change', 'Version 2'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: true }, { ...said, changes: 0 }), ['Document', 'Updated', 'Version 2'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false }, said), ['Document', 'Kept as version 2', 'Not applied'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false, why: 'Edited meanwhile.' }, said), ['Document', 'Kept as version 2'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: true, restored: { from: 1, by: 'p1' } }, { ...said, restorer: 'You' }), ['Document', 'Replaced', 'You restored version 1'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false, used: { by: 'p1' } }, { ...said, restorer: 'Ana' }), ['Document', 'Applied', 'Ana used version 2'])
})

test('a version put back by somebody the page doesn’t know names nobody', () => {
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: true, restored: { from: 1, by: null } }, said), ['Document', 'Replaced', 'Version 1 was restored'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false, used: { by: null } }, said), ['Document', 'Applied', 'Version 2 was used'])
})

test('says when the check of a report did not finish, whatever became of the version', () => {
  assert.deepEqual(resultLine({ ...doc, n: 1, created: true, unchecked: true }, said), ['Document', 'Created', 'Version 1', 'Check not finished'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false, why: 'Edited meanwhile.', unchecked: true }, said), ['Document', 'Kept as version 2', 'Check not finished'])
})

test('explains only a version that was kept and not applied', () => {
  assert.equal(explains({ ...doc, n: 2, applied: false, why: 'Edited meanwhile.' }), 'Edited meanwhile.')
  assert.equal(explains({ ...doc, n: 2, applied: false, why: 'Edited meanwhile.', used: { by: null } }), null)
  assert.equal(explains({ ...doc, n: 2, applied: false }), null)
})

test('previews the first lines and skips a heading that repeats the title', () => {
  const body = [block('h1', 'Q1 Review '), block('p', ''), block('p', 'Revenue rose  8%.'), block('h', 'Next steps'), block('li', 'Hire two analysts'), block('p', 'Fourth line')]
  assert.deepEqual(previewLines({ title: 'Q1 review', body }), [{ text: 'Revenue rose 8%.', as: 'text' }, { text: 'Next steps', as: 'heading' }, { text: 'Hire two analysts', as: 'item' }, { text: 'Fourth line', as: 'text' }])
  assert.equal(previewLines({ title: 'Q1 review', body }, 2).length, 2)
})

test('keeps a first heading that says something new, and skips tables and code', () => {
  const body = [block('h', 'Summary'), { id: 't', type: 'table', rows: [['a']] } as Block, block('code', 'x = 1'), block('p', 'One line.')]
  assert.deepEqual(previewLines({ title: 'Q1 review', body }), [{ text: 'Summary', as: 'heading' }, { text: 'One line.', as: 'text' }])
  assert.deepEqual(previewLines({ title: 'Q1 review' }), [])
})

test('covers a deck with its first slide and its slide count', () => {
  const slide = (title: string, body: string): Slide => ({ id: title, layout: 'title', title, body, notes: '', source: '' })
  assert.deepEqual(coverOf({ slides: [slide('Launch  review', '\nFor the board\nDecember'), slide('Two', '')] }), { slide: { layout: 'title', title: 'Launch review', body: 'For the board' }, count: 2 })
  assert.equal(coverOf({ slides: [] }), null)
  assert.equal(coverOf({}), null)
})

test('says which version today’s text is, whoever made it', () => {
  const v = (n: number, extra: object = {}) => ({ document: 'doc-a', n, applied: true, reason: 'agent', ...extra })
  assert.equal(textVersion([v(1), v(2)], 'doc-a'), 2)
  assert.equal(textVersion([v(1), v(2), v(3, { reason: 'saved' })], 'doc-a'), 3)
  assert.equal(textVersion([v(1), v(2), v(3, { reason: 'agent_not_applied', applied: false })], 'doc-a'), 2)
  assert.equal(textVersion([v(1), v(2), { ...v(9), document: 'other' }], 'doc-a'), 2)
  assert.equal(textVersion(undefined, 'doc-a'), null)
})

test('a restored version is the text it was restored from', () => {
  const v = (n: number, restoredFrom?: number) => ({ document: 'doc-a', n, applied: true, reason: restoredFrom ? 'restore' : 'agent', restoredFrom: restoredFrom ?? null })
  assert.equal(textVersion([v(1), v(2), v(3, 1)], 'doc-a'), 1)
  assert.equal(textVersion([v(1), v(2), v(3, 1), v(4, 3)], 'doc-a'), 1)
  assert.equal(textVersion([v(1), v(2), v(3, 1), v(4, 2)], 'doc-a'), 2)
})

test('a person’s own edits lead back to the version Legan made', () => {
  const v = (n: number, reason = 'agent', restoredFrom: number | null = null) => ({ document: 'deck-a', n, applied: true, reason, restoredFrom })
  assert.equal(editedFrom([v(1)], 'deck-a'), 1)
  assert.equal(editedFrom([v(1), v(2, 'saved'), v(3, 'saved')], 'deck-a'), 1)
  assert.equal(editedFrom([v(1), v(2, 'saved'), v(3)], 'deck-a'), 3)
  assert.equal(editedFrom([v(1), v(2, 'saved'), v(3), v(4, 'saved')], 'deck-a'), 3)
  assert.equal(editedFrom([v(1), v(2), v(3, 'restore', 1), v(4, 'saved')], 'deck-a'), 1)
  assert.equal(editedFrom([v(1), v(2, 'saved'), { ...v(3, 'agent_not_applied'), applied: false }], 'deck-a'), 1)
  assert.equal(editedFrom([v(1, 'saved')], 'deck-a'), null)
})

test('an edited result names the version it shows in place of the version Legan made', () => {
  const deck = { ...doc, kind: 'deck' as const, n: 1, created: true, applied: true }
  const updated = { ...doc, n: 11, applied: true }
  assert.deepEqual(resultLine(deck, { ...said, edited: 2 }), ['Deck', 'Edited to version 2'])
  assert.deepEqual(resultLine({ ...deck, unchecked: true }, { ...said, edited: 2 }), ['Deck', 'Edited to version 2', 'Check not finished'])
  assert.deepEqual(resultLine(updated, { ...said, edited: 12 }), ['Document', 'Edited to version 12'])
  assert.deepEqual(resultLine(updated, { ...said, changes: 2, edited: 12 }), ['Document', 'Edited to version 12'])
  assert.deepEqual(resultLine({ ...doc, n: 2, applied: false, used: { by: 'p1' } }, { ...said, restorer: 'Ana', edited: 4 }), ['Document', 'Edited to version 4'])
})

test('a point to check names its place in the file and its source, whichever are known', () => {
  assert.equal(placeOf({ says: 'x', where: 'Costs', source: 'Page 3', quote: '' }), 'Costs: Page 3')
  assert.equal(placeOf({ says: 'x', where: '', source: 'Page 3', quote: '' }), 'Page 3')
})

test('a saved document follows only a known chain of edits to the run', () => {
  const v = (n: number, reason = 'agent', applied = true, by = reason === 'saved' ? 'me' : 'legan') => ({ document: doc.id, n, reason, applied, by })
  const saved = v(3, 'saved')
  assert.equal(editedFrom([saved, v(1)], doc.id), null)
  assert.equal(editedFrom([saved, v(2, 'agent_not_applied', false), v(1)], doc.id), 1)
  assert.equal(editedFrom([saved, v(2), v(1)], doc.id), 2)
  assert.equal(editedFrom([v(4, 'saved'), v(2, 'agent_not_applied', false), v(1)], doc.id), null)
  assert.equal(editedFrom([v(4, 'saved'), v(3, 'conflict', false), v(1)], doc.id), null)
  assert.equal(editedFrom([v(4, 'saved'), { ...v(3, 'restore'), restoredFrom: 1 }, v(2), v(1)], doc.id), 1)
  assert.equal(editedFrom([v(6, 'saved'), v(5)], doc.id), 5)
  assert.equal(editedFrom([v(3, 'saved', true, 'another-person'), v(2, 'saved'), v(1)], doc.id), 1)
})

test('a result of a kind this page does not know reads as a document', () => {
  assert.deepEqual(kindOf('sheet'), { label: 'Document', icon: 'docRow' })
  assert.deepEqual(resultLine({ ...doc, kind: 'sheet' as never, n: 1, created: true, applied: true }, said), ['Document', 'Created', 'Version 1'])
})
