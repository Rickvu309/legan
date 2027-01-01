import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../../shared/index.ts'
import { isEdited, orderOf, place, quoteOf } from './anchor.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const doc = (body: Block[], criteria: { id: string; text: string }[] = []) => ({ title: '', body, criteria })

test('a passage is found at its own place, also when the same words come earlier', () => {
  assert.deepEqual(place({ block: 'a', text: 'pay', start: 8 }, doc([p('a', 'pay and pay')])), [{ block: 'a', start: 8, end: 11 }])
})

test('typing before a passage moves it, and the nearest of two equal passages wins', () => {
  const quote = { block: 'a', text: 'pay', start: 8 }
  assert.deepEqual(place(quote, doc([p('a', 'pay, or do pay')])), [{ block: 'a', start: 11, end: 14 }])
})

test('a passage over several blocks gives one range in each', () => {
  const body = [p('a', 'One two'), p('b', 'three'), p('c', 'four five')]
  const spans = [{ block: 'a', start: 4, end: 7 }, { block: 'b', start: 0, end: 5 }, { block: 'c', start: 0, end: 4 }]
  assert.deepEqual(quoteOf(spans, doc(body)), { block: 'a', text: 'two\nthree\nfour', start: 4 })
  assert.deepEqual(place({ block: 'a', text: 'two\nthree\nfour', start: 4 }, doc(body)), spans)
})

test('a passage follows its words when its block is split, joined or moved', () => {
  const quote = { block: 'a', text: 'finance stops chasing', start: 10 }
  assert.deepEqual(place(quote, doc([p('a', 'Clients: '), p('n', 'so finance stops chasing')])), [{ block: 'n', start: 3, end: 24 }])
  assert.deepEqual(place(quote, doc([p('a', 'so finance '), p('n', 'stops chasing')])), [{ block: 'a', start: 3, end: 11 }, { block: 'n', start: 0, end: 13 }])
  assert.deepEqual(place({ ...quote, text: 'finance \nstops chasing' }, doc([p('z', 'finance stops chasing')])), [{ block: 'z', start: 0, end: 21 }])
})

test('words that are gone, short, or found twice without their block point at older text', () => {
  assert.equal(place({ block: 'a', text: 'finance stops chasing', start: 0 }, doc([p('a', 'finance stopped')])), null)
  assert.equal(place({ block: 'a', text: 'pay', start: 0 }, doc([p('b', 'pay')])), null)
  assert.equal(place({ block: 'a', text: 'finance stops chasing', start: 0 }, doc([p('b', 'finance stops chasing'), p('c', 'finance stops chasing')])), null)
})

test('a comment stays on its passage when a few letters in it change', () => {
  const quote = { block: 'a', text: 'finance stops chasing by hand', start: 3 }
  const fixed = doc([p('a', 'So finance stops chasing people by hand.')])
  assert.deepEqual([place(quote, fixed), isEdited(quote, fixed)], [[{ block: 'a', start: 3, end: 39 }], true])
  assert.equal(place(quote, doc([p('a', 'So finance writes one email a week by hand.')])), null)
  assert.equal(place({ block: 'a', text: 'one text message before an invoice', start: 0 }, doc([p('a', 'one email before an invoice')])), null)
})

test('a criterion keeps its thread when its words change, and loses it when it is removed', () => {
  const quote = { block: 'c1', text: 'One email', start: 0 }
  const changed = doc([p('a', 'x')], [{ id: 'c1', text: 'One short email' }])
  assert.deepEqual(place(quote, changed), [{ block: 'c1', start: 0, end: 15 }])
  assert.equal(isEdited(quote, changed), true)
  assert.equal(isEdited(quote, doc([], [{ id: 'c1', text: 'One email' }])), false)
  assert.equal(place(quote, doc([p('a', 'x')])), null)
})

test('a table, a code block and a link are one place each', () => {
  const table: Block = { id: 't', type: 'table', rows: [['Plan', 'Price'], ['Pro', '10']] }
  assert.deepEqual(place({ block: 't', text: 'Price', start: 5 }, doc([table])), [{ block: 't', start: 0, end: 17 }])
  const quote = { block: 'k', text: 'run()', start: 0 }
  assert.deepEqual(place(quote, doc([{ id: 'k', type: 'code', text: 'stop()' }])), [{ block: 'k', start: 0, end: 6 }])
  assert.equal(isEdited(quote, doc([{ id: 'k', type: 'code', text: 'stop()' }])), true)
  assert.deepEqual(place({ block: 'l', text: 'LEG-1 Title', start: 0 }, doc([{ id: 'l', type: 'issue', ref: 'LEG-1' }])), [{ block: 'l', start: 0, end: 0 }])
})

test('a zero width space in the text does not count', () => {
  assert.deepEqual(place({ block: 'a', text: 'two', start: 4 }, doc([p('a', 'one \u200btwo')])), [{ block: 'a', start: 4, end: 7 }])
})

test('places sort by block, then by offset, then the criteria', () => {
  const content = doc([p('a', 'one two three'), p('b', 'x')], [{ id: 'c1', text: 'y' }])
  const at = [[{ block: 'c1', start: 0, end: 1 }], [{ block: 'b', start: 0, end: 1 }], [{ block: 'a', start: 4, end: 7 }], [], [{ block: 'a', start: 0, end: 3 }]]
  assert.deepEqual(at.toSorted((a, b) => orderOf(a, content) - orderOf(b, content)).map(spans => spans[0]?.block ?? null), [null, 'a', 'a', 'b', 'c1'])
})

test('a comment on a picture stays on it when its words are written, changed or missing', () => {
  const picture = (alt: string): Block => ({ id: 'pic', type: 'picture', file: 'file_1', alt, width: 4, height: 3 })
  const quote = quoteOf([{ block: 'pic', start: 0, end: 7 }], doc([picture('')]))
  assert.deepEqual(quote, { block: 'pic', text: 'Picture', start: 0 })
  assert.deepEqual(place(quote!, doc([p('a', 'Above'), picture('The hall')])), [{ block: 'pic', start: 0, end: 8 }])
  assert.equal(place(quote!, doc([p('a', 'Above')])), null)
})
