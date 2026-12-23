import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stacked } from './stack.ts'

const card = (id: string, top: number, height = 100) => ({ id, top, height })
const tops = (...args: Parameters<typeof stacked>) => Object.fromEntries(stacked(...args))

test('cards with room stand at their passage', () => {
  assert.deepEqual(tops([card('a', 0), card('b', 300)], null, 8), { a: 0, b: 300 })
})

test('cards that would overlap push the ones below down', () => {
  assert.deepEqual(tops([card('a', 0), card('b', 20), card('c', 30)], null, 8), { a: 0, b: 108, c: 216 })
})

test('the active card stands at its passage and the ones above move up', () => {
  assert.deepEqual(tops([card('a', 200), card('b', 220), card('c', 230)], 'b', 8), { a: 112, b: 220, c: 328 })
})

test('no card goes above the document', () => {
  assert.deepEqual(tops([card('a', 10), card('b', 20), card('c', 400)], 'b', 8), { a: 0, b: 108, c: 400 })
})
