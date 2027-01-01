import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentAccount } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { UNREAD } from './accounts.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const GROK = 'grok'
const KNOWN = ['claude', 'codex', GROK]
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347' }
const GROK_BUILD = { id: GROK, name: 'Grok Build', version: '1.0.121' }
const ACCOUNT = { agent: GROK, method: 'grok.com', plan: null, label: 'm•••@e•••.com', fingerprint: 'b'.repeat(64), mark: null, address: null, expiresAt: null }

type Answer = { commands: unknown[]; agents?: string[] }

async function connected(t: TestContext) {
  let handles: { computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { computers: use(machines), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { grokBuild: 'open' })
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const { computers, records } = handles
  setPollHold(platform, 0)
  const { accountId } = await testSignIn(app, platform)
  const send = (path: string, body: object, token?: string) => app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const { code } = await computers.createPairingCode(accountId)
  const { token, machineId } = (await (await send('pair', { code, name: 'Desk', os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
  const poll = async (more: object = {}) => {
    const res = await send('poll', { agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, ...more }, token)
    assert.equal(res.status, 200)
    const answer = (await res.json()) as Answer
    return { answer, held: res.headers.get('x-accel-buffering') === 'no' }
  }
  const agentsShown = async () => (await computers.get(accountId, machineId))?.agents.map(({ id }) => id)
  const accountsShown = async () => (await records.snapshot(accountId)).records.flatMap(({ collection, data }) => (collection === 'agentAccounts' && data ? [data as Omit<AgentAccount, 'id'>] : []))
  const grokShown = async () => (await accountsShown()).filter(one => String(one.agent) === GROK)
  return { platform, poll, agentsShown, accountsShown, grokShown }
}

test('a computer that holds an agent back hears at once which agents Legan knows', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  const { answer, held } = await s.poll({ agentsHeld: [GROK] })
  assert.deepEqual(answer.agents, KNOWN)
  assert.equal(held, false, 'the answer waits for nothing')
  assert.deepEqual(await s.agentsShown(), ['claude'], 'an agent that is held back is not shown yet')
})

test('a computer that holds back only an agent Legan doesn’t know hears the agents nobody has to choose, and its poll is held as usual', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  const { answer, held } = await s.poll({ agentsHeld: ['somebody'] })
  assert.deepEqual(answer.agents, KNOWN.filter(agent => agent !== GROK))
  assert.equal(held, true)
})

test('a computer that holds nothing back gets the answer it always got', async t => {
  const s = await connected(t)
  for (const more of [{}, { agentsHeld: [] }]) assert.equal('agents' in (await s.poll(more)).answer, false)
})

test('what a computer says it holds back never breaks its poll', async t => {
  const s = await connected(t)
  for (const agentsHeld of ['grok', null, 7, [7], ['x'.repeat(200)], Array.from({ length: 50 }, (_, i) => `agent-${i}`)]) assert.deepEqual((await s.poll({ agentsHeld })).answer.commands, [])
})

test('a computer that reports Grok Build is shown with it and with its account by grok.com', async t => {
  const s = await connected(t)
  await s.poll({ agents: [CLAUDE, GROK_BUILD], accounts: [ACCOUNT] })
  assert.deepEqual(await s.agentsShown(), ['claude', GROK])
  assert.deepEqual((await s.grokShown()).map(one => [one.method, one.label, one.state]), [['grok.com', 'm•••@e•••.com', 'ready']])
})

for (const [method, label] of [['grok.com', 'grok.com account'], ['api_key', 'API key']] as const) test(`a sign-in of Grok Build by ${method} that doesn’t tell whose it is, is shown and is never called ready`, async t => {
  const s = await connected(t)
  await s.poll({ agents: [CLAUDE, GROK_BUILD], accounts: [{ ...ACCOUNT, method, label: null, fingerprint: null }] })
  const [shown, ...more] = await s.grokShown()
  assert.deepEqual([shown?.method, shown?.label, more.length], [method, label, 0])
  assert.notEqual(shown?.state, 'ready')
})

test('a sign-in of Grok Build that its computer can’t check is shown as one Legan can’t read, and is called neither ready nor signed out', async t => {
  const s = await connected(t)
  await s.poll({ agents: [CLAUDE, GROK_BUILD], accounts: [] })
  const [unread, ...more] = await s.grokShown()
  assert.deepEqual([unread?.method, unread?.label, more.length], [UNREAD, 'Account Legan can’t read', 0])
  assert.ok(!['ready', 'signed_out'].includes(String(unread?.state)), `it is called ${unread?.state}`)
  await s.poll({ agents: [CLAUDE, GROK_BUILD], accounts: [ACCOUNT] })
  assert.deepEqual((await s.grokShown()).map(one => [one.method, one.state]), [['grok.com', 'ready']])
  await s.poll({ agents: [CLAUDE, GROK_BUILD], accounts: [] })
  assert.deepEqual((await s.grokShown()).map(one => one.state === 'signed_out'), [false])
  await s.poll({ agents: [CLAUDE, { ...GROK_BUILD, problem: 'signed_out' }], accounts: [] })
  assert.deepEqual((await s.grokShown()).map(one => one.state), ['signed_out'])
})

test('a server that doesn’t know an agent takes the poll that names it, shows the others as before and keeps no account, address or limit of it', async t => {
  const s = await connected(t)
  const claude = { ...ACCOUNT, agent: 'claude', method: 'claude.ai', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64) }
  const report = {
    agents: [CLAUDE, { id: 'newcomer', name: 'Newcomer', version: '1.0.0' }],
    accounts: [claude, { ...ACCOUNT, agent: 'newcomer' }],
    sources: [{ id: 'address-1', agent: 'newcomer', name: 'My address', kind: 'local', host: 'localhost:4000', model: 'local', rev: 1 }],
    left: ['claude', 'newcomer'].map(agent => ({ agent, window: 'five_hour', used: 40, resetsAt: null, agoMs: 0 })),
  }
  for (let i = 0; i < 2; i++) assert.deepEqual((await s.poll(report)).answer.commands, [])
  assert.deepEqual((await s.accountsShown()).map(one => [one.agent, one.state]), [['claude', 'ready']])
  const { rows } = await s.platform.db.query<{ accounts: string[]; sources: number; windows: number }>(
    `select array(select agent from machines_accounts order by agent) as accounts, (select count(*)::int from machines_sources) as sources, (select count(*)::int from machines_plan_windows) as windows`)
  assert.deepEqual(rows, [{ accounts: ['claude'], sources: 0, windows: 1 }])
})
