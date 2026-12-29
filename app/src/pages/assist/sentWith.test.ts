import { test } from 'node:test'
import assert from 'node:assert/strict'
import { knownFiles, sentDocuments, sentFiles, sentSources } from './sentWith.ts'

const projects = [{ id: 'p1', files: [
  { id: 'f1', fileId: 'f1', name: 'Board notes.docx', text: 'failed' },
  { id: 'f2', fileId: 'f2', name: 'Pricing 2027.pdf', text: 'ok' },
  { id: 'f3', fileId: 'f3', name: 'Old sheet.xls', text: 'unsupported' },
] }]
const issues = [{ id: 'ADV-1', files: [{ fileId: 'f4', name: 'Shop hours.txt', text: 'ok' }] }]

test('the files a run was sent leave out Legan’s own text copies and keep the person’s names', () => {
  const inputs = [
    { fileId: 'f1', path: 'inputs/Board notes.docx' },
    { fileId: 'f2', path: 'inputs/Pricing 2027.pdf' },
    { fileId: 'c2', path: 'inputs/Pricing 2027.pdf.txt' },
    { fileId: 'f4', path: 'inputs/Shop hours.txt' },
    { fileId: 'f9', path: 'inputs/Unknown.csv' },
  ]
  const files = sentFiles(inputs, knownFiles(projects, issues))
  assert.deepEqual(files.map(f => f.name), ['Board notes.docx', 'Pricing 2027.pdf', 'Shop hours.txt', 'Unknown.csv'])
})

test('a file Legan couldn’t read, or can’t read at all, is marked, and a file with no record is not', () => {
  const inputs = [{ fileId: 'f1', path: 'inputs/a.docx' }, { fileId: 'f3', path: 'inputs/b.xls' }, { fileId: 'f2', path: 'inputs/c.pdf' }, { fileId: 'f9', path: 'inputs/d.csv' }]
  assert.deepEqual(sentFiles(inputs, knownFiles(projects, issues)).map(f => f.unread), ['failed', 'unsupported', null, null])
})

test('documents come from the run’s record, else from the session for its first run only', () => {
  const session = { runs: [{ id: 'r1' }, { id: 'r2' }], sources: ['doc-a'] }
  assert.deepEqual(sentSources({ sources: ['doc-b'] }, session, { id: 'r2' }), ['doc-b'])
  assert.deepEqual(sentSources({}, session, { id: 'r1' }), ['doc-a'])
  assert.deepEqual(sentSources({}, session, { id: 'r2' }), [])
})

test('an empty inputs list sends no files', () => {
  assert.deepEqual(sentFiles([], knownFiles(projects, issues)), [])
  assert.deepEqual(sentFiles(undefined), [])
})

test('the run’s own read status wins over the file record, and an image is not marked as unread', () => {
  const inputs = [
    { fileId: 'f2', path: 'inputs/Pricing 2027.pdf', text: 'failed' },
    { fileId: 'f1', path: 'inputs/Board notes.docx', text: 'ok' },
    { fileId: 'g1', path: 'inputs/Shelf photo.jpg', text: 'none' },
    { fileId: 'g2', path: 'inputs/Old ledger.xls', text: 'unsupported' },
    { fileId: 'g3', path: 'inputs/Orders.csv', text: 'waiting' },
    { fileId: 'g4', path: 'inputs/Returns.csv', text: 'unread' },
  ]
  const files = sentFiles(inputs, knownFiles(projects, issues))
  assert.deepEqual(files.map(f => f.unread), ['failed', null, null, 'unsupported', 'waiting', 'unread'])
  assert.deepEqual(files.map(f => f.image), [false, false, true, false, false, false])
})

test('a file that is still read is not marked while its run is queued, and is marked once the run went out', () => {
  const inputs = [
    { fileId: 'g1', path: 'inputs/Lease.docx', text: 'waiting' },
    { fileId: 'g2', path: 'inputs/Returns.docx', text: 'unread' },
    { fileId: 'g3', path: 'inputs/Scan.pdf', text: 'failed' },
    { fileId: 'g4', path: 'inputs/Old ledger.xls', text: 'unsupported' },
  ]
  assert.deepEqual(sentFiles(inputs, new Map(), true).map(f => f.unread), [null, 'unread', 'failed', 'unsupported'])
  assert.deepEqual(sentFiles(inputs, new Map()).map(f => f.unread), ['waiting', 'unread', 'failed', 'unsupported'])
})

