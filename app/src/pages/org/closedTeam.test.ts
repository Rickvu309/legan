import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closedTeam } from './closedTeam.ts'

const given = { id: 'ops', access: 'private' as const, archived: false }
const shown = (team: Parameters<typeof closedTeam>[0][number]) => closedTeam([{ id: 'law', members: [] }, team], team.id)?.id ?? null

test('a private team that came without its members can be joined, also while joining is under way', () => {
  assert.equal(shown(given), 'ops')
  assert.equal(shown({ ...given, access: 'invite' }), 'ops')
  assert.equal(shown({ ...given, joined: true }), 'ops')
})

test('a team that is missing, archived, open or known with its members isn’t offered for joining', () => {
  assert.equal(closedTeam([given], 'gone'), null)
  assert.equal(closedTeam([given], undefined), null)
  for (const team of [{ ...given, archived: true }, { ...given, access: 'open' as const }, { ...given, members: [] }, { ...given, members: ['a'], joined: true }]) assert.equal(shown(team), null)
})
