import assert from 'node:assert/strict'
import test from 'node:test'
import { buildInputs, issueInputs } from './buildInputs.ts'

const state = {
  session: { me: 'me', alone: false },
  settings: {},
  people: [{ id: 'me', role: 'Admin' }],
  teams: [{ id: 'mkt', members: ['me'] }],
  projects: [{ id: 'report', team: 'mkt' }],
  issues: [
    { id: 'ADV-87', team: 'mkt', project: 'report', files: [{ fileId: 'data', name: 'data.csv' }] },
    { id: 'ADV-88', team: 'mkt', files: [{ fileId: 'notes' }] },
  ],
  documents: [
    { id: 'outline', team: 'mkt', issue: 'ADV-87' },
    { id: 'plan', team: 'mkt', project: 'report' },
  ],
} as unknown as Parameters<typeof buildInputs>[0]

test('New issue sends the files stored on the issue and its work documents', () => {
  assert.deepEqual(issueInputs(state, { issue: 'ADV-87', includeIssueInputs: true }), { files: [{ fileId: 'data' }], sources: ['outline', 'plan'] })
})

test('assigning several issues gives each one its own Build inputs', () => {
  for (const issue of state.issues) {
    assert.deepEqual(issueInputs(state, { issue: issue.id, includeIssueInputs: true }), buildInputs(state, issue.id))
  }
})

test('a task from a chat sends no issue attachments', () => {
  const chat = { issue: 'ADV-87', prompt: 'Check the data', parent: 'chat', project: null }
  assert.deepEqual(issueInputs(state, chat), { files: [], sources: [] })
})

test('a prompt link sends no issue attachments', () => {
  const link = { issue: 'ADV-87', prompt: 'Check the data', project: 'other' }
  assert.deepEqual(issueInputs(state, link), { files: [], sources: [] })
})

test('a manual choice of files or documents is kept even when empty', () => {
  const issue = 'ADV-87'
  const files = [{ fileId: 'chosen', name: 'chosen.csv' }]
  assert.deepEqual(issueInputs(state, { issue, includeIssueInputs: true, files }), { files, sources: [] })
  assert.deepEqual(issueInputs(state, { issue, includeIssueInputs: true, sources: ['plan'] }), { sources: ['plan'], files: [] })
  assert.deepEqual(issueInputs(state, { issue, includeIssueInputs: true, files: [], sources: [] }), { files: [], sources: [] })
})

test('tools, Factory and work without an issue keep their own inputs', () => {
  const issue = 'ADV-87'
  const empty = { files: [], sources: [] }
  assert.deepEqual(issueInputs(state, { issue, includeIssueInputs: true, tool: { id: 'report' } }), empty)
  assert.deepEqual(issueInputs(state, { issue, includeIssueInputs: true, factory: { record: null } }), empty)
  assert.deepEqual(issueInputs(state, { issue: null }), empty)
})
