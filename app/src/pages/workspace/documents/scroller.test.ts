import test from 'node:test'
import assert from 'node:assert/strict'
import { scrollerOf } from './scroller.ts'

type Fake = { overflowY: string; parentElement: Fake | null }

const chain = (...overflows: string[]) => {
  let parent: Fake | null = null
  const nodes = overflows.map(overflowY => (parent = { overflowY, parentElement: parent }))
  return { leaf: { parentElement: parent } as unknown as Element, nodes }
}
const style = (el: Element) => ({ overflowY: (el as unknown as Fake).overflowY })

test('finds the nearest ancestor that scrolls, not only a panel body', () => {
  const { leaf, nodes } = chain('auto', 'visible', 'scroll', 'visible')
  assert.equal(scrollerOf(leaf, { style }), nodes[2])
})

test('skips ancestors that clip without scrolling', () => {
  const { leaf, nodes } = chain('auto', 'hidden', 'clip')
  assert.equal(scrollerOf(leaf, { style }), nodes[0])
})

test('falls back to the page when nothing scrolls', () => {
  const page = { page: true } as unknown as Element
  const { leaf } = chain('visible', 'hidden')
  assert.equal(scrollerOf(leaf, { style, fallback: page }), page)
  assert.equal(scrollerOf(null, { style, fallback: page }), page)
})
