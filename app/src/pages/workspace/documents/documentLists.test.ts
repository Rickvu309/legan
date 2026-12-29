import test from 'node:test'
import assert from 'node:assert/strict'
import type { Doc, DocumentFilter } from '../../../../../shared/index.ts'
import { canLinkFromHome, documentLocationChange, documentSections, documentsForTab } from './documentState.ts'
import { documentOptions, filterDocuments, toggleDocumentFilter, withParents } from './documentFilters.ts'

const findsIn = (query: string) => (text: string) => text.toLowerCase().includes(query.toLowerCase())

const documents: Doc[] = [
  { id: 'intro', title: 'About us', owner: 'a', visibility: 'Workspace' },
  { id: 'manual', title: 'Manual', owner: 'b', visibility: 'Workspace', access: [] },
  { id: 'report', title: 'Weekly report', owner: 'a', project: 'launch' },
  { id: 'draft', title: 'Notes', owner: 'a', visibility: 'Workspace', draft: true, team: 'mkt' },
  { id: 'letter', title: 'Private letter', owner: 'a', visibility: 'Only you', team: 'mkt' },
  { id: 'invoices', title: 'Invoices', owner: 'b', access: [], team: 'mkt', visibility: 'Restricted' },
]
const state = { documents, session: { me: 'a', alone: false }, projects: [{ id: 'launch', team: 'mkt' }] }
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
  const apply = (selected: DocumentFilter[]) => ids(filterDocuments(workspace, selected, fields, findsIn))
  assert.deepEqual(apply(filters), ['intro', 'manual'])
  filters = toggleDocumentFilter(filters, 'owner', 'a')
  assert.deepEqual(apply(filters), ['manual'])
  assert.deepEqual(apply([{ ...filters[0]!, exclude: true }]), ['intro'])
  assert.deepEqual(apply([{ id: 'title', values: ['  MAN '] }]), ['manual'])
  assert.deepEqual(apply(toggleDocumentFilter(filters, 'owner', 'b')), ['intro', 'manual'])
})

test('a title filter asks the given search for the trimmed words, and an empty one keeps every document', () => {
  const pages = [{ id: 'lease', title: 'Lease' }, { id: 'fees', title: 'Fees' }]
  const asked: string[] = []
  const search = (query: string) => { asked.push(query); return (text: string) => text === 'Fees' }
  const found = (text: string) => ids(filterDocuments(pages, [{ id: 'title', values: [text] }], [], search))
  assert.deepEqual(found(' phi '), ['fees'])
  assert.deepEqual(new Set(asked), new Set(['phi']))
  assert.deepEqual(found('  '), ['lease', 'fees'])
})

test('a date filter matches either the created or the updated day, and matching pages keep their parents', () => {
  const pages = [
    { id: 'handbook', title: 'Handbook', created: 'Today', updated: 'Earlier' },
    { id: 'policy', title: 'Leave policy', parent: 'handbook', created: 'Earlier', updated: 'Today' },
    { id: 'form', title: 'Leave form', parent: 'policy', created: 'Earlier', updated: 'Earlier' },
    { id: 'other', title: 'Other', created: 'Earlier', updated: 'Earlier' },
  ]
  const fields = [{ id: 'date', read: (d: typeof pages[number]) => ['created:' + d.created, 'updated:' + d.updated] }]
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['updated:Today'] }], fields, findsIn)), ['policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['created:Today', 'updated:Today'] }], fields, findsIn)), ['handbook', 'policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'unknown', values: ['x'] }], fields, findsIn)), ids(pages))
  const { rows, context } = withParents(filterDocuments(pages, [{ id: 'title', values: ['form'] }], fields, findsIn), pages)
  assert.deepEqual(ids(rows), ['handbook', 'policy', 'form'])
  assert.deepEqual([...context], ['policy', 'handbook'])
})

