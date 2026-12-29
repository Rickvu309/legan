import test from 'node:test'
import assert from 'node:assert/strict'
import type { DeletedDocument, Doc, LibraryItem } from '../../../../../shared/index.ts'
import type { AppState } from '../../../lib/store.ts'
import { documentLocations, documentRole, visibleSelection, canEditDocument, documentsForTab, documentScope, linkedName, deleteSnapshot, expiredDeletions, recentDeletions, restoreSnapshot, linkedDocument, linksTo, documentLocationChange, toPrivate } from './documentState.ts'

const session = { me: 'me', alone: false }
const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true, members: ['me'] },
  { id: 'mkt', name: 'Advisory', key: 'ADV', joined: true, members: ['me', 'ln'] },
]
const people = [{ id: 'me', name: 'Minh', email: 'minh@example.com' }, { id: 'ln', name: 'Lan', email: 'lan@example.com' }]
const projects = [{ id: 'launch', name: 'Launch', team: 'mkt' }, { id: 'follow', name: 'Follow up', team: 'cl' }]
const issues = [
  { id: 'ADV-7', title: 'Email', team: 'mkt', project: 'launch', status: 'in-review', assignee: 'me', dueSort: 14 },
  { id: 'ADV-9', title: 'Ads', team: 'mkt', project: 'launch', status: 'done', assignee: 'ln', dueSort: 17 },
  { id: 'ADV-10', title: 'Post', team: 'mkt', project: 'launch', status: 'canceled' },
  { id: 'CL-1', title: 'Invoice', team: 'cl', project: 'follow', status: 'backlog', dueSort: 24 },
  { id: 'CL-2', title: 'Billing', team: 'cl', status: 'backlog', importedPrivate: true },
]
const documents = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
] as Doc[]
const state = { session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] }
const ids = (rows: readonly { id: string }[]) => rows.map(r => r.id)

test('visible documents keep their selection through sorting and drop hidden ids without reordering the rest', () => {
  const empty = new Set<string>()
  const selected = new Set(['c', 'a', 'b'])
  assert.equal(visibleSelection(empty, ['a']), empty)
  assert.equal(visibleSelection(selected, ['a', 'b', 'c', 'd']), selected)
  assert.deepEqual([...visibleSelection(selected, ['a', 'a', 'c'])], ['c', 'a'])
  assert.deepEqual(visibleSelection(selected, []), empty)
  assert.deepEqual([...selected], ['c', 'a', 'b'])
})

test('document visibility, direct shares, recent pins and team scope are independent', () => {
  const list = (tab: string, team?: string) => ids(documentsForTab(state, tab, team))
  assert.deepEqual(list('recent'), ['brief', 'draft'])
  assert.deepEqual(list('shared'), ['brief'])
  assert.deepEqual(list('mine'), ['draft'])
  assert.deepEqual(list('team', 'mkt'), ['brief'])
  assert.equal(documentRole(documents[2]!, session), null)
  assert.equal(canEditDocument(documents[0]!, session), false)
  assert.equal(canEditDocument(documents[1]!, session), true)
  const changed = documents.map(d => ({ ...d, pinned: true }))
  assert.deepEqual(ids(documentsForTab({ ...state, documents: changed }, 'recent')), ['brief', 'draft', 'manual'])
})

test('a link finds its document by id, and an older link by title the newest one this person may open', () => {
  const brief = { title: 'Brief', owner: 'me' }
  const list = [{ ...brief, id: 'older', touched: 1 }, { ...brief, id: 'private', owner: 'ln', visibility: 'Only you', touched: 3 }, { ...brief, id: 'newer', touched: 2 }]
  assert.equal(linkedDocument(list, 'Brief', session)?.id, 'newer')
  assert.equal(linkedDocument(list.slice(1, 2), 'Brief', session), undefined)
  assert.equal(linkedDocument(list, 'Deleted', session), undefined)
  assert.equal(linkedDocument(list, 'older', session)?.id, 'older')
  assert.deepEqual(['b1', 'Brief', 'Other'].map(link => linksTo({ id: 'b1', title: 'Brief' }, link)), [true, true, false])
  assert.equal(linkedDocument(list, 'private', session), undefined)
  assert.equal(linkedDocument([{ ...brief, id: 'older', title: 'Renamed' }, ...list.slice(1)], 'older', session)?.title, 'Renamed')
})

