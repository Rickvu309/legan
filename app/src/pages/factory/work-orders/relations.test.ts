import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canBeParent, canBlock, linkProblem } from './relations.ts'

const order = (id: string, extra: { parent?: string; blockedBy?: string[] } = {}) => ({ id, key: id.toUpperCase(), ...extra })

test('a work order can’t take itself or anything below it as parent', () => {
  const all = [order('a'), order('b', { parent: 'a' }), order('c', { parent: 'b' }), order('d')]
  assert.deepEqual(all.map(one => one.id).filter(canBeParent(all, 'a')), ['d'])
  assert.match(linkProblem(all, all[0]!, { parent: 'c' })!, /already sits under A/)
  assert.equal(linkProblem(all, all[3]!, { parent: 'c' }), null)
})

test('work orders can’t wait for each other through others', () => {
  const all = [order('a'), order('b', { blockedBy: ['a'] }), order('c', { blockedBy: ['b'] })]
  assert.deepEqual(all.map(one => one.id).filter(canBlock(all, 'a')), [])
  assert.match(linkProblem(all, all[0]!, { blockedBy: ['c'] })!, /both would wait forever/)
  assert.equal(linkProblem(all, all[2]!, { blockedBy: ['b', 'a'] }), null)
})

test('a loop that is already saved doesn’t hang the check', () => {
  const all = [order('a', { parent: 'b' }), order('b', { parent: 'a' }), order('c')]
  assert.equal(canBeParent(all, 'c')('a'), true)
})
