import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followUpPick, startPick } from './pick.ts'

test('what the person touched is sent as a pick, with a computer only when they chose one, and an untouched composer sends none', () => {
  assert.equal(startPick(null), null)
  assert.deepEqual(startPick({ agent: 'claude', model: 'opus' }), { agent: 'claude', model: 'opus' })
  assert.deepEqual(startPick({ agent: 'codex', model: null, machine: 'laptop' }), { agent: 'codex', model: null, machine: 'laptop' })
})

test('a follow-up is a pick only when the person chose another model in the conversation, and it stays with its account', () => {
  const ran = { agent: 'claude', asked: 'opus', source: 'claude/mark/9' } as const
  assert.equal(followUpPick(ran, null), null)
  assert.equal(followUpPick(ran, 'opus'), null)
  assert.deepEqual(followUpPick(ran, 'haiku'), { source: 'claude/mark/9', model: 'haiku' })
  assert.deepEqual(followUpPick({ ...ran, source: null }, 'haiku'), { agent: 'claude', model: 'haiku' })
})
