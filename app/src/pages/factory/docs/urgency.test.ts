import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byUrgency } from './urgency.ts'

test('what needs you comes first, then what is building, then the newest, and canceled last', () => {
  const orders = [
    { key: 'canceled', group: 'Canceled' as const, at: '2027-01-13' },
    { key: 'delivered', group: 'Delivered' as const, at: '2027-01-12' },
    { key: 'ready', group: 'Ready' as const, at: '2027-01-11' },
    { key: 'building', group: 'Working' as const, at: '2027-01-02' },
    { key: 'older', group: 'Needs you' as const, at: '2027-01-01' },
    { key: 'newer', group: 'Needs you' as const, at: '2027-01-03' },
  ]
  assert.deepEqual(orders.toSorted(byUrgency).map(one => one.key), ['newer', 'older', 'building', 'delivered', 'ready', 'canceled'])
})
