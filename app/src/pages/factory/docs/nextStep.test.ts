import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blueprintStep, orderStep } from './nextStep.ts'

const order = (key: string, group: Parameters<typeof orderStep>[0][number]['group']) => ({ key, group })

test('a blueprint leads to the work order that matters, and says how many there are', () => {
  assert.deepEqual(orderStep([order('WO-3', 'Needs you'), order('WO-1', 'Delivered')]), { open: 'WO-3', words: '2 work orders, 1 needs you' })
  assert.deepEqual(orderStep([order('WO-2', 'Working')]), { open: 'WO-2', words: '1 work order, being built' })
  assert.deepEqual(orderStep([order('WO-4', 'Draft'), order('WO-5', 'Ready')]), { open: 'WO-4', words: '2 work orders' })
})

test('when every work order is over, the next step is a new one', () => {
  assert.deepEqual(orderStep([order('WO-1', 'Delivered'), order('WO-2', 'Delivered')]), { open: null, words: '2 work orders, all delivered' })
  assert.deepEqual(orderStep([]), { open: null, words: null })
})

test('a requirement leads to the blueprint that still needs approval, else the newest', () => {
  const spec = (key: string, state: 'draft' | 'approved' | 'edited', createdAt: string) => ({ key, title: `Plan ${key}`, state, createdAt })
  assert.equal(blueprintStep([]), null)
  assert.deepEqual(blueprintStep([spec('BP-7', 'draft', '2')]), { key: 'BP-7', words: 'Plan BP-7, not approved yet' })
  assert.deepEqual(blueprintStep([spec('BP-1', 'approved', '1'), spec('BP-2', 'draft', '2')]), { key: 'BP-2', words: '2 blueprints, 1 to approve' })
  assert.deepEqual(blueprintStep([spec('BP-1', 'approved', '1'), spec('BP-3', 'approved', '3')]), { key: 'BP-3', words: '2 blueprints, all approved' })
})
