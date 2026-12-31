import assert from 'node:assert/strict'
import { test } from 'node:test'
import { available } from './available.ts'
import * as teams from './teamState.ts'

test('the live workspace opens privacy before invitations and sharing beside others', () => {
  const alone = { workspaceInvites: false, workspace: { isShared: false }, people: [{}] }
  const shown = (state: typeof alone) => ['privateTeams', 'sharing', 'guests', 'following'].map(feature => available(feature, state))
  assert.deepEqual(shown(alone), [false, false, false, false])
  assert.deepEqual(shown({ ...alone, workspaceInvites: true }), [true, false, false, false])
  assert.deepEqual(shown({ ...alone, workspace: { isShared: true } }), [true, true, false, false])
  assert.deepEqual(shown({ ...alone, people: [{}, {}] }), [true, true, false, false])
})

const open = { access: 'open' as const, members: ['a', 'b'], lead: 'a', joined: true }
const privateTeam = { ...open, access: 'invite' as const }

test('an open team is managed by its lead, the Owner and Admins and anyone can join', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    assert.equal(teams.teamRights(open, 'a', role).manage, true)
    assert.equal(teams.teamRights(open, 'b', role).manage, role !== 'Member')
    assert.equal(teams.teamRights({ ...open, joined: false }, 'c', role).membership('c'), true)
    assert.equal(teams.teamRights(open, 'b', role).membership('c'), role !== 'Member')
    assert.equal(teams.teamRights(open, 'b', role).membership('a'), false)
  }
})

test('a private team is managed by its lead, the Owner inside it or its members when it has no lead', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    assert.equal(teams.teamRights(privateTeam, 'a', role).manage, true)
    const rights = teams.teamRights(privateTeam, 'b', role)
    assert.equal(rights.manage, role === 'Owner')
    assert.equal(rights.membership('b'), true)
    assert.equal(rights.membership('c'), role === 'Owner')
    assert.equal(rights.membership('a'), false)
    assert.equal(teams.teamRights({ ...privateTeam, lead: null }, 'b', role).manage, true)
    assert.equal(teams.teamRights({ ...privateTeam, lead: null, members: ['b'] }, 'b', role).membership('b'), false)
  }
})

test('only the Owner can join a private team from outside and the hidden list stays private', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    for (const team of [{ ...privateTeam, joined: false }, { access: 'invite' as const, joined: false }]) {
      const rights = teams.teamRights(team, 'c', role)
      assert.equal(rights.manage, false)
      assert.equal(rights.membership('a'), false)
      assert.equal(rights.membership('c'), role === 'Owner')
    }
  }
  assert.equal(teams.teamRights({ access: 'invite', joined: true }, 'c', 'Owner').membership('c'), false)
  assert.equal(teams.teamRights({ access: 'open', joined: false }, 'c', 'Owner').membership('c'), false)
})

test('closing an open team includes the person closing it and preserves its members', () => {
  assert.deepEqual(teams.teamRights(open, 'c', 'Admin').privacy, { access: 'invite', members: ['a', 'b', 'c'], joined: true })
  assert.deepEqual(teams.teamRights(open, 'a', 'Member').privacy, { access: 'invite' })
  assert.equal(teams.teamRights(open, 'b', 'Member').privacy, null)
})

test('the Owner sees the activity notice before joining and the last member knows how to leave', () => {
  const outside = { access: 'invite', joined: false }
  const owner = teams.teamRights(outside, 'c', 'Owner')
  assert.equal(owner.joinNotice, 'The team will see that you joined.')
  assert.equal(owner.visible, true)
  for (const role of ['Admin', 'Member'] as const) {
    assert.equal(teams.teamRights(outside, 'c', role).visible, false)
    assert.equal(teams.teamRights(outside, 'c', role).joinNotice, null)
  }
  const alone = teams.teamRights({ ...privateTeam, lead: null, members: ['b'] }, 'b', 'Member')
  assert.equal(alone.leaveReason, 'Add another member before leaving this private team.')
})
