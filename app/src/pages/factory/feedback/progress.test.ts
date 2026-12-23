import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { StageGroup } from '../kit/stages.ts'
import { chainOf, stepOf } from './progress.ts'

const requirement = { id: 'r', key: 'REQ-11' } as Requirement
const blueprint = (approved: boolean) => ({ id: 'b', key: 'BP-7', requirements: ['r'], approved: approved ? { revision: 1 } : null }) as Blueprint
const order = (key: string, stage: string, pinned = true) => ({ id: key, key, stage, pins: pinned ? { requirements: [{ id: 'r', revision: 1 }] } : null }) as unknown as WorkOrder
const groupOf = (one: WorkOrder) => one.stage as unknown as StageGroup

const step = (blueprints: Blueprint[], orders: WorkOrder[], source: Parameters<typeof chainOf>[0] = { requirements: ['r'] }) => {
  const found = stepOf(chainOf(source, { requirements: [requirement], blueprints, orders }), groupOf)
  return found.at === 'nothing' ? [found.at] : [found.at, found.record.key, found.words, ...('short' in found && found.short ? [found.short] : [])]
}

test('the step follows the requirement to its blueprint and its work orders', () => {
  assert.deepEqual(step([], [], {}), ['nothing'])
  assert.deepEqual(step([], []), ['requirement', 'REQ-11', 'Requirement written, no blueprint yet'])
  assert.deepEqual(step([blueprint(false)], []), ['blueprint', 'BP-7', 'The blueprint needs your approval'])
  assert.deepEqual(step([blueprint(true)], []), ['blueprint', 'BP-7', 'Blueprint approved, no work order yet'])
  assert.deepEqual(step([blueprint(true)], [order('WO-1', 'Draft')]), ['workOrder', 'WO-1', '1 work order, none started'])
})

test('of several work orders it points at the one that needs the person, and counts the rest', () => {
  assert.deepEqual(step([], [order('WO-1', 'Delivered'), order('WO-2', 'Working'), order('WO-3', 'Needs you'), order('WO-4', 'Canceled')]), ['workOrder', 'WO-3', '3 work orders, 1 needs you', '1 of 3 needs you'])
  assert.deepEqual(step([], [order('WO-1', 'Delivered'), order('WO-2', 'Draft')]), ['workOrder', 'WO-2', '2 work orders, 1 delivered', '1 of 2 delivered'])
  assert.deepEqual(step([], [order('WO-1', 'Delivered'), order('WO-2', 'Delivered')]), ['delivered', 'WO-1', '2 work orders, all delivered', 'All 2 delivered'])
  assert.deepEqual(step([], [order('WO-4', 'Canceled')]), ['requirement', 'REQ-11', 'Requirement written, no blueprint yet'])
})

test('a work order linked straight to the theme counts too, and one of another requirement doesn’t', () => {
  assert.deepEqual(step([], [order('WO-9', 'Ready', false)], { workOrders: ['WO-9'] }), ['workOrder', 'WO-9', '1 work order, none started'])
  assert.deepEqual(step([], [{ ...order('WO-8', 'Ready'), pins: { requirements: [{ id: 'x', revision: 1 }] } } as unknown as WorkOrder]), ['requirement', 'REQ-11', 'Requirement written, no blueprint yet'])
})
