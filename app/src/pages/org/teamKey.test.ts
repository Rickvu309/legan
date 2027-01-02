import test from 'node:test'
import assert from 'node:assert/strict'
import { teamKey } from './teamKey.ts'

test('a team identifier keeps the letters under the accents', () => {
  assert.equal(teamKey('Đội'), 'DOI')
  assert.equal(teamKey('Đội bán hàng'), 'DOI')
  assert.equal(teamKey('Kế toán'), 'KET')
  assert.equal(teamKey('Kế toán'.normalize('NFD')), 'KET')
})

test('a team identifier is the first three letters of the name', () => {
  assert.equal(teamKey('Client Advisory'), 'CLI')
  assert.equal(teamKey('R & D team'), 'RDT')
  assert.equal(teamKey('IT'), 'IT')
  assert.equal(teamKey('市场部'), '')
})
