import assert from 'node:assert/strict'
import test from 'node:test'
import { assigneeInputs, buildInputs, buildSends } from './buildInputs.ts'

const files = Array.from({ length: 52 }, (_, n) => ({ fileId: 'file-' + n, name: n + '.csv', size: 42, text: 'ok', lineCount: 1, truncated: false }))
const documents = Array.from({ length: 55 }, (_, n) => ({ id: 'doc-' + n, project: 'launch', team: 'mkt', touched: n }))
const state = {
  session: { me: 'me', alone: false },
  settings: {},
  people: [{ id: 'me', role: 'Admin' }],
  teams: [{ id: 'mkt', members: ['me'] }],
  projects: [{ id: 'launch', team: 'mkt' }, { id: 'other', team: 'mkt', resources: ['guide'] }],
  issues: [
    { id: 'ADV-1', project: 'launch', team: 'mkt', files },
    { id: 'ADV-2', project: 'launch', team: 'mkt', files: files.slice(0, 2) },
    { id: 'ADV-3', project: 'other', team: 'mkt', files: files.slice(0, 1) },
    { id: 'ADV-4', team: 'mkt' },
  ],
  documents: [
    ...documents,
    { id: 'guide', team: 'mkt', project: null, issue: null },
    { id: 'private', team: 'mkt', project: 'other', owner: 'other', visibility: 'Only you' },
  ],
} as unknown as Parameters<typeof buildInputs>[0]

test('New issue previews the same capped files and project documents as Build after creation', () => {
  const preview = buildSends(state, { project: 'launch', files })!
  const sent = buildInputs(state, 'ADV-1')
  assert.equal(preview.issue, null)
  assert.deepEqual(preview.docs.map(d => d.id), sent.sources)
  assert.deepEqual(preview.files.map(f => ({ fileId: f.fileId })), sent.files)
  assert.equal(preview.files[0]?.name, '2.csv')
  assert.equal(preview.notes.length, 2)
})

test('changing project and removing files leaves only readable project resources in the preview', () => {
  const preview = buildSends(state, { project: 'other', files: [] })!
  assert.deepEqual(preview.docs.map(d => d.id), ['guide'])
  assert.deepEqual(preview.files, [])
  assert.deepEqual(preview.notes, [])
  assert.equal(buildSends(state, { project: null, files: [] }), null)
})

test('the assignee menu totals the capped inputs for each issue, counting a shared document once', () => {
  assert.equal(assigneeInputs(state, ['ADV-1', 'ADV-2']), '52 files, 50 documents in all')
  assert.equal(assigneeInputs(state, ['ADV-1']), '50 files, 50 documents')
  assert.equal(assigneeInputs(state, ['ADV-3']), '1 file, 1 document')
  assert.equal(assigneeInputs(state, ['ADV-4']), '')
})

test('the assignee menu counts the same file on two issues once', () => {
  assert.equal(assigneeInputs(state, ['ADV-2', 'ADV-3']), '2 files, 51 documents in all')
})
