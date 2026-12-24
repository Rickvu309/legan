import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followUpPick, startPick } from './pick.ts'

const known = {
  agentAccounts: [{ machine: 'desk', agent: 'codex', source: 'agac_1/1' }, { machine: 'laptop', agent: 'codex', source: 'agac_2/1' }, { machine: 'laptop', agent: 'claude', source: 'claude/mark/1' }],
} as const

test('what the person touched is sent as a pick with the account of the computer shown, and an untouched composer sends none', () => {
  assert.equal(startPick(known, null, 'laptop'), null)
  assert.deepEqual(startPick(known, { agent: 'claude', model: 'opus' }, 'laptop'), { source: 'claude/mark/1', model: 'opus' })
  assert.deepEqual(startPick(known, { agent: 'codex', model: null }, 'laptop'), { source: 'agac_2/1', model: null })
  assert.equal(startPick({}, { agent: 'codex', model: null }, 'laptop'), null)
})

test('a follow-up is a pick only when the person chose another model in the conversation, and it stays with its account', () => {
  const ran = { agent: 'claude', asked: 'opus', source: 'claude/mark/9' } as const
  assert.equal(followUpPick(known, { ran, sessionModel: null, machine: 'laptop' }), null)
  assert.equal(followUpPick(known, { ran, sessionModel: 'opus', machine: 'laptop' }), null)
  assert.deepEqual(followUpPick(known, { ran, sessionModel: 'haiku', machine: 'laptop' }), { source: 'claude/mark/9', model: 'haiku' })
  assert.deepEqual(followUpPick(known, { ran: { ...ran, source: null }, sessionModel: 'haiku', machine: 'laptop' }), { source: 'claude/mark/1', model: 'haiku' })
})
