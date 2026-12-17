import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editorIdOf, ownerIdOf, personOf } from './documentPeople.js'

const people = [{ id: 'mv', name: 'Minh Quân Vũ' }, { id: 'ln', name: 'Lan Nguyen' }]

test('a document Legan made is owned and last edited by Legan', () => {
  const made = { owner: null, createdBy: 'legan', updatedBy: 'legan' }
  assert.equal(ownerIdOf(made), 'legan')
  assert.equal(editorIdOf(made), 'legan')
  assert.deepEqual(personOf(ownerIdOf(made), people, 'mv'), { person: { id: 'legan', name: 'Legan' }, name: 'Legan' })
})

test('only a real person id missing from people is a former member', () => {
  assert.equal(personOf('ln', people, 'mv').name, 'Lan Nguyen')
  assert.equal(personOf('gone', people, 'mv').name, 'a former member')
  assert.equal(personOf('gone', people, 'mv').former, true)
  assert.equal(personOf('acct_01ABC', people, 'mv').name, 'Minh Quân Vũ', 'the server’s account id is the signed-in person')
  assert.equal(personOf(null, people, 'mv').former, undefined)
})

test('the editor is the local editor, then the newest revision, then the server’s updatedBy, then the owner', () => {
  assert.equal(editorIdOf({ touched: 1, editor: 'ln', owner: 'mv' }), 'ln')
  assert.equal(editorIdOf({ owner: 'mv', revisions: [{ who: 'ln' }] }), 'ln')
  assert.equal(editorIdOf({ owner: 'mv', updatedBy: 'acct_1' }), 'acct_1')
  assert.equal(editorIdOf({ owner: 'mv' }), 'mv')
  assert.equal(editorIdOf({ owner: null, createdBy: 'legan' }), 'legan')
})
