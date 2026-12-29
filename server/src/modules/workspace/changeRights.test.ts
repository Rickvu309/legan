import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { entersTeam, membershipRule, membershipWrite, profileWrite, projectWrite as projectDecision, teamFeedWrite, teamWrite as teamDecision, viewWrite } from './changeRights.ts'
import { placesOf } from './reading.ts'

const me = newId('acct')
const other = newId('acct')
const third = newId('acct')
const owner = newId('acct')
const storedOwner = 'mv'
const refused = { kind: 'refused', as: 'forbidden' } as const
const missing = { kind: 'refused', as: 'missing' } as const
const roles = ['Owner', 'Admin', 'Member', 'Guest'] as const
type Role = typeof roles[number]

const actor = (role: Role | null) => ({ workspace: role === 'Owner' ? me : owner, person: me, role, sole: false })
const allowed = (fields: Record<string, unknown>) => ({ kind: 'allowed', fields })

type RoleCase = [actor: Role | null, target: Role | null, to: Role | null, result: 'yes' | 'forbidden' | 'missing']

const roleCases: RoleCase[] = [
  ['Owner', null, 'Admin', 'yes'],
  ['Owner', null, 'Member', 'yes'],
  ['Owner', null, 'Guest', 'yes'],
  ['Owner', 'Admin', 'Member', 'yes'],
  ['Owner', 'Member', 'Admin', 'yes'],
  ['Owner', 'Member', 'Guest', 'yes'],
  ['Owner', 'Guest', 'Member', 'yes'],
  ['Owner', 'Admin', null, 'yes'],
  ['Owner', 'Member', null, 'yes'],
  ['Owner', 'Guest', null, 'yes'],
  ['Admin', null, 'Admin', 'yes'],
  ['Admin', null, 'Member', 'yes'],
  ['Admin', null, 'Guest', 'yes'],
  ['Admin', 'Admin', 'Member', 'yes'],
  ['Admin', 'Member', 'Admin', 'yes'],
  ['Admin', 'Member', 'Guest', 'yes'],
  ['Admin', 'Guest', 'Admin', 'yes'],
  ['Admin', 'Guest', 'Member', 'yes'],
  ['Admin', 'Admin', null, 'yes'],
  ['Admin', 'Member', null, 'yes'],
  ['Admin', 'Guest', null, 'yes'],
  ['Admin', 'Owner', 'Admin', 'forbidden'],
  ['Admin', 'Owner', 'Member', 'forbidden'],
  ['Admin', 'Owner', null, 'forbidden'],
  ['Admin', null, 'Owner', 'forbidden'],
  ['Admin', 'Admin', 'Owner', 'forbidden'],
  ['Admin', 'Member', 'Owner', 'forbidden'],
  ['Admin', 'Guest', 'Owner', 'forbidden'],
  ['Member', null, 'Member', 'forbidden'],
  ['Owner', null, 'Owner', 'forbidden'],
  ['Owner', 'Admin', 'Owner', 'forbidden'],
  ['Owner', 'Member', 'Owner', 'forbidden'],
  ['Member', 'Owner', 'Member', 'forbidden'],
  ['Member', 'Admin', null, 'forbidden'],
  ['Member', 'Member', null, 'forbidden'],
  ['Member', 'Member', 'Admin', 'forbidden'],
  ['Member', 'Guest', 'Member', 'forbidden'],
  ['Member', 'Guest', null, 'forbidden'],
  ['Guest', null, 'Member', 'missing'],
  ['Guest', 'Member', 'Admin', 'missing'],
  ['Guest', 'Member', null, 'missing'],
  [null, null, 'Member', 'missing'],
  [null, 'Member', 'Admin', 'missing'],
  [null, 'Owner', null, 'missing'],
  ['Owner', null, null, 'missing'],
  ['Admin', null, null, 'missing'],
]

for (const [who, target, to, result] of roleCases) {
  test(`role change by ${who ?? 'nobody'}: ${target ?? 'nobody'} to ${to ?? 'nobody'} is ${result}`, () => {
    const expected = result === 'yes' ? allowed({ role: to }) : result === 'missing' ? missing : refused
    assert.deepEqual(membershipRule(actor(who), target && { person: other, role: target }, to), expected)
  })
}

test('nobody raises their own role to Owner or beyond their rights', () => {
  for (const [role, to] of [['Admin', 'Owner'], ['Member', 'Owner'], ['Member', 'Admin']] as const) {
    assert.deepEqual(membershipRule(actor(role), { person: me, role }, to), refused)
  }
  assert.deepEqual(membershipRule(actor('Guest'), { person: me, role: 'Guest' }, 'Member'), missing)
})

test('everybody but the Owner may leave the workspace by themselves', () => {
  for (const role of ['Admin', 'Member', 'Guest'] as const) {
    assert.deepEqual(membershipRule(actor(role), { person: me, role }, null), allowed({ role: null }))
    assert.deepEqual(membershipWrite(actor(role), { person: me, role }, null), allowed({ role: null }))
  }
  for (const to of [null, 'Admin', 'Member', 'Guest'] as const) {
    for (const sole of [false, true]) assert.deepEqual(membershipRule({ ...actor('Owner'), sole }, { person: me, role: 'Owner' }, to), refused)
  }
})

test('no one joins as a Guest and no role becomes Guest', () => {
  for (const who of ['Owner', 'Admin'] as const) {
    for (const sole of [false, who === 'Owner']) {
      const by = { ...actor(who), sole }
      assert.deepEqual(membershipWrite(by, null, 'Guest'), refused)
      assert.deepEqual(membershipWrite(by, { person: other, role: 'Member' }, 'Guest'), refused)
      assert.deepEqual(membershipWrite(by, null, 'Member'), allowed({ role: 'Member' }))
      assert.deepEqual(membershipWrite(by, { person: other, role: 'Guest' }, null), allowed({ role: null }))
    }
  }
  for (const who of ['Guest', null] as const) assert.deepEqual(membershipWrite(actor(who), null, 'Guest'), missing)
})

