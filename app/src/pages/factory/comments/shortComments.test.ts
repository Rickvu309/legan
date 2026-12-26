import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactoryComment } from '../../../../../shared/index.ts'
import { newestOf, writesIn } from './shortComments.ts'

const comment = (id: string, ...at: string[]): FactoryComment =>
  ({ id, project: 'p', on: { kind: 'requirement', id: 'r' }, quote: null, messages: at.map((when, i) => ({ id: `${id}-${i}`, by: 'mv', text: 'Yes.', at: when })), resolvedAt: null, resolvedBy: null, createdAt: at[0]! })

test('the newest comment is the one with the last message, wherever it began', () => {
  assert.equal(newestOf([comment('a', '2027-01-01', '2027-01-09'), comment('b', '2027-01-05')]), 'a')
  assert.equal(newestOf([]), null)
})

test('an unsent answer or an unsent change belongs to its own comment only', () => {
  assert.equal(writesIn({ 'factory:reply:c-1': 'Half an' }, 'c-1'), true)
  assert.equal(writesIn({ 'factory:comment-edit:c-1:m-1': 'Half a' }, 'c-1'), true)
  assert.equal(writesIn({ 'factory:reply:c-12': 'Half an', 'factory:comment-edit:c-12:m-1': 'Half a' }, 'c-1'), false)
})
