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

test('a deck whose computer lost contact goes on only while that computer is connected and nobody stopped it', () => {
  const note = (computers: { id: string; name: string; status: 'online' | 'offline' }[], stopRequested = false) =>
    previewStatus({ state: 'lost' }, progress, { machine: 'studio', stopRequested }, computers).note
  const studio = { id: 'studio', name: 'Máy của Ánh', status: 'offline' as const }
  const LOST = 'Legan lost contact with the computer making this deck.'
  assert.equal(note([studio]), `${LOST} It goes on when the computer is back.`)
  assert.equal(note([]), `${LOST} These slides aren’t saved.`)
  assert.equal(note([{ ...studio, id: 'studio-again' }]), `${LOST} These slides aren’t saved.`)
  assert.equal(note([studio], true), `${LOST} It stops when Máy của Ánh is back.`)
  assert.equal(note([{ ...studio, status: 'online' }], true), `${LOST} These slides aren’t saved.`)
  assert.equal(note([], true), `${LOST} These slides aren’t saved.`)
})

test('a deck deleted from an open chat stays out of the preview', () => {
  const deck = { id: 'deck-first' }
  const linked = [deck.id]
  assert.equal(previewId('first', [], []), deck.id)
  assert.equal(previewId('first', [deck], linked), null)
  assert.equal(previewId('first', [], linked), null)
  assert.equal(previewId('next', [], linked), 'deck-next')
})
