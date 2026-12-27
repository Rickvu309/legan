import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cut, shortened, whole } from './index.ts'
import { nfc } from './whole.ts'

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

test('text is put in one form, with the first 30 marks on a letter kept', () => {
  const words = 'Đề nghị phê duyệt kế hoạch quý một 👩🏽‍💻 é ệ ọ̈'
  assert.equal(nfc(words.normalize('NFD')), words.normalize('NFC'))
  assert.equal(nfc(`a${'\u0323'.repeat(200)}b`), `ạ${'\u0323'.repeat(29)}b`)
  assert.equal(nfc(`x${'\u0301'.repeat(30)}y`), `x${'\u0301'.repeat(30)}y`)
})

test('a text is shortened between words to at most so many characters as JavaScript counts them, and a joined sign is kept whole or left out', () => {
  const family = '👨‍👩‍👧‍👦'
  for (const [text, max, shown] of [
    ['Sales plan for all teams', 24, 'Sales plan for all teams'],
    ['Sales plan for all teams', 23, 'Sales plan for all…'],
    ['Sales plan for all teams', 19, 'Sales plan for all…'],
    ['Sales plan, for all teams', 13, 'Sales plan…'],
    ['Nhớ mua thêm cà phê', 12, 'Nhớ mua…'],
    ['Nhớ mua thêm'.normalize('NFD'), 6, 'Nhớ…'.normalize('NFD')],
    [`Plan ${'x'.repeat(30)}`, 20, `Plan ${'x'.repeat(14)}…`],
    ['季度销售计划和团队安排', 6, '季度销售计…'],
    [`${'x'.repeat(10)}${family} plan`, 15, `${'x'.repeat(10)}…`],
    [`${'x'.repeat(10)}${family} plan`, 21, `${'x'.repeat(10)}…`],
    [`${'x'.repeat(10)}${family} plan`, 22, `${'x'.repeat(10)}${family}…`],
  ] as const) {
    assert.equal(shortened(text, max), shown)
    assert.ok(shortened(text, max).length <= max)
  }
})
