import assert from 'node:assert/strict'
import type { AgentId } from '../../../../../shared/index.ts'
import type { AccountId } from '../../../platform/index.ts'
import { testSignIn } from '../../identity/index.ts'
import { fixtureMember, membersFor } from '../../identity/testing/members.ts'
import { LATEST_RUNNER_VERSION } from '../../machines/index.ts'
import type { StartInput } from '../index.ts'
import type { Holds } from '../../../platform/holders/holders.ts'
import { notHeldBy } from '../reach.ts'
import { setup } from './setup.ts'
import { changedNothing } from './saved.ts'

export const CLAUDE_ONLY: Holds = agent => agent === 'claude'
export const NOT_HELD = notHeldBy(CLAUDE_ONLY)

export const REPO = 'github.com/acme/app'
export const MARK = 'c'.repeat(64)
export const OTHER = 'd'.repeat(64)
export const SHARED = `claude/mark/${MARK}`
export const account = (agent: AgentId, mark: string | null, over: object = {}) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark, address: null, expiresAt: null, ...over })
export const AGENTS = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'codex', name: 'Codex', version: '0.177.3' }]
export const RUNNER = { version: LATEST_RUNNER_VERSION, closes: true, commands: true, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github' }] }

export type Paired = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['pair']>>

export const bench = async (options: Parameters<typeof setup>[0] = {}) => benchOn(await setup(options))

export async function putWorkOrders(s: Awaited<ReturnType<typeof bench>>, project: string, ids: readonly string[]) {
  s.records.policy('workOrders', { owner: 'factory', reads: 'place', serverCreated: true })
  const placed = await s.records.mutate(s.person.accountId, 'server:factory', ids.map(id => ({
    mutationId: `factory:order:${id}`, op: 'put', collection: 'workOrders', id, data: { project },
  })))
  assert.deepEqual(placed.map(order => order.status), ids.map(() => 'applied'))
}

async function benchOn(s: Awaited<ReturnType<typeof setup>>) {
  const person = await testSignIn(s.app, s.platform)
  s.runs.workGrants(s.machines.grants)
  s.machines.buildGate(async () => null)
  const reported = new Map<string, unknown[]>()
  const poll = (computer: Paired, accounts = reported.get(computer.token) ?? [account('claude', MARK), account('codex', null)], running: string[] = [], agents: unknown[] = AGENTS, more: object = {}) => {
    reported.set(computer.token, accounts)
    return s.poll(computer.token, running, agents, { ...RUNNER, ...more, accounts })
  }
  const claim = async (computer: Paired) => (await poll(computer)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const members = new Set<AccountId>([person.accountId])
  const computer = async (name: string, accounts?: unknown[], os?: string, owner?: AccountId) => {
    if (owner && !members.has(owner)) {
      if (members.size === 1) await membersFor(s.platform.db, person.accountId).allowSeveral()
      await fixtureMember(s.platform.db, person.accountId, owner)
      members.add(owner)
    }
    const paired = await s.pair(person.accountId, name, os, owner)
    await poll(paired, accounts)
    return paired
  }
  const set = async (data: Record<string, unknown>) => {
    await s.records.mutate(person.accountId, 'browser', [{ mutationId: `set-${Math.random()}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, ...data } }])
  }
  let n = 0
  const start = (more: Partial<StartInput> = {}) => s.runs.start(person.accountId, { sessionId: `ses-${++n}`, requestId: `req-${n}`, message: 'Do it', startedBy: person.accountId, ...more })
  const run = async (id: Parameters<typeof s.runs.get>[1]) => {
    const found = await s.runs.get(person.accountId, id)
    assert.ok(found)
    return found
  }
  const finish = async (on: Paired, id: string, leaseToken: string, last: object = { type: 'done', text: 'Done.' }) => {
    assert.equal((await s.report(on.token, id, leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, ...last }])).status, 200)
    if ('type' in last && last.type === 'question') await changedNothing(s.platform.db, id)
  }
  const post = async (path: string, body: object) => {
    const res = await s.request('POST', path, { headers: person.headers, body: { requestId: `http-${++n}`, ...body } })
    return { status: res.status, body: (await res.json()) as { run: Awaited<ReturnType<typeof run>>; error?: { code: string; message: string } } }
  }
  const settled = async () => { s.platform.clock.advance(5_000); for (let i = 0; i < 5; i++) await s.runs.sweep() }
  const keyOf = async (on: Paired, agent: AgentId) => {
    const found = (await s.records.snapshot(person.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === on.machineId && r.data?.['agent'] === agent)
    assert.ok(found?.data)
    return { id: found.id, source: String(found.data['source']) }
  }
  return { ...s, beside: () => benchOn(s), person, poll, claim, computer, set, start, run, finish, post, settled, keyOf }
}

export async function joined(s: Pick<Awaited<ReturnType<typeof bench>>, 'app' | 'platform' | 'person' | 'request'>): Promise<AccountId> {
  const { accountId } = await testSignIn(s.app, s.platform)
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: s.person.headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, s.person.accountId)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  return accountId
}

export async function joinedFactory(s: Awaited<ReturnType<typeof bench>>): Promise<AccountId> {
  const workspace = s.person.accountId
  s.platform.config.factoryMembersFor = new Set([workspace])
  const person = await joined(s)
  const changed = await s.request('PATCH', '/api/members/' + person, { headers: s.person.headers, body: { factory: true } })
  assert.equal(changed.status, 200)
  const reader = { workspace, person: workspace }
  const [team] = await s.records.mutate<string>(reader, 'browser', [
    { collection: 'teams', id: 'studio', mutationId: 'factory-team', op: 'put', data: { name: 'Studio', access: 'open', members: [workspace] } },
  ])
  assert.equal(team?.status, 'applied')
  const [project] = await s.records.mutate<string>(reader, 'browser', [
    { collection: 'projects', id: 'portal', mutationId: 'factory-project', op: 'put', data: { name: 'Portal', team: 'studio' } },
  ])
  assert.equal(project?.status, 'applied')
  return person
}