test('location sections keep the sorted rows in workspace, team and private order', () => {
  const teams = [{ id: 'fin', archived: true }, { id: 'empty' }, { id: 'mkt' }]
  const projects = [...state.projects, { id: 'launch', team: 'fin' }, { id: 'other', team: '' }]
  const group = { tab: 'mine', group: 'location', projects, teams, today: 0 }
  const rows = [
    { id: 'moved', title: '', owner: 'a', project: 'launch', team: 'fin' },
    { id: 'missing', title: '', owner: 'a', project: 'removed', team: 'fin' },
    { id: 'unknown', title: '', owner: 'a', team: 'gone' },
    { id: 'unassigned', title: '', owner: 'a', project: 'other', team: 'fin' },
    { id: 'draft', title: '', owner: 'a', draft: true, visibility: 'Workspace' },
    { id: 'workspace', title: '', owner: 'a', visibility: 'Workspace' },
    { id: 'private', title: '', owner: 'a' },
  ]
  const sections = documentSections(rows, group)
  assert.deepEqual(sections.map(s => [s.id, ids(s.items)]), [
    ['workspace', ['workspace']], ['fin', ['missing', 'unassigned']], ['mkt', ['moved']], ['private', ['draft', 'private']],
  ])
  assert.deepEqual(documentSections(rows.slice(0, 1), group), [{ id: 'mkt', items: [rows[0]] }])
  assert.deepEqual(documentSections(rows, { ...group, group: 'none' }), [{ id: '', items: rows }])
  assert.deepEqual(documentSections([], { ...group, group: 'none' }), [])
})

test('recent uses the last activity, shared uses edits and library follows its own group order', () => {
  const view = { group: 'date', projects: [], teams: [], today: new Date(2026, 11, 28).getTime() }
  const old = { id: 'old', title: '', owner: 'a', touched: Date.UTC(2001, 1, 1), libGroup: 'Templates' }
  const viewed = { ...old, id: 'viewed', viewed: Date.UTC(2999, 1, 1), libGroup: 'Project files' }
  const rows = [old, viewed]
  assert.deepEqual(documentSections(rows, { ...view, tab: 'recent' }), [
    { id: 'Today', items: [viewed] }, { id: 'Earlier', items: [old] },
  ])
  assert.deepEqual(documentSections(rows, { ...view, tab: 'shared' }), [{ id: 'Earlier', items: rows }])
  assert.deepEqual(documentSections(rows, { ...view, tab: 'library', group: 'library' }), [
    { id: 'Project files', items: [viewed] }, { id: 'Templates', items: [old] },
  ])
})

test('date sections follow the day they are given', () => {
  const view = { group: 'date', projects: [], teams: [] }
  const morning = { id: 'morning', title: '', owner: 'a', touched: new Date(2001, 1, 10, 9).getTime() }
  const evening = { ...morning, id: 'evening', touched: new Date(2001, 1, 9, 23, 59).getTime() }
  const january = { ...morning, id: 'january', touched: new Date(2001, 0, 31).getTime() }
  const on = (tab: string, day: number) => documentSections([morning, evening, january], { ...view, tab, today: new Date(2001, 1, day).getTime() }).map(s => [s.id, ids(s.items)])
  for (const tab of ['recent', 'shared']) {
    assert.deepEqual(on(tab, 10), [['Today', ['morning']], ['This month', ['evening']], ['Earlier', ['january']]])
    assert.deepEqual(on(tab, 11), [['This month', ['morning', 'evening']], ['Earlier', ['january']]])
  }
})

test('document filter options keep labels, duplicates and order for single and multiple values', () => {
  const options = ['b', 'absent', 'a', 'b'].map((value, index) => ({ value, label: String(index) }))
  const field = { id: 'owner', options, read: (doc: Doc) => doc.owner }
  assert.deepEqual(documentOptions(documents, field), [options[0], options[2], options[3]])
  assert.deepEqual(documentOptions([], field), [])
  assert.deepEqual(documentOptions(documents, { ...field, read: () => ['other', 'b'] }), [options[0], options[3]])
})
