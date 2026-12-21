import test from 'node:test'
import assert from 'node:assert/strict'
import { draftDiff, diffBodies } from './revisions.ts'

test('Work diffs and review comparisons follow the selected revision and proposed changes', () => {
  const review: NonNullable<Parameters<typeof draftDiff>[0]> = { rev: 1, revisions: [{ n: 1, body: 'Hi,\n\nAsk for the brief.\n\nLan' }] }
  assert.equal(draftDiff(review), null)
  review.proposal = { n: 2, body: 'Hi,\n\nSend the brief.\n\nLan' }
  const result = draftDiff(review)
  assert.ok(result)
  assert.equal(result.from, 1)
  assert.equal(result.to, 2)
  assert.deepEqual(result.hunks[0]!.lines.slice(2, 4), [
    { type: 'remove', oldNum: 3, text: 'Ask for the brief.' },
    { type: 'add', newNum: 3, text: 'Send the brief.' },
  ])
  assert.deepEqual(diffBodies('Hi.\nThanks.', 'Hello.\nThanks.'), { removed: ['Hi.'], added: ['Hello.'], same: ['Thanks.'] })
  assert.deepEqual(diffBodies('Original', 'Revised').added, ['Revised'])
})
