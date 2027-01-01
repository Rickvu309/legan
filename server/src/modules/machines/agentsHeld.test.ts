import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import type { MachineId, Module } from '../../platform/index.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const OTHERS = AGENT_IDS.filter(id => id !== 'grok')
const account = (agent: string) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'xai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null })

async function connected(t: TestContext, options: TestPlatformOptions = {}) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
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
  const stored = async () => {
    const { rows: [computer] } = await platform.db.query<{ agents: { id: string }[] }>('select agents from machines_computers where id = $1', [machineId])
    const { rows: accounts } = await platform.db.query<{ agent: string }>('select agent from machines_accounts where machine_id = $1 order by agent', [machineId])
    return [computer?.agents.map(({ id }) => id), accounts.map(({ agent }) => agent)]
  }
  return { platform, computers, poll, shown, signedIn, stored }
}

test('a computer that holds back an agent Legan knows hears the list at once, and that agent is not shown yet', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 600, 200)
  for (const agentsHeld of [['codex'], ['somebody', 'codex']]) {
    const { answer, held } = await s.poll({ agentsHeld })
    assert.deepEqual(answer, { commands: [], agents: OTHERS })
    assert.equal(held, false)
    assert.deepEqual(await s.shown(), ['claude'])
    assert.equal((await s.poll({})).held, true)
  }
})

test('a computer that goes on holding an agent back is told at once only the first time, until it holds nothing back', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 600, 200)
  const asked = async (more: object) => {
    const { answer, held } = await s.poll(more)
    return [held, answer.agents]
  }
  assert.deepEqual(await asked({ agentsHeld: ['codex'] }), [false, OTHERS])
  for (const agentsHeld of [['codex'], ['codex', 'somebody']]) assert.deepEqual(await asked({ agentsHeld }), [true, OTHERS])
  assert.deepEqual(await asked({}), [true, undefined])
  assert.deepEqual(await asked({ agentsHeld: ['codex'] }), [false, OTHERS])
})

test('a computer whose first poll was replaced is told at once by the next one', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 600, 200)
  let next: ReturnType<typeof s.poll> | undefined
  const asks = (number: number) => s.poll({ agentsHeld: ['codex'], sender: { process: 'a', number } })
  s.computers.onPoll(async ({ signal }) => {
    if (!next) {
      next = asks(2)
      await next
    }
    if (!signal.aborted) await once(signal, 'abort')
    return []
  })
  const first = await asks(1)
  assert.deepEqual(first.answer, { commands: [], replaced: true })
  assert.deepEqual(await next, { answer: { commands: [], agents: OTHERS }, held: false })
  assert.equal((await asks(3)).held, true)
})

test('a computer that holds back Grok Build hears at once that it is open to its owner, and neither the computer nor its accounts show it yet', async t => {
  const s = await connected(t, { grokBuild: 'open' })
  setPollHold(s.platform, 1500, 300)
  const { answer, held } = await s.poll({ accounts: [account('claude')], agentsHeld: ['grok'] })
  assert.deepEqual(answer.agents, AGENT_IDS)
  assert.equal(held, false)
  assert.deepEqual([await s.shown(), await s.signedIn()], [['claude'], ['claude']])
})

test('a computer that holds back an agent that is not open to its owner waits as usual and is not told of it', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 600, 200)
  for (let poll = 0; poll < 2; poll++) {
    const { answer, held } = await s.poll({ agentsHeld: ['grok'] })
    assert.deepEqual([held, answer], [true, { commands: [], agents: OTHERS }])
  }
  assert.equal((await s.poll({ agentsHeld: ['grok', 'codex'] })).held, false)
})

for (const grokBuild of [undefined, 'open'] as const) test(`a computer that names Grok Build shows it ${grokBuild ? 'to an owner it is open to' : 'to no owner it is closed to'}`, async t => {
  const s = await connected(t, grokBuild && { grokBuild })
  const agents = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'grok', name: 'Grok Build', version: '0.2.300' }]
  await s.poll({ agents, accounts: [account('claude'), account('grok')] })
  assert.deepEqual(await s.shown(), grokBuild ? ['claude', 'grok'] : ['claude'])
  assert.deepEqual(await s.stored(), grokBuild ? [['claude', 'grok'], ['claude', 'grok']] : [['claude'], ['claude']])
  await s.poll({ agents: [agents[0], { id: 'grok', name: 'Grok Build', problem: 'missing' }] })
  assert.deepEqual((await s.stored())[0], grokBuild ? ['claude', 'grok'] : ['claude'])
})

test('the server looks up what is open to an owner only for an agent a person has to choose, named by the poll or stored for the computer', async t => {
  const s = await connected(t, { grokBuild: 'open' })
  const { openAgents } = s.platform.config
  let asked = 0
  s.platform.config.openAgents = (...about) => (asked++, openAgents(...about))
  const grok = { id: 'grok', name: 'Grok Build', version: '0.2.300' }
  const source = { id: 'a'.repeat(12), agent: 'codex', name: 'Mine', kind: 'local', host: '127.0.0.1', model: null, rev: 1 }
  for (const [more, times] of [
    [{}, 0], [{ accounts: [account('claude')], sources: [source], agentsHeld: ['codex', 'somebody'] }, 0],
    [{ agents: [grok] }, 1], [{ agentsHeld: ['grok'] }, 1], [{ accounts: [account('grok')] }, 1], [{ left: [{ agent: 'grok', window: 'week', used: 5, resetsAt: null, agoMs: 0 }] }, 1],
    [{ accounts: [account('claude')] }, 1],
  ] as const) {
    asked = 0
    await s.poll(more)
    assert.equal(asked, times, JSON.stringify(more))
  }
})

test('a computer that holds back only agents Legan doesn’t know hears the list when its usual poll ends', async t => {
  const s = await connected(t)
  setPollHold(s.platform, 1500, 300)
  const { answer, held } = await s.poll({ agentsHeld: ['somebody', 'constructor'] })
  assert.deepEqual(answer, { commands: [], agents: OTHERS })
  assert.equal(held, true)
})

test('a computer that holds nothing back, or says it in a way Legan can’t read, gets the answer it always got', async t => {
  const s = await connected(t)
  for (const more of [{}, ...[[], 'codex', null, 7, [7], ['A B'], ['x'.repeat(33)], Array.from({ length: 11 }, (_, i) => `agent-${i}`)].map(agentsHeld => ({ agentsHeld }))])
    assert.deepEqual((await s.poll(more)).answer, { commands: [] }, JSON.stringify(more))
})
