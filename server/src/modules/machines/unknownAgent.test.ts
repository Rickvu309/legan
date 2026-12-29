import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const LATER = 'later-agent'
const PROGRAMS = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: LATER, name: 'Later Agent', version: '3.0.0' }]
const account = (agent: string) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'later', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null })
const address = (id: string, agent: string) => ({ id, agent, name: `At ${id}`, kind: 'key', host: 'ai.example.com', model: null, rev: 1, problem: null })
const ACCOUNTS = [account('claude'), account(LATER)]
const SOURCES = [address('known-one', 'claude'), address('later-one', LATER)]

async function server(t: TestContext, database?: string) {
  let handles: { machines: MachinesHandle; records: WorkspaceHandle } | undefined
  const ended: unknown[] = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      handles = { machines: use(machines), records: use(workspace) }
      platform.outbox.on('machines.account.ended', async message => void ended.push(message.payload))
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { ownSourcesFor: { mode: 'on' }, ...(database && { database }) })
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const h = handles
  setPollHold(platform, 0)
  const poll = async (token: string, more: object = {}) => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ agents: PROGRAMS, running: [], version: LATEST_RUNNER_VERSION, accounts: ACCOUNTS, sources: SOURCES, ...more }) })
    assert.equal(res.status, 200)
    await res.text()
  }
  const shown = async (accountId: AccountId, collection: string) =>
    (await h.records.snapshot(accountId)).records.filter(record => record.collection === collection).map(record => record.data).toSorted((a, b) => String(a?.['agent']).localeCompare(String(b?.['agent'])))
  return { app, platform, ...h, ended, poll, shown }
}

type Server = Awaited<ReturnType<typeof server>>

async function withLater(t: TestContext) {
  const s = await server(t)
  const person = await testSignIn(s.app, s.platform)
  const { code } = await s.machines.createPairingCode(person.accountId)
  const paired = await s.app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Ubuntu 24.04' }) })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: MachineId }
  await s.poll(token, { accounts: [account('claude'), { ...account('codex'), method: 'chatgpt' }], sources: [address('known-one', 'claude'), address('later-one', 'codex')] })
  await s.platform.db.query("update machines_accounts set agent = $2, detected = detected || $3, connected = connected || $3, shown = shown || $3 where machine_id = $1 and agent = 'codex'", [machineId, LATER, JSON.stringify({ agent: LATER })])
  await s.platform.db.query("update machines_sources set agent = $2, shown = shown || $3 where machine_id = $1 and agent = 'codex'", [machineId, LATER, JSON.stringify({ agent: LATER })])
  const stored = (await s.records.snapshot(person.accountId)).records.filter(record => record.data?.['agent'] === 'codex')
  await s.records.mutate(person.accountId, 'server:machines', stored.map(({ collection, id, data }) => ({ mutationId: `machines:later:${id}`, collection, id, op: 'put' as const, person: person.accountId, data: { ...data, agent: LATER } })))
  return { ...s, person, token, machineId }
}

const rows = async (s: Server, machineId: MachineId) => ({
  accounts: (await s.platform.db.query('select agent, choice, version, detected, connected, connected_at from machines_accounts where machine_id = $1 and agent = $2', [machineId, LATER])).rows,
  sources: (await s.platform.db.query('select agent, local_id, version, rev, is_on, gone_at from machines_sources where machine_id = $1 and agent = $2', [machineId, LATER])).rows,
})

test('a computer that reports again leaves a stored account and address of an agent the server doesn’t know as they are', async t => {
  const s = await withLater(t)
  const before = await rows(s, s.machineId)
  assert.deepEqual([before.accounts.length, before.sources.length], [1, 1])

  for (const more of [{}, { accounts: [account('claude')], sources: [address('known-one', 'claude')] }]) {
    s.platform.clock.advance(60_000)
    await s.poll(s.token, more)
    await s.platform.outbox.drain()
    assert.deepEqual(await rows(s, s.machineId), before)
    assert.deepEqual(s.ended, [], 'nobody is told that the account has ended')
  }
})

test('a server that starts with a stored account and address of an agent it doesn’t know gives every list', async t => {
  const first = await withLater(t)
  await first.platform.close()
  const s = await server(t, first.platform.database)
  await s.poll(first.token)

  const get = async (path: string) => {
    const res = await s.app.request(`/api${path}`, { headers: first.person.headers })
    assert.equal(res.status, 200, path)
    return res.json()
  }
  await get('/machines')
  await get('/machines/left')
  const signIns = await s.machines.signIns(s.platform.db, first.person.accountId)
  assert.deepEqual(signIns.map(signIn => [signIn.agent, signIn.refusal]).toSorted(), [['claude', null], [LATER, null]])
  assert.deepEqual((await s.shown(first.person.accountId, 'agentAccounts')).map(data => data?.['agent']), ['claude', LATER])
  assert.deepEqual((await s.shown(first.person.accountId, 'computers')).map(data => ((data?.['agents'] ?? []) as { id: string }[]).map(({ id }) => id)), [['claude', LATER]])
  assert.equal((await s.shown(first.person.accountId, 'aiSources')).length, 2)
})

test('a page gets no agent without a version, also when it lists the computers, pauses one or sets how much it does at once', async t => {
  const s = await server(t)
  const person = await testSignIn(s.app, s.platform)
  const { code } = await s.machines.createPairingCode(person.accountId)
  const paired = await s.app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Ubuntu 24.04' }) })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: MachineId }
  await s.poll(token, { agents: [PROGRAMS[0], { id: 'codex', name: 'Codex', problem: 'unchecked' }], accounts: [account('claude')], sources: [] })
  assert.deepEqual((await s.machines.list(person.accountId))[0]?.agents.map(({ id, version }) => [id, version]), [['claude', '2.1.347'], ['codex', null]], 'the server itself knows of both')

  type Shown = { owner?: string; agents: { id: string; version: string }[] }
  const answer = async (method: string, path: string, body?: object) => {
    const res = await s.app.request(`/api/machines${path}`, { method, headers: { 'content-type': 'application/json', ...person.headers }, ...(body && { body: JSON.stringify(body) }) })
    assert.equal(res.status, 200, path)
    return (await res.json()) as { computer?: Shown; computers?: Shown[] }
  }
  for (const [what, shown] of [
    ['the list', (await answer('GET', '')).computers?.[0]],
    ['a pause', (await answer('PUT', `/${machineId}/paused`, { paused: true })).computer],
    ['how much at once', (await answer('PUT', `/${machineId}/at-once`, { atOnce: 3 })).computer],
  ] as const) {
    assert.ok(shown, what)
    assert.deepEqual(shown.agents.map(({ id, version }) => [id, version]), [['claude', '2.1.347']], what)
    assert.equal('owner' in shown, false, what)
  }
})