const open = { name: 'Design', lead: null, members: [other], access: 'open' }
const legacy = { name: 'Design', lead: null, members: [other] }
const closed = { ...open, access: 'invite' }
const mine = { ...closed, members: [other, me] }
const patch = (data: Record<string, unknown>) => ({ op: 'patch', data }) as const
const put = (data: Record<string, unknown>) => ({ op: 'put', data }) as const
const remove = { op: 'delete' } as const
const empty = { issues: false, projects: false }

function teamWrite(by: Parameters<typeof teamDecision>[0], stored: Parameters<typeof teamDecision>[2], change: Parameters<typeof teamDecision>[3], holds = empty, id = 'studio') {
  return teamDecision(by, id, stored, change, holds)
}

function projectWrite(by: Parameters<typeof projectDecision>[0], stored: Parameters<typeof projectDecision>[1], change: Parameters<typeof projectDecision>[2], places: Parameters<typeof projectDecision>[3], holds = { issues: false }) {
  return projectDecision(by, stored, change, places, holds)
}

test('an Owner alone sends every change through as it is', () => {
  const alone = { workspace: me, person: me, role: 'Owner', sole: true } as const
  const odd = { name: 'Design', members: 'unknown' }
  for (const stored of [null, legacy, closed, odd]) {
    for (const change of [put(legacy), put(odd), patch({ access: 'odd' }), patch({ members: [] })]) {
      assert.deepEqual(teamWrite(alone, stored, change), allowed(change.data))
      assert.deepEqual(projectWrite(alone, stored, change, new Map()), allowed(change.data))
    }
    assert.deepEqual(teamWrite(alone, stored, remove, { issues: true, projects: true }), allowed({}))
    assert.deepEqual(projectWrite(alone, stored, remove, new Map()), allowed({}))
  }
})

const profile = { id: me, name: 'Sam Lee', first: 'Lee', initials: 'SL', title: 'Editor', color: 'blue', username: 'sam', email: 'sam@example.com', role: 'Member', teams: ['open'] }

test('a person changes only their own profile', () => {
  const { teams: _teams, ...taken } = profile
  for (const role of roles) {
    const by = actor(role)
    for (const data of [{ name: 'Sam Roe', first: 'Roe', initials: 'SR' }, { title: 'Lead' }, { color: 'red' }, { username: 'roe' }]) {
      assert.deepEqual(profileWrite(by, me, profile, patch(data)), allowed(data))
      assert.deepEqual(profileWrite(by, me, profile, put({ ...profile, ...data })), allowed({ ...profile, ...data }))
      assert.deepEqual(profileWrite(by, other, profile, patch(data)), role === 'Guest' ? missing : refused)
      assert.deepEqual(profileWrite(by, other, null, patch(data)), missing)
    }
    for (const data of [{ email: 'new@example.com' }, { role: 'Admin' }, { title: 'Lead', role: 'Admin' }, { name: 'Sam Roe', email: 'new@example.com' }]) {
      assert.deepEqual(profileWrite(by, me, profile, patch(data)), refused)
    }
    assert.deepEqual(profileWrite(by, me, profile, put(taken)), allowed(profile))
    assert.deepEqual(profileWrite(by, me, profile, put({ ...profile, teams: [] })), allowed(profile))
    assert.deepEqual(profileWrite(by, me, profile, patch({ teams: [], title: 'Lead' })), allowed({ title: 'Lead' }))
    assert.deepEqual(profileWrite(by, me, profile, remove), refused)
    assert.deepEqual(profileWrite(by, me, { name: 'Sam Lee' }, remove), refused)
  }
  assert.deepEqual(profileWrite(actor(null), me, profile, patch({ title: 'Lead' })), missing)
  const alone = { workspace: me, person: me, role: 'Owner', sole: true } as const
  assert.deepEqual(profileWrite(alone, other, null, put(profile)), allowed(profile))
})

test('the Owner and an Admin manage an open team', () => {
  for (const role of ['Owner', 'Admin'] as const) {
    const by = actor(role)
    assert.deepEqual(teamWrite(by, open, patch({ name: 'New' })), allowed({ name: 'New', access: 'open' }))
    assert.deepEqual(teamWrite(by, legacy, patch({ name: 'New' })), allowed({ name: 'New' }))
    assert.deepEqual(teamWrite(by, open, patch({ members: [third] })), allowed({ members: [third], access: 'open' }))
    assert.deepEqual(teamWrite(by, open, put({ ...legacy, lead: other })), allowed({ ...open, lead: other }))
    assert.deepEqual(teamWrite(by, open, remove), allowed({}))
  }
})

test('whoever creates a team is in it', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    for (const access of ['open', 'invite']) {
      for (const place of [{ members: [me] }, { members: [other, me] }, { members: [], lead: me }]) {
        const team = { ...open, ...place, access }
        assert.deepEqual(teamWrite(actor(role), null, put(team)), allowed(team))
      }
      assert.deepEqual(teamWrite(actor(role), null, put({ ...open, access })), refused)
    }
    assert.deepEqual(teamWrite(actor(role), null, put({ ...legacy, members: [me] })), refused)
  }
  for (const role of ['Guest', null] as const) assert.deepEqual(teamWrite(actor(role), null, put({ ...open, members: [me] })), missing)
})

test('an open team becomes private only by someone who stays in it', () => {
  const joined = { ...open, members: [other, me] }
  for (const role of ['Owner', 'Admin'] as const) {
    const by = actor(role)
    assert.deepEqual(teamWrite(by, joined, patch({ access: 'invite' })), allowed({ access: 'invite' }))
    assert.deepEqual(teamWrite(by, { ...open, lead: me }, patch({ access: 'invite' })), allowed({ access: 'invite' }))
    assert.deepEqual(teamWrite(by, open, patch({ access: 'invite', members: [other, me] })), allowed({ access: 'invite', members: [other, me] }))
    assert.deepEqual(teamWrite(by, open, patch({ access: 'invite' })), refused)
    assert.deepEqual(teamWrite(by, joined, patch({ access: 'invite', members: [other] })), refused)
  }
  assert.deepEqual(teamWrite(actor('Member'), joined, patch({ access: 'invite' })), refused)
})

