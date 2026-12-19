import assert from 'node:assert/strict'
import { test } from 'node:test'

test('throwaway proof: this test fails every time on purpose', () => {
  assert.fail('fails every time on purpose')
})
