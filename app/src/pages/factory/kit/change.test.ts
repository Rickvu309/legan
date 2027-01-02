import { waitOf } from '../press/line.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { changeOf, unmergedOf, waitingOn } from './change.ts'

const pull = (number: number, state: PullRequest['state']): PullRequest => ({ url: `https://github.com/k/p/pull/${number}`, number, title: '', branch: 'b', head: 'h', state, seenAt: '2027-01-10T08:00:00.000Z' })
const delivery = (id: string, n: number, pullRequest: PullRequest | null): WorkDelivery => ({ id, order: 'o', attempt: 'o:1', n, run: 'r', state: pullRequest ? 'delivered' : 'failed', repository: 'k/p', branch: 'b', head: 'h', pullRequest, error: null, reason: null, startedAt: '', endedAt: null })
const order = (stage: WorkOrder['stage'], latestDelivery: string | null) => ({ stage, latestDelivery })

test('a delivered work order is as far as its pull request: open, merged or closed', () => {
  for (const state of ['open', 'merged', 'closed'] as const) {
    const change = changeOf(order('delivered', 'd1'), [delivery('d1', 1, pull(57, state))])
    assert.deepEqual([change.state, change.pull?.number], [state, 57])
  }
})

test('a pull request counts in every stage but canceled, and not when its delivery isn’t known here', () => {
  const merged = delivery('d1', 1, pull(57, 'merged'))
  assert.equal(changeOf(order('changes_requested', 'd1'), [merged]).state, 'merged')
  assert.equal(changeOf(order('canceled', 'd1'), [merged]).state, 'none')
  assert.equal(changeOf(order('delivered', null), [merged]).state, 'none')
  assert.equal(changeOf(order('delivered', 'd2'), [merged]).state, 'none')
})

test('after a rebuild the delivery the work order names counts, not the older merged one or the highest number', () => {
  const deliveries = [delivery('old', 3, pull(57, 'merged')), delivery('new', 1, pull(61, 'open'))]
  assert.deepEqual([changeOf(order('delivered', 'new'), deliveries).state, changeOf(order('delivered', 'new'), deliveries).pull?.number], ['open', 61])
})

test('the first matching delivery counts even without a pull request, until the list changes', () => {
  const closed = order('closed', 'd1')
  const merged = pull(61, 'merged')
  const deliveries = [delivery('d1', 1, null), delivery('d1', 2, merged)]
  assert.equal(changeOf(closed, deliveries).state, 'none')
  assert.equal(changeOf(closed, deliveries.toReversed()).pull, merged)
  assert.equal(changeOf(closed, deliveries).pull, null)
})

test('a merge into a release branch stays visible and leaves dependent orders waiting', () => {
  const orders = new Map([['o', order('delivered', 'd1') as WorkOrder]])
  const merged = { ...pull(57, 'merged'), target: 'release', otherBranch: true as const }
  const deliveries = [delivery('d1', 1, merged)]
  assert.deepEqual(unmergedOf({ blockedBy: ['o'] }, orders, deliveries), ['o'])
  assert.equal(waitingOn(['o'], orders, deliveries)[0]?.pull, merged)
})

test('one lookup stops at its match and checking many orders avoids repeated scans', () => {
  let reads = 0
  const deliveries = Array.from({ length: 20 }, (_, i) => ({
    ...delivery(String(i), 1, pull(i + 1, 'merged')),
    get id() {
      reads++
      return String(i)
    },
  }))
  assert.equal(changeOf(order('delivered', '0'), deliveries).pull?.number, 1)
  assert.equal(reads, 1)
  for (let i = 1; i < deliveries.length; i++) assert.equal(changeOf(order('delivered', String(i)), deliveries).pull?.number, i + 1)
  assert.ok(reads <= 3 * deliveries.length)
})

test('a closed release pull request is not described as merged', () => {
  const orders = new Map([['o', order('closed', 'd1') as WorkOrder]])
  const closed = { ...pull(57, 'closed'), target: 'release', otherBranch: true as const }
  assert.deepEqual(waitOf({ blockedBy: ['o'] }, orders, [delivery('d1', 1, closed)]), { kind: 'not_merged', order: 'o' })
})

test('an accepted result outside GitHub is unseen, and one that may still be merged on GitHub is waited for', () => {
  const made = (id: string, stage: WorkOrder['stage'], repository: string) => [id, { stage, repository, latestDelivery: null } as WorkOrder] as const
  const orders = new Map([made('local', 'accepted', 'git.example.com/k/p'), made('hub', 'accepted', 'github.com/k/p'), made('review', 'review', 'git.example.com/k/p')])
  assert.deepEqual(waitOf({ blockedBy: ['local'] }, orders, []), { kind: 'unseen', orders: ['local'] })
  assert.deepEqual(waitOf({ blockedBy: ['hub'] }, orders, []), { kind: 'merge', orders: ['hub'] })
  assert.deepEqual(waitOf({ blockedBy: ['review'] }, orders, []), { kind: 'merge', orders: ['review'] })
  assert.deepEqual(waitOf({ blockedBy: ['local', 'hub'] }, orders, []), { kind: 'merge', orders: ['local', 'hub'] })
})
