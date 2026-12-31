import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getState, update } from '../../lib/store.ts'
import { extrasKey, fromLegan, isFilled, keepExtras, putDraft, typeDraft } from './keptExtras.ts'

const PROMPT = 'Write a report from the files I attach. It is for '
const saved = (draft: Parameters<typeof extrasKey>[0]) => getState().composerDrafts[extrasKey(draft)]
const empty = () => update({ composerDrafts: {} })

test('words Legan put in the box carry a mark until the first edit', () => {
  empty()
  fromLegan(PROMPT)
  putDraft('work', PROMPT)
  assert.equal(isFilled('work'), true)
  typeDraft('work', PROMPT + 'the board')
  assert.deepEqual([isFilled('work'), saved('work')], [false, undefined])
})

test('a box that is emptied after a send keeps no mark', () => {
  empty()
  fromLegan(PROMPT)
  putDraft('work', PROMPT)
  typeDraft('work', '')
  assert.deepEqual(getState().composerDrafts, {})
})

test('the mark goes with the words when they move on, and words a person typed get none', () => {
  empty()
  fromLegan(PROMPT)
  putDraft('session:s', PROMPT)
  putDraft('work', getState().composerDrafts['session:s']!)
  assert.equal(isFilled('work'), true)
  putDraft('work', 'My own message')
  assert.deepEqual([isFilled('work'), saved('work')], [false, undefined])
  fromLegan('')
  putDraft('work', PROMPT)
  assert.equal(isFilled('work'), false)
})

test('Legan’s words joined to typed ones leave no mark, and joined to its own they keep it', () => {
  empty()
  typeDraft('bot', 'Half a sentence')
  fromLegan('Book the room')
  putDraft('bot', 'Half a sentence\nBook the room', 'Book the room')
  assert.equal(isFilled('bot'), false)
  putDraft('bot', '')
  putDraft('bot', 'Book the room', 'Book the room')
  fromLegan('Send the plan')
  putDraft('bot', 'Book the room\nSend the plan', 'Send the plan')
  assert.equal(isFilled('bot'), true)
})

test('a source or a quote beside Legan’s words stays when the person edits them', () => {
  empty()
  fromLegan(PROMPT)
  putDraft('work', PROMPT)
  keepExtras('work', { sources: ['doc-1'] })
  assert.equal(isFilled('work'), true)
  typeDraft('work', 'Mine')
  assert.deepEqual(JSON.parse(saved('work')!), { sources: ['doc-1'], quote: null })
})
