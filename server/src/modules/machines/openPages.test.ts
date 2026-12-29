import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer, PlansLeft, WorkTargets } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Snapshot } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const signIn = (agent: string, mark: string) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'xai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null })

const ids = (computer: Computer | undefined) => computer?.agents.map(({ id }) => id)

test('the page’s own calls leave out an agent from the moment it closes to the person, and bring it back when it opens', async t => {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { grokBuild: 'open' })
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  const { code } = await handle.createPairingCode(accountId)
  const send = (path: string, body: object, token?: string) => app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const { token, machineId } = (await (await send('pair', { code, name: 'Studio', os: 'Linux' })).json()) as { token: string; machineId: string }
  const window = { window: 'five_hour', used: 12, resetsAt: null, agoMs: 0 }
  const polled = await send('poll', {
    agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'grok', name: 'Grok Build', version: '0.2.300' }], running: [], version: LATEST_RUNNER_VERSION,
    accounts: [signIn('claude', 'c'), signIn('grok', 'd')], left: [{ agent: 'claude', ...window }],
  }, token)
  assert.equal(polled.status, 200)

  const call = async <T>(path: string, body?: object) => {
    const response = await app.request(`/api/machines${path}`, { method: body ? 'PUT' : 'GET', headers: { ...headers, 'x-legan-agents': 'claude,codex,grok', ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    assert.equal(response.status, 200, path)
    return (await response.json()) as T
  }
  const { records } = (await (await app.request('/api/sync/snapshot', { headers: { ...headers, 'x-legan-agents': 'claude,codex,grok' } })).json()) as Snapshot
  const agentOf = new Map(records.filter(({ collection }) => collection === 'agentAccounts').map(({ id, data }) => [id, data?.['agent']]))
  const seen = async () => [
    ids((await call<{ computers: Computer[] }>('')).computers[0]),
    ids((await call<{ computer: Computer }>(`/${machineId}/paused`, { paused: false })).computer),
    ids((await call<{ computer: Computer }>(`/${machineId}/at-once`, { atOnce: 2 })).computer),
    Object.keys((await call<WorkTargets>('/targets')).accounts).map(id => agentOf.get(id)).toSorted(),
    (await call<PlansLeft>('/left')).plans.map(({ source }) => source.split('/')[0]),
  ]
  const all = ['claude', 'grok']
  assert.deepEqual((await seen()).slice(0, 4), [all, all, all, all])
  const { openAgents } = platform.config
  platform.config.openAgents = async () => agent => agent !== 'grok'
  assert.deepEqual(await seen(), [['claude'], ['claude'], ['claude'], ['claude'], ['claude']])
  platform.config.openAgents = async () => agent => agent !== 'claude'
  assert.deepEqual((await seen()).at(-1), [])
  platform.config.openAgents = openAgents
  assert.deepEqual((await seen()).slice(0, 4), [all, all, all, all])
})
