import assert from 'node:assert/strict'
import test from 'node:test'
import { buildInputs, buildSends, workSources } from './buildInputs.ts'

const asState = (fields: object) => fields as Parameters<typeof buildInputs>[0]

const doc = (id: string, title: string, fields: object) => ({ id, title, team: 'mkt', draft: false, owner: null, visibility: 'Workspace', ...fields })
const state = asState({
  session: { me: 'me', alone: false },
  settings: {},
  people: [{ id: 'me', role: 'Admin' }],
  teams: [{ id: 'mkt', members: ['me'] }],
  projects: [{ id: 'report', team: 'mkt', resources: ['voice'] }, { id: 'other', team: 'mkt' }],
  issues: [{ id: 'ADV-87', title: 'Share the alert results', team: 'mkt', project: 'report', files: [
    { fileId: 'f-data', name: 'report-data.csv', text: 'ok' },
    { fileId: 'f-scan', name: 'signed.pdf', text: 'failed' },
  ] }],
  documents: [
    doc('outline', 'Report outline', { issue: 'ADV-87', project: null }),
    doc('copy', 'Report outline copy', { copiedFor: ['ADV-87'], project: null }),
    doc('voice', 'House style guide', { issue: null, project: null }),
    doc('plan', 'Report plan', { issue: null, project: 'report' }),
    doc('elsewhere', 'Webinar plan', { issue: null, project: 'other' }),
    doc('private', 'My notes', { issue: 'ADV-87', project: null, visibility: 'Only you', owner: 'someone' }),
  ],
})

test('Build sends the issue files and the documents of the issue and its project', () => {
  assert.deepEqual(buildInputs(state, 'ADV-87'), { files: [{ fileId: 'f-data' }, { fileId: 'f-scan' }], sources: ['outline', 'voice', 'plan'] })
})

test('the list before Build is built from the same inputs Build sends', () => {
  const inputs = buildInputs(state, 'ADV-87')
  const sends = buildSends(state, 'ADV-87', inputs)
  assert.deepEqual(sends!.docs.map(d => d.id), inputs.sources)
  assert.deepEqual(sends!.files.map(f => f.fileId), inputs.files.map(f => f.fileId))
  assert.deepEqual(buildSends(state, 'ADV-87'), sends)
  assert.deepEqual(sends!.issue, { id: 'ADV-87', title: 'Share the alert results' })
})

test('before the run, no file is marked unreadable', () => {
  assert.deepEqual(buildSends(state, 'ADV-87')!.files.map(f => f.unread), [null, null])
})

test('an issue with no documents or files shows no list', () => {
  const bare = asState({ ...state, issues: [{ id: 'ADV-2', title: 'Bare', team: 'mkt', project: null }] })
  assert.deepEqual(buildInputs(bare, 'ADV-2'), { files: [], sources: [] })
  assert.equal(buildSends(bare, 'ADV-2'), null)
})

test('a linked document whose team does not allow Legan is not sent', () => {
  const closed = asState({
    ...state,
    settings: { agent: { enabled: true, assigners: 'Anyone', teams: ['mkt'] } },
    teams: [{ id: 'mkt', members: ['me'] }, { id: 'legal', members: ['me'] }],
    projects: [{ id: 'report', team: 'mkt', resources: ['voice', 'contract'] }],
    documents: [...state.documents, doc('contract', 'Client contract', { team: 'legal', issue: null, project: null })],
  })
  assert.deepEqual(buildInputs(closed, 'ADV-87').sources, ['outline', 'voice', 'plan'])
})

test('a document of both the issue and its project goes to Build once as a page source', () => {
  const both = asState({ ...state, documents: [doc('outline', 'Report outline', { issue: 'ADV-87', project: 'report' })] })
  assert.deepEqual(buildInputs(both, 'ADV-87'), { files: [{ fileId: 'f-data' }, { fileId: 'f-scan' }], sources: ['outline'] })
})

test('an issue comment and a new message take just the document IDs from the page', () => {
  assert.deepEqual(workSources(state, 'ADV-87'), ['outline', 'voice', 'plan'])
})
