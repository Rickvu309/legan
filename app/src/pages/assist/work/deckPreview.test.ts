import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewSteps } from './deckPreview.ts'

test('a follow-up waits for its own first slide step before asking for a preview', () => {
  const previous = { run: 'first', steps: 4 }
  assert.equal(previewSteps('first', previous), 4)
  assert.equal(previewSteps('next', previous), 0)
  assert.equal(previewSteps('next', { run: 'next', steps: 1 }), 1)
})
