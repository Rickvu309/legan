import test from 'node:test'
import assert from 'node:assert/strict'
import { canLinkFromHome, documentLocationChange, documentsForTab } from '../src/pages/workspace/documents/documentState.js'
import { filterDocuments, toggleDocumentFilter, withParents } from '../src/pages/workspace/documents/documentFilters.js'
import { addResource, defaultSection, moveSection, visibleResources, webLink } from '../src/pages/workspace/home/resourceState.js'

const documents = [
  { id: 'intro', title: 'About us', owner: 'a', visibility: 'Workspace' },
  { id: 'manual', title: 'Manual', owner: 'b', visibility: 'Workspace', access: [] },
  { id: 'report', title: 'Weekly report', owner: 'a', project: 'launch' },
  { id: 'draft', title: 'Notes', owner: 'a', visibility: 'Workspace', draft: true, team: 'mkt' },
  { id: 'letter', title: 'Private letter', owner: 'a', visibility: 'Only you', team: 'mkt' },
  { id: 'invoices', title: 'Invoices', owner: 'b', access: [], team: 'mkt', visibility: 'Restricted' },
]
const state = { documents, me: 'a', projects: [{ id: 'launch', team: 'mkt' }] }
const ids = list => list.map(item => item.id)

test('only published workspace documents enter workspace recents and only available team records enter team home', () => {
  assert.deepEqual(ids(documentsForTab(state, 'workspace')), ['intro', 'manual'])
  assert.deepEqual(ids(documentsForTab(state, 'team', 'mkt')), ['report'])
  assert.deepEqual(ids(documents.filter(canLinkFromHome)), ['intro', 'manual', 'report', 'invoices'])
})

test('a team pin survives moving between projects on the same team and clears on exit', () => {
  const doc = { ...documents[2], team: 'mkt', pinnedToTeam: 'mkt', pinned: true }
  const move = changes => ({ ...doc, ...documentLocationChange(doc, changes, state.projects) })
  assert.equal(move({ project: undefined }).pinnedToTeam, 'mkt')
  const moved = move({ project: undefined, team: 'fin' })
  assert.equal(moved.pinnedToTeam, null)
  assert.equal(moved.pinned, true)
  assert.equal(move({ draft: true }).pinnedToTeam, null)
})

test('a resource follows document changes without retaining a hidden title or summary', () => {
  const section = { id: 's', items: [{ id: 'note', doc: 'intro' }, { id: 'url', title: 'Wiki', url: 'https://example.org/' }] }
  const original = structuredClone(section)
  assert.equal(visibleResources(section, documents)[0].title, 'About us')
  assert.equal(visibleResources(section, [{ id: 'intro', title: 'Welcome' }])[0].title, 'Welcome')
  assert.deepEqual(ids(visibleResources(section, [])), ['url'])
  assert.deepEqual(section, original)
})

test('a new resource has a stable destination even after moving or collapsing a section', () => {
  const guide = { id: 'guides', name: 'Guides', items: [] }
  const item = { id: 'note', doc: 'intro' }
  const sections = addResource([guide], undefined, item)
  assert.equal(defaultSection(sections).name, 'Resources')
  assert.deepEqual(ids(sections), ['resources', 'guides'])
  const moved = moveSection(sections, 'guides', -1)
  assert.equal(defaultSection(moved).id, 'resources')
  assert.deepEqual(ids(moved), ['guides', 'resources'])
  assert.equal(moveSection(moved, 'guides', -1), moved)
  const added = addResource([{ ...guide, collapsed: true }], 'guides', item)
  assert.equal(added[0].collapsed, false)
  assert.deepEqual(addResource(added, 'guides', item)[0].items, [item])
  assert.equal(guide.items.length, 0)
})

test('resource links accept full web addresses without embedded credentials', () => {
  assert.equal(webLink(' https://Example.org/a b?q=x#notes ').href, 'https://example.org/a%20b?q=x#notes')
  assert.equal(webLink('http://localhost:8080').host, 'localhost:8080')
  for (const text of ['', null, '?q=hi', '/team/fin', '//example.org', 'https:example.org', 'file:///notes', 'javascript:alert(1)', 'https://a:b@example.org']) {
    assert.equal(webLink(text), null)
  }
})

test('document filters combine fields, allow multiple owners and support exclusions', () => {
  const fields = [{ id: 'owner', read: d => d.owner }, { id: 'scope', read: d => d.visibility }]
  let filters = toggleDocumentFilter([], 'owner', 'a')
  filters = toggleDocumentFilter(filters, 'scope', 'Workspace')
  filters = toggleDocumentFilter(filters, 'owner', 'b')
  const workspace = documentsForTab(state, 'workspace')
  const apply = selected => ids(filterDocuments(workspace, selected, fields))
  assert.deepEqual(apply(filters), ['intro', 'manual'])
  filters = toggleDocumentFilter(filters, 'owner', 'a')
  assert.deepEqual(apply(filters), ['manual'])
  assert.deepEqual(apply([{ ...filters[0], exclude: true }]), ['intro'])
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
  const fields = [{ id: 'date', read: d => ['created:' + d.created, 'updated:' + d.updated] }]
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['updated:Today'] }], fields)), ['policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'date', values: ['created:Today', 'updated:Today'] }], fields)), ['handbook', 'policy'])
  assert.deepEqual(ids(filterDocuments(pages, [{ id: 'unknown', values: ['x'] }], fields)), ids(pages))
  const { rows, context } = withParents(filterDocuments(pages, [{ id: 'title', values: ['form'] }], fields), pages)
  assert.deepEqual(ids(rows), ['handbook', 'policy', 'form'])
  assert.deepEqual([...context], ['policy', 'handbook'])
})
