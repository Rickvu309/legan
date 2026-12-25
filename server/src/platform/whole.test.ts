import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cut, whole } from './index.ts'

test('half a character becomes the replacement mark and a NUL is left out, in values and in field names', () => {
  assert.deepEqual(whole({ 'a\ud83d': ['Xin\0 chào \ud83d', { '\0b': '\udc4b!' }] }), { 'a\ufffd': ['Xin chào \ufffd', { b: '\ufffd!' }] })
  assert.equal(whole('\0\0'), '')
})

test('whole text and everything that is not text stay as they are', () => {
  const at = new Date(0)
  const kept = { text: '👨‍👩‍👧 Đà Nẵng \u202eabc\u202c', nfd: 'Đà Nẵng'.normalize('NFD'), n: 1, yes: true, none: null, missing: undefined, at }
  assert.deepEqual(whole(kept), kept)
  assert.equal(whole(kept).at, at)
})

test('a cut text ends with a whole character', () => {
  for (const [text, max, left] of [['Xin 👋', 6, 'Xin 👋'], ['Xin 👋', 5, 'Xin '], ['Xin', 9, 'Xin'], ['', 3, '']] as const) assert.equal(cut(text, max), left)
})
