import assert from 'node:assert/strict'
import test from 'node:test'
import { newestFirst } from './newest.ts'

const at = (day: number): string => new Date(2026, 11, day, 8, 0).toISOString()

test('the newest comes first, by day and time, and of two at once the one that was first', () => {
  const dated = [{ id: 'old', date: 'Jan 13' }, { id: 'morning', date: 'Jan 15', time: '9:20 AM' }, { id: 'noon', date: 'Jan 15', time: '12:05 PM' }, { id: 'one', date: at(17) }, { id: 'other', date: at(17) }, { id: 'last', date: at(18) }]
  assert.deepEqual(newestFirst(dated).map(({ id }) => id), ['last', 'one', 'other', 'noon', 'morning', 'old'])
  assert.equal(dated[0]?.id, 'old')
})
