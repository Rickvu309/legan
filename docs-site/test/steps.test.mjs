import { test } from 'node:test'
import assert from 'node:assert/strict'
import { levelSteps } from '../src/mdx/remark-kit.mjs'

const step = attributes => ({ type: 'mdxJsxFlowElement', name: 'Step', attributes, children: [] })
const steps = (...children) => ({ type: 'mdxJsxFlowElement', name: 'Steps', attributes: [], children })
const level = node => node.attributes.find(attribute => attribute.name === 'level')?.value

test('a step heading sits one level under the heading above it', () => {
  const first = step([]), second = step([]), third = step([]), kept = step([{ type: 'mdxJsxAttribute', name: 'level', value: '2' }])
  const tree = { type: 'root', children: [steps(first), { type: 'heading', depth: 2, children: [] }, steps(second, kept), { type: 'heading', depth: 3, children: [] }, steps(third)] }
  levelSteps(tree)
  assert.deepEqual([level(first), level(second), level(kept), level(third)], ['2', '3', '2', '4'])
})
