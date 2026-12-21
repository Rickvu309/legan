import test from 'node:test'
import assert from 'node:assert/strict'
import type { HomeSection } from '../../../../shared/index.ts'
import { addResource, defaultSection, moveSection, visibleResources, webLink } from './home/resourceState.ts'

const documents = [{ id: 'intro', title: 'About us', owner: 'a', visibility: 'Workspace' }]
const ids = (list: readonly { id: string }[]) => list.map(item => item.id)

test('a resource follows document changes without retaining a hidden title or summary', () => {
  const section = { id: 's', items: [{ id: 'note', doc: 'intro' }, { id: 'url', title: 'Wiki', url: 'https://example.org/' }] }
  const original = structuredClone(section)
  assert.equal(visibleResources(section, documents)[0]?.title, 'About us')
  assert.equal(visibleResources(section, [{ id: 'intro', title: 'Welcome' }])[0]?.title, 'Welcome')
  assert.deepEqual(ids(visibleResources(section, [])), ['url'])
  assert.deepEqual(section, original)
})

test('a new resource has a stable destination even after moving or collapsing a section', () => {
  const guide: HomeSection = { id: 'guides', name: 'Guides', items: [] }
  const item = { id: 'note', doc: 'intro' }
  const sections = addResource([guide], undefined, item)
  assert.equal(defaultSection(sections)?.name, 'Resources')
  assert.deepEqual(ids(sections), ['resources', 'guides'])
  const moved = moveSection(sections, 'guides', -1)
  assert.equal(defaultSection(moved)?.id, 'resources')
  assert.deepEqual(ids(moved), ['guides', 'resources'])
  assert.equal(moveSection(moved, 'guides', -1), moved)
  const added = addResource([{ ...guide, collapsed: true }], 'guides', item)
  assert.equal(added[0]?.collapsed, false)
  assert.deepEqual(addResource(added, 'guides', item)[0]?.items, [item])
  assert.equal(guide.items.length, 0)
})

test('resource links accept full web addresses without embedded credentials', () => {
  assert.equal(webLink(' https://Example.org/a b?q=x#notes ')?.href, 'https://example.org/a%20b?q=x#notes')
  assert.equal(webLink('http://localhost:8080')?.host, 'localhost:8080')
  for (const text of ['', null, '?q=hi', '/team/fin', '//example.org', 'https:example.org', 'file:///notes', 'javascript:alert(1)', 'https://a:b@example.org']) {
    assert.equal(webLink(text), null)
  }
})
