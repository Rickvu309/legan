import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saysWhatTheySee } from './firstInvite.ts'

const alone = { people: [{ id: 'td' }], me: 'td' }

test('before somebody joins, the invitation of a Member or an Admin says what they can see', () => {
  for (const role of ['Member', 'Admin'] as const) assert.equal(saysWhatTheySee({ ...alone, role }), true)
})

test('the invitation of a Guest leaves it out', () => {
  assert.equal(saysWhatTheySee({ ...alone, role: 'Guest' }), false)
})

test('once somebody else is in the workspace, no invitation says it', () => {
  for (const role of ['Member', 'Admin', 'Guest'] as const) assert.equal(saysWhatTheySee({ people: [{ id: 'td' }, { id: 'hp' }], me: 'td', role }), false)
})
