import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readUpdate, writeUpdate } from '../../lib/activity/index.ts'
import { getState, update as reset } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import * as activity from './activityDrafts.ts'

const blank = { lines: [''], links: [], by: null, author: null }
const links = [{ type: 'issue' as const, id: 'ENG-1' }, { type: 'doc' as const, id: 'd' }]
const suggestion = { lines: ['Suggested'], health: 'At risk', links, author: 'writer', by: 'legan' }
const mine = { ...blank, lines: ['First', '', 'Thứ hai'] }

test('only words or a link keep an update in drafts', () => {
  assert.equal(writeUpdate({ ...blank, health: 'At risk', lines: [' ', ''] }), '')
  for (const form of [mine, { ...blank, links }]) assert.deepEqual(readUpdate(writeUpdate(form)), form)
})

test('an untouched update shows the suggestion when it arrives', () => {
  const empty = activity.openUpdate('')
  const shown = activity.receiveUpdate(empty, suggestion)
  assert.equal(shown.form.by, 'legan')
  assert.equal(shown.form.author, 'writer')
  assert.deepEqual(shown.form.lines.map(line => line.text), suggestion.lines)
  assert.equal(activity.remainingDraft(shown, suggestion), undefined)
})

test('posting or discarding my update leaves a later suggestion ready to read', () => {
  const empty = activity.openUpdate('')
  const typed = { ...empty, touched: true, form: { ...empty.form, lines: mine.lines.map((text, i) => ({ id: String(i), text })) } }
  const saved = activity.savedUpdate(typed)
  for (const own of [activity.receiveUpdate(typed, suggestion), activity.openUpdate(saved, suggestion)]) {
    assert.deepEqual(own.form.lines.map(line => line.text), mine.lines)
    assert.equal(own.form.by, null)
    assert.equal(activity.updateDetails(own.form, 'On track', 'me').author, 'me')
    const next = activity.openUpdate('', activity.remainingDraft(own, suggestion))
    assert.equal(next.form.by, 'legan')
    assert.deepEqual(next.form.lines.map(line => line.text), suggestion.lines)
  }
})

test('edits to an update drafted by Legan keep its author when reopened', () => {
  const shown = activity.openUpdate('', suggestion)
  assert.equal(activity.savedUpdate(shown), '')
  const edited = { ...shown, form: { ...shown.form, lines: [{ id: 'l', text: 'Changed' }] } }
  const saved = activity.savedUpdate(edited)
  for (const current of [undefined, suggestion]) {
    const restored = activity.openUpdate(saved, current)
    assert.equal(restored.form.by, 'legan')
    assert.equal(restored.form.author, 'writer')
    assert.equal(restored.form.lines[0]?.text, 'Changed')
    assert.equal(activity.remainingDraft(restored, current), undefined)
  }
})

test('the update follows current project health unless I chose a health', () => {
  const shown = activity.openUpdate(writeUpdate(mine))
  assert.equal(activity.updateDetails(shown.form, 'On track', 'me').health, 'On track')
  const saved = activity.savedUpdate(shown)
  assert.equal(Object.hasOwn(JSON.parse(saved), 'health'), false)
  const restored = activity.openUpdate(saved)
  assert.equal(activity.updateDetails(restored.form, 'Off track', 'me').health, 'Off track')
  const chosen = activity.openUpdate(writeUpdate({ ...mine, health: 'On track' }))
  assert.equal(activity.updateDetails(chosen.form, 'Off track', 'me').health, 'On track')
})

test('a missing, old or damaged update leaves the original available', () => {
  for (const text of ['', '{', 'null', JSON.stringify({ ...mine, version: 1, health: 'At risk' })]) assert.equal(readUpdate(text), null)
  for (const invalid of [{ version: 3 }, { lines: [] }, { lines: [42] }, { health: 'unknown' }, { by: 1 }, { author: [] }, { links: [null] }, { links: [{ type: 'doc' }] }, { links: [{ type: 'other', id: 'd' }] }]) {
    assert.equal(readUpdate(JSON.stringify({ version: 2, ...mine, ...invalid })), null)
  }
})

test('Undo restores both activity drafts and keeps a newer update', () => {
  reset({ composerDrafts: {} })
  const comment = activity.commentKey('project', 'p')
  const update = activity.updateKey('project', 'p')
  const saved = writeUpdate(mine)
  saveDraft(comment, 'First')
  saveDraft(update, saved)
  const texts = () => [getState().composerDrafts[comment], getState().composerDrafts[update]]
  const undo = activity.removeActivityDrafts('project', 'p')
  assert.deepEqual(texts(), [undefined, undefined])
  undo()
  assert.deepEqual(texts(), ['First', saved])
  const again = activity.removeActivityDrafts('project', 'p')
  const newer = writeUpdate({ ...mine, links })
  saveDraft(update, newer)
  again()
  assert.deepEqual(texts(), ['First', newer])
  activity.removeActivityDrafts('project', 'p')
})

test('an update drafted by Legan keeps its suggested health through edits unless I choose another', () => {
  const shown = activity.openUpdate('', suggestion)
  assert.equal(activity.updateDetails(shown.form, 'On track', 'me').health, 'At risk')
  assert.equal(activity.savedUpdate(shown), '')
  const edited = { ...shown, form: { ...shown.form, lines: [{ id: 'l', text: 'Changed' }] } }
  const saved = activity.savedUpdate(edited)
  assert.equal(readUpdate(saved)?.health, 'At risk')
  assert.equal(activity.updateDetails(activity.openUpdate(saved).form, 'On track', 'me').health, 'At risk')
  const chosen = activity.savedUpdate({ ...edited, form: { ...edited.form, health: 'Off track' } })
  assert.equal(activity.updateDetails(activity.openUpdate(chosen, suggestion).form, 'On track', 'me').health, 'Off track')
  const own = activity.openUpdate(writeUpdate(mine), suggestion)
  assert.equal(activity.updateDetails(own.form, 'On track', 'me').health, 'On track')
})

test('discard asks only about words and links that will be removed', () => {
  const empty = { ...activity.openUpdate(''), touched: true }
  for (const draft of [{ ...suggestion, links: [] }, { ...suggestion, lines: [''] }]) {
    const later = activity.receiveUpdate(empty, draft)
    assert.equal(activity.confirmDiscard(later, draft), false)
    assert.equal(activity.remainingDraft(later, draft), draft)
    assert.equal(activity.confirmDiscard({ ...empty, source: draft }, draft), true)
    assert.equal(activity.confirmDiscard(activity.openUpdate(writeUpdate(mine)), draft), true)
    assert.equal(activity.confirmDiscard(activity.openUpdate(writeUpdate({ ...blank, links })), draft), true)
  }
})
