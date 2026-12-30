import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byResult, resultGroups, runResult } from './runRows.ts'

test('a result this page does not know sorts and groups with untested cases', () => {
  const rows = [runResult('passed', false), runResult('newer_result' as never, false), runResult('failed', false), runResult(undefined, false), runResult(undefined, true)].map((state, id) => ({ state, id }))
  assert.deepEqual(rows.filter(row => row.state === 'untested').map(row => row.id), [1, 3])
  assert.deepEqual(rows.toSorted(byResult).map(row => row.id), [4, 1, 3, 2, 0])
  assert.deepEqual(resultGroups(rows).map(group => [group.id, group.rows.map(row => row.id)]), [['confirm', [4]], ['untested', [1, 3]], ['failed', [2]], ['passed', [0]]])
})
