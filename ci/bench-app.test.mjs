import assert from 'node:assert/strict'
import test from 'node:test'
import { failures, wanted } from './bench-app.mjs'

test('typing alone still opens the long document it types in', () => {
  assert.deepEqual(['load My issues (cold)', 'open issue', 'open long document', 'typing', 'open deck'].filter(name => wanted(name, /^typing$/)),
    ['load My issues (cold)', 'open long document', 'typing'])
  assert.ok(!wanted('typing', /open long document/))
})

test('a scenario that failed is named with how often, and a clean run names none', () => {
  const results = { legan: { samples: [{ errors: ['typing: not ready'] }, { errors: [] }, { errors: ['typing: not ready'] }] }, linear: { samples: [{ errors: [] }] } }
  assert.deepEqual(failures(results), ['legan: typing: not ready (2 of 3 rounds)'])
  assert.deepEqual(failures({ linear: results.linear }), [])
})
