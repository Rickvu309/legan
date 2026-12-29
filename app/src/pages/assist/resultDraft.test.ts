import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resultLine, builtSize, draftOf, draftSize, draftTitle, finishedSlides, plainLabel, slideTitles } from './resultDraft.ts'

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

test('says the points to check instead of their file, and never shows them as a draft', () => {
  assert.equal(plainLabel('Writing checks.json'), 'Writing the points to check')
  assert.equal(plainLabel('Wrote checks.json'), 'Wrote the points to check')
  assert.equal(plainLabel('Read inputs/checks.json'), 'Read checks.json')
  assert.equal(draftOf([step('w1', 'Writing checks.json', '{ "checks": [')], 'r1', null), null)
})

test('says the template details instead of their file', () => {
  assert.equal(plainLabel('Writing template.json'), 'Writing the template details')
  assert.equal(plainLabel('Wrote template.json'), 'Wrote the template details')
  assert.equal(plainLabel('Read inputs/template.json'), 'Read template.json')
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

test('a deck made with the slide tools is a draft from its first step, and asks again only when a step ends', () => {
  const tool = 'mcp__legan__airdesign_execute'
  const first = draftOf([step('s1', 'Worked on the slides', undefined, 'active', tool)], 'r1', null)
  assert.deepEqual(first, { run: 'r1', step: 'slides', kind: 'deck', text: '', steps: 0 })
  assert.equal(draftOf([step('s1', 'Worked on the slides', undefined, 'active', tool)], 'r1', first), first)
  assert.equal(draftOf([step('s1', 'Worked on the slides', undefined, 'done', tool), step('s2', 'Checked the slides', undefined, 'done', 'mcp__legan__airdesign_get_app_state'), step('s3', 'Read notes.md', undefined, 'done', 'Read')], 'r1', first)!.steps, 2)
  assert.equal(draftOf([step('s1', 'Worked on the slides', undefined, 'done', tool)], 'r2', first), null)
})

test('counts finished slides when the server says which are, and slides so far when it does not', () => {
  const slides = [{ ready: true }, { ready: true }, { ready: false }]
  assert.equal(builtSize({ slides }, false), '2 of 3 slides')
  assert.equal(finishedSlides(slides).length, 2)
  assert.equal(builtSize({ slides: [{}, {}] }, false), '2 slides so far')
  assert.equal(builtSize({ slides: [{}] }, false), '1 slide so far')
  assert.equal(builtSize({ slides: [{}, {}] }, true), '2 slides')
  assert.equal(finishedSlides([{}, {}]).length, 2)
  assert.equal(builtSize({ slides, waiting: true }, false), 'Waiting for a free place')
  assert.equal(builtSize(null, false), 'Planning the slides', 'before the first slide the card says what is going on')
  assert.equal(builtSize(null, true), null, 'a change to a deck that exists is not a new plan')
})

test('a saved result shares its turn with the result still to come', () => {
  const files = [{ path: 'report.md' }, { path: 'deck.json' }]
  const document = { kind: 'document' as const }, deck = { kind: 'deck' as const }
  for (const [saved, kind] of [[document, 'deck'], [deck, 'document']] as const) {
    assert.equal(resultLine([saved], files, true), 'Saving the ' + kind + '…')
    assert.equal(resultLine([saved], files, false), 'The ' + kind + ' wasn’t saved.')
  }
  assert.equal(resultLine([document, deck], files, false), '')
  assert.equal(resultLine([document], [files[0]!], true), '')
  assert.equal(resultLine([deck], [], true, true), '')
  assert.equal(resultLine([document], [files[0]!], true, true), 'Saving the deck…')
  assert.equal(resultLine([document], [], true), 'Saving another result…')
  assert.equal(resultLine([deck], [], false), 'Another result wasn’t saved.')
  assert.equal(resultLine([], files, true), 'Saving the result…')
  assert.equal(resultLine([], files, false), 'The result wasn’t saved as a document.')
})
