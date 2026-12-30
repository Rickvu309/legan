import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invitationName, invitationWarning, needsName, ownerAlone, saysWhatTheySee } from './firstInvite.ts'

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

test('only a chosen name is offered for the first invitation', () => {
  for (const [name, email, expected] of [
    ['Studio.Lead', 'studio.lead@example.test', ''],
    ['STUDIO lead', 'studio_lead@example.test', ''],
    ['Studio-Lead', 'studio.lead@example.test', ''],
    ['Studio_Lead', 'STUDIO-LEAD@example.test', ''],
    ['Studio Lead', 'studiolead@example.test', ''],
    ['Studio', 'studio.lead@example.test', 'Studio'],
    ['Studio', 'studio+lead@example.test', 'Studio'],
    ['', 'studio@example.test', ''],
  ] as const) assert.equal(invitationName(name, email), expected)
})

test('the Owner confirms their name alone before the first invitation', () => {
  assert.equal(needsName(true, 0), true)
  assert.equal(needsName(true, 1), false)
  assert.equal(needsName(false, 0), false)
  assert.equal(needsName(true, null), false)
  assert.equal(needsName(true, -1), false)
})

test('an Owner alone again confirms their name in a previously shared workspace', () => {
  const workspace = { role: 'Owner', isShared: true }
  assert.equal(ownerAlone(workspace, alone), true)
  assert.equal(ownerAlone(workspace, { ...alone, people: [...alone.people, { id: 'hp' }] }), false)
  assert.equal(ownerAlone({ ...workspace, role: 'Admin' }, alone), false)
})

test('the first invitation explains earlier work and personal chats', () => {
  assert.match(invitationWarning, /earlier work/)
  assert.match(invitationWarning, /projects, issues and documents they can open/)
  assert.match(invitationWarning, /Your own chats with Legan stay with you/)
})
