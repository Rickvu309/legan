import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attemptName, testableIn } from './attempts.ts'

const attempt = (order: string, n: number, more: object = {}) => ({ id: `${order}:${n}`, order, project: 'p', n, startedAt: `2027-01-0${n}T00:00:00Z`, endedAt: `2027-01-0${n}T01:00:00Z`, evidence: { head: 'abc' }, ...more })
const orders = [{ id: 'a', key: 'WO-1', title: 'One' }, { id: 'b', key: 'WO-2', title: 'Two' }, { id: 'old', key: 'WO-3', title: 'Old', archivedAt: '2027-01-01T00:00:00Z' }]

test('a test run can name an attempt of its project that ended with a commit, newest first', () => {
  const found = testableIn('p', [
    attempt('a', 1), attempt('b', 3), attempt('a', 2), attempt('a', 4, { endedAt: null }), attempt('a', 5, { evidence: null }), attempt('a', 6, { evidence: { head: null } }),
    attempt('b', 7, { project: 'other' }), attempt('old', 8), attempt('gone', 9),
  ], orders)
  assert.deepEqual(found.map(attemptName), ['WO-2 attempt 3', 'WO-1 attempt 2', 'WO-1 attempt 1'])
  assert.deepEqual(found[0], { id: 'b:3', order: 'b', key: 'WO-2', title: 'Two', n: 3 })
})
