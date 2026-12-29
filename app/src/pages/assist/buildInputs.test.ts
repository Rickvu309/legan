import assert from 'node:assert/strict'
import test from 'node:test'
import { MOST_ADDED, buildInputs, buildSends, startInputs } from './buildInputs.ts'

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
  assert.deepEqual(buildInputs(state, 'ADV-87'), { files: [{ fileId: 'f-data', name: 'report-data.csv' }, { fileId: 'f-scan', name: 'signed.pdf' }], sources: ['outline', 'voice', 'plan'] })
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

test('a start that names no inputs carries the ones of its issue', () => {
  assert.deepEqual(startInputs(state, 'ADV-87', {}), { ...buildInputs(state, 'ADV-87'), ofIssue: true })
  assert.deepEqual(startInputs(state, null, {}), { files: [], sources: [], ofIssue: false })
})

test('a start that names its inputs carries those alone, also when it names an empty list', () => {
  assert.deepEqual(startInputs(state, 'ADV-87', { sources: ['voice'] }), { files: [], sources: ['voice'], ofIssue: false })
  assert.deepEqual(startInputs(state, 'ADV-87', { files: [{ fileId: 'f-reply' }] }), { files: [{ fileId: 'f-reply' }], sources: [], ofIssue: false })
  assert.deepEqual(startInputs(state, 'ADV-87', { files: [], sources: [] }), { files: [], sources: [], ofIssue: false })
})

test('a project with more documents than one start can carry keeps the documents of the issue, in the order of the list', () => {
  const many = Array.from({ length: MOST_ADDED + 5 }, (_, n) => doc(`plan-${n}`, `Plan ${n}`, { issue: null, project: 'report' }))
  const { sources } = buildInputs(asState({ ...state, documents: [...many, ...state.documents] }), 'ADV-87')
  assert.equal(sources.length, MOST_ADDED)
  assert.deepEqual(sources, [...many.slice(0, MOST_ADDED - 1).map(d => d.id), 'outline'])
})
