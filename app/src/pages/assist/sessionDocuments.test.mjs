import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runDocuments, sessionDocuments } from './sessionDocuments.js'

const report = { id: 'doc-a', title: 'Q1 review', kind: 'document' }
const deck = { id: 'deck-b', title: 'Q1 deck', kind: 'deck' }
const other = { id: 'doc-c', title: 'Price list' }
const documents = [deck, other, report]

test('lists the session documents in their order, oldest first', () => {
  const docs = sessionDocuments({ documents: ['doc-a', 'deck-b'], document: 'deck-b' }, documents)
  assert.deepEqual(docs.map(d => d.id), ['doc-a', 'deck-b'])
})

test('reads an older record that only has document', () => {
  assert.deepEqual(sessionDocuments({ document: 'doc-a' }, documents).map(d => d.id), ['doc-a'])
  assert.deepEqual(sessionDocuments({ document: 'doc-a', documents: [] }, documents).map(d => d.id), ['doc-a'])
  assert.deepEqual(sessionDocuments({ document: null }, documents), [])
})

test('skips a deleted document and a repeated id', () => {
  const docs = sessionDocuments({ documents: ['doc-gone', 'doc-a', 'doc-a'], document: 'doc-a' }, documents)
  assert.deepEqual(docs.map(d => d.id), ['doc-a'])
})

test('places each document in the run that made or changed it', () => {
  const versions = [
    { document: 'doc-a', n: 1, run: 'run-1', applied: true },
    { document: 'doc-a', n: 2, run: null, applied: true },
    { document: 'doc-a', n: 3, run: 'run-2', applied: true },
    { document: 'deck-b', n: 1, run: 'run-2', applied: true },
    { document: 'doc-c', n: 1, run: 'run-2', applied: true },
  ]
  const byRun = runDocuments([report, deck], versions)
  assert.deepEqual(byRun.get('run-1'), [{ id: 'doc-a', title: 'Q1 review', kind: 'document', n: 1, created: true, applied: true }])
  assert.deepEqual(byRun.get('run-2').map(x => [x.id, x.kind, x.n, x.created]), [['doc-a', 'document', 3, false], ['deck-b', 'deck', 1, true]])
})

test('says when Legan kept its result as a separate version', () => {
  const byRun = runDocuments([report], [{ document: 'doc-a', n: 4, run: 'run-3', applied: false }, { document: 'doc-a', n: 2, run: null }])
  assert.deepEqual(byRun.get('run-3'), [{ id: 'doc-a', title: 'Q1 review', kind: 'document', n: 4, created: false, applied: false }])
})
