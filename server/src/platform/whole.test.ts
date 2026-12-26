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

const FAMILY = '👨‍👩‍👧‍👦'
const FLAG = '🇻🇳'
const letters = new Intl.Segmenter('und', { granularity: 'grapheme' })
const oldCut = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

function wholeCut(text: string, max: number): string {
  const { index, segment } = letters.segment(text).containing(max)!
  return (segment.length <= 100 && oldCut(text, index)) || oldCut(text, max)
}

test('a cut text keeps every sign whole, and as much as fits', () => {
  for (const sign of ['👋', FAMILY, '👍🏽', FLAG, '1️⃣', 'ế'.normalize('NFD'), 'क्षि', '각'.normalize('NFD'), '\r\n']) {
    const text = `ab${sign}cd`
    for (let max = 0; max <= text.length; max++) {
      const inside = max > 2 && max < 2 + sign.length
      assert.equal(cut(text, max), text.slice(0, inside ? 2 : max), `${JSON.stringify(sign)} at ${max}`)
    }
  }
  assert.equal(cut('Kế hoạch quý một'.normalize('NFD'), 4), 'Kế'.normalize('NFD'))
})

test('a text that is not empty never becomes empty, also when one sign without end fills it', () => {
  for (const sign of [`e${'\u0301'.repeat(10_000)}`, Array(5_000).fill('👩').join('\u200D')]) for (const before of ['', 'ab ']) for (const max of [2, 3, 40, 99, 100, 101, 1_100, 4_096]) {
    const kept = cut(before + sign, max)
    assert.ok(kept.length >= max - 1 && kept.length <= max && kept.isWellFormed() && (before + sign).startsWith(kept), `${kept.length} of ${max}`)
  }
  assert.equal(cut(FAMILY, 3), '👨\u200D')
  assert.equal(cut(`\ud83d${FAMILY}`, 3), '\ud83d👨'.slice(0, 3))
  assert.deepEqual([cut('ab', 0), cut('', 5), cut('ab', 1)], ['', '', 'a'])
})

test('with room for one unit before a sign of two, the one unit is kept, so that a caller that reads on from the length moves on', () => {
  assert.deepEqual([cut('👋', 1), cut('👋 and more', 1), cut('\ud83d', 1), cut('\ud83d', 9)], ['\ud83d', '\ud83d', '\ud83d', '\ud83d'])
})

test('a cut far into a long text falls where a look at the whole text puts it', () => {
  let seed = 576
  const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
  const parts = ['a', ' ', '\r', '\n', 'ế'.normalize('NFD'), '\u0301', '\u200D', '👩', '🏽', '\uFE0F', FAMILY, FLAG, '🇻', 'क', '्', 'ᄀ', 'ᅡ', 'ᆨ', '\u0600', '\ud83d', '\udc4b', '漢']
  for (let round = 0; round < 400; round++) {
    const few = Array.from({ length: 1 + next(4) }, () => parts[next(parts.length)]!)
    const text = Array.from({ length: 2_600 }, () => few[next(few.length)]!).join('').slice(0, 2_600)
    for (const max of [1_000 + next(20), 1_100 + next(1_400)]) {
      const kept = cut(text, max)
      assert.ok(kept === wholeCut(text, max), `${JSON.stringify(few)} at ${max}: ${kept.length}, not ${wholeCut(text, max).length}`)
      assert.ok(text.startsWith(kept) && kept.length > 0 && kept.length <= max)
    }
  }
  for (const text of ['  two spaces  ', 'line\n\n', 'Kế  \t']) for (let max = 0; max <= text.length + 1; max++) assert.equal(cut(text, max), text.slice(0, max))
  for (const before of ['', 'a', '🇻']) for (let max = 2_400; max < 2_410; max++) assert.equal(cut(`${before}${FLAG.repeat(1_000)}`, max), wholeCut(`${before}${FLAG.repeat(1_000)}`, max))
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
