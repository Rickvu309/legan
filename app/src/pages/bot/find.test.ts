import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NONE, searchPage, whileSearching, type Found } from './searchPage.ts'
import { entry, NOW } from './testing/day.ts'

const booking = { ...entry({ at: NOW }), text: 'Booking' }
const first: Found = { words: 'Booking', status: 'ready', hits: [booking], before: 'next' }

test('Try again starts a new search at its first page with only its own messages', () => {
  const request = searchPage('Café', first)
  const retry = searchPage('Café', { ...request, status: 'failed', why: 'Offline' })
  assert.deepEqual(request, { words: 'Café', status: 'loading', before: null, hits: [] })
  assert.deepEqual(retry, request)
  assert.deepEqual(searchPage('Café', null), request)
})

test('Try again after Show more resumes from the same cursor and keeps earlier matches', () => {
  const request = searchPage('Booking', first)
  const retry = searchPage('Booking', { ...request, status: 'failed', why: 'Offline' })
  assert.deepEqual(request, { ...first, status: 'loading' })
  assert.deepEqual(retry, request)
})

test('earlier matches stay visible without Show more while new words load', () => {
  const request = searchPage('Café', null)
  const shown = whileSearching(request, first)
  assert.deepEqual(shown, { words: 'Café', status: 'loading', hits: [booking], before: null })
  assert.deepEqual(request.hits, [])
  assert.deepEqual(whileSearching(searchPage('Café menu', null), shown).hits, [booking])
  assert.deepEqual(whileSearching(searchPage('Booking', first), NONE).hits, [booking])
})

test('the first search and a search after clearing start with a spinner', () => {
  const request = searchPage('Booking', null)
  assert.deepEqual(whileSearching(request, NONE), { words: 'Booking', status: 'loading', before: null, hits: [] })
})
