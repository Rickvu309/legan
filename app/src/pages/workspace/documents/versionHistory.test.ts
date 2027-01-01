import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, DocRevision, DocumentVersion } from '../../../../../shared/index.ts'
import { authorName } from './historyRows.ts'
import { adoptKept, authorOf, headerState, localDocumentHeader, newestApplied, refusalText, savedText, saveStatus, versionKey, versionsFor } from './versionHistory.ts'

const v = (n: number, over: Partial<DocumentVersion> = {}) => ({ id: `ver_x_${n}`, document: 'deck-1', n, kind: 'deck', reason: 'saved', by: 'acct_1', run: null, restoredFrom: null, rev: n, applied: true, title: 'Deck', bytes: 10, at: `2026-12-17T0${n}:00:00.000Z`, ...over }) as DocumentVersion

test('the history of one document is its own synced versions, newest first', () => {
  const records = [v(1), v(3), { ...v(2), document: 'deck-2' }, v(2), { id: 'bad', document: 'deck-1' } as DocumentVersion]
  assert.deepEqual(versionsFor(records, 'deck-1').map(x => x.n), [3, 2, 1])
  assert.deepEqual(versionsFor(undefined, 'deck-1'), [])
  assert.notEqual(versionKey('deck-1', v(1)), versionKey('deck-1', v(1, { rev: 2 })))
  assert.notEqual(versionKey('deck-1', v(1)), versionKey('deck-1', { ...v(1), at: '2026-12-17T09:00:00.000Z' }))
})

