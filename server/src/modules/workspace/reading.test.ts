import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { personIn, placesOf, readingIn } from './reading.ts'

const workspace = newId('acct')
const person = newId('acct')
const owner = { workspace, person: workspace }
const reader = { workspace, person }
const membershipIn = async () => ({ role: 'Admin', sole: false, rightsRevision: '0', factory: false } as const)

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
    return { role: 'Owner', sole: true, rightsRevision: '0', factory: false }
  })
  assert.equal(only.sole, true)
  assert.equal(only.documentRole(doc), 'Owner')
  const missing = await readingIn(tx, reader, async () => null)
  assert.equal(missing.role, null)
  assert.equal(missing.sole, false)
  assert.equal(missing.documentRole(doc), null)
}))

test('workspace roles and document roles follow the current membership', t => fixture(t, async tx => {
  const first = await readingIn(tx, reader, async () => ({ role: 'Member', sole: false, rightsRevision: '0', factory: false }))
  assert.equal(first.sole, false)
  assert.equal(first.role, 'Member')
  assert.equal(first.documentRole({ visibility: 'Workspace' }), 'Can view')
  const lead = await readingIn(tx, owner, async () => ({ role: 'Owner', sole: false, rightsRevision: '0', factory: false }))
  assert.equal(lead.documentRole({}), 'Owner')
  assert.equal(lead.documentRole({ owner: person, draft: true }), null)
  const guest = await readingIn(tx, reader, async () => ({ role: 'Guest', sole: false, rightsRevision: '0', factory: false }))
  assert.equal(guest.documentRole({ visibility: 'Workspace' }), null)
  assert.equal(guest.documentRole({ access: [{ person, role: 'Can edit' }] }), 'Can edit')
}))

const STORED_OWNER = 'mv'
const roles = async (tx: Tx, docs: readonly unknown[]) => {
  const ask = async (who: typeof reader, role: 'Owner' | 'Admin' | 'Member') => {
    const { documentRole } = await readingIn(tx, who, async () => ({ role, sole: false, rightsRevision: '0', factory: false }))
    return docs.map(doc => documentRole(doc))
  }
  return { owner: await ask(owner, 'Owner'), admin: await ask(reader, 'Admin'), member: await ask(reader, 'Member') }
}

test('the stored id of the owner and their account id name one person, and nobody else', t => fixture(t, async tx => {
  const another = newId('acct')
  for (const [stored, isOwner] of [[STORED_OWNER, true], [workspace, true], [person, false]] as const) {
    await tx.query('delete from workspace_records')
    await tx.query(`insert into workspace_records values
      ($1,'teams','board',jsonb_build_object('access','private','members',jsonb_build_array($2::text)),false),
      ($1,'teams','others',jsonb_build_object('access','private','members',jsonb_build_array($3::text)),false),
      ($1,'projects','launch',jsonb_build_object('team',null,'members',jsonb_build_array($2::text)),false),
      ($1,'projects','inner',jsonb_build_object('team','others','members',jsonb_build_array($2::text)),false)`, [workspace, stored, another])
    const docs = [
      { owner: stored, draft: true },
      { owner: another, visibility: 'Restricted', access: [{ person: stored, role: 'Can view' }] },
      { owner: another, visibility: 'Restricted', access: [{ person: stored, role: 'Owner' }] },
      { owner: another, visibility: 'Board', team: 'board' },
      { owner: another, visibility: 'Launch', project: 'launch' },
      { owner: another, visibility: 'Inner', project: 'inner' },
    ]
    const [open, closed] = [['Owner', 'Can view', 'Owner', 'Can edit', 'Can edit', null], [null, null, null, null, 'Can edit', null]]
    assert.deepEqual(await roles(tx, docs), isOwner ? { owner: open, admin: closed, member: closed } : { owner: closed, admin: open, member: open }, stored)
  }
}))

test('only the stored id of the owner is read as the account id, and anything else comes back as it was', () => {
  const list = [STORED_OWNER]
  const values = [workspace, person, 'MV', ' mv', '', null, undefined, 0, list, { id: STORED_OWNER }]
  assert.equal(personIn(workspace, STORED_OWNER), workspace)
  assert.deepEqual(values.map(value => personIn<unknown>(workspace, value) === value), values.map(() => true))
})

