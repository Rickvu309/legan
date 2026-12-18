import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DECK_NARROW, pickView } from './documentView.js'

test('with nothing stored the surface draws its own default', () => {
  assert.equal(pickView({ kind: 'document', stored: undefined }), undefined)
  assert.equal(pickView({ kind: 'deck', stored: {} }), undefined)
})

test('the stored choice for the kind wins', () => {
  const stored = { document: 'layout', deck: 'reading' }
  assert.equal(pickView({ kind: 'document', stored }), 'layout')
  assert.equal(pickView({ kind: 'deck', stored }), 'reading')
  assert.equal(pickView({ kind: 'document', stored: { deck: 'reading' } }), undefined)
  assert.equal(pickView({ kind: 'document', stored: { document: 'poster' } }), undefined)
})

test('a shared link wins over the stored choice', () => {
  assert.equal(pickView({ kind: 'document', stored: { document: 'reading' }, linked: 'layout' }), 'layout')
  assert.equal(pickView({ kind: 'document', stored: { document: 'layout' }, linked: 'poster' }), 'layout')
})

test('a deck in a narrow pane draws Reading whatever is stored', () => {
  assert.equal(pickView({ kind: 'deck', stored: { deck: 'layout' }, width: DECK_NARROW - 1 }), 'reading')
  assert.equal(pickView({ kind: 'deck', stored: { deck: 'layout' }, linked: 'layout', width: 430 }), 'reading')
  assert.equal(pickView({ kind: 'deck', stored: { deck: 'layout' }, width: DECK_NARROW }), 'layout')
  assert.equal(pickView({ kind: 'document', stored: { document: 'layout' }, width: 300 }), 'layout')
})
