import assert from 'node:assert/strict'
import { test } from 'node:test'
import { whyNotMine } from './keptAnswer.ts'

const phase = { id: 'one', project: 'p', name: 'Build', start: null, end: null, order: 1 }
const ask = (collection: 'projects' | 'factoryPhases', mine: Record<string, unknown>) => ({ id: 'a', collection, record: 'one', kind: 'changed' as const, mine, theirs: { name: 'Build' } })

test('a project name that is too long to save is not sent as mine', () => {
  assert.equal(whyNotMine(ask('projects', { name: 'x'.repeat(501) }), []), 'This name is too long to save. The most is 500 characters.')
  assert.equal(whyNotMine(ask('projects', { name: 'x'.repeat(500) }), []), null)
  assert.equal(whyNotMine(ask('projects', { summary: 'x'.repeat(501) }), []), null)
})

test('a phase name that another phase has now is not sent as mine', () => {
  assert.equal(whyNotMine(ask('factoryPhases', { name: 'Ship' }), [phase, { ...phase, id: 'two', name: 'SHIP' }]), '“Ship” is taken. Not renamed.')
  assert.equal(whyNotMine(ask('factoryPhases', { name: 'Ship' }), [phase]), null)
})
