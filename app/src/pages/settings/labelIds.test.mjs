import test from 'node:test'
import assert from 'node:assert/strict'
import { newLabelId } from './labelIds.js'

test('a label made in Settings gets the next number when its id is taken', () => {
  assert.equal(newLabelId('Đối tác', []), 'doi-tac')
  assert.equal(newLabelId('Doi tac', [{ id: 'doi-tac' }]), 'doi-tac-2')
  assert.equal(newLabelId('Doi tac', [{ id: 'doi-tac' }, { id: 'doi-tac-2' }]), 'doi-tac-3')
  assert.equal(newLabelId('!!!', [{ id: 'label' }]), 'label-2')
})
