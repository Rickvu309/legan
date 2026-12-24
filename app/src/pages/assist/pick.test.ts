import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followUpPick, startPick } from './pick.ts'

test('what the person touched is always sent as a pick, also when no account for it is known, and an untouched composer sends none', () => {
  assert.equal(startPick(null), null)
  assert.deepEqual(startPick({ agent: 'claude', model: 'opus' }), { agent: 'claude', model: 'opus' })
  assert.deepEqual(startPick({ agent: 'codex', model: null }), { agent: 'codex', model: null })
})

const ran = { agent: 'claude', asked: 'opus', source: 'claude/mark/9' } as const

test('a follow-up is a pick only when the person chose another model in the conversation, and it stays with its account', () => {
  assert.equal(followUpPick(ran, null), null)
  assert.equal(followUpPick(ran, 'opus'), null)
  assert.deepEqual(followUpPick(ran, 'haiku'), { source: 'claude/mark/9', model: 'haiku' })
  assert.deepEqual(followUpPick({ ...ran, source: null }, 'haiku'), { agent: 'claude', model: 'haiku' })
})

test('a program chosen on the issue after its last run is the one the next message uses, not the account of that run', () => {
  assert.deepEqual(followUpPick(ran, 'gpt-6-luna', { agent: 'codex', model: 'gpt-6-luna' }), { agent: 'codex', model: 'gpt-6-luna' })
  assert.deepEqual(followUpPick(ran, 'haiku', { agent: 'claude', model: 'haiku' }), { source: 'claude/mark/9', model: 'haiku' })
  assert.deepEqual(followUpPick(ran, null, { agent: 'claude', model: 'haiku' }), { source: 'claude/mark/9', model: 'haiku' })
  assert.equal(followUpPick(ran, 'opus', { agent: 'claude', model: 'opus' }), null)
  assert.deepEqual(followUpPick(null, null, { agent: 'codex', model: null }), { agent: 'codex', model: null })
})
