import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseStock, totalUnits } from '../src/stock.mjs'

const items = parseStock(readFileSync(new URL('../data/stock.csv', import.meta.url), 'utf8'))

test('reads every item with its quantity and threshold', () => {
  assert.equal(items.length, 4)
  assert.deepEqual(items[1], { name: 'Sữa đặc', quantity: 4, threshold: 6 })
})

test('adds up the units on the shelf', () => {
  assert.equal(totalUnits(items), 66)
})
