import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canAgentRead, issueIdSource } from './issueFields.ts'

test('the page and the server agree on which imported issues Legan may read', () => {
  const cases = JSON.parse(readFileSync(new URL('../../../server/src/modules/workspace/privateIssues.json', import.meta.url), 'utf8')) as { issue: Parameters<typeof canAgentRead>[0]; read: boolean }[]
  assert.ok(cases.length > 0)
  for (const { issue, read } of cases) assert.equal(canAgentRead(issue), read, JSON.stringify(issue))
})

test('a new issue never gets a number that an open question still holds', () => {
  const askedChanges = [{ collection: 'issues', record: 'ISS-2', stays: { issues: ['ISS-3'] } }, { collection: 'projects', record: 'ISS-9' }]
  const next = issueIdSource({ issues: [{ id: 'ISS-1' }], teams: [], askedChanges })
  assert.deepEqual([next(null), next(null)], ['ISS-4', 'ISS-5'])
})