test('the Owner adds themselves to a private team before changing it', () => {
  const by = actor('Owner')
  assert.deepEqual(teamWrite(by, closed, patch({ members: [other, me] })), allowed({ members: [other, me], access: 'invite' }))
  const changes = [{ access: 'open' }, { name: 'New' }, { members: [me] }, { members: [other, me, third] }, { members: [other, me], name: 'New' }, { members: [other, me], access: 'open' }, { lead: me }]
  for (const data of changes) assert.deepEqual(teamWrite(by, closed, patch(data)), refused, JSON.stringify(data))
  assert.deepEqual(teamWrite(by, closed, remove), refused)
  for (const data of [{ access: 'open' }, { name: 'New' }, { members: [other, me, third] }]) {
    assert.deepEqual(teamWrite(by, mine, patch(data)), allowed({ access: 'invite', ...data }))
  }
  assert.deepEqual(teamWrite(by, mine, remove), allowed({}))
})

test('a private team stays missing for an Admin, a Member and a Guest outside it', () => {
  const changes = [patch({ name: 'New' }), patch({ access: 'open' }), patch({ members: [other, me] }), patch({ lead: me }), put(open), put({ ...open, members: [me] }), patch({ access: 'odd' }), remove]
  for (const role of ['Admin', 'Member', 'Guest', null] as const) {
    for (const change of changes) {
      assert.deepEqual(teamWrite(actor(role), closed, change), missing)
      if (change.op !== 'put') assert.deepEqual(teamWrite(actor(role), null, change), missing)
    }
  }
})

const full = [{ issues: true, projects: false }, { issues: false, projects: true }, { issues: true, projects: true }]

test('a private team with issues stays', () => {
  assert.deepEqual(teamWrite(actor('Owner'), mine, remove, { issues: true, projects: false }), refused)
})

test('a private team with projects stays', () => {
  assert.deepEqual(teamWrite(actor('Owner'), mine, remove, { issues: false, projects: true }), refused)
})

test('an empty private team can be deleted from inside', () => {
  assert.deepEqual(teamWrite(actor('Owner'), mine, remove, empty), allowed({}))
})

test('an open team can be deleted with its issues and projects', () => {
  for (const role of ['Owner', 'Admin'] as const) {
    for (const holds of full) assert.deepEqual(teamWrite(actor(role), open, remove, holds), allowed({}))
  }
})

test('what a private team holds changes no answer outside it', () => {
  for (const role of ['Admin', 'Member', 'Guest', null] as const) {
    for (const holds of [empty, ...full]) assert.deepEqual(teamWrite(actor(role), closed, remove, holds), missing)
  }
})

const led = { ...mine, lead: other }

test('a member of a private team with a lead can only leave it', () => {
  for (const role of ['Admin', 'Member'] as const) {
    const by = actor(role)
    assert.deepEqual(teamWrite(by, led, patch({ members: [other] })), allowed({ members: [other], access: 'invite' }))
    for (const change of [
      patch({ name: 'New' }), patch({ access: 'open' }), patch({ members: [other, me, third] }), patch({ members: [me] }), patch({ lead: me }), patch({ lead: null }),
      patch({ members: [other], name: 'New' }), patch({ members: [other], access: 'open' }), remove,
    ]) assert.deepEqual(teamWrite(by, led, change), refused)
  }
  assert.deepEqual(teamWrite(actor('Owner'), led, patch({ name: 'New' })), allowed({ name: 'New', access: 'invite' }))
})

test('the members of a private team without a lead manage it', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    for (const lead of [null, undefined, '', 7]) {
      const team = { ...mine, lead }
      for (const data of [{ name: 'New' }, { access: 'open' }, { members: [other, me, third] }, { members: [me] }, { lead: other }]) {
        assert.deepEqual(teamWrite(actor(role), team, patch(data)), allowed({ access: 'invite', ...data }))
      }
      assert.deepEqual(teamWrite(actor(role), team, remove), allowed({}))
      for (const holds of full) assert.deepEqual(teamWrite(actor(role), team, remove, holds), refused)
    }
  }
})

test('a lead manages their team, open or private', () => {
  for (const role of ['Admin', 'Member'] as const) {
    for (const team of [{ ...open, lead: me }, { ...open, lead: me, members: [other, me] }, { ...closed, lead: me }, { ...mine, lead: me }]) {
      const by = actor(role)
      for (const data of [{ name: 'New', color: 'blue' }, { members: [other, me, third] }, { access: 'open' }, { access: 'invite' }, { lead: other, members: [other, me] }]) {
        assert.deepEqual(teamWrite(by, team, patch(data)), allowed({ access: team.access, ...data }))
      }
      assert.deepEqual(teamWrite(by, team, remove), allowed({}))
    }
  }
})

test('a Member who leads an open team deletes it only once it holds nothing', () => {
  for (const holds of full) assert.deepEqual(teamWrite(actor('Member'), { ...open, lead: me }, remove, holds), refused)
})

test('a private team never ends with nobody in it', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const by = actor(role)
    for (const team of [{ ...closed, members: [me] }, mine, { ...closed, members: [me], lead: me }]) {
      assert.deepEqual(teamWrite(by, team, patch({ members: [], lead: null })), refused)
    }
    assert.deepEqual(teamWrite(by, { ...open, members: [me] }, patch({ members: [] })), allowed({ members: [], access: 'open' }))
  }
  assert.deepEqual(teamWrite(actor('Owner'), { ...closed, members: [] }, patch({ members: [me] })), allowed({ members: [me], access: 'invite' }))
})

test('a lead leaves a team only after another lead who is in it', () => {
  for (const team of [{ ...open, members: [other, me], lead: me }, { ...mine, lead: me }, { ...closed, lead: me }]) {
    for (const role of ['Owner', 'Admin', 'Member'] as const) {
      const by = actor(role)
      for (const lead of [null, third]) assert.deepEqual(teamWrite(by, team, patch({ members: [other], lead })), refused)
      assert.deepEqual(teamWrite(by, team, patch({ members: [other], lead: other })), allowed({ members: [other], lead: other, access: team.access }))
      if (team.members.includes(me)) assert.deepEqual(teamWrite(by, team, patch({ members: [other] })), refused)
    }
  }
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    assert.deepEqual(teamWrite(actor(role), { ...open, members: [other, me], lead: other }, patch({ members: [other] })), allowed({ members: [other], access: 'open' }))
  }
})

