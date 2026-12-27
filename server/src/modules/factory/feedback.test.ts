import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { CriterionVerdict, WorkReview } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { feedbackFor } from './feedback.ts'

type Review = Pick<WorkReview, 'n' | 'attempt' | 'order' | 'note' | 'criteria' | 'decision'>

const review = (n: number, criteria: CriterionVerdict[], more: Partial<Review> = {}): Review =>
  ({ n, attempt: `att-${n}`, order: 'order', note: '', decision: 'changes_requested', criteria, ...more })

function history(reviews: Review[]) {
  const attempts = reviews.map(({ n, order }) => ({ id: `att-${n}`, data: { n, order, criteria: [{ id: 'mail', text: 'Send once' }, { id: 'log', text: 'Keep the log' }] } }))
  const records = reviews.map((data, i) => ({ id: `review-${i}`, data }))
  const list = (async (_: AccountId, collection: string) => collection === 'workAttempts' ? attempts : records) as unknown as WorkspaceHandle['list']
  return feedbackFor({ list }, {} as Tx, 'acct_a' as AccountId, 'order')
}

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
