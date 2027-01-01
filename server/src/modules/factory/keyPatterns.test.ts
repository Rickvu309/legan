import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyPatterns } from './keyShapes.ts'

test('the Factory and runner use the same key patterns and flags in order', async () => {
  const runner = await import(new URL('../../../../runner/redact.mjs', import.meta.url).href)
  assert.deepEqual(keyPatterns, runner.keyPatterns)
})
