import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moduleOrder } from './moduleOrder.ts'

const modules = [
  { id: 'home', group: 'top' },
  { id: 'agents', group: 'top' },
  { id: 'documents', group: 'start' },
  { id: 'requirements', group: 'work' },
  { id: 'blueprints', group: 'work' },
  { id: 'work-orders', group: 'work' },
  { id: 'tests', group: 'work' },
  { id: 'feedback', group: 'work' },
  { id: 'settings', group: 'setup' },
] as const

const ids = (rows: readonly { id: string }[]) => rows.map(row => row.id)

test('an untouched project keeps every module in its original group', () => {
  const { visible, movable } = moduleOrder(modules, undefined)
  assert.deepEqual(visible, modules)
  assert.deepEqual(movable, modules.slice(1, -1))
})

test('modules can move across groups while Home and Settings stay in place', () => {
  const order = ['settings', 'tests', 'tests', 'agents', 'home', 'documents', 'unknown']
  const { visible, movable } = moduleOrder(modules, { order, hidden: ['home', 'documents', 'settings'] })
  assert.deepEqual(ids(movable), ['tests', 'agents', 'documents', 'requirements', 'blueprints', 'work-orders', 'feedback'])
  assert.deepEqual(ids(visible), ['home', 'tests', 'agents', 'requirements', 'blueprints', 'work-orders', 'feedback', 'settings'])
  assert.equal(visible[1]!.group, 'top')
  assert.equal(visible[2]!.group, 'start')
})

test('new modules appear before Settings in registry order', () => {
  const order = ['work-orders', 'requirements', 'agents', 'blueprints', 'documents']
  const { visible } = moduleOrder(modules, { order, hidden: order })
  assert.deepEqual(ids(visible), ['home', 'tests', 'feedback', 'settings'])
})

test('editing known modules preserves the position and visibility of newer modules', () => {
  const order = ['agents', 'reports', 'documents', 'requirements', 'blueprints', 'work-orders', 'tests', 'feedback', 'plans']
  const { movable, save } = moduleOrder(modules, { order, hidden: ['reports', 'tests'] })
  assert.deepEqual(movable, modules.slice(1, -1))
  const saved = save(['documents', 'agents', 'requirements', 'blueprints', 'work-orders', 'tests', 'feedback'], ['feedback'])
  assert.deepEqual(saved.order, ['documents', 'reports', 'agents', 'requirements', 'blueprints', 'work-orders', 'tests', 'feedback', 'plans'])
  assert.deepEqual(saved.hidden.toSorted(), ['feedback', 'reports'])
})

test('hiding the first two movable modules leaves every other module in its group', () => {
  const order = ['tests', 'feedback', 'agents', 'documents', 'requirements', 'blueprints', 'work-orders']
  const hidden = ['tests', 'feedback']
  const before = moduleOrder(modules, { order, hidden: [] })
  const after = moduleOrder(modules, { order, hidden })
  assert.deepEqual(after.visible, before.visible.filter(one => !hidden.includes(one.id)))
})

test('a malformed list or a hidden module missing from the order leaves new modules visible', () => {
  assert.deepEqual(moduleOrder(modules, JSON.parse('{"order":"tests","hidden":["tests"]}')).visible, modules)
  assert.deepEqual(moduleOrder(modules, JSON.parse('{"order":["agents"],"hidden":"agents"}')).visible, modules)
  assert.deepEqual(moduleOrder(modules, { order: ['agents'], hidden: ['tests'] }).visible, modules)
})

test('Home and Settings remain when every movable module is hidden', () => {
  const order = ids(modules.slice(1, -1))
  const { visible, movable } = moduleOrder(modules, { order, hidden: order })
  assert.deepEqual(ids(visible), ['home', 'settings'])
  assert.deepEqual(ids(movable), order)
})