test('a Member changes only their own membership of an open team', () => {
  const by = actor('Member')
  const joined = { ...open, members: [other, me] }
  assert.deepEqual(teamWrite(by, open, patch({ members: [other, me] })), allowed({ members: [other, me], access: 'open' }))
  assert.deepEqual(teamWrite(by, joined, patch({ members: [other] })), allowed({ members: [other], access: 'open' }))
  assert.deepEqual(teamWrite(by, open, put({ ...open, members: [other, me] })), allowed({ ...open, members: [other, me] }))
  assert.deepEqual(teamWrite(by, legacy, patch({ members: [other, me] })), allowed({ members: [other, me] }))
  assert.deepEqual(teamWrite(by, legacy, put(joined)), allowed(joined))
  for (const data of [
    { members: [me] }, { members: [other, me, third] }, { members: [other, third] }, { members: [] }, { members: 'unknown' },
    { members: [other, me], name: 'New' }, { members: [other, me], access: 'invite' }, { members: [other, me], lead: me }, { name: 'New' },
  ]) {
    assert.deepEqual(teamWrite(by, open, patch(data)), refused, JSON.stringify(data))
  }
  const { lead: _lead, ...partial } = open
  assert.deepEqual(teamWrite(by, open, put({ ...partial, members: [other, me] })), refused)
  assert.deepEqual(teamWrite(by, open, remove), refused)
})

test('the joined field is taken out without refusing the write', () => {
  const by = actor('Member')
  const sent = { ...open, members: [other, me] }
  for (const joined of [true, false]) {
    for (const stored of [open, { ...open, joined }]) {
      assert.deepEqual(teamWrite(by, stored, put({ ...sent, joined: true })), allowed(sent))
      assert.deepEqual(teamWrite(by, stored, patch({ members: [other, me], joined: true })), allowed({ members: [other, me], access: 'open' }))
    }
  }
  assert.deepEqual(teamWrite(actor('Owner'), open, patch({ name: 'New', joined: true })), allowed({ name: 'New', access: 'open' }))
})

test('pinned and starred marks belong to the Owner', () => {
  const marks = { pinned: true, starred: true }
  const stored = { ...open, ...marks, members: [other, me] }
  for (const role of ['Admin', 'Member'] as const) {
    const by = actor(role)
    assert.deepEqual(teamWrite(by, stored, patch({ pinned: false })), allowed({ access: 'open' }))
    assert.deepEqual(teamWrite(by, stored, put({ ...stored, pinned: false, members: [other] })), allowed({ ...stored, members: [other] }))
    assert.deepEqual(teamWrite(by, null, put(stored)), allowed({ ...open, members: [other, me] }))
    assert.deepEqual(projectWrite(by, { ...launch, starred: true }, put({ ...launch, name: 'New', starred: false }), teams), allowed({ ...launch, name: 'New', starred: true }))
    assert.deepEqual(projectWrite(by, { ...launch, team: null }, patch(marks), teams), allowed({}))
  }
  const by = actor('Owner')
  for (const team of [stored, led]) assert.deepEqual(teamWrite(by, team, patch({ pinned: false })), allowed({ pinned: false, access: team.access }))
  assert.deepEqual(teamWrite(by, stored, put({ ...stored, pinned: false })), allowed({ ...stored, pinned: false }))
  assert.deepEqual(teamWrite(by, closed, patch({ pinned: true })), allowed({ pinned: true, access: 'invite' }))
  assert.deepEqual(projectWrite(by, { ...launch, team: null }, patch({ starred: true }), teams), allowed({ starred: true }))
})

test('a Guest and a person of no membership find no team', () => {
  for (const role of ['Guest', null] as const) {
    for (const stored of [open, mine, null]) {
      for (const change of [patch({ members: [other, me] }), put(open), remove]) assert.deepEqual(teamWrite(actor(role), stored, change), missing)
    }
  }
})

const broken = [{ name: 'Design', lead: me }, { ...open, access: 'odd' }, { ...open, members: [''] }]

test('a team record that cannot be read stays closed to everybody but the Owner', () => {
  for (const stored of broken) {
    for (const role of ['Admin', 'Member', 'Guest', null] as const) {
      for (const change of [patch({ name: 'New' }), put({ ...closed, members: [me] }), remove]) assert.deepEqual(teamWrite(actor(role), stored, change), missing)
    }
  }
})

test('the Owner repairs a team record by one that can be read and holds them', () => {
  const by = actor('Owner')
  const place = { members: [me], access: 'invite' }
  for (const stored of broken) {
    assert.deepEqual(teamWrite(by, stored, patch(place)), allowed(place))
    assert.deepEqual(teamWrite(by, stored, put({ ...closed, ...place })), allowed({ ...closed, ...place }))
    assert.deepEqual(teamWrite(by, stored, patch({ access: 'invite', members: [other], lead: null })), refused)
    assert.deepEqual(teamWrite(by, stored, patch({ access: 'odd', members: [me] })), refused)
    assert.deepEqual(teamWrite(by, stored, remove), refused)
  }
  assert.deepEqual(teamWrite(by, broken[2]!, patch({ name: 'New' })), refused)
  const { access: _access, ...plain } = open
  assert.deepEqual(teamWrite(by, { ...closed, members: [''] }, put({ ...plain, members: [me] })), allowed({ ...plain, members: [me], access: 'invite' }))
  assert.deepEqual(teamWrite(by, broken[1]!, put({ ...plain, members: [me] })), refused)
})

const placesFor = (workspace: typeof me, stored: Record<string, unknown>) => new Map(Object.entries(stored).map(([id, team]) => [id, placesOf(workspace).teams(team) ?? assert.fail()]))
const teams = placesFor(owner, { open, closed, mine, led: { ...closed, lead: me }, nobody: { ...closed, members: 'unknown' } })
const staff = ['Owner', 'Admin', 'Member'] as const
const launch = { name: 'Launch', team: 'open', members: [other], lead: other }

