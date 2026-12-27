import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Criterion, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { leftOut } from './leftOut.ts'

const EMAIL: Criterion = { id: 'crt_email', text: 'A client gets one email.' }
const PAID: Criterion = { id: 'crt_paid', text: 'A paid invoice gets no email.' }
const PAID_NOW: Criterion = { id: 'crt_paid', text: 'A paid or void invoice gets no email.' }
const REPORT: Criterion = { id: 'crt_report', text: 'The report is sorted by delay.' }

const revision = (of: string, n: number, ...criteria: Criterion[]) => ({ id: `${of}:${n}`, of, n, key: of.toUpperCase(), title: `About ${of}`, criteria }) as SpecRevision

const pins = (revisions: Record<string, number>) => Object.entries(revisions).map(([id, n]) => ({ id, revision: n }))
const approvedWith = (n: number, requirements: Record<string, number>) => ({ id: 'bp', approved: { revision: n, at: '', by: '', requirements: pins(requirements) } })

type Kept = Partial<Pick<WorkOrder, 'stage' | 'archivedAt'>> & { blueprint?: string; from?: Record<string, number> }

const order = (key: string, criteria: Criterion[], { stage = 'ready', archivedAt = null, blueprint = 'bp', from = { req: 1 } }: Kept = {}) =>
  ({ key, criteria, stage, archivedAt, pins: { blueprint: { id: blueprint, revision: 1 }, requirements: pins(from), at: '' } }) as WorkOrder

const FIRST = approvedWith(1, { req: 1 })
const KEPT = [revision('req', 1, EMAIL, PAID)]
const ids = (left: ReturnType<typeof leftOut>) => left?.map(one => one.id) ?? null

test('without a work order every criterion is left, and one that some work order has is not', () => {
  assert.deepEqual(ids(leftOut(FIRST, [], KEPT)), ['crt_email', 'crt_paid'])
  assert.deepEqual(leftOut(FIRST, [order('WO-1', [EMAIL])], KEPT), [{ ...PAID, requirement: { id: 'req', key: 'REQ', title: 'About req' }, before: null }])
  assert.deepEqual(leftOut(FIRST, [order('WO-1', [EMAIL]), order('WO-2', [PAID])], KEPT), [])
})

test('a canceled, an archived and another blueprint’s work order carry nothing, a delivered one does', () => {
  const without = (kept: Kept) => ids(leftOut(FIRST, [order('WO-1', [EMAIL, PAID], kept)], KEPT))
  assert.deepEqual(without({ stage: 'canceled' }), ['crt_email', 'crt_paid'])
  assert.deepEqual(without({ archivedAt: '2027-01-01' }), ['crt_email', 'crt_paid'])
  assert.deepEqual(without({ blueprint: 'other' }), ['crt_email', 'crt_paid'])
  assert.deepEqual(without({ stage: 'delivered' }), [])
})

test('a work order on an older revision counts for the criteria that stayed, not for the ones added since', () => {
  const now = [...KEPT, revision('req', 2, EMAIL, PAID, REPORT)]
  assert.deepEqual(ids(leftOut(approvedWith(2, { req: 2 }), [order('WO-1', [EMAIL, PAID], { stage: 'delivered' })], now)), ['crt_report'])
})

test('changed words are carried only while the work order can still take them, or has them already', () => {
  const now = [...KEPT, revision('req', 2, EMAIL, PAID_NOW)]
  const left = (kept: Kept, own = PAID) => leftOut(approvedWith(2, { req: 2 }), [order('WO-1', [EMAIL, own], kept)], now)
  for (const stage of ['draft', 'queued', 'running', 'needs_input', 'review', 'changes_requested'] as const) assert.deepEqual(left({ stage }), [], stage)
  assert.deepEqual(left({ stage: 'delivered', from: { req: 2 } }), [])
  assert.deepEqual(left({ stage: 'delivered' }, PAID_NOW), [])
  assert.deepEqual(left({ stage: 'delivered' })?.map(one => [one.id, one.text, one.before]), [['crt_paid', PAID_NOW.text, 'WO-1']])
})

test('words a person changed on the work order still carry the criterion', () => {
  assert.deepEqual(ids(leftOut(FIRST, [order('WO-1', [EMAIL, { ...PAID, text: 'No email after payment.' }], { stage: 'delivered' })], KEPT)), [])
})

test('two requirements that both count from c1 are kept apart, also after the words changed', () => {
  const [one, two, twoNow] = ['Sent at eight.', 'Sorted by delay.', 'Sorted by the longest delay.'].map(text => ({ id: 'c1', text })) as [Criterion, Criterion, Criterion]
  const kept = [revision('req', 1, one), revision('late', 1, two), revision('late', 2, twoNow)]
  const both = approvedWith(1, { req: 1, late: 1 })
  const from = { req: 1, late: 1 }
  assert.deepEqual(leftOut(both, [order('WO-1', [one], { from })], kept)?.map(left => [left.requirement.key, left.id]), [['LATE', 'c1-late']])
  assert.deepEqual(ids(leftOut(both, [order('WO-1', [{ ...two, id: 'c1-late' }], { from })], kept)), ['c1-req'])
  const later = approvedWith(2, { req: 1, late: 2 })
  assert.deepEqual(ids(leftOut(later, [order('WO-1', [one, two], { from })], kept)), [])
  assert.deepEqual(ids(leftOut(later, [order('WO-1', [one, two], { from, stage: 'accepted' })], kept)), ['c1-late'])
})

test('nothing is said before approval or while a pinned revision is missing', () => {
  assert.equal(leftOut({ id: 'bp', approved: null }, [], KEPT), null)
  assert.equal(leftOut(approvedWith(1, { req: 1, late: 1 }), [], KEPT), null)
  assert.equal(leftOut(approvedWith(2, { req: 2 }), [order('WO-1', [EMAIL], { from: { req: 1 } })], [revision('req', 2, EMAIL)]), null)
})
