import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authorOf, headerState, newestApplied, refusalText, savedText, saveStatus, versionKey, versionsFor } from './versionHistory.js'

const v = (n, over = {}) => ({ id: `ver_x_${n}`, document: 'deck-1', n, kind: 'deck', reason: 'saved', by: 'acct_1', run: null, restoredFrom: null, rev: n, applied: true, title: 'Deck', bytes: 10, at: `2026-12-17T0${n}:00:00.000Z`, ...over })

test('the history of one document is its own synced versions, newest first', () => {
  const records = [v(1), v(3), { ...v(2), document: 'deck-2' }, v(2), { id: 'bad', document: 'deck-1' }]
  assert.deepEqual(versionsFor(records, 'deck-1').map(x => x.n), [3, 2, 1])
  assert.deepEqual(versionsFor(undefined, 'deck-1'), [])
  assert.notEqual(versionKey('deck-1', v(1)), versionKey('deck-1', { ...v(1), at: '2026-12-17T09:00:00.000Z' }))
})

test('the newest applied version skips versions that were not applied', () => {
  const list = [v(3, { reason: 'conflict', applied: false }), v(2, { reason: 'agent' }), v(1)]
  assert.equal(newestApplied(list).n, 2)
  assert.equal(newestApplied([v(1, { reason: 'agent_not_applied', applied: false })]), null)
})

test('the header claims a saved version only when one exists, and says edited only after comparing content', () => {
  const slides = [{ id: 's1', layout: 'title', title: 'A', body: '', notes: '', source: '' }]
  assert.equal(headerState([], null, slides), null)
  assert.deepEqual(headerState([v(2), v(1)], null, slides), { n: 2, edited: null })
  assert.deepEqual(headerState([v(2), v(1)], { n: 1, content: slides }, slides), { n: 2, edited: null })
  const reordered = [{ source: '', notes: '', body: '', title: 'A', layout: 'title', id: 's1', chart: undefined }]
  assert.deepEqual(headerState([v(2)], { n: 2, content: reordered }, slides), { n: 2, edited: false })
  assert.deepEqual(headerState([v(2)], { n: 2, content: reordered }, [{ ...slides[0], title: 'B' }]), { n: 2, edited: true })
  assert.deepEqual(headerState([v(3, { reason: 'conflict', applied: false }), v(2)], { n: 2, content: slides }, slides), { n: 2, edited: false })
})

test('the author is Legan, the person or unknown', () => {
  assert.equal(authorOf(v(1, { by: 'legan' }), 'mv'), 'legan')
  assert.equal(authorOf(v(1), 'mv'), 'mv')
  assert.equal(authorOf(v(1, { by: null }), 'mv'), null)
})

test('a save answer and a refusal say what happened', () => {
  assert.equal(savedText({ status: 'saved', rev: 4, version: v(3) }, 'deck'), 'Saved version 3')
  assert.equal(savedText({ status: 'conflict', rev: 5, version: v(4, { reason: 'conflict' }) }, 'deck'), 'This deck changed while you saved. Your copy is kept as version 4, not applied.')
  assert.match(refusalText({ code: 'network' }, 'save'), /can’t be reached.*save again/)
  assert.equal(refusalText({ code: 'document_changed', message: 'x' }, 'restore'), 'The document changed just now. Try the restore again.')
  assert.equal(refusalText({ code: 'too_large', message: 'Too large.' }, 'save'), 'Too large.')
  assert.equal(refusalText(new TypeError(), 'save'), 'Could not save. Try again.')
})

test('a deck shows one save control: the saved version as text, or a Save version button once edited', () => {
  assert.deepEqual(saveStatus({ n: 3, edited: false }, false), { text: 'Version 3 saved' })
  assert.deepEqual(saveStatus({ n: 3, edited: true }, false), { save: true })
  assert.deepEqual(saveStatus(null, false), { save: true })
  assert.equal(saveStatus({ n: 3, edited: null }, false), null)
  assert.deepEqual(saveStatus({ n: 3, edited: false }, true), { text: 'Version 3 saved' })
  assert.deepEqual(saveStatus({ n: 3, edited: true }, true), { text: 'Edited since version 3' })
  assert.equal(saveStatus(null, true), null)
})

test('an autosave newest of all keeps Save version pressable, and the header names the newest chosen version', () => {
  const slides = [{ id: 's1', layout: 'title', title: 'A', body: '', notes: '', source: '' }]
  const typed = [{ ...slides[0], title: 'B' }]
  const list = [v(4, { kept: false }), v(3, { reason: 'agent', by: 'legan', kept: false }), v(2, { kept: true })]
  const header = headerState(list, { n: 4, content: slides }, typed)
  assert.deepEqual(header, { n: 3, edited: true, kept: false })
  assert.deepEqual(saveStatus(header, false), { save: true })
  assert.deepEqual(saveStatus(header, true), { text: 'Edited since version 3' })
  assert.deepEqual(headerState([v(5, { kept: false }), v(4, { reason: 'restore', restoredFrom: 2, kept: false })], null, slides), { n: 4, edited: true, kept: false })
})

test('an autosave with no chosen version before it still offers Save version and claims no number', () => {
  const slides = [{ id: 's1', layout: 'title', title: 'A', body: '', notes: '', source: '' }]
  const header = headerState([v(1, { kept: false })], { n: 1, content: slides }, slides)
  assert.deepEqual(header, { n: null, edited: false, kept: false })
  assert.deepEqual(saveStatus(header, false), { text: 'Saved', save: true })
  assert.equal(saveStatus(header, true), null)
})

test('a kept save, or one the server sent without kept, is chosen, so nothing differing reads as saved', () => {
  const slides = [{ id: 's1', layout: 'title', title: 'A', body: '', notes: '', source: '' }]
  assert.deepEqual(saveStatus(headerState([v(3, { kept: true }), v(2)], { n: 3, content: slides }, slides), false), { text: 'Version 3 saved' })
  assert.deepEqual(saveStatus(headerState([v(3), v(2)], { n: 3, content: slides }, slides), false), { text: 'Version 3 saved' })
})

test('an autosave that holds every edit can still be kept with Save version', () => {
  const slides = [{ id: 's1', layout: 'title', title: 'A', body: '', notes: '', source: '' }]
  const header = headerState([v(4, { reason: 'saved', kept: false }), v(3)], { n: 4, content: slides }, slides)
  assert.deepEqual(header, { n: 3, edited: false, kept: false })
  assert.deepEqual(saveStatus(header, false), { text: 'Saved', save: true })
  assert.deepEqual(saveStatus(header, true), { text: 'Edited since version 3' })
  assert.deepEqual(headerState([v(4, { reason: 'saved', kept: true })], { n: 4, content: slides }, slides), { n: 4, edited: false })
})
