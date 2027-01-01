import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { seedWorkspaceRecord } from '../workspace/testing/queries.ts'
import { audienceFactsSql, mayManageComputer, mayUseComputer, mayUseComputerSql, workView } from './audience.ts'
import { machines, type MachinesHandle } from './index.ts'
import type { ComputerAudienceFacts } from '../../../../shared/index.ts'

test('computer management follows the audience, the connector, and the workspace role', () => {
  const actions = ['share', 'pause', 'limit', 'remove', 'answer'] as const
  const all = ['share', 'pause', 'limit', 'remove'] as const
  const connector = ['share', 'pause', 'remove'] as const
  const actors = [
    { person: 'owner', role: 'Owner' },
    { person: 'admin', role: 'Admin' },
    { person: 'other-admin', role: 'Admin' },
    { person: 'member', role: 'Member' },
    { person: 'teammate', role: 'Member' },
    { person: 'colleague', role: 'Member' },
    { person: 'guest', role: 'Guest' },
    { person: 'departed', role: null },
  ] as const
  for (const [owner, kind, requested, expected] of [
    ['owner', 'person', false, [all, [], [], [], [], [], [], []]],
    ['admin', 'person', false, [[], all, [], [], [], [], [], []]],
    ['member', 'person', false, [[], [], [], all, [], [], [], []]],
    ['member', 'person', true, [['answer'], ['answer'], ['answer'], all, [], [], [], []]],
    ['member', 'team', false, [all, all, all, connector, [], [], [], []]],
    ['admin', 'workspace', false, [all, all, all, [], [], [], [], []]],
    ['guest', 'workspace', false, [all, all, all, [], [], [], [], []]],
    ['departed', 'person', false, [[], [], [], [], [], [], [], []]],
  ] as const) {
    const computer = { owner, kind, requested }
    for (const [i, reader] of actors.entries()) {
      assert.deepEqual(actions.filter(action => mayManageComputer(computer, reader, action)), expected[i], `${kind} / ${owner} / ${reader.person}`)
    }
  }
})

test('the in-memory and SQL rules admit the same people to a computer', async t => {
  let handle: { records: WorkspaceHandle; computers: MachinesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = { records: use(workspace), computers: use(machines) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  assert.ok(handle)
  const { records, computers } = handle
  const { db } = platform
  const { accountId: owner } = await testSignIn(app, platform)
  const [inside, outside, admin, guest, stranger] = Array.from({ length: 5 }, () => newId('acct'))
  assert.ok(inside && outside && admin && guest && stranger)
  const people = [owner, inside, outside, admin, guest, stranger]
  const members = membersFor(db, owner)
  await members.allowSeveral()
  for (const person of [inside, outside, admin, guest]) await fixtureMember(db, owner, person)
  await members.setRole(admin, 'Admin')
  await members.setRole(guest, 'Guest')
  for (const [id, data] of [
    ['invite', { access: 'invite', members: ['mv', inside, guest] }],
    ['lead', { access: 'invite', members: [], lead: inside }],
    ['open', { access: 'open', members: [] }],
    ['archived', { access: 'open', members: [], archived: true }],
  ] as const) {
    const [written] = await records.mutate<string>(owner, 'browser', [{ collection: 'teams', id, mutationId: id, op: 'put', data: { name: id, ...data } }])
    assert.equal(written?.status, 'applied')
  }
  for (const [id, member] of [['nbsp', '\u00a0'], ['bom', '\ufeff']] as const) {
    await seedWorkspaceRecord(db, owner, 'teams', id, { name: id, access: 'open', members: [member] })
  }
  const { code } = await computers.createPairingCode(owner)
  const response = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Workbench', os: 'Linux', audience: 'workspace' }) })
  assert.equal(response.status, 200)
  const { machineId, token } = await response.json() as { machineId: MachineId; token: string }
  type Answer = { owner: string; starter: string; audience_facts: ComputerAudienceFacts; allowed: boolean }
  for (const [kind, team, expected] of [
    ['person', null, [owner]],
    ['team', 'invite', [owner, inside]],
    ['team', 'lead', [inside]],
    ['team', 'archived', []],
    ['team', 'deleted', []],
    ['team', 'nbsp', []],
    ['team', 'bom', []],
    ['team', 'open', [owner, inside, outside, admin]],
    ['workspace', null, [owner, inside, outside, admin]],
  ] as const) {
    if (kind !== 'person') await db.query('update machines_computers set audience = $2, audience_team = $3 where id = $1', [machineId, kind, team])
    const { rows } = await db.query<Answer>(`select c.owner_id as owner, people.starter, ${audienceFactsSql('c')}, ${mayUseComputerSql('c', 'people.starter')} as allowed
      from machines_computers c cross join unnest($2::text[]) with ordinality as people(starter, position)
      where c.id = $1 order by people.position`, [machineId, people])
    const sql = rows.filter(row => row.allowed).map(row => row.starter)
    const memory = rows.filter(row => mayUseComputer({ owner: row.owner, audience: row.audience_facts }, row.starter)).map(row => row.starter)
    assert.deepEqual(sql, expected, `${kind} ${team}`)
    assert.deepEqual(memory, sql, `${kind} ${team}`)
  }
  await assert.rejects(computers.setAudience(owner, machineId, 'team', null), { code: '23514' })
  await assert.rejects(computers.setAudience(owner, machineId, 'person', 'invite'), { code: '23514' })
  await db.query("update machines_computers set audience = 'team', audience_team = 'invite' where id = $1", [machineId])
  const nextCode = await computers.createPairingCode(owner)
  const linked = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: nextCode.code, name: 'New Workbench', os: 'Linux', previousToken: token }) })
  assert.equal(linked.status, 200)
  const { machineId: replacement } = await linked.json() as { machineId: string }
  const { rows } = await db.query('select audience, audience_team from machines_computers where id = $1', [replacement])
  assert.deepEqual(rows, [{ audience: 'team', audience_team: 'invite' }])
})

test('new computer fields stay private until the work view names them', () => {
  const details = {
    name: 'Workbench', status: 'online', commands: true, agents: [
      { id: 'claude', name: 'Claude Code', models: ['sonnet'], future: 'private' },
      { id: 'codex', name: 'Codex', problem: 'signed_out' },
    ],
    future: 'private', lastSeenAt: 'private', proxy: { address: 'private' }, atOnce: 3, audience: { team: 'private-id' },
  }
  const publicDetails = {
    name: 'Workbench', status: 'online', commands: true, agents: [{ id: 'claude', name: 'Claude Code', models: ['sonnet'] }],
  }
  for (const [kind, teamName] of [['person', null], ['workspace', null], ['team', 'Workbench']] as const) {
    const scope = { kind, teamName, team: 'private-id' }
    const audience = kind !== 'person' ? { audience: { kind, teamName } } : {}
    assert.deepEqual(workView(details, scope), { ...publicDetails, ...audience })
  }
})
