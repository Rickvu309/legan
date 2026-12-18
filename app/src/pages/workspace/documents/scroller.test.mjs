import test from 'node:test'
import assert from 'node:assert/strict'
import { scrollerOf } from './scroller.js'

const chain = (...overflows) => {
  let parent = null
  const nodes = overflows.map(overflowY => (parent = { overflowY, parentElement: parent }))
  return { leaf: { parentElement: parent }, nodes }
}
const style = el => ({ overflowY: el.overflowY })

test('finds the nearest ancestor that scrolls, not only a panel body', () => {
  const { leaf, nodes } = chain('auto', 'visible', 'scroll', 'visible')
  assert.equal(scrollerOf(leaf, { style }), nodes[2])
})

test('skips ancestors that clip without scrolling', () => {
  const { leaf, nodes } = chain('auto', 'hidden', 'clip')
  assert.equal(scrollerOf(leaf, { style }), nodes[0])
})

test('falls back to the page when nothing scrolls', () => {
  const page = { page: true }
  const { leaf } = chain('visible', 'hidden')
  assert.equal(scrollerOf(leaf, { style, fallback: page }), page)
  assert.equal(scrollerOf(null, { style, fallback: page }), page)
})