test('an answer run’s empty sources are its own, not the session’s', () => {
  assert.deepEqual(sentSources({ sources: [] }, { runs: [{ id: 'r1' }], sources: ['doc-a'] }, { id: 'r1' }), [])
})

test('the same projects and issues give back the same file map, and new ones build a new map', () => {
  const projects = [{ files: [{ fileId: 'f1', name: 'Plan.md' }] }]
  const issues = [{ files: [{ fileId: 'f2', name: 'Notes.txt' }] }]
  const known = knownFiles(projects, issues)
  assert.equal(knownFiles(projects, issues), known)
  const changed = knownFiles([...projects], issues)
  assert.notEqual(changed, known)
  assert.equal(changed.get('f1')!.name, 'Plan.md')
})

test('a deck’s or report’s working copy and its reference copies are the documents, not files the person sent', () => {
  const inputs = [
    { fileId: 'w1', path: 'deck.json' },
    { fileId: 'w2', path: 'report.md' },
    { fileId: 'r1', path: 'reference/Land rights memo.md' },
    { fileId: 'a1', path: 'inputs/Shop hours.pdf', text: 'ok' },
  ]
  assert.deepEqual(sentFiles(inputs, new Map()).map(f => f.name), ['Shop hours.pdf'])
  const session = { runs: [{ id: 'run-1' }], sources: [] }
  assert.deepEqual(sentDocuments({ document: 'deck-1', sources: ['notes-1', 'deck-1'], inputs }, session, { id: 'run-2' }), ['deck-1', 'notes-1'])
  assert.deepEqual(sentDocuments({ document: null, sources: [] }, session, { id: 'run-2' }), [])
  const made = [{ fileId: 'a1', path: 'inputs/Shop hours.pdf', text: 'ok' }]
  assert.deepEqual(sentDocuments({ document: 'deck-1', sources: [], inputs: made }, session, { id: 'run-1' }), [])
  assert.deepEqual(sentFiles(made, new Map()).map(f => f.name), ['Shop hours.pdf'])
  assert.deepEqual(sentDocuments({ document: 'deck-1', sources: [] }, session, { id: 'run-2' }), ['deck-1'])
})

test('the documents a run was handed come from its inputs: the working copy first, then the references', () => {
  const session = { runs: [{ id: 'run-1' }], sources: [] }
  const inputs = [
    { fileId: 'r1', path: 'reference/Land rights memo.md', document: 'doc-2' },
    { fileId: 'w1', path: 'deck.json', document: 'deck-1' },
    { fileId: 'a1', path: 'inputs/Shop hours.pdf', text: 'ok' },
  ]
  assert.deepEqual(sentDocuments({ document: null, sources: [], inputs }, session, { id: 'run-2' }), ['deck-1', 'doc-2'])
  assert.deepEqual(sentDocuments({ document: null, sources: ['doc-2', 'notes-1'], inputs }, session, { id: 'run-2' }), ['deck-1', 'doc-2', 'notes-1'])
})

test('a run from before inputs carried their document names the record’s document only beside a working copy', () => {
  const session = { runs: [{ id: 'run-1' }], sources: [] }
  assert.deepEqual(sentDocuments({ document: 'deck-1', sources: [], inputs: [{ fileId: 'w1', path: 'deck.json' }] }, session, { id: 'run-2' }), ['deck-1'])
  assert.deepEqual(sentDocuments({ document: 'deck-1', sources: [], inputs: [{ fileId: 'a1', path: 'inputs/Shop hours.pdf' }] }, session, { id: 'run-2' }), [])
  assert.deepEqual(sentDocuments({ document: null, sources: [], inputs: [{ fileId: 'w1', path: 'report.md' }] }, session, { id: 'run-2' }), [])
})

