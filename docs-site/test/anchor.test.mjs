import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorId } from '../src/client/anchor.ts'

test('a literal percent sign in a guide anchor stays part of the heading ID', () => {
  assert.equal(anchorId('#50%'), '50%')
})

test('an incomplete UTF-8 sequence leaves the whole guide anchor as written', () => {
  assert.equal(anchorId('#%E0%A4'), '%E0%A4')
  assert.equal(anchorId('#part%201%'), 'part%201%')
})

test('a Vietnamese heading has the same ID in plain and encoded guide links', () => {
  const id = 'hướng-dẫn'
  assert.equal(anchorId('#' + id), id)
  assert.equal(anchorId('#' + encodeURIComponent(id)), id)
})