test('the newest applied version skips versions that were not applied', () => {
  const list = [v(3, { reason: 'conflict', applied: false }), v(2, { reason: 'agent' }), v(1)]
  assert.equal(newestApplied(list)!.n, 2)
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

test('alone the author is Legan, the reader or unknown', () => {
  assert.equal(authorOf(v(1, { by: 'legan' }), 'mv', false), 'legan')
  assert.equal(authorOf(v(1), 'mv', false), 'mv')
  assert.equal(authorOf(v(1, { by: null }), 'mv', false), null)
})

test('beside others a version keeps the person who made it, so a colleague’s is not shown as one’s own', () => {
  const nameOf = (id: string) => (id === 'acct_2' ? 'Hana Pham' : undefined)
  const shown = (by: string | null) => authorName(authorOf(v(1, { by }), 'acct_1', true), 'acct_1', nameOf)
  assert.deepEqual(['acct_1', 'acct_2', 'legan', null].map(shown), ['You', 'Hana Pham', 'Legan', ''])
  assert.equal(authorOf(v(1, { by: 'acct_3' }), 'acct_1', true), 'acct_3')
})

test('a save answer and a refusal say what happened', () => {
  assert.equal(savedText({ status: 'saved', rev: 4, version: v(3) }, 'deck'), 'Saved version 3')
  assert.equal(savedText({ status: 'conflict', rev: 5, version: v(4, { reason: 'conflict' }) }, 'deck'), 'This deck changed while you saved. Your copy is kept as version 4, not applied.')
  assert.match(refusalText({ code: 'network' }, 'save'), /can’t be reached.*save again/)
  assert.equal(refusalText({ code: 'document_changed', message: 'x' }, 'restore'), 'The document changed just now. Review the version before restoring again.')
  assert.equal(refusalText({ code: 'document_changed', message: 'x' }, 'use Legan’s version'), 'The document changed just now. Try to use Legan’s version again.')
  assert.equal(refusalText({ code: 'not_found', message: 'Nothing is here.' }, 'save'), 'Legan couldn’t find this. It may be deleted. Copy your text before you leave this page.')
  assert.equal(refusalText({ code: 'not_found', message: 'Nothing is here.' }, 'restore'), 'Legan couldn’t find this. It may be deleted. Reload the page to see what is there now.')
  assert.equal(refusalText({ code: 'invalid_content', message: 'block 3: text is too long: at most 20,000 characters; block 4: it needs an id' }, 'save'), 'Part of this can’t be saved. Block 3: text is too long: at most 20,000 characters. Change it, then try again.')
  assert.equal(refusalText({ code: 'too_large', message: 'Too large.' }, 'save'), 'Too large.')
  assert.equal(refusalText({ code: 'unavailable', message: 'That didn’t work.', wordless: true }, 'save'), 'Could not save. Try again.')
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

const para = (text: string): Block => ({ id: 'b1', type: 'p', text })

test('the local header skips a revision Legan kept without applying it', () => {
  const doc = { body: [para('200 recipients')], revisions: [{ n: 2, who: 'legan', applied: false, body: [para('248 recipients')] }, { n: 1, who: 'legan', body: [para('200 recipients')] }] as DocRevision[] }
  assert.deepEqual(localDocumentHeader(doc), { n: 1, edited: false })
  assert.deepEqual(saveStatus(localDocumentHeader(doc), false), { text: 'Version 1 saved' })
  assert.deepEqual(localDocumentHeader({ ...doc, body: [para('230 recipients')] }), { n: 1, edited: true })
  assert.deepEqual(localDocumentHeader({ ...doc, revisions: [{ ...doc.revisions[0]!, applied: true }, doc.revisions[1]!] }), { n: 2, edited: true })
})

type Step = { save: () => { status: string; version?: { n: number } } | null; restore?: () => unknown }

const steps = ({ save, restore }: Step) => {
  const done: string[] = []
  return {
    done,
    save: async () => { done.push('save'); return save() },
    restore: async () => { done.push('restore'); return restore?.() },
  }
}

test('using a kept version saves unsaved edits first, then restores it', async () => {
  const run = steps({ save: () => ({ status: 'saved', version: { n: 3 } }) })
  await adoptKept({ edited: true, save: run.save, restore: run.restore })
  assert.deepEqual(run.done, ['save', 'restore'])
  const clean = steps({ save: () => ({ status: 'saved', version: { n: 3 } }) })
  await adoptKept({ edited: false, save: clean.save, restore: clean.restore })
  assert.deepEqual(clean.done, ['restore'])
})

test('unsaved edits must get a version number before a kept version is restored', async () => {
  const run = steps({ save: () => ({ status: 'saved' }) })
  await assert.rejects(adoptKept({ edited: true, save: run.save, restore: run.restore }),
    { message: 'The current text couldn’t be saved, so nothing was replaced. Try again.' })
  assert.deepEqual(run.done, ['save'])
})

test('using a kept version changes nothing when the save fails or conflicts', async () => {
  const failed = steps({ save: () => { throw Object.assign(new Error(''), { code: 'network' }) } })
  await assert.rejects(adoptKept({ edited: true, save: failed.save, restore: failed.restore }),
    { message: 'The current text couldn’t be saved, so nothing was replaced. Legan can’t be reached right now. Check your connection, then try to save again.' })
  assert.deepEqual(failed.done, ['save'])
  const conflict = steps({ save: () => ({ status: 'conflict', version: { n: 3 } }) })
  await assert.rejects(adoptKept({ edited: true, save: conflict.save, restore: conflict.restore }),
    { message: 'The document changed while the current text was being saved, so nothing was replaced. Your text is kept as version 3.' })
  assert.deepEqual(conflict.done, ['save'])
  const none = steps({ save: () => null })
  await assert.rejects(adoptKept({ edited: true, save: none.save, restore: none.restore }), { message: 'The current text couldn’t be saved, so nothing was replaced. Try again.' })
  assert.deepEqual(none.done, ['save'])
})

test('a restore that fails after the save says where the current text went', async () => {
  const run = steps({ save: () => ({ status: 'saved', version: { n: 3 } }), restore: () => { throw new Error('') } })
  await assert.rejects(adoptKept({ edited: true, save: run.save, restore: run.restore }),
    { message: 'The current text is saved as version 3. Could not use Legan’s version. Try again.' })
})
