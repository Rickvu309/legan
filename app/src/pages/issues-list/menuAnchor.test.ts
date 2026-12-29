import test from 'node:test'
import assert from 'node:assert/strict'
import { menuAnchor } from './menuAnchor.ts'

const element = (title: unknown = null) => ({ querySelector: () => title }) as unknown as HTMLElement
const bar = element()

test('a menu opened from the keyboard sits at the title of the first issue it changes', () => {
  const title = element()
  assert.equal(menuAnchor({ one: element(title), two: element(element()) }, ['one', 'two'], bar), title)
})

test('a row without a title holds the menu itself', () => {
  const row = element()
  assert.equal(menuAnchor({ one: row }, ['one'], bar), row)
})

test('the menu opens at the selection bar when the first selected row is scrolled out of the list', () => {
  assert.equal(menuAnchor({ two: element() }, ['one', 'two'], bar), bar)
})

test('no menu opens without a row or a selection bar', () => {
  assert.equal(menuAnchor({}, ['one'], null), null)
})
