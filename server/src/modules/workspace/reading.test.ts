import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { readingIn } from './reading.ts'

const workspace = newId('acct')
const person = newId('acct')
const owner = { workspace, person: workspace }
const reader = { workspace, person }
const membershipIn = async () => ({ role: 'Admin', sole: false, rightsRevision: '0' } as const)

async function fixture(t: TestContext, run: (tx: Tx) => Promise<void>) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.tx(async tx => {
    await tx.query('create temporary table workspace_records (account_id text, collection text, id text, data jsonb, deleted boolean default false) on commit drop')
    await run(tx)
  })
}

test('only a sole owner keeps the full workspace', t => fixture(t, async tx => {
  const doc = { owner: person, draft: true }
  const only = await readingIn(tx, owner, async (current, who) => {
    assert.equal(current, tx)
    assert.deepEqual(who, owner)
    return { role: 'Owner', sole: true, rightsRevision: '0' }
  })
  assert.equal(only.sole, true)
  assert.equal(only.documentRole(doc), 'Owner')
  const missing = await readingIn(tx, reader, async () => null)
  assert.equal(missing.role, null)
  assert.equal(missing.sole, false)
  assert.equal(missing.documentRole(doc), null)
}))

test('workspace roles and document roles follow the current membership', t => fixture(t, async tx => {
  const first = await readingIn(tx, reader, async () => ({ role: 'Member', sole: false, rightsRevision: '0' }))
  assert.equal(first.sole, false)
  assert.equal(first.role, 'Member')
  assert.equal(first.documentRole({ visibility: 'Workspace' }), 'Can view')
  const lead = await readingIn(tx, owner, async () => ({ role: 'Owner', sole: false, rightsRevision: '0' }))
  assert.equal(lead.documentRole({}), 'Owner')
  assert.equal(lead.documentRole({ owner: person, draft: true }), null)
  const guest = await readingIn(tx, reader, async () => ({ role: 'Guest', sole: false, rightsRevision: '0' }))
  assert.equal(guest.documentRole({ visibility: 'Workspace' }), null)
  assert.equal(guest.documentRole({ access: [{ person, role: 'Can edit' }] }), 'Can edit')
}))

test('document places use live team and project ids within the workspace', t => fixture(t, async tx => {
  await tx.query(`insert into workspace_records values
    ($1,'teams','open','{"access":"open","members":[]}',false),
    ($1,'teams','closed','{"access":"invite","members":[]}',false),
    ($1,'teams','removed','{"access":"open","members":[]}',true),
    ($2,'teams','other','{"access":"open","members":[]}',false),
    ($1,'projects','shared','{"team":"open"}',false),
    ($1,'projects','joined',jsonb_build_object('team','closed','members',jsonb_build_array($2::text)),false),
    ($1,'teams','invalid',jsonb_build_object('members',$2::text),false)`, [workspace, person])
  const { documentRole } = await readingIn(tx, reader, membershipIn)
  assert.equal(documentRole({ project: 'joined' }), null)
  assert.equal(documentRole({ team: 'open' }), null)
  assert.equal(documentRole({ project: 'shared', visibility: 'Studio' }), 'Can edit')
  assert.equal(documentRole({ project: 'joined', visibility: 'Studio' }), 'Can edit')
  for (const team of ['closed', 'removed', 'other', 'invalid']) assert.equal(documentRole({ team, visibility: 'Studio' }), null)
  for (const doc of [null, [], { team: 'open', visibility: 'Studio', project: false }, { team: 'open', visibility: 'Studio', draft: 0 }, { team: 'open', visibility: 'Studio', access: [null] }, { visibility: 'Workspace', team: '' }]) {
    assert.equal(documentRole(doc), null)
  }
  await tx.query("update workspace_records set deleted = true where id = 'open'")
  assert.equal((await readingIn(tx, reader, membershipIn)).documentRole({ project: 'shared', visibility: 'Studio' }), null)
}))

test('existing documents follow team ids, membership and the default open setting', t => fixture(t, async tx => {
  const teams = {
    default: { name: 'Studio', members: [] },
    archived: { archived: true, members: [] },
    invite: { name: 'Studio', access: 'invite', joined: true, members: [] },
    private: { access: 'private', joined: true, members: [] },
    invited: { access: 'invite', joined: false, members: [person] },
    member: { access: 'private', joined: false, members: [person] },
    incomplete: { access: 'open' },
    empty: { access: '', members: [person] },
    unknown: { access: 'other', members: [person] },
    object: { access: {}, members: [person] },
    null: { access: null, members: [person] },
  }
  await tx.query(`insert into workspace_records (account_id, collection, id, data)
    select $1, 'teams', key, value from jsonb_each($2::jsonb)`, [workspace, teams])
  const { documentRole } = await readingIn(tx, reader, membershipIn)
  for (const team of ['default', 'archived', 'invited', 'member']) {
    assert.equal(documentRole({ team, visibility: 'Studio' }), 'Can edit', team)
  }
  for (const team of ['invite', 'private', 'missing', 'incomplete', 'empty', 'unknown', 'object', 'null']) {
    assert.equal(documentRole({ team, visibility: 'Studio' }), null, team)
  }
  const former = await readingIn(tx, reader, async () => null)
  assert.equal(former.documentRole({ team: 'member', visibility: 'Studio' }), null)
  const guest = await readingIn(tx, reader, async () => ({ role: 'Guest', sole: false, rightsRevision: '0' }))
  assert.equal(guest.documentRole({ team: 'default', visibility: 'Studio' }), null)
}))

test('a project with members and no team key keeps restricted documents private', t => fixture(t, async tx => {
  const projects = {
    named: { members: [person] },
    empty: { members: [] },
    malformed: { members: [person, null] },
    invalidTeam: { members: [person], team: '' },
  }
  await tx.query(`insert into workspace_records (account_id, collection, id, data)
    select $1, 'projects', key, value from jsonb_each($2::jsonb)`, [workspace, projects])
  const { documentRole } = await readingIn(tx, reader, membershipIn)
  assert.equal(documentRole({ project: 'named', visibility: 'Launch' }), 'Can edit')
  for (const visibility of ['Only you', 'Restricted', 'Workspace', '', '  ']) {
    assert.equal(documentRole({ project: 'named', visibility }), null)
  }
  for (const project of ['empty', 'malformed', 'invalidTeam', 'missing']) {
    assert.equal(documentRole({ project, visibility: 'Launch' }), null)
  }
  assert.equal(documentRole({ project: 'named', visibility: 'Restricted', access: [{ person, role: 'Can view' }] }), 'Can view')
}))
