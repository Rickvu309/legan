import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FitsUnknown, FitsWait, OrderFits, OtherFits, WorkAttempt, WorkDelivery, WorkFits, WorkOrder } from '../../../../../shared/index.ts'
import { conflictWords, openIn, pairsNow, type PairFacts } from './pairsNow.ts'

const AT = '2027-01-13T09:00:00.000Z'
const REPOSITORY = 'github.com/kestrel/client-portal'
const headOf = (n: number) => String(n % 10).repeat(40)
const main = (more: object = {}) => ({ answer: 'yes', branch: 'main', commit: 'c'.repeat(40), at: AT, ...more }) as WorkFits
const online = { status: 'online' } as const

const attemptOf = (n: number, more: object = {}) => ({
  id: `a${n}`, order: `o${n}`, state: 'done', repository: REPOSITORY, target: { machine: 'studio', machineName: 'Studio' }, evidence: { base: 'f'.repeat(40), head: headOf(n), fits: main() }, ...more,
}) as WorkAttempt
const orderOf = (n: number, others: OtherFits[] = [], more: object = {}, fits: Partial<OrderFits> = {}) => ({
  id: `o${n}`, key: `WO-${n}`, stage: 'review', latestAttempt: `a${n}`, acceptedAttempt: null, latestDelivery: null, fits: { attempt: `a${n}`, head: headOf(n), main: null, others, ...fits }, ...more,
}) as WorkOrder
const pair = (n: number, more: object = { answer: 'yes' }) => ({ order: `o${n}`, attempt: `a${n}`, head: headOf(n), at: AT, ...more }) as OtherFits
const conflict = (n: number, files = ['src/a.ts'], more?: number) => pair(n, { answer: 'no', files, ...(more && { more }) })
const facts = (orders: WorkOrder[], { attempts = {}, deliveries = [] }: { attempts?: Record<number, object>; deliveries?: WorkDelivery[] } = {}): PairFacts => ({
  orders, deliveries, attempts: orders.map(one => { const n = Number(one.id.slice(1)); return attemptOf(n, attempts[n]) }),
})
const shown = (all: PairFacts, computer: Parameters<typeof pairsNow>[2] = online) => pairsNow(all.attempts[0]!, all, computer)
const words = (all: PairFacts) => conflictWords(all.orders[0]!, openIn(all), all)
const pulled = (n: number, state: 'open' | 'merged', head = headOf(n)) => ({ id: `d${n}`, order: `o${n}`, attempt: `a${n}`, head: headOf(n), repository: REPOSITORY, pullRequest: { state, head, seenAt: '2027-01-13T10:00:00.000Z' } }) as WorkDelivery

test('the review counts the open results that fit and names the ones that conflict, in the order of their keys', () => {
  const now = shown(facts([orderOf(7, [pair(8), pair(9), conflict(12, ['b.ts'], 3), conflict(10)]), orderOf(12), orderOf(8), orderOf(9), orderOf(10)]))
  assert.deepEqual(now, { fits: 2, conflicts: [{ order: 'o10', key: 'WO-10', files: ['src/a.ts'], more: 0 }, { order: 'o12', key: 'WO-12', files: ['b.ts'], more: 3 }], left: [] })
})

test('a result alone in its repository says nothing about others', () => {
  assert.equal(shown(facts([orderOf(7)])), null)
  assert.equal(shown(facts([orderOf(7), orderOf(8)], { attempts: { 8: { repository: 'github.com/kestrel/other' } } })), null)
  assert.equal(shown(facts([orderOf(7), orderOf(8, [], { stage: 'canceled' }), orderOf(9, [], { stage: 'failed' })])), null)
  assert.equal(shown(facts([orderOf(7), orderOf(9, [], { stage: 'changes_requested' })])), null)
  assert.deepEqual(shown(facts([orderOf(7), orderOf(9, [], { stage: 'changes_requested', latestDelivery: 'd9' })], { deliveries: [pulled(9, 'open')] })), { fits: 0, conflicts: [], left: ['Not compared with WO-9 yet.'] })
  assert.equal(shown(facts([orderOf(7), orderOf(8, [], { stage: 'delivered', acceptedAttempt: 'a8', latestDelivery: 'd8' })], { deliveries: [pulled(8, 'merged')] })), null)
})

