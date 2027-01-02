import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after } from 'node:test'
import type { AgentId } from '../../../../../shared/index.ts'
import type { AccountId, Module } from '../../../platform/index.ts'
import { AGENT_IDS, AGENTS } from '../../../platform/agents/agentList.ts'
import { NO_MIGRATIONS, testApp } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { subagents, type SubagentsHandle } from '../index.ts'

const MARKS: Record<AgentId, string> = { claude: 'c'.repeat(64), codex: 'e'.repeat(64), grok: 'd'.repeat(64) }

type Start = Partial<Parameters<RunsHandle['start']>[1]>

export async function desk(mode: 'off' | 'list' | 'on' = 'on') {
  let handles: { machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; files: FilesHandle; subagents: SubagentsHandle } | undefined
  const jobs: Array<() => unknown> = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { machines: use(machines), records: use(workspace), runs: use(runs), files: use(files), subagents: use(subagents) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, subagents, probe], { router: true, grokBuild: 'open', codexOutside: 'open', subagents: { mode, accounts: new Set(['acct_other']) }, every: (_ms, job) => void jobs.push(job) })
  after(() => platform.close())
  assert.ok(handles)
  const h = handles
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const me = browser.accountId
  const request = (path: string, token: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) })

  const pair = async (person: AccountId = me) => {
    platform.clock.advance(1)
    const { code } = await h.machines.createPairingCode(me, person)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: `Laptop ${randomUUID().slice(0, 4)}`, os: 'Ubuntu 24.04' }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { token: string }).token
  }
  const token = await pair()
  const agents = AGENT_IDS.map(id => ({ id, name: AGENTS[id].name, version: '9.9.9', model: null, ...(id === 'grok' && { models: ['grok-code'] }) }))
  const accounts = AGENT_IDS.map(id => ({ agent: id, method: AGENTS[id].planSignIn.method, plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: MARKS[id], address: null, expiresAt: null }))
  const claim = async (by = token, running: string[] = []): Promise<RunSpec[]> => {
    const res = await request('/api/runner/poll', by, { agents, running, version: LATEST_RUNNER_VERSION, accounts })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  await claim()

  const start = (sessionId: string, message: string, { agent = 'claude', ...more }: Start = {}) =>
    h.runs.start(me, { sessionId, message, startedBy: me, agent, pick: { source: `${agent}/mark/${MARKS[agent as AgentId]}`, model: null, machine: null, chosen: true }, ...more })
  const begin = async (sessionId: string, message: string, more: Start = {}, by = token): Promise<RunSpec> => {
    platform.clock.advance(1000)
    const started = await start(sessionId, message, more)
    const spec = (await claim(by)).find(run => run.id === started.id)
    assert.ok(spec, `${sessionId} was not given to the computer`)
    return spec
  }
  const report = (spec: RunSpec, events: Record<string, unknown>[], by = token) =>
    request(`/api/runner/runs/${spec.id}/events`, by, { leaseToken: spec.leaseToken, events: events.map((event, i) => ({ seq: i + 1, ...event })) })
  const end = async (spec: RunSpec, text: string, by = token) => {
    platform.clock.advance(1000)
    assert.equal((await report(spec, [{ type: 'started' }, { type: 'done', text }], by)).status, 200)
  }
  const chat = async (sessionId: string, turns: readonly (readonly [message: string, answer: string])[], more: Start = {}) => {
    for (const [message, answer] of turns) await end(await begin(sessionId, message, more), answer)
  }
  const call = (spec: RunSpec, method: string, params: object = {}, headers: Record<string, string> = {}) => {
    assert.ok(spec.tools, 'this work got no tools')
    return request(spec.tools.path, spec.tools.token, { jsonrpc: '2.0', id: 1, method, params }, headers)
  }
  const use = async (spec: RunSpec, name: string, input: object = {}): Promise<string> => {
    const res = await call(spec, 'tools/call', { name, arguments: input })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { result: { content: [{ text: string }] } }).result.content[0].text
  }
  const change = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>) => {
    const [result] = await h.records.mutate(me, 'browser', [{ mutationId: randomUUID(), collection, id, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied', JSON.stringify(result))
  }
  const allowWeb = async (issue: string) => {
    const res = await app.request(`/api/issues/${issue}/web`, { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: randomUUID(), allowed: true }) })
    assert.equal(res.status, 200)
  }
  return { ...h, app, platform, browser, me, token, pair, claim, start, begin, report, end, chat, call, use, change, allowWeb, fill: () => Promise.all(jobs.map(job => job())) }
}

export type Desk = Awaited<ReturnType<typeof desk>>