test('everybody but a Guest works on the projects of an open team', () => {
  for (const role of staff) {
    const by = actor(role)
    for (const data of [{ name: 'New' }, { members: [other, me] }, { members: [] }, { lead: me }, { repository: 'legan' }]) {
      assert.deepEqual(projectWrite(by, launch, patch(data), teams), allowed(data))
    }
    assert.deepEqual(projectWrite(by, launch, remove, teams), allowed({}))
    assert.deepEqual(projectWrite(by, null, put(launch), teams), allowed(launch))
    for (const members of ['unknown', [''], [1]]) assert.deepEqual(projectWrite(by, launch, patch({ members }), teams), refused)
  }
})

test('a project of a private team belongs to the people in that team', () => {
  for (const role of staff) {
    for (const team of ['mine', 'led']) {
      const project = { ...launch, team }
      assert.deepEqual(projectWrite(actor(role), project, patch({ name: 'New', members: [me] }), teams), allowed({ name: 'New', members: [me] }))
      assert.deepEqual(projectWrite(actor(role), project, remove, teams), allowed({}))
      assert.deepEqual(projectWrite(actor(role), null, put(project), teams), allowed(project))
    }
  }
})

test('a project of a private team stays while it holds issues', () => {
  const holds = { issues: true }
  for (const role of staff) {
    for (const team of ['mine', 'led']) assert.deepEqual(projectWrite(actor(role), { ...launch, team }, remove, teams, holds), refused)
    for (const place of [{ team: 'open' }, { team: null, members: [me] }]) assert.deepEqual(projectWrite(actor(role), { ...launch, ...place }, remove, teams, holds), allowed({}))
    assert.deepEqual(projectWrite(actor(role), { ...launch, team: 'closed' }, remove, teams, holds), missing)
  }
})

test('a project in a closed team stays missing outside that team', () => {
  for (const team of ['closed', 'nobody']) {
    for (const members of [[other], [other, me]]) {
      for (const role of [...staff, 'Guest', null] as const) {
        for (const change of [patch({ name: 'New' }), patch({ team: 'open' }), patch({ members: [me] }), remove]) {
          assert.deepEqual(projectWrite(actor(role), { ...launch, team, members }, change, teams), missing)
          assert.deepEqual(projectWrite(actor(role), null, change, teams), missing)
        }
        assert.deepEqual(projectWrite(actor(role), null, put({ ...launch, team, members }), teams), missing)
      }
    }
  }
})

const { team: _team, ...placeless } = launch
const lost = [placeless, { ...launch, team: '' }, { ...launch, team: 7 }, { ...launch, team: 'gone' }]

test('a project without a readable team belongs to the Owner', () => {
  for (const project of lost) {
    for (const role of ['Admin', 'Member', 'Guest', null] as const) {
      for (const change of [patch({ name: 'New' }), patch({ team: 'open' }), patch({ team: null, members: [me] }), remove]) {
        assert.deepEqual(projectWrite(actor(role), { ...project, members: [other, me], lead: me }, change, teams), missing)
      }
    }
    const by = actor('Owner')
    for (const data of [{ team: 'open' }, { team: 'mine', name: 'New' }, { team: null, members: [me] }]) assert.deepEqual(projectWrite(by, project, patch(data), teams), allowed(data))
    assert.deepEqual(projectWrite(by, project, remove, teams, { issues: true }), allowed({}))
    for (const data of [{ name: 'New' }, { team: null }, { team: '' }]) assert.deepEqual(projectWrite(by, project, patch(data), teams), refused)
    for (const team of ['closed', 'unknown']) assert.deepEqual(projectWrite(by, project, patch({ team }), teams), missing)
  }
})

test('no write leaves a project without a readable team', () => {
  for (const role of staff) {
    for (const team of ['', 7, undefined]) {
      assert.deepEqual(projectWrite(actor(role), launch, patch({ team }), teams), refused)
      assert.deepEqual(projectWrite(actor(role), null, put({ ...launch, team, members: [me] }), teams), refused)
    }
    assert.deepEqual(projectWrite(actor(role), launch, put(placeless), teams), refused)
    assert.deepEqual(projectWrite(actor(role), null, put({ ...launch, team: 'unknown', members: [me] }), teams), missing)
  }
})

test('a project whose members cannot be read keeps its team', () => {
  for (const members of ['unknown', [''], [1]]) {
    for (const role of staff) {
      assert.deepEqual(projectWrite(actor(role), { ...launch, members }, patch({ name: 'New' }), teams), allowed({ name: 'New' }))
    }
    for (const role of ['Admin', 'Member'] as const) assert.deepEqual(projectWrite(actor(role), { ...launch, team: null, members: ['', me], lead: me }, remove, teams), missing)
    assert.deepEqual(projectWrite(actor('Owner'), { ...launch, team: null, members }, remove, teams), allowed({}))
    assert.deepEqual(projectWrite(actor('Owner'), { ...launch, team: null, members }, patch({ lead: me }), teams), refused)
    assert.deepEqual(projectWrite(actor('Owner'), { ...launch, team: null, members }, patch({ members: [me] }), teams), allowed({ members: [me] }))
  }
})

test('whoever creates a project without a team is in it', () => {
  for (const role of staff) {
    for (const team of [null]) {
      for (const place of [{ members: [me] }, { lead: me }]) {
        const project = { name: 'Launch', team, ...place }
        assert.deepEqual(projectWrite(actor(role), null, put(project), teams), allowed(project))
      }
      assert.deepEqual(projectWrite(actor(role), null, put({ ...launch, team }), teams), refused)
    }
  }
  assert.deepEqual(projectWrite(actor('Guest'), null, put({ name: 'Launch', team: null, members: [me] }), teams), missing)
})