test('explicit document location takes precedence over the default access setting', () => {
  assert.equal(documentScope({}, teams).draft, true)
  assert.equal(documentScope({}, teams, 'Team').team, 'cl')
  assert.equal(documentScope({ team: 'mkt' }, teams, 'Workspace').team, 'mkt')
  assert.equal(documentScope({ scope: 'workspace' }, teams, 'Only me').visibility, 'Workspace')
})

test('private document recovery respects membership, expiry, relationships and repeated restores', () => {
  const s = {
    ...state, session: { me: 'me', workspace: 'demo', alone: false }, deletedDocuments: [] as DeletedDocument[],
    documents: [...documents, { id: 'page', parent: 'draft', owner: 'me' } as Doc],
    pins: ['brief', 'draft', 'manual'], library: [{ id: 'slot', doc: 'draft' } as LibraryItem],
    projects: [{ id: 'launch', resources: ['draft'] }],
  }
  const entry = deleteSnapshot(s, 'draft', 0)!
  assert.equal(entry.personal, true)
  assert.equal(deleteSnapshot(s, 'brief'), null)
  assert.equal(deleteSnapshot(s, 'manual'), null)
  assert.equal(deleteSnapshot({ ...s, documents: [{ ...documents[1]!, team: 'mkt' }] }, 'draft')!.personal, false)
  const deleted = {
    ...s, documents: [{ id: 'page', owner: 'me' } as Doc], deletedDocuments: [entry],
    pins: ['brief', 'manual'], library: [], projects: [{ id: 'launch', resources: [] }],
  }
  assert.equal(recentDeletions(deleted, 1).length, 1)
  assert.deepEqual(recentDeletions(deleted, 30 * 86400000), [])
  assert.equal(restoreSnapshot(deleted, entry, 31 * 86400000), null)
  assert.equal(restoreSnapshot({ ...deleted, session: { me: 'me', workspace: 'other', alone: false } }, entry, 1), null)
  assert.equal(restoreSnapshot({ ...deleted, session: { me: 'ln', workspace: 'demo', alone: false } }, entry, 1), null)
  const next = { ...deleted, ...restoreSnapshot(deleted, entry, 1) }
  assert.deepEqual(next.pins, s.pins)
  assert.deepEqual(next.library, s.library)
  assert.deepEqual(next.projects, s.projects)
  assert.equal(next.documents[1]!.parent, 'draft')
  assert.equal(restoreSnapshot(next, entry, 2), null)
})

test('a deleted document entry carries the document id, so it syncs as a record, and a copy read back from the server restores it', () => {
  const state = { session: { me: 'me', workspace: 'w', alone: false }, documents: [{ id: 'd1', title: 'Mine', owner: 'me', body: [] }], projects: [], pins: [], library: [], deletedDocuments: [] }
  const entry = deleteSnapshot(state, 'd1', 1000)!
  assert.equal(entry.id, 'd1')
  const fromServer = structuredClone(entry)
  const deleted = { ...state, documents: [], deletedDocuments: [fromServer] }
  const restored = restoreSnapshot(deleted, entry, 2000)!
  assert.deepEqual(restored.documents.map(d => d.id), ['d1'])
  assert.deepEqual(restored.deletedDocuments, [])
  assert.deepEqual(expiredDeletions(deleted, 1000 + 30 * 86400000).map(e => e.id), ['d1'])
  assert.deepEqual(expiredDeletions(deleted, 1000 + 29 * 86400000), [])
})

