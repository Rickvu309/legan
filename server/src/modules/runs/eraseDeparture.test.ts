import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearch } from './search.ts'
import { MODULES } from './testing/setup.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { AGENTS, bench, RUNNER, SHARED } from './testing/router.ts'
import type { AccountId } from '../../platform/index.ts'
import { rehearseAccount, testPlatform } from '../../platform/testing/index.ts'

async function studio() {
  const s = await bench()
  const workspace = s.person.accountId
  s.platform.config.invitesOpenFor = new Set([workspace])
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: s.person.headers, body: { name: 'Studio' } })).status, 201)
  const admin = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(admin.accountId, 'Admin')
  const sent = await s.request('POST', '/api/members/invitations', {
    headers: { ...admin.headers, 'x-legan-workspace': workspace },
    body: { address: 'guest@example.test', role: 'Member', name: 'Alex' },
  })
  assert.equal(sent.status, 200, await sent.text())
  assert.equal(await members.hasInvitation(s.platform.db), true)

  const owner = await s.computer('Owner desk')
  const desk = await s.computer('Admin desk', undefined, undefined, admin.accountId)
  const { code } = await s.machines.createPairingCode(workspace, admin.accountId)
  const kept = await s.start({ pick: { source: SHARED, machine: owner.machineId } })
  const [control] = await s.claim(owner)
  assert.equal(control?.id, kept.id)
  const before = await s.run(kept.id)
  const removed = await s.start({ startedBy: admin.accountId, pick: { source: SHARED, machine: desk.machineId } })
  const [job] = await s.claim(desk)
  assert.equal(job?.id, removed.id)

  async function erase(account: AccountId) {
    const copy = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
    try {
      return await rehearseAccount(copy, MODULES, account)
    } finally {
      await copy.close()
    }
  }

  return { s, workspace, admin, members, owner, desk, code, kept, control, before, removed, job, erase }
}

test('rehearsal rolls back a departure that changes an unrelated run when the membership is deleted', async () => {
  const { s, admin, members, kept, before, removed, erase } = await studio()
  const active = await s.run(removed.id)
  await s.platform.db.query(`create function after_member_delete() returns trigger language plpgsql as $$
    begin
      update runs_runs set state = 'stopped' where account_id = old.account_id and started_by = old.account_id;
      return old;
    end
  $$`)
  await members.onDelete()
  await assert.rejects(erase(admin.accountId), /Leaving changed unrelated runs/)
  assert.deepEqual(await s.run(kept.id), before)
  assert.deepEqual(await s.run(removed.id), active)
  assert.equal(await members.availableForChange(admin.accountId), true)
  assert.equal(await members.hasInvitation(s.platform.db), true)
})

test('erasing an Admin ends their work and access in another workspace while the Owner keeps working', async () => {
  const { s, workspace, admin, members, owner, desk, code, kept, control, before, removed, job, erase } = await studio()
  const poll = async (token: string, run: string) => (await s.request('POST', '/api/runner/poll', {
    token, body: { ...RUNNER, agents: AGENTS, running: [run] },
  })).status
  const active = await s.run(removed.id)
  assert.equal(before.state, 'running')
  assert.equal(active.state, 'running')
  await assert.rejects(erase(workspace), /Remove them before/)
  assert.deepEqual(await s.run(kept.id), before)
  assert.deepEqual(await s.run(removed.id), active)
  assert.equal(await poll(owner.token, kept.id), 200)
  assert.equal(await poll(desk.token, removed.id), 200)
  assert.equal(await members.hasInvitation(s.platform.db), true)
  assert.equal(await members.availableForChange(admin.accountId), true)

  const result = await erase(admin.accountId)
  assert.equal(result.outcome, 'erased')
  const search = createSearch(s.platform, s.records, s.accounts)
  search.openFor('all')
  await search.fill()
  assert.equal((await s.platform.db.query('select 1 from runs_search where person_id = $1', [admin.accountId])).rowCount, 0)
  assert.equal(await members.hasInvitation(s.platform.db), false)
  assert.equal(await members.availableForChange(admin.accountId), false)
  assert.equal(await members.availableForChange(workspace), true)
  assert.equal(await poll(desk.token, removed.id), 401)
  assert.deepEqual(await s.run(kept.id), before)
  assert.equal((await s.run(removed.id)).state, 'stopped')
  assert.equal((await s.report(desk.token, removed.id, job!.leaseToken, [{ type: 'done', seq: 1, text: 'Too late' }])).status, 401)
  assert.equal((await s.request('POST', '/api/runner/pair', { body: { code, name: 'Later', os: 'Linux' } })).status, 400)
  assert.deepEqual(await erase(admin.accountId), { outcome: 'no_account' })
  assert.deepEqual(await s.run(kept.id), before)
  await s.finish(owner, kept.id, control!.leaseToken)
  assert.equal((await s.run(kept.id)).state, 'done')
})
