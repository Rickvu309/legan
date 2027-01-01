import assert from 'node:assert/strict'
import { test } from 'node:test'
import { holdsKey } from './keyShapes.ts'
import samples from './testing/keySamples.json' with { type: 'json' }

test('the Factory recognizes the same key shapes as the runner', () => {
  for (const { parts, flag } of samples) assert.equal(holdsKey(parts.join('')), flag, JSON.stringify(parts))
})

test('ordinary long descriptions', () => {
  const text = 'An ordinary example of a project description. '.repeat(1400)
  assert.equal(holdsKey(text), false)
})
