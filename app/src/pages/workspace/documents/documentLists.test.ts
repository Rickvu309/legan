import test from 'node:test'
import assert from 'node:assert/strict'
import type { Doc, DocumentFilter } from '../../../../../shared/index.ts'
import { canLinkFromHome, documentLocationChange, documentsForTab } from './documentState.ts'
import { filterDocuments, toggleDocumentFilter, withParents } from './documentFilters.ts'

const documents: Doc[] = [
  { id: 'intro', title: 'About us', owner: 'a', visibility: 'Workspace' },
  { id: 'manual', title: 'Manual', owner: 'b', visibility: 'Workspace', access: [] },
  { id: 'report', title: 'Weekly report', owner: 'a', project: 'launch' },
  { id: 'draft', title: 'Notes', owner: 'a', visibility: 'Workspace', draft: true, team: 'mkt' },
  { id: 'letter', title: 'Private letter', owner: 'a', visibility: 'Only you', team: 'mkt' },
  { id: 'invoices', title: 'Invoices', owner: 'b', access: [], team: 'mkt', visibility: 'Restricted' },
]
const state = { documents, me: 'a', projects: [{ id: 'launch', team: 'mkt' }] }
const ids = (list: readonly { id: string }[]) => list.map(item => item.id)

test('only published workspace documents enter workspace recents and only available team records enter team home', () => {
  assert.deepEqual(ids(documentsForTab(state, 'workspace')), ['intro', 'manual'])
  assert.deepEqual(ids(documentsForTab(state, 'team', 'mkt')), ['report'])
  assert.deepEqual(ids(documents.filter(canLinkFromHome)), ['intro', 'manual', 'report', 'invoices'])
})

test('team home uses the first matching project team or falls back to the document team in list order', () => {
  const base = { title: 'Report', owner: 'a', team: 'fin' }
  const documents: Doc[] = [
    { ...base, id: 'direct' },
    { ...base, id: 'moved', project: 'launch' },
    { ...base, id: 'missing', project: 'removed' },
    { ...base, id: 'sample', project: 'launch', sample: true },
    { ...base, id: 'unassigned', project: 'other' },
    { ...base, id: 'shared', project: 'launch', owner: 'b', access: [{ person: 'a', role: 'Can view' }] },
    ...state.documents,
  ]
  const projects = [...state.projects, { id: 'launch', team: 'fin' }, { id: 'other', team: '' }]
  const list = (team: string) => ids(documentsForTab({ ...state, documents, projects }, 'team', team))
  assert.deepEqual(list('mkt'), ['moved', 'shared', 'report'])
  assert.deepEqual(list('fin'), ['direct', 'missing', 'unassigned'])
  assert.deepEqual(ids(documentsForTab({ ...state, documents, projects: [] }, 'team', 'fin')), ['direct', 'moved', 'missing', 'unassigned', 'shared'])
})

test('a team pin survives moving between projects on the same team and clears on exit', () => {
  const doc = { ...documents[2], team: 'mkt', pinnedToTeam: 'mkt', pinned: true }
  const move = (changes: Partial<Doc>) => ({ ...doc, ...documentLocationChange(doc, changes, state.projects) })
  assert.equal(move({ project: undefined }).pinnedToTeam, 'mkt')
  const moved = move({ project: undefined, team: 'fin' })
  assert.equal(moved.pinnedToTeam, null)
  assert.equal(moved.pinned, true)
  assert.equal(move({ draft: true }).pinnedToTeam, null)
})

test('document filters combine fields, allow multiple owners and support exclusions', () => {
  const fields = [{ id: 'owner', read: (d: Doc) => d.owner }, { id: 'scope', read: (d: Doc) => d.visibility }]
  let filters = toggleDocumentFilter([], 'owner', 'a')
  filters = toggleDocumentFilter(filters, 'scope', 'Workspace')
  filters = toggleDocumentFilter(filters, 'owner', 'b')
  const workspace = documentsForTab(state, 'workspace')
  const apply = (selected: DocumentFilter[]) => ids(filterDocuments(workspace, selected, fields))
  assert.deepEqual(apply(filters), ['intro', 'manual'])
  filters = toggleDocumentFilter(filters, 'owner', 'a')
  assert.deepEqual(apply(filters), ['manual'])
  assert.deepEqual(apply([{ ...filters[0]!, exclude: true }]), ['intro'])
  assert.deepEqual(apply([{ id: 'title', values: ['  MAN '] }]), ['manual'])
  assert.deepEqual(apply(toggleDocumentFilter(filters, 'owner', 'b')), ['intro', 'manual'])
})

test('a date filter matches either the created or the updated day, and matching pages keep their parents', () => {
  const pages = [
    { id: 'handbook', title: 'Handbook', created: 'Today', updated: 'Earlier' },
    { id: 'policy', title: 'Leave policy', parent: 'handbook', created: 'Earlier', updated: 'Today' },
    { id: 'form', title: 'Leave form', parent: 'policy', created: 'Earlier', updated: 'Earlier' },
    { id: 'other', title: 'Other', created: 'Earlier', updated: 'Earlier' },
  ]
  const fields = [{ id: 'date', read: (d: typeof pages[number]) => ['created:' + d.created, 'updated:' + d.updated] }]
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['updated:Today'] }], fields)), ['policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['created:Today', 'updated:Today'] }], fields)), ['handbook', 'policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'unknown', values: ['x'] }], fields)), ids(pages))
  const { rows, context } = withParents(filterDocuments(pages, [{ id: 'title', values: ['form'] }], fields), pages)
  assert.deepEqual(ids(rows), ['handbook', 'policy', 'form'])
  assert.deepEqual([...context], ['policy', 'handbook'])
})
