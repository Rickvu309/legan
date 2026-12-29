import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer, PlansLeft, WorkTargets } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const MARK = 'a'.repeat(64)
const WINDOW = { window: 'five_hour', used: 12, resetsAt: null, agoMs: 0 }

test('the page’s own calls leave out the computers’ agents, accounts, addresses and plans of an agent the page does not know', async t => {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_, use) {
      handle = use(machines)
      records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  Object.assign(platform.config, { router: true, ownSourcesFor: { mode: 'on', accounts: new Set<string>() } })
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  const { code } = await handle.createPairingCode(accountId)
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Linux' }) })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: MachineId }
  const account = { method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: MARK, mark: MARK, expiresAt: null }
  const polled = await app.request('/api/runner/poll', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      agents: ['claude', 'codex', 'madeup'].map(id => ({ id, name: id, version: '9.0.0' })),
      running: [],
      accounts: [{ ...account, agent: 'claude' }, { ...account, agent: 'codex', method: 'chatgpt', plan: 'pro' }],
      left: [{ ...WINDOW, agent: 'claude' }, { ...WINDOW, agent: 'codex' }],
    }),
  })
  assert.equal(polled.status, 200)
  await polled.text()
  const { rows: signIns } = await platform.db.query<{ id: string; agent: string }>('select id, agent from machines_accounts order by agent')
  assert.deepEqual(signIns.map(({ agent }) => agent), ['claude', 'codex'])
  const [known, other] = signIns.map(({ id }) => id) as [string, string]
  await platform.db.query("update machines_accounts set agent = 'madeup' where id = $1", [other])
  await platform.db.query("update machines_plan_windows set source = 'madeup/mark/' || $2 where sign_in_id = $1", [other, MARK])
  const [shown] = await records.mutate(accountId, 'server:machines', [{ mutationId: 'machines:made-up', collection: 'agentAccounts' as string, id: other, op: 'patch', person: accountId, data: { agent: 'madeup' } }])
  assert.equal(shown?.status, 'applied')
  for (const [id, agent] of [['asrc_known', 'claude'], ['asrc_codex', 'codex'], ['asrc_other', 'madeup']]) {
    await platform.db.query("insert into machines_sources (id, account_id, machine_id, local_id, agent, name, kind, host, rev) values ($1, $2, $3, $1, $4, 'Mine', 'key', 'example.com', 1)", [id, accountId, machineId, agent])
  }

  const seen = async (agents?: string) => {
    const ask = async <T>(path: string) => {
      const response = await app.request(`/api/machines${path}`, { headers: { ...headers, ...(agents && { 'x-legan-agents': agents }) } })
      assert.equal(response.status, 200)
      return (await response.json()) as T
    }
    const [{ computers }, targets, { plans }] = [await ask<{ computers: Computer[] }>(''), await ask<WorkTargets>('/targets'), await ask<PlansLeft>('/left')]
    return {
      agents: computers.map(computer => computer.agents.map(({ id }) => id)),
      accounts: Object.keys(targets.accounts).toSorted(),
      onComputer: targets.computers.map(computer => Object.keys(computer.accounts).toSorted()),
      plans: plans.map(({ source }) => source.split('/')[0]).toSorted(),
    }
  }
  const accounts = [known, 'asrc_known', 'asrc_codex'].toSorted()
  const usual = { agents: [['claude', 'codex']], accounts, onComputer: [accounts], plans: ['claude'] }
  assert.deepEqual(await seen(), usual)
  assert.deepEqual(await seen('claude,codex'), usual)
  const withoutCodex = [known, 'asrc_known'].toSorted()
  assert.deepEqual(await seen('claude'), { agents: [['claude']], accounts: withoutCodex, onComputer: [withoutCodex], plans: ['claude'] })
  const all = [other, ...accounts].toSorted()
  assert.deepEqual(await seen('claude,codex,madeup'), { agents: [['claude', 'codex', 'madeup']], accounts: all, onComputer: [all], plans: ['claude', 'madeup'] })
})
