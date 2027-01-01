import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { audienceFactsSql, mayUseComputer, mayUseComputerSql } from './audience.ts'
import { machines, type MachinesHandle } from './index.ts'
import { setComputerAudience } from './testing/heard.ts'
import type { ComputerAudienceFacts } from '../../../../shared/index.ts'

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
  const { code } = await computers.createPairingCode(owner)
  const response = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Workbench', os: 'Linux', audience: 'workspace' }) })
  assert.equal(response.status, 200)
  const { machineId } = await response.json() as { machineId: string }
  type Answer = { owner: string; starter: string; audience_facts: ComputerAudienceFacts; allowed: boolean }
  for (const [kind, team, expected] of [
    ['person', null, [owner]],
    ['team', 'invite', [owner, inside]],
    ['team', 'lead', [inside]],
    ['team', 'archived', []],
    ['team', 'deleted', []],
    ['team', 'open', [owner, inside, outside, admin]],
    ['workspace', null, [owner, inside, outside, admin]],
  ] as const) {
    if (kind !== 'person') await setComputerAudience(db, machineId, kind, team)
    const { rows } = await db.query<Answer>(`select c.owner_id as owner, people.starter, ${audienceFactsSql('c')}, ${mayUseComputerSql('c', 'people.starter')} as allowed
      from machines_computers c cross join unnest($2::text[]) with ordinality as people(starter, position)
      where c.id = $1 order by people.position`, [machineId, people])
    const sql = rows.filter(row => row.allowed).map(row => row.starter)
    const memory = rows.filter(row => mayUseComputer({ owner: row.owner, audience: row.audience_facts }, row.starter)).map(row => row.starter)
    assert.deepEqual(sql, expected, `${kind} ${team}`)
    assert.deepEqual(memory, sql, `${kind} ${team}`)
  }
  await assert.rejects(setComputerAudience(db, machineId, 'team', null), { code: '23514' })
  await assert.rejects(setComputerAudience(db, machineId, 'person', 'invite'), { code: '23514' })
})

test('new computer fields stay private until the work view names them', async t => {
  const { platform } = await testApp([identity, workspace, machines])
  t.after(() => platform.close())
  const { rows: [result] } = await platform.db.query<{ view: object }>('select machines_work_view($1) as view', [{
    name: 'Workbench', status: 'online', commands: true, agents: [
      { id: 'claude', name: 'Claude Code', models: ['sonnet'], future: 'private' },
      { id: 'codex', name: 'Codex', problem: 'signed_out' },
    ],
    future: 'private', lastSeenAt: 'private', proxy: { address: 'private' }, atOnce: 3,
  }])
  assert.deepEqual(result?.view, {
    name: 'Workbench', status: 'online', commands: true, agents: [{ id: 'claude', name: 'Claude Code', models: ['sonnet'] }],
  })
})
