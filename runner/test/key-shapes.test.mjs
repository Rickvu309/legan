import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import samples from '../../server/src/modules/factory/testing/keySamples.json' with { type: 'json' }
import { redact } from '../redact.mjs'

test('the runner recognizes the same key shapes as the Factory', () => {
  for (const { parts, flag } of samples) {
    const text = parts.join('')
    assert.equal(redact(text) !== text, flag, JSON.stringify(parts))
  }
})
