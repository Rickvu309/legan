import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPasted, tableOf } from './paste.ts'

test('each line is one piece of feedback, without its bullet', () => {
  const { rows, asTable } = readPasted('- The export is empty\n\n2. Add dark mode\r\nHello, world', 'Email')
  assert.equal(asTable, false)
  assert.deepEqual(rows.map(row => [row.n, row.item.text, row.item.source]), [[1, 'The export is empty', 'Email'], [2, 'Add dark mode', 'Email'], [3, 'Hello, world', 'Email']])
})

test('a CSV with a head row fills the fields, keeps commas, quotes and line breaks in a cell', () => {
  const { rows, asTable } = readPasted('\uFEFFEmail,Feedback,Type,Date,Source\nlan@example.com,"It is ""slow"", and\nit stops",Bug,2027-01-05,\n,,,\nbo@example.com,,question,2027-01-06,Call\n', 'Survey')
  assert.equal(asTable, true)
  assert.deepEqual(rows[0]!.item, { title: 'It is "slow", and', text: 'It is "slow", and\nit stops', from: 'lan@example.com', source: 'Survey', type: 'bug', receivedAt: '2027-01-05T12:00:00.000Z' })
  assert.deepEqual([rows.length, rows[1]!.problem], [2, 'No text'])
})

test('cells copied from a spreadsheet and semicolons work too, and a date nobody can read is said', () => {
  assert.equal(readPasted('title\ttext\nSlow\tIt is slow').rows[0]!.item.title, 'Slow')
  assert.equal(readPasted('text;date\nSlow;5/1/27').rows[0]!.problem, 'Write the date as 2027-01-31')
})

test('it stops at 200 and says how many are left', () => {
  const { rows, skipped } = readPasted(Array.from({ length: 230 }, (_, i) => `line ${i}`).join('\n'))
  assert.deepEqual([rows.length, skipped], [200, 30])
})

test('a quote that never closes keeps the rest as one cell', () => {
  assert.deepEqual(tableOf('a,"b\nc', ','), [['a', 'b\nc']])
})

test('the feedback preview checks calendar days before applying time offsets', () => {
  const { rows } = readPasted('text,date\nOne,2027-02-29\nTwo,2028-2-29\nThree,2027-04-31T10:00:00Z\nFour,2028-02-29T01:00:00+07:00')
  assert.deepEqual(rows.map(row => [row.problem, row.item.receivedAt]), [
    ['Write the date as 2027-01-31', null],
    [null, '2028-02-29T12:00:00.000Z'],
    ['Write the date as 2027-01-31', null],
    [null, '2028-02-28T18:00:00.000Z'],
  ])
})
