import assert from 'node:assert/strict'
import { test } from 'node:test'
import './index.ts'
import cases from './privateIssues.json' with { type: 'json' }
import { leganMayRead } from './work.ts'

test('the server and the page agree on which imported issues Legan may read', () => {
  assert.ok(cases.length > 0)
  for (const { issue, read } of cases) assert.equal(leganMayRead(issue), read, JSON.stringify(issue))
})