test('everybody but a Guest edits the plain fields of a project without a team', () => {
  const project = { ...launch, team: null, members: [other, third] }
  for (const role of staff) {
    const by = actor(role)
    for (const data of [{ name: 'New' }, { status: 'active' }, { start: '2027-01-04', target: '2027-02-01' }, { lead: third }, { health: 'At risk', priority: 'high' }, { summary: 'Short', description: 'Long', descriptionBody: [] }, { color: 'blue', labels: ['one'] }, { milestones: [], initiative: null }]) {
      assert.deepEqual(projectWrite(by, project, patch(data), teams), allowed(data))
      assert.deepEqual(projectWrite(by, project, put({ ...project, ...data }), teams), allowed({ ...project, ...data }))
    }
    for (const data of [{ lead: me }, { lead: null }, { members: [other] }, { members: [] }, { team: 'open' }, { team: 'mine' }, { name: 'New', members: [other] }, { name: 'New', team: 'open' }, { files: [] }, { repository: 'legan' }, { resources: [] }]) {
      assert.deepEqual(projectWrite(by, project, patch(data), teams), refused, JSON.stringify(data))
    }
    assert.deepEqual(projectWrite(by, project, remove, teams), refused)
  }
})

test('the people in a project without a team change its members, its team and its end', () => {
  for (const role of staff) {
    for (const place of [{ members: [other, me], lead: other }, { members: [other], lead: me }]) {
      const project = { ...launch, team: null, ...place }
      for (const data of [{ members: [other, me, third] }, { team: 'open' }, { team: 'mine' }, { members: [me, third], lead: third }]) {
        assert.deepEqual(projectWrite(actor(role), project, patch(data), teams), allowed(data))
      }
      assert.deepEqual(projectWrite(actor(role), project, patch({ lead: third }), teams), refused)
      assert.deepEqual(projectWrite(actor(role), project, patch({ team: 'closed' }), teams), missing)
      assert.deepEqual(projectWrite(actor(role), project, remove, teams), allowed({}))
    }
  }
})

test('only the Owner adds themselves to a project without a team', () => {
  const project = { ...launch, team: null }
  const joins = patch({ members: [other, me] })
  assert.deepEqual(projectWrite(actor('Owner'), project, joins, teams), allowed({ members: [other, me] }))
  for (const role of ['Admin', 'Member'] as const) assert.deepEqual(projectWrite(actor(role), project, joins, teams), refused)
  for (const data of [{ members: [me] }, { members: [other, me, third] }, { members: [other, me], team: 'open' }]) {
    assert.deepEqual(projectWrite(actor('Owner'), project, patch(data), teams), refused)
  }
})

test('a project moves only by someone who may change its members and is in a private target', () => {
  for (const role of staff) {
    const by = actor(role)
    for (const from of ['open', 'mine']) {
      for (const team of ['open', 'mine', 'led']) assert.deepEqual(projectWrite(by, { ...launch, team: from }, patch({ team }), teams), allowed({ team }))
      assert.deepEqual(projectWrite(by, { ...launch, team: from }, patch({ team: null }), teams), refused)
      for (const data of [{ team: null, members: [other, me] }, { team: null, lead: me }]) assert.deepEqual(projectWrite(by, { ...launch, team: from }, patch(data), teams), allowed(data))
      assert.deepEqual(projectWrite(by, { ...launch, team: from, members: [me] }, patch({ team: null }), teams), allowed({ team: null }))
    }
    for (const team of ['closed', 'unknown']) assert.deepEqual(projectWrite(by, launch, patch({ team }), teams), missing)
    assert.deepEqual(projectWrite(by, { ...launch, team: 'closed' }, patch({ team: 'open' }), teams), missing)
  }
})

test('a person of no membership finds no project', () => {
  for (const team of ['open', 'mine', null]) {
    for (const change of [patch({ name: 'New' }), patch({ members: [other, me] }), put(launch), remove]) {
      for (const stored of [{ ...launch, team, members: [other, me] }, null]) assert.deepEqual(projectWrite(actor(null), stored, change, teams), missing)
    }
  }
})

test('a Guest changes no project', () => {
  for (const change of [patch({ members: [other, me] }), patch({ name: 'New' }), remove]) {
    for (const team of ['open', null]) {
      assert.deepEqual(projectWrite(actor('Guest'), { ...launch, team }, change, teams), missing)
      assert.deepEqual(projectWrite(actor('Guest'), { ...launch, team, members: [other, me] }, change, teams), refused)
    }
  }
  assert.deepEqual(projectWrite(actor('Guest'), null, put(launch), teams), missing)
})

test('the Owner under their stored id is in a private team', () => {
  const by = actor('Owner')
  for (const place of [{ members: [storedOwner] }, { members: [other, storedOwner] }, { members: [other], lead: storedOwner }]) {
    const team = { ...closed, ...place }
    assert.deepEqual(teamWrite(by, team, patch({ name: 'New' })), allowed({ name: 'New', access: 'invite' }))
    assert.deepEqual(teamWrite(by, team, remove), allowed({}))
  }
})

test('the Owner adds themselves under their stored id', () => {
  const by = actor('Owner')
  const members = [other, storedOwner]
  assert.deepEqual(teamWrite(by, closed, patch({ members })), allowed({ members, access: 'invite' }))
  assert.deepEqual(teamWrite(by, open, patch({ members, access: 'invite' })), allowed({ members, access: 'invite' }))
  assert.deepEqual(projectWrite(by, { ...launch, team: null }, patch({ members }), teams), allowed({ members }))
})

test('the Owner creates under their stored id', () => {
  const by = actor('Owner')
  for (const place of [{ members: [storedOwner] }, { members: [], lead: storedOwner }]) {
    const team = { ...closed, ...place }
    assert.deepEqual(teamWrite(by, null, put(team)), allowed(team))
    const project = { name: 'Launch', team: null, ...place }
    assert.deepEqual(projectWrite(by, null, put(project), teams), allowed(project))
  }
})

test('the Owner under their stored id stays as the last member', () => {
  assert.deepEqual(teamWrite(actor('Owner'), { ...closed, members: [storedOwner], lead: me }, patch({ members: [], lead: null })), refused)
})

