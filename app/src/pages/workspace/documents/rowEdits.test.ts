import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountStyle, movedRow, numberFrom, numberText, withoutRow, withRow, withRowAt } from './rowEdits.ts'

test('rows are changed, added, removed and moved without touching the others', () => {
  const rows = ['a', 'b', 'c']
  assert.deepEqual(withRow(rows, 1, 'B'), ['a', 'B', 'c'])
  assert.deepEqual(withRowAt(rows, 1, 'x'), ['a', 'x', 'b', 'c'])
  assert.deepEqual(withoutRow(rows, 0), ['b', 'c'])
  assert.deepEqual(movedRow(rows, 0, 2), ['b', 'c', 'a'])
  assert.deepEqual(movedRow(rows, 2, 1), ['a', 'c', 'b'])
  assert.deepEqual(rows, ['a', 'b', 'c'])
})

const VI = 'vi-VN'
const EN = 'en-US'

test('with both marks, the last one is the decimal mark', () => {
  for (const locale of [VI, EN]) {
    assert.equal(numberFrom('1.234,5', locale), 1234.5)
    assert.equal(numberFrom('1,234.5', locale), 1234.5)
    assert.equal(numberFrom('-1.234,5', locale), -1234.5)
  }
})

test('a mark that repeats is a thousands mark', () => {
  for (const locale of [VI, EN]) {
    assert.equal(numberFrom('1.234.567', locale), 1234567)
    assert.equal(numberFrom('1,234,567', locale), 1234567)
    assert.equal(numberFrom('1.23.4', locale), null)
  }
})

test('one mark before exactly three digits reads by the number locale', () => {
  assert.equal(numberFrom('1.234', VI), 1234)
  assert.equal(numberFrom('1,234', VI), 1.234)
  assert.equal(numberFrom('1.234', EN), 1.234)
  assert.equal(numberFrom('1,234', EN), 1234)
  assert.equal(numberFrom('1.234'), 1234)
})

test('one mark before other than three digits is the decimal mark', () => {
  for (const locale of [VI, EN]) {
    assert.equal(numberFrom('12,5', locale), 12.5)
    assert.equal(numberFrom('0,75', locale), 0.75)
    assert.equal(numberFrom('131.2', locale), 131.2)
    assert.equal(numberFrom('.5', locale), 0.5)
    assert.equal(numberFrom('12.', locale), 12)
  }
})

test('one mark is the decimal mark when the whole part cannot be a thousands group', () => {
  for (const locale of [VI, EN]) {
    assert.equal(numberFrom('0.123', locale), 0.123)
    assert.equal(numberFrom('0,123', locale), 0.123)
    assert.equal(numberFrom('-0.500', locale), -0.5)
    assert.equal(numberFrom('1234.567', locale), 1234.567)
    assert.equal(numberFrom('1234,567', locale), 1234.567)
    assert.equal(numberFrom('.5', locale), 0.5)
    assert.equal(numberFrom(',5', locale), 0.5)
  }
})

test('spaces and no-break spaces are thousands marks', () => {
  assert.equal(numberFrom('1 234,5', VI), 1234.5)
  assert.equal(numberFrom('1\u00a0234,5', VI), 1234.5)
  assert.equal(numberFrom('1\u202f234.5', EN), 1234.5)
})

test('anything that is not a number reads as nothing', () => {
  for (const text of ['', '-', 'abc', '1e400', '12a', '1,2,3.4.5']) assert.equal(numberFrom(text, VI), null, text)
})

test('a value is shown the way it reads back in its locale', () => {
  for (const locale of [VI, EN]) {
    for (const value of [1234.5, 1.234, 1234, -0.75, 1234567, 131.2, 0.123, 1234.567, -0.5]) assert.equal(numberFrom(numberText(value, locale), locale), value, `${value} in ${locale}`)
  }
})

test('a pasted minus sign is a minus', () => {
  assert.equal(numberFrom('−1,9', VI), -1.9)
})

test('a number field has room for its longest number, up to a bound', () => {
  assert.equal(amountStyle(['0', '-1284500000000000'])['--amount'], amountStyle(['-1284500000000000'])['--amount'])
  assert.match(amountStyle(['0', '-1284500000000000'])['--amount'], /17 \*/)
  assert.match(amountStyle(['9'.repeat(400)])['--amount'], /24 \*/)
  assert.match(amountStyle([])['--amount'], /0 \*/)
})
