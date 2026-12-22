import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftOf, draftSize, draftTitle, plainLabel, slideTitles } from './resultDraft.ts'

const step = (id: string, label: string, body?: string, state: 'active' | 'done' = 'active', tool = 'Write') => ({ id, runId: 'r1', type: 'action' as const, ...(body !== undefined && { body }), action: { tool, label, state, detail: '' } })

test('keeps the document from its first words until the run is over', () => {
  const first = draftOf([step('w1', 'Writing report.md', '# Lease')], 'r1', null)
  assert.deepEqual(first, { run: 'r1', step: 'w1', kind: 'document', text: '# Lease' })
  assert.equal(draftOf([step('w1', 'Writing report.md', '# Lease')], 'r1', first), first)
  assert.equal(draftOf([step('w1', 'Writing report.md', '# Lease brief')], 'r1', first)!.text, '# Lease brief')
  assert.equal(draftOf([step('w1', 'Wrote report.md', undefined, 'done')], 'r1', first), first)
  assert.equal(draftOf([], 'r2', first), null)
})

test('a small edit after the whole text keeps the whole text, and a second full write replaces it', () => {
  const whole = draftOf([step('w1', 'Writing report.md', 'All of it')], 'r1', null)
  assert.equal(draftOf([step('e1', 'Editing report.md', 'of', 'active', 'Edit')], 'r1', whole), whole)
  assert.equal(draftOf([step('w2', 'Writing report.md', 'Again')], 'r1', whole)!.text, 'Again')
})

test('other files are not the result', () => {
  assert.equal(draftOf([step('w1', 'Writing notes.md', 'x')], 'r1', null), null)
  assert.equal(draftOf([step('w1', 'Writing old-report.md', 'x')], 'r1', null), null)
})

test('says the document or the deck instead of its file', () => {
  assert.equal(plainLabel('Writing report.md'), 'Writing the document')
  assert.equal(plainLabel('Wrote deck.json'), 'Wrote the deck')
  assert.equal(plainLabel('Read notes/report.md'), 'Read report.md')
})

test('names a file without its folders, and a tool as a step', () => {
  assert.equal(plainLabel('Read inputs/2026/lease.pdf'), 'Read lease.pdf')
  assert.equal(plainLabel('Used Bash'), 'Took a step')
  assert.equal(plainLabel('Read https://example.com/a/b.html'), 'Read https://example.com/a/b.html')
  assert.equal(plainLabel('Compared profit/loss by 24/12'), 'Compared profit/loss by 24/12')
})

test('names and sizes what is written so far, and reads slide titles from unfinished deck text', () => {
  const deck = '{ "slides": [ { "layout": "title", "title": "Office \\"A\\" review" }, { "title": "Costs" }, { "title": "Ri'
  assert.deepEqual(slideTitles(deck), ['Office "A" review', 'Costs'])
  assert.equal(draftTitle({ kind: 'deck', text: deck }), 'Office "A" review')
  assert.equal(draftSize({ kind: 'deck', text: deck }), '2 slides')
  assert.equal(draftSize({ kind: 'deck', text: '{ "sl' }), null)
  assert.equal(draftTitle({ kind: 'document', text: '# Office lease\n\nThree years.' }), 'Office lease')
  assert.equal(draftTitle({ kind: 'document', text: '# Offi' }), 'New document')
  assert.equal(draftSize({ kind: 'document', text: '# Lease\n\n- Three years' }), '3 words')
})