test('the Owner leads a team under either id and names another lead before leaving', () => {
  for (const [member, lead] of [[storedOwner, me], [me, storedOwner], [storedOwner, storedOwner]] as const) {
    const team = { ...open, members: [other, member], lead }
    assert.deepEqual(teamWrite(actor('Owner'), team, patch({ members: [other] })), refused)
    assert.deepEqual(teamWrite(actor('Owner'), team, patch({ members: [other], lead: other })), allowed({ members: [other], lead: other, access: 'open' }))
  }
})

test('the Owner under their stored id works on the projects they are in', () => {
  const by = actor('Owner')
  const places = placesFor(me, { member: { ...closed, members: [storedOwner] }, lead: { ...closed, lead: storedOwner } })
  for (const team of places.keys()) assert.deepEqual(projectWrite(by, { ...launch, team }, remove, places), allowed({}))
  for (const place of [{ members: [storedOwner] }, { lead: storedOwner }]) {
    assert.deepEqual(projectWrite(by, { ...launch, team: null, ...place }, remove, places), allowed({}))
  }
})

test('the Owner changes their own profile under their stored id', () => {
  const stored = { ...profile, id: storedOwner }
  assert.deepEqual(profileWrite(actor('Owner'), storedOwner, stored, patch({ title: 'Lead' })), allowed({ title: 'Lead' }))
  assert.deepEqual(profileWrite(actor('Owner'), storedOwner, stored, patch({ role: 'Admin' })), refused)
})

test('nobody deletes the profile of the Owner', () => {
  for (const sole of [false, true]) {
    for (const id of [storedOwner, me]) assert.deepEqual(profileWrite({ ...actor('Owner'), sole }, id, { ...profile, id }, remove), refused)
  }
  for (const id of [storedOwner, owner]) {
    for (const role of ['Admin', 'Member'] as const) assert.deepEqual(profileWrite(actor(role), id, { ...profile, id }, remove), refused)
    for (const role of ['Guest', null] as const) assert.deepEqual(profileWrite(actor(role), id, { ...profile, id }, remove), missing)
  }
})

test('a list with both ids of the Owner holds one person', () => {
  const by = actor('Owner')
  const team = { ...open, members: [other, storedOwner, me] }
  assert.deepEqual(teamWrite(by, team, patch({ members: [other] })), allowed({ members: [other], access: 'open' }))
  assert.deepEqual(teamWrite(actor('Admin'), { ...led, members: [other, storedOwner, owner, me] }, patch({ members: [other, owner] })), allowed({ members: [other, owner], access: 'invite' }))
  assert.deepEqual(teamWrite({ ...actor('Member'), workspace: other }, open, patch({ members: [other, storedOwner, me] })), allowed({ members: [other, storedOwner, me], access: 'open' }))
})

test('both ids of the Owner name one person as the lead of a project', () => {
  for (const [member, lead] of [[owner, storedOwner], [storedOwner, owner]] as const) {
    for (const role of ['Admin', 'Member'] as const) {
      const project = { ...launch, team: null, members: [other, member] }
      assert.deepEqual(projectWrite(actor(role), project, patch({ lead }), teams), allowed({ lead }))
    }
  }
})

test('the stored id of the Owner stands for nobody else', () => {
  const own = placesFor(owner, { team: { ...closed, members: [storedOwner], lead: storedOwner } })
  for (const role of ['Admin', 'Member'] as const) {
    const by = actor(role)
    assert.deepEqual(teamWrite(by, { ...closed, members: [storedOwner], lead: storedOwner }, patch({ members: [storedOwner, me] })), missing)
    assert.deepEqual(projectWrite(by, { ...launch, team: 'team' }, patch({ name: 'New' }), own), missing)
    assert.deepEqual(projectWrite(by, { ...launch, team: null, members: [storedOwner], lead: storedOwner }, remove, teams), refused)
    assert.deepEqual(profileWrite(by, storedOwner, { ...profile, id: storedOwner }, patch({ name: 'New' })), refused)
    for (const place of [{ members: [storedOwner] }, { members: [], lead: storedOwner }]) {
      assert.deepEqual(teamWrite(by, null, put({ ...open, ...place })), refused)
      assert.deepEqual(teamWrite(by, null, put({ ...closed, ...place })), refused)
      assert.deepEqual(projectWrite(by, null, put({ name: 'Launch', team: null, ...place }), teams), refused)
    }
    assert.deepEqual(projectWrite(by, { ...launch, team: null }, patch({ members: [other, storedOwner] }), teams), refused)
    assert.deepEqual(projectWrite(by, { ...launch, team: null }, patch({ lead: storedOwner }), teams), refused)
  }
  assert.deepEqual(teamWrite(actor('Member'), open, patch({ members: [other, storedOwner] })), refused)
  assert.deepEqual(teamWrite(actor('Member'), open, patch({ lead: storedOwner })), refused)
  assert.deepEqual(teamWrite(actor('Admin'), { ...open, members: [other, me] }, patch({ members: [other, storedOwner], access: 'invite' })), refused)
})

test('a list sent in another order moves nobody', () => {
  const team = { ...open, members: [other, third] }
  assert.deepEqual(teamWrite(actor('Member'), team, patch({ members: [me, third, other] })), allowed({ members: [me, third, other], access: 'open' }))
  assert.deepEqual(projectWrite(actor('Owner'), { ...launch, team: null, members: [other, third] }, patch({ members: [third, me, other] }), teams), allowed({ members: [third, me, other] }))
})

test('only the Owner who adds themselves to a private team enters it', () => {
  const joined = { ...closed, members: [other, me] }
  const by = actor('Owner')
  for (const stored of [closed, ...broken]) assert.equal(entersTeam(by, stored, joined), true)
  assert.equal(entersTeam(by, closed, { ...closed, members: [other, storedOwner] }), true)
  assert.equal(entersTeam(by, closed, { ...closed, lead: me }), true)
  for (const [stored, next] of [[null, joined], [open, { ...open, members: [other, me] }], [joined, joined], [{ ...closed, members: [other, storedOwner] }, joined], [closed, { ...closed, name: 'New' }]] as const) {
    assert.equal(entersTeam(by, stored, next), false)
  }
  assert.equal(entersTeam({ ...by, sole: true }, closed, joined), false)
  for (const role of ['Admin', 'Member', 'Guest', null] as const) assert.equal(entersTeam(actor(role), closed, joined), false)
})

