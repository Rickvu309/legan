import assert from 'node:assert/strict'
import { test } from 'node:test'
import { teamNumbers } from './teamNumbers.ts'

const issues = [{ team: 'ops' }, { team: 'ops' }, { team: 'law' }]

test('a team the server gives without its members is one the reader isn’t on, and neither its members nor its issues are counted', () => {
  const given = { id: 'ops', name: 'Operations', key: 'OPS', icon: 'teamOps', access: 'private' as const, archived: false }
  assert.deepEqual(teamNumbers(given, issues), { members: null, issues: null })
})

test('a team with its members is counted, also with nobody and nothing in it', () => {
  assert.deepEqual(teamNumbers({ id: 'ops', members: ['a', 'b'] }, issues), { members: 2, issues: 2 })
  assert.deepEqual(teamNumbers({ id: 'new', members: [] }, issues), { members: 0, issues: 0 })
})
