import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mailAddress, sender } from './mail.ts'

test('both send confirmations use the reviewer’s name when the address is blank', () => {
  assert.equal(sender({ from: 'Reviewer', fromAddress: '' }), 'Reviewer')
  assert.equal(sender({ from: 'Reviewer', fromAddress: 'review@example.test' }), 'review@example.test')
})

test('the mail card puts brackets around an address only when shown', () => {
  assert.equal(mailAddress(''), '')
  assert.equal(mailAddress(undefined), '')
  assert.equal(mailAddress('review@example.test'), '<review@example.test>')
})
