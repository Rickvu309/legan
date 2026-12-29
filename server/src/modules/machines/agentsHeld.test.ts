import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { MachineId, Module } from '../../platform/index.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

async function connected(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const { accountId } = await testSignIn(app, platform)
  const send = (path: string, body: object, token?: string) =>
    app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const { code } = await computers.createPairingCode(accountId)
  const { token, machineId } = (await (await send('pair', { code, name: 'Desk', os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
  const poll = async (more: object) => {
    const response = await send('poll', { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }], running: [], version: LATEST_RUNNER_VERSION, ...more }, token)
    assert.equal(response.status, 200)
    return { answer: (await response.json()) as { commands: unknown[]; agents?: string[] }, held: response.headers.get('x-accel-buffering') === 'no' }
  }
  const shown = async () => (await computers.get(accountId, machineId))?.agents.map(({ id }) => id)
  const signedIn = async () => (await computers.signIns(platform.db, accountId)).map(({ agent }) => agent)
  return { platform, poll, shown, signedIn }
}

test('a computer that holds back an agent Legan knows hears the list at once, and that agent is not shown yet', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  for (const agentsHeld of [['codex'], ['somebody', 'codex']]) {
    const { answer, held } = await s.poll({ agentsHeld })
    assert.deepEqual(answer, { commands: [], agents: AGENT_IDS })
    assert.equal(held, false)
  }
  assert.deepEqual(await s.shown(), ['claude'])
})

test('a computer that holds back Grok Build hears at once that Legan knows it, and neither the computer nor its accounts show it yet', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  const account = { agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }
  const { answer, held } = await s.poll({ accounts: [account], agentsHeld: ['grok'] })
  assert.ok(answer.agents?.includes('grok'))
  assert.equal(held, false)
  assert.deepEqual([await s.shown(), await s.signedIn()], [['claude'], ['claude']])
})

test('a computer that holds back only agents Legan doesn’t know hears the list when its usual poll ends', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  const { answer, held } = await s.poll({ agentsHeld: ['somebody', 'constructor'] })
  assert.deepEqual(answer, { commands: [], agents: AGENT_IDS })
  assert.equal(held, true)
})

test('a computer that holds nothing back, or says it in a way Legan can’t read, gets the answer it always got', async t => {
  const s = await connected(t)
  for (const more of [{}, ...[[], 'codex', null, 7, [7], ['A B'], ['x'.repeat(33)], Array.from({ length: 11 }, (_, i) => `agent-${i}`)].map(agentsHeld => ({ agentsHeld }))])
    assert.deepEqual((await s.poll(more)).answer, { commands: [] }, JSON.stringify(more))
})
