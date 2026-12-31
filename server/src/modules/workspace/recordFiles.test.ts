import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { recordFiles } from './recordFiles.ts'

const file = { fileId: 'f', name: 'a' }
const extra = { fileId: 'g', name: 'b' }
const issue = { kind: 'issue', id: 'i' }
const linked = { files: [file] }

test('file links are compared between the previous and proposed records', () => {
  const current = { files: [file, extra] }
  assert.deepEqual(recordFiles('issues', 'i', linked, current), { target: issue, previous: ['f'], next: ['f', 'g'] })
  assert.deepEqual(recordFiles('issues', 'i', current, linked), { target: issue, previous: ['f', 'g'], next: ['f'] })
  assert.deepEqual(recordFiles('issues', 'i', current, null), { target: issue, previous: ['f', 'g'], next: [] })
  assert.deepEqual(recordFiles('issues', 'i', null, current), { target: issue, previous: [], next: ['f', 'g'] })
})

test('a comment or reply moved to another issue lists each attachment as new', () => {
  const data = { issue: 'i', attach: ['name', file], replies: [{ attach: [file, extra] }] }
  assert.deepEqual(recordFiles('activity', 'a', data, data), { target: issue, previous: ['f', 'g'], next: ['f', 'g'] })
  assert.deepEqual(recordFiles('activity', 'a', { ...data, issue: 'old' }, data), { target: issue, previous: [], next: ['f', 'g'] })
  assert.equal(recordFiles('activity', 'a', null, { attach: [file] }), false)
  assert.equal(recordFiles('activity', 'a', null, { attach: ['name'] }), null)
})

test('links come from a project’s files and a document’s current pictures', () => {
  const fileId = newId('file')
  assert.deepEqual(recordFiles('projects', 'p', null, { files: [{ id: 'inline', text: 'f' }, { fileId }] }),
    { target: { kind: 'project', id: 'p' }, previous: [], next: [fileId] })
  const body = [{ type: 'p', file: 'g' }, { type: 'picture', file: 'f' }]
  assert.deepEqual(recordFiles('documents', 'd', { revisions: [{ body }] }, { body }),
    { target: { kind: 'document', id: 'd' }, previous: [], next: ['f'] })
})

test('a change is read when each of its file links is complete', () => {
  assert.equal(recordFiles('issues', 'i', null, { files: [file, { fileId: 3 }] }), false)
  assert.equal(recordFiles('projects', 'p', null, { files: [{ fileId: newId('file') }, { fileId: '' }] }), false)
  assert.equal(recordFiles('documents', 'd', null, { body: [{ type: 'picture' }] }), false)
  assert.equal(recordFiles('activity', 'a', null, { issue: 'i', replies: [{ attach: file }] }), false)
})

test('project files use a stored file id when the link has no separate fileId', () => {
  const legacy = { id: newId('file') }
  const inline = { id: 'inline', excerpt: ['Plan'] }
  const current = { id: newId('file'), fileId: newId('file') }
  const files = [inline, legacy, current]
  assert.deepEqual(recordFiles('projects', 'p', { files: [inline, legacy] }, { files }),
    { target: { kind: 'project', id: 'p' }, previous: [legacy.id], next: [legacy.id, current.fileId] })
  for (const fileId of ['invalid', '', null, 1]) {
    assert.equal(recordFiles('projects', 'p', null, { files: [inline, current, { ...legacy, fileId }] }), false)
  }
})
