import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { CriterionVerdict, WorkReview } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { attemptsOf, feedbackFor } from './feedback.ts'

type Review = Pick<WorkReview, 'n' | 'attempt' | 'order' | 'note' | 'criteria' | 'decision'> & Partial<Pick<WorkReview, 'by' | 'githubCount'>>

const review = (n: number, criteria: CriterionVerdict[], more: Partial<Review> = {}): Review =>
  ({ n, attempt: `att-${n}`, order: 'order', note: '', decision: 'changes_requested', criteria, ...more })

function history(reviews: Review[], starter?: AccountId) {
  const attempts = reviews.map(({ n, order }) => ({ id: `att-${n}`, data: { n, order, criteria: [{ id: 'mail', text: 'Send once' }, { id: 'log', text: 'Keep the log' }] } }))
  const records = reviews.map((data, i) => ({ id: `review-${i}`, data }))
  const list = (async (_: AccountId, collection: string) => collection === 'workAttempts' ? attempts : records) as unknown as WorkspaceHandle['list']
  return feedbackFor({ list }, {} as Tx, 'acct_a' as AccountId, 'order', starter)
}

test('a starter gets their own picked GitHub items and the team’s written feedback', async () => {
  const { github, open } = await history([
    review(1, [], { by: 'acct_a', githubCount: 1 }),
    review(2, [], { by: 'acct_b', githubCount: 1, note: 'Use the fixture' }),
  ], 'acct_a' as AccountId)
  assert.deepEqual(github, ['review-0'])
  assert.deepEqual(open, [{ attempt: 2, note: 'Use the fixture', unmet: [] }])
})

test('only later reviews on the same order settle earlier requests, leaving notes and the original order intact', async () => {
  const { asked, open } = await history([
    review(4, [{ id: 'mail', verdict: 'unmet' }], { note: 'Try again' }),
    review(0, [{ id: 'mail', verdict: 'unmet' }], { note: 'Use the fixture' }),
    review(2, [{ id: 'mail', verdict: 'met' }], { decision: 'accepted' }),
    review(1, [{ id: 'mail', verdict: 'unmet' }, { id: 'log', verdict: 'unclear', note: 'Show it' }]),
    review(3, [{ id: 'log', verdict: 'met' }], { attempt: 'missing' }),
    review(5, [{ id: 'mail', verdict: 'met' }], { order: 'other' }),
  ])
  const latest = { attempt: 4, note: 'Try again', unmet: ['Send once'] }
  const first = { attempt: 0, note: 'Use the fixture', unmet: ['Send once'] }
  assert.deepEqual(asked, [first, { attempt: 1, note: '', unmet: ['Send once', 'Not clear if this is met: Keep the log\nReviewer: Show it'] }, latest])
  assert.deepEqual(open, [{ ...first, unmet: [] }, latest])
})

test('a long review history reads each verdict a bounded number of times', async () => {
  let reads = 0
  const reviews = Array.from({ length: 100 }, (_, i) => review(i + 1, [{
    id: 'mail',
    get verdict() {
      reads++
      return 'unmet' as const
    },
  }]))
  const { asked, open } = await history(reviews)
  assert.deepEqual(open, asked)
  assert.equal(asked.length, reviews.length)
  assert.ok(reads <= reviews.length * 4, `read ${reads} verdicts`)
})

test('attemptsOf fetches only the order attempt ids when canonical and falls back for custom ids', async () => {
  const calls: { collection: string; ids?: readonly string[] }[] = []
  const list = (async (_: AccountId, collection: string, options?: { ids?: readonly string[] }) => {
    calls.push({ collection, ...(options?.ids && { ids: options.ids }) })
    if (options?.ids) return options.ids.map((id, i) => ({ id, data: { order: 'wo-1', n: i + 1 } }))
    return [{ id: 'att-1', data: { order: 'wo-2', n: 1 } }, { id: 'other', data: { order: 'wo-9', n: 1 } }]
  }) as unknown as WorkspaceHandle['list']

  assert.deepEqual(await attemptsOf({ list }, {} as Tx, 'acct_a' as AccountId, { id: 'wo-0', attempts: 0, latestAttempt: null }), [])
  assert.deepEqual(await feedbackFor({ list }, {} as Tx, 'acct_a' as AccountId, { id: 'wo-0', attempts: 0, latestAttempt: null }), { asked: [], open: [] })
  assert.equal(calls.length, 0)

  const canonical = await attemptsOf({ list }, {} as Tx, 'acct_a' as AccountId, { id: 'wo-1', attempts: 2, latestAttempt: 'wo-1:2' })
  assert.deepEqual(canonical.map(item => item.id), ['wo-1:1', 'wo-1:2'])
  assert.deepEqual(calls, [{ collection: 'workAttempts', ids: ['wo-1:1', 'wo-1:2'] }])

  const custom = await attemptsOf({ list }, {} as Tx, 'acct_a' as AccountId, { id: 'wo-2', attempts: 1, latestAttempt: 'att-1' })
  assert.deepEqual(custom.map(item => item.id), ['att-1'])
  assert.deepEqual(calls[1], { collection: 'workAttempts' })
})
