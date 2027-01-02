import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PersonRole } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { accessSaved, joinTeam, startTeam } = await import('./teamChanges.ts')

const state = (isShared: boolean) => ({
  workspace: { isShared, role: 'Member' }, teams: [{ id: 'ops', name: 'Operations', members: ['b'], joined: false }],
  people: [{ id: 'a', teams: [] }, { id: 'b', teams: ['ops'] }], teamActivity: {},
}) as unknown as AppState

test('beside others joining, leaving and starting a team leave the people and the team’s news to the server', () => {
  const joined = joinTeam(state(true), 'ops', 'a', true)
  assert.deepEqual([Object.keys(joined), joined.teams?.[0]?.members, joined.teams?.[0]?.joined], [['teams'], ['b', 'a'], true])
  assert.deepEqual(joinTeam(state(true), 'ops', 'b', false).teams?.[0]?.members, [])
  assert.deepEqual(startTeam(state(true), 'new', ['a', 'b']), {})
})

test('alone the people and the team’s news go along', () => {
  const joined = joinTeam(state(false), 'ops', 'a', true)
  assert.deepEqual([joined.people?.map(one => one.teams), joined.teamActivity?.['ops']?.map(line => [line.who, line.text, line.sub])], [[['ops'], ['ops']], [['a', 'joined the team', 'Operations']]])
  const made = startTeam(state(false), 'new', ['a', 'b'])
  assert.deepEqual([made.people?.map(one => one.teams), made.teamActivity], [[['new'], ['ops', 'new']], { new: [] }])
})

test('a team whose members aren’t known can be joined, which changes only that, and can’t be left', () => {
  const given = { id: 'ops', name: 'Operations', key: 'OPS', icon: 'teamOps', access: 'private', archived: false }
  const outside = { ...state(true), teams: [given] } as unknown as AppState
  assert.deepEqual(joinTeam(outside, 'ops', 'a', true), { teams: [{ ...given, joined: true }] })
  assert.deepEqual(joinTeam({ ...outside, teams: [{ ...given, joined: true }] } as unknown as AppState, 'ops', 'a', false), {})
})

test('saved access changes only the teams that were switched', () => {
  const role: PersonRole = 'Member'
  const now = {
    people: [{ id: 'an', role, teams: ['law', 'tax'] }, { id: 'me', role: 'Admin' as PersonRole }],
    teams: [{ id: 'law', members: ['me', 'an'] }, { id: 'tax', members: ['an'] }, { id: 'ops', members: ['me'] }, { id: 'new', members: [] }],
  }
  const saved = accessSaved(now, 'an', 'me', new Map([['law', false], ['ops', true]]))
  assert.deepEqual(saved.people, [{ id: 'an', role, teams: ['tax', 'ops'] }, now.people[1]])
  assert.deepEqual(saved.teams, [{ id: 'law', members: ['me'] }, now.teams[1], { id: 'ops', members: ['me', 'an'] }, now.teams[3]])
  assert.deepEqual(accessSaved(now, 'an', 'me', new Map()), now)
  assert.deepEqual(accessSaved(now, 'me', 'me', new Map([['tax', true]])).teams[1], { id: 'tax', members: ['an', 'me'], joined: true })
})

test('saved access leaves a team alone whose members aren’t known', () => {
  const now = { people: [{ id: 'an', role: 'Member' as PersonRole, teams: [] }], teams: [{ id: 'ops' }, { id: 'law', members: [] }] }
  const saved = accessSaved(now, 'an', 'me', new Map([['ops', true], ['law', true]]))
  assert.deepEqual(saved, { people: [{ id: 'an', role: 'Member', teams: ['law'] }], teams: [{ id: 'ops' }, { id: 'law', members: ['an'] }] })
})
