import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, WorkFits } from '../../../../../shared/index.ts'
import { mergedSince, mergedWords, type Facts } from './mergedSince.ts'

const REPOSITORY = 'github.com/kestrel/client-portal'
const attempt = { id: 'a7', order: 'o7', repository: REPOSITORY }
const fits: WorkFits = { branch: 'main', answer: 'yes', commit: 'c'.repeat(40), at: '2027-01-13T09:00:00.000Z' }
const pull = (state: PullRequest['state'], seenAt: string) => ({ state, seenAt }) as PullRequest
const delivery = (n: number, state: PullRequest['state'], time: string, repository = REPOSITORY) => ({ order: `o${n}`, attempt: `a${n}`, repository, pullRequest: pull(state, `2027-01-13T${time}:00Z`) })
const orders: Facts['orders'] = [7, 8, 9].map(n => ({ id: `o${n}`, key: `WO-${n}`, stage: 'delivered' }))
const since = (deliveries: Facts['deliveries'], own = orders) => mergedSince(attempt, fits, { orders: own, deliveries })

test('only a merge seen after the comparison, in the same repository, makes it old', () => {
  const release = delivery(8, 'merged', '09:01')
  release.pullRequest.otherBranch = true
  assert.deepEqual(since([release]), [])
  assert.deepEqual(since([delivery(8, 'merged', '09:01')]), ['WO-8'])
  assert.deepEqual(since([delivery(8, 'merged', '08:59')]), [])
  assert.deepEqual(since([delivery(8, 'open', '09:01'), delivery(9, 'closed', '09:01')]), [])
  assert.deepEqual(since([delivery(8, 'merged', '09:01', 'github.com/kestrel/other')]), [])
  assert.deepEqual(since([{ ...delivery(8, 'merged', '09:01'), pullRequest: null }]), [])
})

test('the newest merge is named first, and each work order once', () => {
  assert.deepEqual(since([delivery(8, 'merged', '09:01'), delivery(9, 'merged', '09:30'), { ...delivery(8, 'merged', '09:05'), attempt: 'a8b' }]), ['WO-9', 'WO-8'])
})

test('a result that is merged itself, canceled or closed gets no such line', () => {
  const later = delivery(8, 'merged', '09:01')
  assert.deepEqual(since([later, delivery(7, 'merged', '09:00')]), [])
  for (const stage of ['canceled', 'closed'] as const) assert.deepEqual(since([later], orders.map(one => (one.id === 'o7' ? { ...one, stage } : one))), [], stage)
})

test('an answer that isn’t known can’t get old', () => {
  assert.deepEqual(mergedSince(attempt, { branch: 'main', answer: 'unknown', why: 'not_fetched' }, { orders, deliveries: [delivery(8, 'merged', '09:01')] }), [])
})

test('the line names at most three work orders', () => {
  assert.equal(mergedWords(['WO-8']), 'Legan saw WO-8 merged after this comparison, so it may be out of date.')
  assert.match(mergedWords(['WO-8', 'WO-9', 'WO-10']), /saw WO-8, WO-9, and WO-10 merged/)
  assert.match(mergedWords(['WO-8', 'WO-9', 'WO-10', 'WO-11']), /saw WO-8, WO-9, and 2 more merged/)
})
