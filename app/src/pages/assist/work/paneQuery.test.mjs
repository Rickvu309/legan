import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paneHref, paneOf } from './paneQuery.js'

const ids = ['doc-a', 'deck-b']

test('a link with pane opens that tab, and expand only counts while open', () => {
  assert.deepEqual(paneOf({ pane: 'doc-a' }, ids), { open: true, tab: 'doc-a', expanded: false })
  assert.deepEqual(paneOf({ pane: 'deck-b', expand: '1' }, ids), { open: true, tab: 'deck-b', expanded: true })
  assert.deepEqual(paneOf({ pane: 'details' }, ids), { open: true, tab: 'details', expanded: false })
  assert.deepEqual(paneOf({ expand: '1' }, ids), { open: false, tab: 'deck-b', expanded: false })
})

test('an unknown tab falls back to the newest document, or Details with none', () => {
  assert.equal(paneOf({ pane: 'doc-gone' }, ids).tab, 'deck-b')
  assert.equal(paneOf({ pane: 'doc-gone' }, []).tab, 'details')
})

test('closing drops both keys and keeps the rest of the query', () => {
  const route = { path: '/workbench/s1', query: { pane: 'doc-a', expand: '1', from: 'inbox' } }
  assert.equal(paneHref(route, { open: false, tab: 'doc-a', expanded: true }), '/workbench/s1?from=inbox')
  assert.equal(paneHref({ path: '/workbench/s1', query: { pane: 'doc-a' } }, { open: false, tab: 'doc-a' }), '/workbench/s1')
})

test('opening writes the tab, and expand only when expanded', () => {
  const route = { path: '/workbench/s1', query: {} }
  assert.equal(paneHref(route, { open: true, tab: 'deck-b', expanded: false }), '/workbench/s1?pane=deck-b')
  assert.equal(paneHref(route, { open: true, tab: 'deck-b', expanded: true }), '/workbench/s1?pane=deck-b&expand=1')
})
