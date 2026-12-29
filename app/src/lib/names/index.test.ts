import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstNameAfter, nameFromAddress } from './index.ts'

test('a mail address reads as a name, with a space for each dot, dash and underscore', () => {
  for (const [address, name] of [
    ['linh@example.com', 'Linh'],
    ['an.nguyen@example.com', 'An Nguyen'],
    ['mai-anh_tran@example.com', 'Mai Anh Tran'],
    ['.an..nguyen.@example.com', 'An Nguyen'],
    ['an2@example.com', 'An2'],
    ['', 'Me'],
    [null, 'Me'],
  ] as const) assert.equal(nameFromAddress(address), name, String(address))
})

test('a changed full name keeps the first name while it is still a word of it, in its new spelling', () => {
  for (const [name, first, next, expected] of [
    ['Linh Tran', 'Linh', 'Linh Trần', 'Linh'],
    ['An Nguyen', 'An', 'Nguyễn Văn An', 'An'],
    ['Tran Thi Dao', 'Dao', 'Trần Thị Đào', 'Đào'],
    ['linh tran', undefined, 'Trần LINH', 'LINH'],
    ['An.nguyen', 'An.nguyen', 'Nguyễn Văn An', 'An'],
    ['An.nguyen', 'An.nguyen', 'An Nguyen', 'An'],
    ['Mai-Anh Vu', 'Mai-Anh', 'Vũ Mai-Anh', 'Mai-Anh'],
  ] as const) assert.equal(firstNameAfter({ name, first }, next), expected, next)
})

test('a full name without the first name of before takes its first word', () => {
  assert.equal(firstNameAfter({ name: 'Linh Tran', first: 'Linh' }, 'Mai Anh Vu'), 'Mai')
  assert.equal(firstNameAfter({ name: 'An Nguyen', first: 'An' }, '  Anh Nguyen '), 'Anh')
})
