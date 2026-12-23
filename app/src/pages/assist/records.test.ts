import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findRecords, type FoundRecord } from './records.ts'

const record = (key: string, title: string, kind = 'Requirement', project = 'a'): FoundRecord => ({
  id: key, key, title, kind, project, to: `/${key}`, icon: '', words: () => '', place: project === 'a' ? 'Client portal' : 'Payroll', done: false, lead: null,
  created: '2027-01-10T08:00:00.000Z', updated: '2027-01-10T08:00:00.000Z',
})
const records = [
  record('REQ-10', 'Export invoices'), record('REQ-1', 'Nhắc hạn thanh toán'), record('REQ-2', 'Đối soát', 'Requirement', 'b'),
  record('WO-1', 'Send the reminder', 'Work order'), record('WO-11', 'Reminder table', 'Work order', 'b'), record('BP-1', 'Uses REQ 1 rules', 'Blueprint'),
]
const keys = (q: string, project: string | null = null) => findRecords({ project, records, commands: [], shortcuts: [] }, q).map(one => one.record.key)

test('a key is found however it is typed, and the whole key comes first', () => {
  for (const q of ['REQ-1', 'req1', 'req 1', 'Req-1 ']) assert.equal(keys(q)[0], 'REQ-1', q)
  assert.deepEqual(keys('wo 1'), ['WO-1', 'WO-11'])
  assert.deepEqual(keys('req1'), ['REQ-1', 'REQ-10'])
})

test('Vietnamese matches with and without accents', () => {
  for (const q of ['nhac han', 'nhắc hạn', 'thanh toan nhac']) assert.deepEqual(keys(q), ['REQ-1'], q)
  assert.deepEqual(keys('doi soat'), ['REQ-2'])
})

test('records of the open project come first, but not before a whole key', () => {
  assert.deepEqual(keys('reminder', 'b'), ['WO-11', 'WO-1'])
  assert.deepEqual(keys('reminder', 'a'), ['WO-1', 'WO-11'])
  assert.equal(keys('wo1', 'b')[0], 'WO-1')
})

test('nothing typed, nothing found', () => {
  assert.deepEqual(keys('  '), [])
  assert.deepEqual(findRecords(null, 'req'), [])
})
