import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leavingBehind, memberAction, membershipError } from './membership.ts'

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
  assert.deepEqual([403, 404, 503].map(status => membershipError({ status })), ['You can’t make this change.', 'Membership unavailable.', 'Nothing changed. Try again.'])
})
