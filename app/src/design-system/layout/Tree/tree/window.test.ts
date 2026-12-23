import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flattenTree, type TreeNode } from './model.ts'
import { partsOf } from './window.ts'

const items = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${from + i}`, label: `Row ${from + i}` }))
const nodes = flattenTree([{ id: 'one', label: 'One', items: items(0, 50) }, { id: 'two', label: 'Two', items: items(50, 50) }], new Set())
const drawn = (parts: ReturnType<typeof partsOf>) => parts.flatMap(({ node }) => node?.rowKey ?? [])
const count = (parts: ReturnType<typeof partsOf>) => parts.reduce((sum, { rows = 1 }) => sum + rows, 0)

test('without a window every row is drawn', () => {
  assert.equal(partsOf(nodes, null, new Set()).length, 102)
})

test('rows out of view leave their room, and section names and pinned rows are always drawn', () => {
  const parts = partsOf(nodes, { from: 20, to: 23 }, new Set(['r3', 'r80']))
  assert.deepEqual(drawn(parts), ['section:one', 'r3', 'r19', 'r20', 'r21', 'section:two', 'r80'])
  assert.deepEqual(parts.map(({ rows }) => rows ?? 0), [0, 3, 0, 15, 0, 0, 0, 28, 0, 30, 0, 19])
  assert.equal(count(parts), nodes.length)
})

test('a drawn row keeps its level, position and count, whatever else is drawn', () => {
  const all = new Map(nodes.map(node => [node.rowKey, node]))
  for (const { node } of partsOf(nodes, { from: 60, to: 70 }, new Set(['r99']))) if (node) assert.equal(node, all.get(node.rowKey) as TreeNode)
  const last = nodes.at(-1)!
  assert.deepEqual([last.level, last.position, last.size], [2, 50, 50])
})
