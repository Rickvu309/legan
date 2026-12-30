import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchPage, type Found } from './searchPage.ts'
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