test('an answer about any other attempt or commit, of this build or of the other one, reads as not compared yet', () => {
  const left = ['Not compared with WO-8 yet.']
  for (const old of [{ attempt: 'a80' }, { head: 'e'.repeat(40) }]) {
    const all = facts([orderOf(7, [{ ...conflict(8), ...old }]), orderOf(8)])
    assert.deepEqual([shown(all), words(all)], [{ fits: 0, conflicts: [], left }, null])
    const own = facts([orderOf(7, [conflict(8)], {}, old), orderOf(8)])
    assert.deepEqual([shown(own), words(own)], [{ fits: 0, conflicts: [], left }, null])
  }
})

test('results that can’t be compared are grouped by the reason', () => {
  const left = (own: WorkOrder, more: Parameters<typeof facts>[1] = {}, computer?: Parameters<typeof pairsNow>[2]) => shown(facts([own, orderOf(8), orderOf(9)], more), computer)?.left
  const elsewhere = { target: { machine: 'desk', machineName: 'Desk' } }
  assert.deepEqual(left(orderOf(7), { attempts: { 8: elsewhere, 9: elsewhere } }), ['Can’t compare with WO-8 and WO-9. They were built on Desk.'])
  assert.deepEqual(left(orderOf(7, [pair(9)]), { attempts: { 8: elsewhere } }), ['Can’t compare with WO-8. It was built on Desk.'])
  const wait = (why: FitsWait) => left(orderOf(7, [], {}, { wait: why }))
  const outdated = facts([orderOf(7, [], {}, { wait: 'runner_outdated' }), orderOf(8), orderOf(9)])
  assert.deepEqual(pairsNow(outdated.attempts[0]!, outdated, undefined)?.left, ['Not compared with WO-8 and WO-9 yet. Legan on Studio is too old. It can compare there once it is updated.'])
  assert.deepEqual(wait('runner_outdated'), ['Not compared with WO-8 and WO-9 yet. Legan on Studio is too old. It updates itself when it is idle.'])
  assert.deepEqual(left(orderOf(7, [], {}, { wait: 'runner_outdated' }), {}, { status: 'online', notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' }), ['Not compared with WO-8 and WO-9 yet. Legan on Studio is too old. The computer’s page shows the command for the update.'])
  assert.deepEqual(wait('machine_revoked'), ['Can’t compare with WO-8 and WO-9. Studio was removed.'])
  assert.deepEqual(wait('shared_compare'), ['Can’t compare with WO-8 and WO-9. A shared computer doesn’t compare results.'])
  assert.deepEqual(left(orderOf(7, [pair(8, { answer: 'unknown', why: 'gone' })], {}, { wait: 'shared_compare' })), ['Can’t compare with WO-8 and WO-9. A shared computer doesn’t compare results.'])
  assert.deepEqual(wait('failed'), ['Can’t compare with WO-8 and WO-9. Comparing failed.'])
  assert.deepEqual(left(orderOf(7), {}, { status: 'offline' }), ['Not compared with WO-8 and WO-9 yet. Studio is offline.'])
  assert.deepEqual(left(orderOf(7), {}, { status: 'online', pausedAt: AT }), ['Not compared with WO-8 and WO-9 yet. Legan compares when you resume Studio.'])
  const unknown = (why: FitsUnknown) => left(orderOf(7, [pair(8, { answer: 'unknown', why }), pair(9)]))
  assert.deepEqual(unknown('gone'), ['Legan doesn’t know whether this conflicts with WO-8. A commit is no longer on Studio.'])
  assert.deepEqual(unknown('too_slow'), ['Legan doesn’t know whether this conflicts with WO-8. Comparing took too long.'])
})

test('only while more than 20 results are open on the computer, the review says that it compares the 20 newest', () => {
  const left = (count: number, more: Parameters<typeof facts>[1] = {}) => shown(facts([orderOf(7, [], {}, { wait: 'too_many' }), ...Array.from({ length: count - 1 }, (_, i) => orderOf(i + 8))], more))?.left
  assert.deepEqual(left(21), ['Can’t compare with WO-8, WO-9, WO-10, WO-11 and 16 more. Legan compares only the 20 newest open results.'])
  assert.deepEqual(left(20), ['Not compared with WO-8, WO-9, WO-10, WO-11 and 15 more yet.'])
  assert.ok(left(21, { attempts: { 8: { target: { machine: 'desk', machineName: 'Desk' } } } })?.includes('Not compared with WO-9, WO-10, WO-11, WO-12 and 15 more yet.'))
})

test('a result whose pull request got newer commits takes no place among the 20', () => {
  const orders = Array.from({ length: 21 }, (_, i) => orderOf(i + 7, [], i === 1 ? { stage: 'delivered', acceptedAttempt: 'a8', latestDelivery: 'd8' } : {}, i ? {} : { wait: 'too_many' }))
  const left = (head?: string) => shown(facts(orders, { deliveries: [pulled(8, 'open', head)] }))?.left
  assert.deepEqual(left('e'.repeat(40)), ['Can’t compare with WO-8. Its pull request has newer commits.', 'Not compared with WO-9, WO-10, WO-11, WO-12 and 15 more yet.'])
  assert.deepEqual(left(), ['Can’t compare with WO-8, WO-9, WO-10, WO-11 and 16 more. Legan compares only the 20 newest open results.'])
})

test('a result whose pull request got newer commits is not compared, on both pages and in the list', () => {
  const moved = { deliveries: [pulled(8, 'open', 'e'.repeat(40))] }
  const delivered = { stage: 'delivered', acceptedAttempt: 'a8', latestDelivery: 'd8' }
  const other = facts([orderOf(7, [conflict(8)]), orderOf(8, [], delivered)], moved)
  assert.deepEqual([shown(other)?.left, words(other)], [['Can’t compare with WO-8. Its pull request has newer commits.'], null])
  const own = facts([orderOf(8, [conflict(7)], delivered), orderOf(7)], moved)
  assert.deepEqual([shown(own)?.left, words(own)], [['Can’t compare with WO-7. The pull request of this build has newer commits.'], null])
})

test('the list names a conflict with the default branch first, then counts the others', () => {
  const others = [8, 9, 10].map(n => orderOf(n))
  const clash = { main: main({ answer: 'no', files: ['a.ts'] }) }
  assert.equal(words(facts([orderOf(7, [pair(8)]), ...others])), null)
  assert.equal(words(facts([orderOf(7, [], {}, clash), ...others])), 'Conflicts with main')
  assert.equal(words(facts([orderOf(7, [conflict(8)]), ...others])), 'Conflicts with WO-8')
  assert.equal(words(facts([orderOf(7, [conflict(8)], {}, clash), ...others])), 'Conflicts with main and WO-8')
  assert.equal(words(facts([orderOf(7, [conflict(8), conflict(9)], {}, clash), ...others])), 'Conflicts with main and 2 more')
  assert.equal(words(facts([orderOf(7, [], {}, { main: main({ answer: 'no', files: ['a.ts'], branch: 'ma\u202Ein' }) }), ...others])), 'Conflicts with ma\\u202Ein')
})

test('the list is silent about a conflict with the default branch that a merge made old', () => {
  const old = { main: main({ answer: 'no', files: ['a.ts'] }), old: { since: AT, merged: 'o9' } }
  assert.equal(words(facts([orderOf(7, [], {}, old), orderOf(8)])), null)
})

test('a word that this page does not know ends the comparison with a sentence, and never reads as still to come', () => {
  const left = (own: WorkOrder) => shown(facts([own, orderOf(8)]))?.left
  for (const wait of ['not_by_itself', 'a_later_word', 'constructor']) assert.match(left(orderOf(7, [], {}, { wait: wait as FitsWait }))?.join() ?? '', /^Can’t compare with WO-8( any more\.$|\. \S)/, wait)
  for (const why of ['a_later_word', 'constructor']) {
    assert.deepEqual(left(orderOf(7, [pair(8, { answer: 'unknown', why })])), ['Legan doesn’t know whether this conflicts with WO-8. Git gave no clear answer.'], why)
  }
  for (const wait of ['branch_moved', 'not_fetched'] as const) assert.deepEqual(left(orderOf(7, [], {}, { wait })), ['Not compared with WO-8 yet.'], wait)
})

test('a build that can’t be compared again promises no new comparison and never says that somebody left', () => {
  const gone = { wait: 'not_by_itself' as FitsWait }
  const left = (own: object, ...others: object[]) => shown(facts([orderOf(7, [], {}, own), ...others.map((one, i) => orderOf(8 + i, [], {}, one))]))?.left
  assert.deepEqual(left(gone, {}), ['Can’t compare with WO-8 any more.'])
  assert.deepEqual(left({}, gone), ['Can’t compare with WO-8 any more.'])
  assert.deepEqual(left({}, gone, gone, {}), ['Can’t compare with WO-8 and WO-9 any more.', 'Not compared with WO-10 yet.'])
})
