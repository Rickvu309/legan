import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FitsWait, OrderFits, WorkAttempt, WorkFits } from '../../../../../shared/index.ts'
import { fitsNow } from './fitsNow.ts'
import type { Facts } from './mergedSince.ts'

const [HEAD, MAIN, NEWER] = ['b'.repeat(40), 'c'.repeat(40), 'd'.repeat(40)]
const REPOSITORY = 'github.com/kestrel/client-portal'
const AT_BUILD: WorkFits = { answer: 'yes', branch: 'main', commit: MAIN, at: '2027-01-13T09:00:00.000Z' }
const AGAIN: WorkFits = { answer: 'no', branch: 'main', commit: NEWER, at: '2027-01-13T10:00:00.000Z', files: ['a.ts'] }
const old = (why?: FitsWait) => ({ since: '2027-01-13T09:30:00.000Z', merged: 'o8', ...(why && { why }) })
const facts: Facts = {
  orders: [7, 8].map(n => ({ id: `o${n}`, key: `WO-${n}`, stage: 'review' })),
  deliveries: [{ order: 'o8', attempt: 'a8', repository: REPOSITORY, pullRequest: { state: 'merged', seenAt: '2027-01-13T09:30:00.000Z' } as never }],
}
const attemptOf = (fits?: WorkFits) => ({ id: 'a7', order: 'o7', repository: REPOSITORY, target: { machineName: 'Studio' }, evidence: { head: HEAD, ...(fits && { fits }) } }) as WorkAttempt
const own = (more: Partial<OrderFits> = {}): OrderFits => ({ attempt: 'a7', head: HEAD, main: null, ...more })
const online = { status: 'online' } as const
const shown = (fits: OrderFits | null, computer: Parameters<typeof fitsNow>[3] = online, attempt = attemptOf(AT_BUILD)) => fitsNow(attempt, { fits }, facts, computer)

test('the answer from after a merge stands in place of the one from the end of the build, with no note', () => {
  assert.deepEqual(shown(own({ main: AGAIN })), { fits: AGAIN, note: null })
  assert.deepEqual(shown(own({ main: AGAIN }), online, attemptOf()), { fits: AGAIN, note: null })
})

test('until there is a new answer the one from before says which merge made it old', () => {
  assert.deepEqual(shown(own({ old: old() })), { fits: AT_BUILD, note: 'WO-8 was merged after this comparison. Legan will compare again.' })
  assert.deepEqual(shown(own({ main: AGAIN, old: old() }))?.fits, AGAIN)
})

test('an answer about another attempt or another commit is never shown', () => {
  for (const other of [own({ attempt: 'a6', main: AGAIN }), own({ head: NEWER, main: AGAIN })]) {
    assert.equal(shown(other)?.fits, AT_BUILD)
    assert.equal(shown(other, online, attemptOf()), null)
  }
})

test('the note says what the new comparison waits for', () => {
  const note = (why?: FitsWait, computer: Parameters<typeof fitsNow>[3] = online) => shown(own({ old: old(why) }), computer)?.note?.replace('WO-8 was merged after this comparison. ', '')
  assert.equal(note(undefined, { status: 'offline' }), 'Studio is offline. Legan compares again when it’s back.')
  assert.equal(note(undefined, { status: 'online', pausedAt: '2027-01-13T09:00:00.000Z' }), 'Legan compares again when you resume Studio.')
  assert.equal(note('runner_outdated'), 'Legan on Studio is too old to compare again. It updates itself when it is idle.')
  assert.equal(note('runner_outdated', { status: 'online', notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' }), 'Legan on Studio is too old to compare again. The computer’s page shows the command for the update.')
  assert.equal(fitsNow(attemptOf(AT_BUILD), { fits: own({ old: old('runner_outdated') }) }, facts, undefined)?.note, 'WO-8 was merged after this comparison. Legan on Studio is too old to compare again. It can compare there once it is updated.')
  assert.equal(note('machine_revoked', undefined), 'Legan can’t compare again, because Studio was removed.')
  assert.equal(note('shared_compare'), 'A shared computer doesn’t compare results.')
  assert.equal(note('too_many'), 'Legan compares only the 20 newest open results again.')
  assert.equal(note('branch_moved'), 'Its pull request has newer commits, so Legan can’t compare it again.')
  assert.equal(note('not_fetched'), 'Studio couldn’t get the newest commits of that branch. Legan will try again.')
  assert.equal(note('failed'), 'Legan couldn’t compare it again.')
})

test('a comparison that gave no answer is not called old, and a deleted work order is not named', () => {
  assert.equal(shown(own({ old: old() }), online, attemptOf({ answer: 'unknown', branch: 'main', why: 'git_old' }))?.note, 'Legan will compare again.')
  assert.equal(shown(own({ old: { ...old(), merged: 'gone' } }))?.note, 'Another result was merged after this comparison. Legan will compare again.')
})

test('without a word from the server, a merge seen after the comparison is still said', () => {
  assert.equal(shown(null)?.note, 'Legan saw WO-8 merged after this comparison, so it may be out of date.')
})

test('a word that this page does not know still says that the comparison ended', () => {
  for (const why of ['not_by_itself', 'a_later_word', 'constructor', 'toString']) {
    const { note } = shown(own({ old: old(why as FitsWait) })) ?? {}
    assert.match(note ?? '', /^WO-8 was merged after this comparison\. Legan c(an’t|ouldn’t) compare (it|this build) again/, why)
  }
  assert.equal(shown(own({ old: old('not_by_itself' as FitsWait) }))?.note, 'WO-8 was merged after this comparison. Legan can’t compare this build again. It will compare a new build.')
})
