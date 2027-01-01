import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { newId, parseId } from '../../platform/index.ts'
import { roleOf } from './access.ts'

const cases: [string, Parameters<typeof roleOf>[0], Parameters<typeof roleOf>[2]['role'], string | null][] = JSON.parse(readFileSync(new URL('./documentAccess.json', import.meta.url), 'utf8'))

test('document roles follow ownership, the list and the shared place', () => {
  const person = parseId('acct', 'acct_00000000000000000000000002')
  assert.ok(person)
  const workspace = newId('acct')
  const teams = new Map([['listed', { access: 'open', members: [person] }], ['open', { access: 'open', members: [] }], ['private', { access: 'invite', members: [] }], ['joined', { access: 'private', members: [person] }]])
  const projects = new Map([['mine', { team: 'private', members: [person] }], ['shared', { team: 'open', members: [] }], ['closed', { team: 'private', members: [] }], ['solo', { team: null, members: [person] }], ['soloToo', { team: null, members: [] }], ['mineOpen', { team: 'open', members: [person] }], ['mineJoined', { team: 'joined', members: [person] }], ['inner', { team: 'joined', members: [] }], ['lost', { team: 'gone', members: [person] }], ['lostToo', { team: 'gone', members: [] }], ['unset', { team: undefined, members: [person] }], ['unsetToo', { team: undefined, members: [] }]])
  for (const [name, doc, role, expected] of cases) {
    assert.equal(roleOf(doc, { workspace, person }, { role, teams, projects }), expected, name)
  }
})
