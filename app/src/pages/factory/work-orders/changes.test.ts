import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toWorking } from './toWorking.ts'

test('dragging to Working suggests a reload for an unknown stage and Build for a ready order', () => {
  assert.equal(toWorking('WO-7', 'ready'), 'Open WO-7 and press Build to start it.')
  assert.equal(toWorking('WO-7', 'closed'), 'Open WO-7 and press Build again to start it.')
  assert.equal(toWorking('WO-7', 'newer_stage' as never), 'WO-7 is in a stage this page doesn’t know. Reload the page.')
})
