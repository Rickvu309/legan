import { test } from 'node:test'
import assert from 'node:assert/strict'
import { knownFiles, sentFiles, sentSources } from './sentWith.js'

const projects = [{ id: 'p1', files: [
  { id: 'f1', fileId: 'f1', name: 'Board notes.docx', text: 'failed' },
  { id: 'f2', fileId: 'f2', name: 'Pricing 2027.pdf', text: 'ok' },
  { id: 'f3', fileId: 'f3', name: 'Old sheet.xls', text: 'unsupported' },
] }]
const issues = [{ id: 'MKT-1', files: [{ fileId: 'f4', name: 'Shop hours.txt', text: 'ok' }] }]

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

test('a txt file sent next to its own name plus .txt is still a file of its own', () => {
  const inputs = [{ fileId: 'f4', path: 'inputs/Shop hours.txt' }]
  assert.equal(sentFiles(inputs, knownFiles(projects, issues)).length, 1)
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
  ]
  const files = sentFiles(inputs, knownFiles(projects, issues))
  assert.deepEqual(files.map(f => f.unread), ['failed', null, null, 'unsupported'])
  assert.deepEqual(files.map(f => f.image), [false, false, true, false])
})

test('a run with no inputs field sends no files', () => {
  assert.deepEqual(sentFiles(undefined, knownFiles(projects, issues)), [])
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
  assert.equal(changed.get('f1').name, 'Plan.md')
})
