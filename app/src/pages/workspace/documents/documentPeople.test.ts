import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editorIdOf, ownerIdOf, personOf } from './documentPeople.ts'

const people = [{ id: 'mv', name: 'Tuấn Đỗ' }, { id: 'ln', name: 'Lan Nguyễn' }]

test('a document Legan made is owned and last edited by Legan', () => {
  const made = { owner: null, createdBy: 'legan', updatedBy: 'legan' }
  assert.equal(ownerIdOf(made), 'legan')
  assert.equal(editorIdOf(made), 'legan')
  assert.deepEqual(personOf(ownerIdOf(made), people, 'mv'), { person: { id: 'legan', name: 'Legan' }, name: 'Legan' })
})

test('only a real person id missing from people is a former member', () => {
  assert.equal(personOf('ln', people, 'mv').name, 'Lan Nguyễn')
  assert.equal(personOf('gone', people, 'mv').name, 'a former member')
  assert.equal(personOf('gone', people, 'mv').former, true)
  assert.equal(personOf('acct_01ABC', people, 'mv').name, 'Tuấn Đỗ', 'the server’s account id is the signed-in person')
  assert.equal(personOf(null, people, 'mv').former, undefined)
})

test('the editor is the local editor, then the newest revision, then the server’s updatedBy, then the owner', () => {
  assert.equal(editorIdOf({ touched: 1, editor: 'ln', owner: 'mv' }), 'ln')
  assert.equal(editorIdOf({ owner: 'mv', revisions: [{ who: 'ln' }] }), 'ln')
  assert.equal(editorIdOf({ owner: 'mv', updatedBy: 'acct_1' }), 'acct_1')
  assert.equal(editorIdOf({ owner: 'mv' }), 'mv')
  assert.equal(editorIdOf({ owner: null, createdBy: 'legan' }), 'legan')
})

const members = [{ id: 'acct_reader', name: 'Reader' }, { id: 'acct_writer', name: 'Writer' }]
const workspace = { id: 'workspace', isShared: true }

test('saves show the current name of the member who edited the document', () => {
  const editor = editorIdOf({ owner: 'acct_reader', updatedBy: 'acct_writer' })
  assert.equal(personOf(editor, members, 'acct_reader', workspace).person, members[1])
  const renamed = members.map(p => p.id === editor ? { ...p, name: 'New name' } : p)
  assert.equal(personOf(editor, renamed, 'acct_reader', workspace).name, 'New name')
})

test('restores distinguish the reader, another member and a former member', () => {
  const restore = (by: string) => personOf(by, members, 'acct_reader', workspace)
  assert.equal(restore('acct_reader').person, members[0])
  assert.equal(restore('acct_writer').name, 'Writer')
  assert.deepEqual(restore('acct_left'), { person: null, name: 'a former member', former: true })
})

test('the single reader keeps account attribution in a workspace that was never shared', () => {
  assert.equal(personOf('acct_writer', members, 'acct_reader').person, members[0])
  assert.equal(personOf('acct_writer', members, 'acct_reader', { id: 'workspace', isShared: false }).person, members[0])
})

test('an earlier member stays a former member after the reader is the only one left', () => {
  assert.deepEqual(personOf('acct_left', [members[0]!], 'acct_reader', workspace), { person: null, name: 'a former member', former: true })
})
