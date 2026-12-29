import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewId, previewStatus, previewSteps } from './deckPreview.ts'

test('a follow-up waits for its own first slide step before asking for a preview', () => {
  const previous = { run: 'first', steps: 4 }
  assert.equal(previewSteps('first', previous), 4)
  assert.equal(previewSteps('next', previous), 0)
  assert.equal(previewSteps('next', { run: 'next', steps: 1 }), 1)
})

const progress = 'Legan is making this deck. 2 of 4 slides are ready.'

test('the slides beside a chat say when Legan needs an answer or the slides were not saved', () => {
  const unsaved = { line: progress, note: 'These slides weren’t saved. Check the chat.' }
  const late = { state: 'done', notKept: true } as const
  assert.deepEqual(previewStatus({ state: 'done' }, progress), unsaved)
  assert.deepEqual(previewStatus(late, progress), unsaved)
  assert.deepEqual(previewStatus({ state: 'waiting_input' }, progress), { line: progress, note: 'Legan needs your input in the chat.' })
  assert.deepEqual(previewStatus({ state: 'stopped' }, progress), { line: progress, note: 'You stopped this deck. These slides aren’t saved.' })
})

test('the working strip shows slide progress and then says the deck is being saved', () => {
  assert.deepEqual(previewStatus({ state: 'running' }, progress), { line: progress, note: undefined })
  assert.deepEqual(previewStatus({ state: 'done', saving: true }, progress), { line: 'Saving the deck…', note: undefined })
})

test('a deck deleted from an open chat stays out of the preview', () => {
  const deck = { id: 'deck-first' }
  const linked = [deck.id]
  assert.equal(previewId('first', [], []), deck.id)
  assert.equal(previewId('first', [deck], linked), null)
  assert.equal(previewId('first', [], linked), null)
  assert.equal(previewId('next', [], linked), 'deck-next')
})
