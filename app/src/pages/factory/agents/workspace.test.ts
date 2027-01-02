import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { builtIn, pullsIn } from './workspace.ts'

const order = (id: string, stage: WorkOrder['stage']) => ({ id, stage }) as WorkOrder
const attempt = (of: string, n: number, endedAt: string, evidence: object | null = {}) => ({ id: `${of}:${n}`, order: of, n, startedAt: endedAt, endedAt, evidence }) as WorkAttempt
const delivery = (of: string, n: number, number: number, state: string) => ({ id: `${of}:d${n}`, order: of, n, pullRequest: number ? { number, state } : null }) as WorkDelivery

test('each order with a result shows its newest attempt, and one that waits for a review comes first', () => {
  const orders = [order('a', 'delivered'), order('b', 'review'), order('c', 'running'), order('d', 'ready')]
  const attempts = [attempt('a', 1, '2027-01-12'), attempt('b', 1, '2027-01-08'), attempt('b', 2, '2027-01-09'), attempt('c', 1, '2027-01-10'), attempt('c', 2, '2027-01-13', null)]
  assert.deepEqual(builtIn({ orders, attempts }).map(one => one.attempt.id), ['b:2', 'c:2', 'a:1'])
})

test('a build that runs again is never shown as the attempt before it, and that attempt’s result stays reachable', () => {
  const orders = [order('c', 'running')]
  const attempts = [attempt('c', 1, '2027-01-10'), attempt('c', 2, '2027-01-13', null)]
  assert.deepEqual(builtIn({ orders, attempts }).map(one => [one.attempt.n, one.result.n]), [[2, 1]])
})

test('open pull requests come first, then the newest, one for each order', () => {
  const orders = [order('a', 'delivered'), order('b', 'delivered'), order('c', 'accepted'), order('d', 'delivered')]
  const deliveries = [delivery('a', 1, 112, 'merged'), delivery('b', 1, 121, 'open'), delivery('c', 1, 0, 'open'), delivery('d', 1, 113, 'closed'), delivery('d', 2, 124, 'merged')]
  assert.deepEqual(pullsIn({ orders, deliveries }).map(one => one.pull.number), [121, 124, 112])
})
