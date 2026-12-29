import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hubRefusal } from './hubUse.ts'

test('a hub is refused for Grok Build with a sentence that names both, and never for Claude Code or Codex', () => {
  assert.deepEqual(hubRefusal('grok/hub/mach_1'), { reason: 'hub_not_for_agent', error: 'Grok Build can’t use a hub yet. Choose another account for it, then send this again.' })
  assert.deepEqual(['claude/hub/mach_1', 'codex/hub/mach_1'].map(hubRefusal), [null, null])
})

test('an account that is not on a hub is never refused by this rule', () => {
  assert.deepEqual([null, undefined, '', 'grok/mark/one', 'grok/shared', 'agac_1/1'].map(hubRefusal), [null, null, null, null, null, null])
})
