import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentRun, WorkDelivery } from '../../../../../shared/index.ts'
import { checkState, createAskIds, deliveryState } from './askIds.ts'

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

test('GitHub is checked again with the same id until that check ended without a result, then with a new one', () => {
  let made = 0
  const ids = createAskIds(() => `refresh-${++made}`)
  const delivery = { order: 'wor-1', pullRequest: { seenAt: '09:00' } } as WorkDelivery
  const run = (state: AgentRun['state'], order = 'wor-1', action = 'deliver') => ({ state, work: { action, order } }) as AgentRun
  const at = (...runs: AgentRun[]) => ids.idFor(checkState(delivery, runs))
  assert.deepEqual([at(), at(run('running')), at(run('running'), run('failed', 'wor-2'), run('failed', 'wor-1', 'build'))], ['refresh-1', 'refresh-1', 'refresh-1'])
  assert.deepEqual([at(run('failed')), at(run('failed'), run('running'))], ['refresh-2', 'refresh-2'])
  assert.equal(at(run('failed'), run('lost')), 'refresh-3')
  assert.equal(ids.idFor(checkState({ ...delivery, pullRequest: { ...delivery.pullRequest!, seenAt: '10:00' } }, [run('failed'), run('lost')])), 'refresh-4')
})
