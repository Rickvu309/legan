import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canInvite, hasMemberAddress, leavingBehind, memberAction, memberContact, membershipError, roleWords } from './membership.ts'

test('the Owner keeps the role and other people can leave on their own row', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const me = role === 'Owner' ? 'mv' : 'joined'
    assert.equal(memberAction(role, me, 'mv'), 'none')
    assert.equal(memberAction(role, me, me), role === 'Owner' ? 'none' : 'leave')
    assert.equal(memberAction(role, me, 'other'), role === 'Member' ? 'none' : 'manage')
  }
})

test('departure names the teams and projects losing their lead and private teams losing their last member', () => {
  const result = leavingBehind('a', [
    { name: 'Studio', access: 'invite', lead: 'a', members: ['a'] },
    { name: 'Operations', access: 'invite', lead: 'a', members: ['b', 'a'] },
    { name: 'Open', access: 'open', lead: null, members: ['a'] },
    { name: 'Review', access: 'invite', lead: null, members: ['a'] },
    { name: 'Other', access: 'invite', lead: 'b', members: ['b'] },
  ], [{ name: 'Launch', lead: 'a' }, { name: 'Archive', lead: null }])
  assert.deepEqual(result, { teams: ['Studio', 'Operations'], projects: ['Launch'], empty: ['Studio', 'Review'] })
})

test('each membership refusal has a short explanation', () => {
  assert.deepEqual([403, 404, 503].map(status => membershipError({ status })), ['You can’t make this change.', 'Member not found. Reload the page.', 'Nothing changed. Try again.'])
})

test('a colleague with only a name appears in Members, search, CSV, profile and access', () => {
  const person = { name: 'Mai' }
  const contact = memberContact(person)
  assert.equal(contact.detail, '')
  assert.equal(contact.matches('mai'), true)
  assert.equal(contact.matches('other'), false)
  assert.deepEqual([person.name, contact.email], ['Mai', ''])
  assert.equal(contact.profile, '')
  assert.equal(contact.email, '')
  assert.equal(contact.canCopy, false)
})

test('Members can leave and only Owners and Admins can invite or manage other people', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const state = { workspace: { role }, workspaceInvites: true } as Parameters<typeof canInvite>[0]
    assert.equal(canInvite(state), role !== 'Member')
    assert.equal(canInvite({ ...state, workspaceInvites: false }), false)
    assert.equal(memberAction(role, 'me', 'other'), role === 'Member' ? 'none' : 'manage')
  }
})

test('the invite window checks known addresses even with a name-only member first', () => {
  const people = [{ name: 'Colleague' }, { name: 'Owner', email: 'Owner@example.test' }]
  assert.equal(hasMemberAddress(people, 'new@example.test'), false)
  assert.equal(hasMemberAddress(people, 'owner@example.test'), true)
})

test('a refused Factory change says why in plain words', () => {
  assert.equal(membershipError({ status: 403, code: 'factory_closed' }), 'Members of this workspace can’t have Factory yet.')
  assert.equal(membershipError({ status: 400, code: 'factory_for_members' }), 'The Owner and Admins always have Factory.')
})

test('an Admin manages people and teams, and only the Owner changes workspace settings', () => {
  assert.equal(roleWords('Admin'), 'Can invite people, change roles, remove members and manage teams.')
  assert.match(roleWords('Owner')!, /Only the Owner changes workspace settings/)
  for (const role of ['Admin', 'Member', 'Guest']) assert.doesNotMatch(roleWords(role)!, /settings/, role)
  assert.match(roleWords('Member')!, /open teams/)
})
