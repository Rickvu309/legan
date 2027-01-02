import assert from 'node:assert/strict'
import { test } from 'node:test'
import { samePlace } from './samePlace.ts'

const wide = { height: 2950, marks: [155, 775, 1062, 1062, 1062, 1353, 1627] }
const phone = { height: 3961, marks: [155, 775, 1062, 1421, 1779, 2069, 2461] }

test('a heading at the top of the wide picture is at the top of the phone picture, and back', () => {
  for (const [i, y] of wide.marks.entries()) {
    if (i === 3 || i === 4) continue
    assert.equal(samePlace(y, wide, phone), phone.marks[i])
    assert.equal(samePlace(phone.marks[i]!, phone, wide), y)
  }
})

test('the start stays the start, the end stays the end, and places between headings keep their order', () => {
  assert.deepEqual([samePlace(0, wide, phone), samePlace(2950, wide, phone)], [0, 3961])
  const mapped = Array.from({ length: 60 }, (_, i) => samePlace(i * 50, wide, phone))
  assert.deepEqual(mapped, mapped.toSorted((a, b) => a - b))
})

test('pages whose headings can’t be matched fall back to the same share of the page', () => {
  assert.equal(samePlace(500, { height: 1000, marks: [200] }, { height: 2000, marks: [] }), 1000)
  assert.equal(samePlace(500, { height: 1000, marks: [null, 1200] }, { height: 2000, marks: [300, 400] }), 1000)
})
