import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../../lib/store.ts'
import { moduleOrder } from './moduleOrder.ts'
import { offered, onlyOwnerSees } from './offered.ts'

const modules = [
  { id: 'home', group: 'top' }, { id: 'requirements', group: 'work' }, { id: 'feedback', group: 'work' }, { id: 'tests', group: 'work' }, { id: 'settings', group: 'setup' },
]
const as = (isShared: boolean, role?: string) => ({ workspace: { isShared, role } }) as unknown as Pick<AppState, 'workspace'>
const ids = (state: Pick<AppState, 'workspace'>) => offered(modules, state).map(one => one.id)
const ALL = ['home', 'requirements', 'feedback', 'tests', 'settings']

test('alone, and for the Owner beside others, every module is offered', () => {
  for (const state of [as(false), as(false, 'Owner'), as(true, 'Owner')]) assert.deepEqual(ids(state), ALL)
})

test('beside others Feedback is offered to nobody but the Owner', () => {
  for (const role of ['Admin', 'Member', 'Guest', undefined]) assert.deepEqual(ids(as(true, role)), ['home', 'requirements', 'tests', 'settings'])
})

test('a Member who orders the modules keeps the place of Feedback, and that it is hidden', () => {
  const kept = { order: ['feedback', 'requirements', 'tests'], hidden: ['feedback'] }
  const { movable, save } = moduleOrder(offered(modules, as(true, 'Member')), kept)
  assert.deepEqual(movable.map(one => one.id), ['requirements', 'tests'])
  assert.deepEqual(save(['tests', 'requirements'], []), { order: ['feedback', 'tests', 'requirements'], hidden: ['feedback'] })
})

test('only the Owner beside others reads that Feedback is for the Owner alone, and not while it is hidden', () => {
  assert.equal(onlyOwnerSees('feedback', as(true, 'Owner'), new Set()), true)
  assert.equal(onlyOwnerSees('feedback', as(true, 'Owner'), new Set(['feedback'])), false)
  for (const state of [as(false, 'Owner'), as(true, 'Admin'), as(true, 'Member')]) assert.equal(onlyOwnerSees('feedback', state, new Set()), false)
})
