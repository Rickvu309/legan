import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canAgentRead } from './issueFields.ts'

test('the page and the server agree on which imported issues Legan may read', () => {
  const cases = JSON.parse(readFileSync(new URL('../../../server/src/modules/workspace/privateIssues.json', import.meta.url), 'utf8')) as { issue: Parameters<typeof canAgentRead>[0]; read: boolean }[]
  assert.ok(cases.length > 0)
  for (const { issue, read } of cases) assert.equal(canAgentRead(issue), read, JSON.stringify(issue))
})
