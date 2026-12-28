import assert from 'node:assert/strict'
import { test } from 'node:test'
import { excerpt } from './excerpt.ts'

const letters = (text: string) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment)

test('the excerpt of a long text begins and ends with a whole character, and shows where the two texts differ', () => {
  for (const sign of ['👋', '👨‍👩‍👧', '🇻🇳', 'Ễ'.normalize('NFD')]) for (let shift = 0; shift < sign.length; shift++) {
    const before = `${'x'.repeat(shift)}${sign.repeat(100)}`
    const after = sign.repeat(100)
    const shown = excerpt(`${before}mine${after}`, `${before}theirs${after}`)
    const kept = /^“…(.*)…”$/.exec(shown)?.[1] ?? ''
    assert.ok(kept.includes('mine') && kept.length <= 140, `${kept.length}`)
    assert.ok(letters(kept).every(letter => letter === sign || 'mine'.includes(letter)), JSON.stringify(kept))
  }
})

test('one character without end is cut too, and never to half a sign', () => {
  const kept = /^“(.*)…”$/.exec(excerpt(Array(200).fill('👩').join('\u200D'), ''))?.[1] ?? ''
  assert.ok(kept.isWellFormed() && kept.length <= 140 && kept.length >= 139, `${kept.length}`)
})

test('a short text is shown whole, and a long one is cut between words where it can be', () => {
  assert.equal(excerpt('  Kế hoạch 👨‍👩‍👧  ', ''), '“Kế hoạch 👨‍👩‍👧”')
  assert.equal(excerpt('', 'x'), 'empty')
  assert.equal(excerpt('word '.repeat(60), ''), `“${'word '.repeat(28).trim()}…”`)
})