test('no page writes, changes or removes a line of a team', () => {
  for (const change of [put({ value: [] }), patch({ value: [] }), remove]) {
    for (const role of ['Owner', 'Admin', 'Member', 'Guest'] as const) {
      assert.deepEqual(teamFeedWrite(actor(role), change, true), refused)
      assert.deepEqual(teamFeedWrite(actor(role), change, false), missing)
    }
    assert.deepEqual(teamFeedWrite(actor(null), change, true), missing)
    assert.deepEqual(teamFeedWrite({ ...actor('Owner'), sole: true }, change, true), allowed('data' in change ? change.data : {}))
  }
})

const view = { name: 'Due soon', owner: other, shared: 'Workspace', favorite: true }
const changesOfView = [{ shared: 'Only me' }, { team: 'open' }, { owner: me }, { name: 'New' }]

test('a view is shared, changed and deleted by its owner alone', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const by = actor(role)
    const own = { ...view, owner: me }
    for (const change of [patch({ shared: 'Only me' }), patch({ name: 'New', favorite: false }), put({ ...own, shared: 'open' })]) assert.deepEqual(viewWrite(by, own, change, true), allowed(change.data))
    assert.deepEqual(viewWrite(by, own, remove, true), allowed({}))
    assert.deepEqual(viewWrite(by, own, patch({ owner: other }), true), refused)
    for (const data of changesOfView) {
      assert.deepEqual(viewWrite(by, view, patch(data), true), refused)
      assert.deepEqual(viewWrite(by, view, put({ ...view, ...data }), true), refused)
      assert.deepEqual(viewWrite(by, view, patch(data), false), missing)
    }
    assert.deepEqual(viewWrite(by, view, remove, true), refused)
    assert.deepEqual(viewWrite(by, view, remove, false), missing)
  }
})

test('the favorite mark of a view belongs to the owner of the view', () => {
  const by = actor('Member')
  assert.deepEqual(viewWrite(by, view, patch({ favorite: false }), true), allowed({}))
  assert.deepEqual(viewWrite(by, view, put({ ...view, favorite: false }), true), allowed(view))
  assert.deepEqual(viewWrite(by, view, patch({ favorite: false, name: 'New' }), true), refused)
})

test('whoever creates a view owns it', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const own = { ...view, owner: me }
    assert.deepEqual(viewWrite(actor(role), null, put(own), false), allowed(own))
    assert.deepEqual(viewWrite(actor(role), null, put(view), false), refused)
    for (const change of [patch({ name: 'New' }), remove]) assert.deepEqual(viewWrite(actor(role), null, change, false), missing)
  }
  for (const role of ['Guest', null] as const) {
    for (const change of [put({ ...view, owner: me }), patch({ shared: 'Only me' }), remove]) assert.deepEqual(viewWrite(actor(role), { ...view, owner: me }, change, true), missing)
  }
})

test('a view under the stored id of the Owner or without an owner belongs to the Owner', () => {
  for (const owned of [{ owner: storedOwner }, { owner: '' }, { owner: undefined }]) {
    const stored = { ...view, ...owned }
    assert.deepEqual(viewWrite(actor('Owner'), stored, patch({ shared: 'Only me' }), true), allowed({ shared: 'Only me' }))
    assert.deepEqual(viewWrite(actor('Member'), stored, patch({ shared: 'Only me' }), true), refused)
  }
  const alone = { workspace: me, person: me, role: 'Owner', sole: true } as const
  for (const change of [patch({ owner: other }), put(view)]) assert.deepEqual(viewWrite(alone, view, change, false), allowed(change.data))
  assert.deepEqual(viewWrite(alone, view, remove, false), allowed({}))
})

const inIt = { ...open, members: [other, me] }

for (const word of ['Only me', 'Only you', 'Restricted', 'Workspace']) {
  test(`no new team has the id “${word}”, which says who something is shared with`, () => {
    for (const role of ['Owner', 'Admin', 'Member'] as const) assert.deepEqual(teamWrite(actor(role), null, put(inIt), empty, word), refused)
    for (const role of ['Guest', null] as const) assert.deepEqual(teamWrite(actor(role), null, put(inIt), empty, word), missing)
  })
}

test('a word of sharing is no new team’s id in other upper and lower case or with spaces around it', () => {
  for (const id of ['workspace', 'WORKSPACE', 'only Me', 'ONLY YOU', 'restricted', ' Workspace', 'Only me ', '\tworkspace\n', '\u00a0Restricted']) {
    assert.deepEqual(teamWrite(actor('Owner'), null, put(inIt), empty, id), refused, JSON.stringify(id))
  }
})

test('an ordinary id makes a new team, also when it only holds a word of sharing', () => {
  for (const id of ['studio', 'team', 'private', 'only-me', 'workspace-2', 'workspaces', 'my workspace', 'me']) {
    for (const role of ['Owner', 'Admin', 'Member'] as const) assert.deepEqual(teamWrite(actor(role), null, put(inIt), empty, id), allowed(inIt), id)
  }
})

test('a team that has a word of sharing as its id is changed and deleted like any other', () => {
  for (const id of ['Workspace', 'only me']) {
    const by = actor('Admin')
    assert.deepEqual(teamWrite(by, open, patch({ name: 'New' }), empty, id), allowed({ name: 'New', access: 'open' }))
    assert.deepEqual(teamWrite(by, open, put({ ...open, name: 'New' }), empty, id), allowed({ ...open, name: 'New' }))
    assert.deepEqual(teamWrite(by, open, remove, empty, id), allowed({}))
    assert.deepEqual(teamWrite(actor('Member'), open, patch({ members: [other, me] }), empty, id), allowed({ members: [other, me], access: 'open' }))
  }
})

test('an Owner alone creates a team under any id', () => {
  const alone = { workspace: me, person: me, role: 'Owner', sole: true } as const
  assert.deepEqual(teamWrite(alone, null, put(inIt), empty, 'Workspace'), allowed(inIt))
})
