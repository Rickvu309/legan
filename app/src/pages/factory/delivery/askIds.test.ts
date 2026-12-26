import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAskIds, deliveryState } from './askIds.ts'

test('a delivery is asked again with the same id until something happened, then with a new one', () => {
  let made = 0
  const ids = createAskIds(() => `deliver-${++made}`)
  const at = (stage: 'accepted' | 'delivery_failed', latestDelivery: string | null) => ids.idFor(deliveryState({ stage, latestDelivery }))
  assert.deepEqual([at('accepted', null), at('accepted', null)], ['deliver-1', 'deliver-1'])
  assert.deepEqual([at('delivery_failed', 'dlv-1'), at('delivery_failed', 'dlv-1')], ['deliver-2', 'deliver-2'])
  assert.equal(at('delivery_failed', 'dlv-2'), 'deliver-3')
  ids.answered()
  assert.equal(at('delivery_failed', 'dlv-2'), 'deliver-4')
})