const made = { owner: null, createdBy: 'legan', draft: false }
const placed: [string, Partial<Doc>, ReturnType<typeof documentRole>][] = [
  ['their own draft', { owner: 'me', draft: true }, 'Owner'],
  ['a draft without an owner', { owner: null, draft: true }, null],
  ['a draft with another owner', { owner: 'old', draft: true }, null],
  ['a document from Legan moved to private documents', { ...made, ...documentLocationChange({ ...made, team: 'mkt', visibility: 'Advisory' }, toPrivate, projects) }, null],
  ['only you, without an owner', { owner: null, visibility: 'Only you' }, null],
  ['only you, from Legan for the assignee of an issue', { ...made, owner: 'ln', visibility: 'Only you' }, null],
  ['restricted, with a list that names somebody else', { owner: null, visibility: 'Restricted', access: [{ person: 'old', role: 'Owner' }] }, null],
  ['restricted, with an empty list', { owner: null, visibility: 'Restricted', access: [] }, null],
  ['a team, with an empty list', { owner: null, visibility: 'Advisory', access: [] }, null],
  ['no visibility and no owner', { owner: null }, 'Can edit'],
  ['no visibility, with another owner', { owner: 'old' }, 'Can edit'],
  ['from Legan in a team', { ...made, visibility: 'Advisory' }, 'Can edit'],
  ['from Legan in a project', { ...made, visibility: 'Restricted' }, 'Can edit'],
  ['from Legan in no place', made, 'Can edit'],
  ['a list with this person', { owner: null, visibility: 'Restricted', access: [{ person: 'me', role: 'Can view' }] }, 'Can view'],
  ['the workspace, with an empty list', { owner: null, visibility: 'Workspace', access: [] }, 'Can view'],
]

for (const [what, fields, role] of placed) test(`the only person in a workspace owns every document: ${what}`, () => {
  const doc = { id: 'plan', title: 'Plan', owner: null, ...fields }
  const alone = { me: 'me', alone: true }
  assert.deepEqual([documentRole(doc, alone), documentRole(doc, session)], ['Owner', role])
  assert.equal(linkedName({ documents: [doc], issues: [], session: alone as typeof alone & AppState['session'] }, { type: 'doc', ref: 'plan' }), 'Plan')
  assert.deepEqual(ids(documentsForTab({ documents: [doc], projects, session: alone }, 'recent')), ['plan'])
})

test('a linked document or issue has its name only for a person who may open it', () => {
  const name = (type: 'doc' | 'issue', ref: string) => linkedName({ documents, issues, session } as unknown as Parameters<typeof linkedName>[0], { type, ref })
  assert.equal(name('doc', 'brief'), 'Brief')
  assert.equal(name('issue', 'ADV-7'), 'ADV-7 Email')
  for (const ref of ['private', 'never-existed']) assert.equal(name('doc', ref), 'A document you can’t open')
  assert.equal(name('issue', 'ADV-404'), 'An issue you can’t open')
  const secret = [{ id: 'secret', title: 'Salary list', owner: 'ln', visibility: 'Restricted', access: [] }] as unknown as Doc[]
  assert.equal(linkedName({ documents: secret, issues: [], session } as unknown as Parameters<typeof linkedName>[0], { type: 'doc', ref: 'secret' }), 'A document you can’t open')
})

test('document locations prefer the first matching project, then the document team, then visibility', () => {
  const location = documentLocations([...projects, { ...projects[0]!, name: 'Duplicate' }, { id: 'blank', name: '' }], [...teams, { ...teams[0]!, name: 'Duplicate' }])
  assert.equal(location({ project: 'launch', team: 'cl' }), 'Launch')
  assert.equal(location({ project: 'gone', team: 'cl' }), 'Client work')
  assert.equal(location({ project: 'blank', team: 'cl' }), 'Client work')
  assert.equal(location({ team: 'gone', visibility: 'Workspace' }), 'Workspace')
  assert.equal(location({}), 'Private')
  assert.equal(documentLocations([], [])({ project: 'launch', team: 'cl' }), 'Private')
})
