import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { roleOf } from './access.ts'
import { teamAccessWrite, teamPlace } from './teamAccess.ts'

const reader = { workspace: newId('acct'), person: newId('acct') }
const legacy = { members: [], joined: false }
const invalid = [null, undefined, '', 'public', false, 0, [], {}]

function documentRole(data: unknown, role: 'Member' | 'Guest' = 'Member') {
  const place = teamPlace(data)
  const teams = new Map(place ? [['team', place]] : [])
  return roleOf({ team: 'team', visibility: 'Studio' }, reader, { role, teams, projects: new Map() })
}

test('a legacy team keeps open team rights by id', () => {
  assert.equal(documentRole(legacy), 'Can edit')
  assert.equal(documentRole({ ...legacy, archived: true }), 'Can edit')
  assert.equal(documentRole(legacy, 'Guest'), null)
  assert.equal(documentRole({ ...legacy, access: 'open' }), 'Can edit')
})

test('invite and private teams use the current member ids', () => {
  for (const access of ['invite', 'private']) {
    assert.equal(documentRole({ access, joined: true, members: [newId('acct')] }), null)
    assert.equal(documentRole({ access, joined: false, archived: true, members: [reader.person] }), 'Can edit')
  }
})

test('only validated team data gives a place', () => {
  for (const data of [null, undefined, false, [], 'team', {}]) assert.equal(teamPlace(data), null)
  for (const members of [null, {}, reader.person, [''], [' '], [reader.person, 1]]) assert.equal(teamPlace({ members }), null)
  for (const access of invalid) assert.equal(teamPlace({ access, members: [reader.person] }), null)
})

test('an older page keeps the stored setting on full writes and patches', () => {
  for (const sent of [{ name: 'New', ...legacy }, { name: 'New' }]) {
    assert.deepEqual(teamAccessWrite(legacy, sent, false), {})
    for (const access of ['open', 'invite', 'private']) {
      const stored = { ...legacy, access }
      assert.deepEqual(teamAccessWrite(stored, sent, false), { access })
      assert.deepEqual(teamAccessWrite(stored, { access }, false), { access })
    }
  }
})

test('team writes require valid settings on both sides', () => {
  for (const access of invalid) {
    assert.equal(teamAccessWrite(legacy, { access }, true), null)
    assert.equal(teamAccessWrite({ ...legacy, access }, {}, true), null)
    assert.equal(teamAccessWrite({ ...legacy, access }, { access: 'open' }, true), null)
  }
})

test('a new team needs an explicit authorized setting', () => {
  assert.equal(teamAccessWrite(null, legacy, true), null)
  for (const access of ['open', 'invite', 'private']) {
    const sent = { ...legacy, access }
    assert.equal(teamAccessWrite(null, sent, false), null)
    assert.deepEqual(teamAccessWrite(null, sent, true), { access })
  }
})

test('only an authorized change can open a closed team', () => {
  for (const access of ['invite', 'private']) {
    const stored = { ...legacy, access }
    assert.equal(teamAccessWrite(stored, { access: 'open' }, false), null)
    assert.deepEqual(teamAccessWrite(stored, { access: 'open' }, true), { access: 'open' })
  }
})

test('concurrent name and access edits use the latest team in either order', () => {
  for (const op of ['put', 'patch']) {
    const rename = op === 'put' ? { ...legacy, name: 'New' } : { name: 'New' }
    const close = { access: 'invite' }
    for (const edits of [[rename, close], [close, rename]]) {
      let stored: Record<string, unknown> = { ...legacy, name: 'Old' }
      for (const sent of edits) {
        const setting = teamAccessWrite(stored, sent, sent === close)
        assert.ok(setting)
        stored = { ...(sent === rename && op === 'put' ? {} : stored), ...sent, ...setting }
      }
      assert.deepEqual(stored, { ...legacy, name: 'New', access: 'invite' })
      assert.equal(documentRole(stored), null)
    }
  }
})
