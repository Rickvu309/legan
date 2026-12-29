import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameFromAddress } from './index.ts'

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