test('a lead is in their team and project, whichever id names them, and an assignee alone opens nothing', t => fixture(t, async tx => {
  const another = newId('acct')
  const docs = [
    { owner: another, visibility: 'Board', team: 'board' },
    { owner: another, visibility: 'Launch', project: 'launch' },
    { owner: another, visibility: 'Launch', project: 'plain' },
    { owner: another, assignee: another, visibility: 'Restricted' },
  ]
  const [open, closed] = [['Can edit', 'Can edit', 'Can edit', null], [null, null, 'Can edit', null]]
  for (const [lead, isOwner] of [[STORED_OWNER, true], [workspace, true], [person, false], [another, null], ['', null], [7, null], [null, null]] as const) {
    await tx.query('delete from workspace_records')
    await tx.query(`insert into workspace_records values
      ($1,'teams','board',jsonb_build_object('access','private','lead',$2::jsonb,'members','[]'::jsonb),false),
      ($1,'projects','launch',jsonb_build_object('team','board','lead',$2::jsonb,'members','[]'::jsonb),false),
      ($1,'projects','plain',jsonb_build_object('team',null,'lead',$2::jsonb),false)`, [workspace, JSON.stringify(lead)])
    const forOwner = docs.map((doc, i) => (isOwner && i < 3) || i === 2 ? 'Can edit' : null)
    const expected = isOwner === null ? { owner: closed, admin: closed, member: closed } : isOwner ? { owner: forOwner, admin: closed, member: closed } : { owner: closed, admin: open, member: open }
    assert.deepEqual(await roles(tx, [...docs.slice(0, 3), { ...docs[3], assignee: lead }]), expected, String(lead))
  }
}))

test('a team or project nobody can read is closed, and one that is gone has no place', () => {
  const places = placesOf(workspace)
  const nobody = { access: 'private', members: [] }
  for (const data of [{}, [], 'team', { members: 'all', lead: person }, { members: [person, 7] }, { access: 'else', members: [person] }]) assert.deepEqual(places.teams(data), nobody)
  for (const team of ['board', '', 7, null, undefined]) {
    assert.deepEqual(places.projects({ team, members: [person, 7], lead: person }), { team: team === 'board' ? team : undefined, members: [] }, String(team))
  }
  assert.deepEqual(places.projects('project'), { team: undefined, members: [] })
  assert.deepEqual([places.teams(null), places.projects(null)], [null, null])
})

test('a lead that can’t be read closes no one out', t => fixture(t, async tx => {
  for (const lead of ['', ' ', 7, [], {}, null]) {
    await tx.query('delete from workspace_records')
    await tx.query(`insert into workspace_records values
      ($1,'teams','board',jsonb_build_object('access','private','lead',$3::jsonb,'members',jsonb_build_array($2::text)),false),
      ($1,'projects','launch',jsonb_build_object('team',null,'lead',$3::jsonb,'members',jsonb_build_array($2::text)),false)`, [workspace, person, JSON.stringify(lead)])
    const docs = [{ owner: workspace, visibility: 'Board', team: 'board' }, { owner: workspace, visibility: 'Launch', project: 'launch' }]
    assert.deepEqual((await roles(tx, docs)).member, ['Can edit', 'Can edit'], JSON.stringify(lead))
  }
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
  assert.equal(documentRole({ project: 'joined', visibility: 'Studio' }), null)
  assert.equal(documentRole({ project: 'joined', visibility: 'Studio', access: [{ person, role: 'Can view' }] }), 'Can view')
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
  const guest = await readingIn(tx, reader, async () => ({ role: 'Guest', sole: false, rightsRevision: '0', factory: false }))
  assert.equal(guest.documentRole({ team: 'default', visibility: 'Studio' }), null)
}))

test('a project whose team is missing or unreadable closes its documents, and one whose team is null opens them to its members', t => fixture(t, async tx => {
  const projects = {
    named: { members: [person, workspace] },
    none: { members: [person, workspace], team: null },
    numberTeam: { members: [person], team: 7 },
    empty: { members: [] },
    malformed: { members: [person, null] },
    invalidTeam: { members: [person], team: '' },
  }
  await tx.query(`insert into workspace_records (account_id, collection, id, data)
    select $1, 'projects', key, value from jsonb_each($2::jsonb)`, [workspace, projects])
  const { documentRole } = await readingIn(tx, reader, membershipIn)
  assert.equal(documentRole({ project: 'none', visibility: 'Launch' }), 'Can edit')
  for (const visibility of ['Only you', 'Restricted', '', '  ']) {
    assert.equal(documentRole({ project: 'none', visibility }), null)
  }
  assert.equal(documentRole({ project: 'named', visibility: 'Workspace' }), null)
  for (const project of ['named', 'numberTeam', 'empty', 'malformed', 'invalidTeam', 'missing']) {
    assert.equal(documentRole({ project, visibility: 'Launch' }), null, project)
    assert.equal(documentRole({ project, visibility: 'Launch', owner: person }), 'Owner', project)
    assert.equal(documentRole({ project, visibility: 'Launch', access: [{ person, role: 'Can view' }] }), 'Can view', project)
  }
  assert.equal(documentRole({ project: 'none', visibility: 'Restricted', access: [{ person, role: 'Can view' }] }), 'Can view')
  const lead = await readingIn(tx, owner, async () => ({ role: 'Owner', sole: false, rightsRevision: '0', factory: false }))
  assert.deepEqual(['named', 'none', 'empty'].map(project => lead.documentRole({ project, visibility: 'Launch', owner: person })), [null, 'Can edit', null])
}))
