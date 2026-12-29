import { readFileSync } from 'node:fs'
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

const many = (count: number, own = false) => Array.from({ length: count }, (_, index) =>
  doc(String(index), 'Report ' + index, { project: 'report', issue: own ? 'ADV-87' : null, updatedAt: new Date(index * 1000).toISOString() }))

test('Build keeps an issue document ahead of sixty newer project documents', () => {
  const large = asState({ ...state, documents: [...many(60), state.documents[0]] })
  assert.deepEqual(buildInputs(large, 'ADV-87').sources, ['outline', ...many(60).reverse().slice(0, 49).map(d => d.id)])
})

test('fifty documents and fifty files keep their order without a notice', () => {
  const documents = many(50)
  const files = documents.map(d => ({ fileId: d.id }))
  const full = asState({ ...state, documents, issues: [{ ...state.issues[0], files }] })
  assert.deepEqual(buildInputs(full, 'ADV-87'), { sources: documents.map(d => d.id), files })
  assert.deepEqual(buildSends(full, 'ADV-87')?.notes, [])
})

test('Build shows exactly the fifty latest issue documents and last fifty attachments', () => {
  const documents = many(62, true)
  const files = documents.slice(0, 51).map(d => ({ fileId: d.id }))
  const large = asState({ ...state, documents, issues: [{ ...state.issues[0], files }] })
  const inputs = buildInputs(large, 'ADV-87')
  assert.deepEqual(inputs.files, files.slice(1))
  assert.deepEqual(inputs.sources, documents.slice(12).reverse().map(d => d.id))
  const shown = buildSends(large, 'ADV-87')!
  assert.deepEqual(shown.docs.map(d => d.id), inputs.sources)
  assert.deepEqual(shown.files.map(f => ({ fileId: f.fileId })), inputs.files)
  assert.deepEqual(shown.notes, ['Legan gets 50 of 62 documents: this issue’s first, then its project’s, each by latest change.', 'Legan gets 50 of 51 files, the ones attached last.'])
})

test('documents with missing or equal dates keep their order within the issue', () => {
  const documents = many(51, true).map((d, index) => ({ ...d, updatedAt: index < 2 ? '2026-01-01' : undefined }))
  assert.deepEqual(buildInputs(asState({ ...state, documents }), 'ADV-87').sources, documents.slice(0, 50).map(d => d.id))
})

test('Build uses the run request limits for sources and files', () => {
  const schema = readFileSync(new URL('../../../../server/src/modules/runs/index.ts', import.meta.url), 'utf8')
  const documents = many(100)
  const files = documents.map(d => ({ fileId: d.id }))
  const inputs = buildInputs(asState({ ...state, documents, issues: [{ ...state.issues[0], files }] }), 'ADV-87')
  const carried = schema.split('const carried = {')[1]!.split('\n}')[0]!
  for (const key of ['sources', 'files'] as const) {
    const line = carried.split('\n').find(row => row.trim().startsWith(key + ':')) ?? schema.split('\n').find(row => row.startsWith(`const ${key} =`))
    assert.equal(inputs[key].length, Number(line?.match(/\.max\((\d+)\)/)?.[1]))
  }
})

test('Build puts a newly created project document just after the issue’s own document', () => {
  const created = doc('created', 'New report', { project: 'report', touched: 60000 })
  const large = asState({ ...state, documents: [...many(60), created, state.documents[0]] })
  assert.deepEqual(buildInputs(large, 'ADV-87').sources.slice(0, 3), ['outline', 'created', '59'])
})

test('Build uses a newer server change even when a document has an older local change', () => {
  const saved = doc('saved', 'Saved report', { project: 'report', touched: 1000, updatedAt: new Date(61000).toISOString() })
  const large = asState({ ...state, documents: [...many(60), saved] })
  assert.deepEqual(buildInputs(large, 'ADV-87').sources.slice(0, 2), ['saved', '59'])
})

test('a document of both the issue and its project goes to Build once as a page source', () => {
  const both = asState({ ...state, documents: [doc('outline', 'Report outline', { issue: 'ADV-87', project: 'report' })] })
  assert.deepEqual(buildInputs(both, 'ADV-87'), { files: [{ fileId: 'f-data' }, { fileId: 'f-scan' }], sources: ['outline'] })
})

test('an issue comment and a new message take just the document IDs from the page', () => {
  assert.deepEqual(workSources(state, 'ADV-87'), ['outline', 'voice', 'plan'])
})
