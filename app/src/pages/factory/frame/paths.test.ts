import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createIn, type ModuleId } from './paths.ts'

const modules: { id: ModuleId; create?: string; sections?: Record<string, string> }[] = [
  { id: 'home' }, { id: 'requirements', create: 'requirement' }, { id: 'tests', create: 'test case', sections: { runs: 'test run' } }, { id: 'settings' },
]

test('what C makes follows the open list, and a requirement where nothing is made', () => {
  assert.equal(createIn(modules, 'tests'), 'test case')
  assert.equal(createIn(modules, 'tests', 'runs'), 'test run')
  assert.equal(createIn(modules, 'tests', 'other'), 'test case')
  assert.equal(createIn(modules, 'home'), 'requirement')
  assert.equal(createIn(modules, 'settings', 'runs'), 'requirement')
})
