import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseIssue } from './issueChoice.ts'

test('choosing or removing an issue starts a new request without caching the discussion in a local draft', () => {
  const issue = { number: 42, repository: 'github.com/a/b', url: 'https://github.com/a/b/issues/42', readAt: 'now', title: 'private', text: 'private', author: 'me', comments: [], cut: false, omitted: 0 }
  const first = chooseIssue({ id: 'A', issue })
  const second = chooseIssue({ id: 'B', issue })
  assert.notEqual(first.requestId, second.requestId)
  assert.notEqual(second.requestId, chooseIssue(null).requestId)
  assert.equal(second.sourceIssue?.id, 'B')
  assert.ok(!JSON.stringify(first).includes('private'))
})
