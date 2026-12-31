import assert from 'node:assert/strict'
import { after } from 'node:test'
import type { AgentId, DetectedAccount } from '../../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../../platform/agents/agentList.ts'
import type { AccountId, FileId, MachineId, Module, Platform, RunId } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { joinedHub } from '../../machines/testing/hub.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { subagents, type SubagentsHandle } from '../index.ts'
import type { StartAnswer, StartAsk } from '../start.ts'

export const markOf = (agent: AgentId): string => String(AGENT_IDS.indexOf(agent as (typeof AGENT_IDS)[number]) + 1).repeat(64)
export const sourceOf = (agent: AgentId): string => `${agent}/mark/${markOf(agent)}`
export const signIn = (agent: AgentId, over: Partial<DetectedAccount> = {}): object => ({ agent, method: AGENTS[agent].planSignIn.method, plan: 'max', label: `m•••@${agent}.com`, fingerprint: markOf(agent), mark: markOf(agent), address: null, expiresAt: null, ...over })
export const PROGRAMS = AGENT_IDS.map(id => ({ id, name: AGENTS[id].name, version: '99.0.0' }))
export type Computer = { token: string; machineId: MachineId }
type Handles = { machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; files: FilesHandle; subagents: SubagentsHandle }

export async function open(options: TestPlatformOptions = {}) {
  let handles: Handles | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { machines: use(machines), records: use(workspace), runs: use(runs), files: use(files), subagents: use(subagents) }
      handles.machines.workSwitch(async () => null)
      handles.runs.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, subagents, probe], { router: true, grokBuild: 'open', subagents: { mode: 'on' }, ...options })
  if (!handles) throw new Error('The modules did not start.')
  setPollHold(platform, 0)
  return { app, platform, ...handles }
}

export const turn = (platform: Platform, mode: 'on' | 'off'): void => { platform.config.subagents = { ...platform.config.subagents, mode, on: () => mode === 'on' } }

export async function bench({ accounts = AGENT_IDS.map(id => signIn(id)), on = {} as object | null, codexOutside, every }: { accounts?: object[]; on?: object | null; codexOutside?: 'open'; every?: Platform['every'] } = {}) {
  const s = await open({ ...(codexOutside && { codexOutside }), ...(every && { every }) })
  after(() => s.platform.close())
  const { app, platform } = s
  const person = await testSignIn(app, platform)
  const me = person.accountId
  let n = 0
  const call = (path: string, token: string | null, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const pair = async (name: string, owner: AccountId = me): Promise<Computer> => {
    platform.clock.advance(1)
    const { code } = await s.machines.createPairingCode(me, owner)
    const res = await call('/api/runner/pair', null, { code, name, os: 'Ubuntu 24.04' })
    assert.equal(res.status, 200)
    return await res.json() as Computer
  }
  const told = new Map<string, object>()
  const poll = async (at: Computer, more: object = {}): Promise<RunSpec[]> => {
    const body = { agents: PROGRAMS, accounts, running: [], version: LATEST_RUNNER_VERSION, commands: true, closes: true, ...told.get(at.token), ...more }
    told.set(at.token, { ...told.get(at.token), ...more, running: [] })
    const res = await call('/api/runner/poll', at.token, body)
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const desk = await pair('Desk')
  await poll(desk)
  const roomy = async ({ machineId }: Computer) => {
    const size = await app.request(`/api/machines/${machineId}/at-once`, { method: 'PUT', headers: person.headers, body: JSON.stringify({ atOnce: 4 }) })
    assert.ok(size.ok, `${size.status}`)
  }
  await roomy(desk)
  const write = async (collection: string, id: string, data: object | null) => {
    const [answer] = await s.records.mutate(me, 'browser', [{ mutationId: `m-${++n}`, collection, id, ...(data ? { op: 'put' as const, data: data as Record<string, unknown> } : { op: 'delete' as const }) }])
    assert.equal(answer?.status, 'applied', JSON.stringify(answer))
  }
  const settings = (subagentsSetting: object | null, more: object = {}) => write('settings', 'computer', { agent: 'claude', models: {}, ...more, ...(subagentsSetting && { subagents: { on: true, ...subagentsSetting } }) })
  await settings(on)
  const specs = new Map<string, RunSpec>()
  const works = async (id: string) => {
    for (const spec of await poll(desk)) specs.set(spec.id, spec)
    const spec = specs.get(id)
    assert.ok(spec, `the computer has the run: ${JSON.stringify(await s.runs.get(me, id as RunId))}`)
    return spec
  }
  const main = async (more: Partial<Parameters<RunsHandle['start']>[1]> = {}): Promise<RunSpec> => {
    const run = await s.runs.start(me, { sessionId: `main-${++n}`, requestId: `req-${n}`, message: 'Compare them', startedBy: me, pick: { agent: 'claude', chosen: true }, ...more, work: null })
    return works(run.id)
  }
  const report = async (spec: RunSpec, events: object[]) => {
    const res = await call(`/api/runner/runs/${spec.id}/events`, desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: `agent-${spec.id.replace('_', '-')}` }, ...events.map((event, i) => ({ seq: i + 2, ...event }))] })
    assert.equal(res.status, 200, await res.text())
  }
  const done = (spec: RunSpec, more: object = {}) => report(spec, [{ type: 'done', text: 'Done.', ...more }])
  const start = (run: string, more: Partial<StartAsk> = {}): Promise<StartAnswer> => s.subagents.start(me, { run: run as RunId, key: `key-${++n}`, title: 'Part', task: 'Read it', ...more })
  const started = async (run: string, more: Partial<StartAsk> = {}) => {
    const answer = await start(run, more)
    assert.ok(answer.ok, JSON.stringify(answer))
    return answer.subagent
  }
  const refused = async (run: string, more: Partial<StartAsk> = {}) => {
    const answer = await start(run, more)
    assert.ok(!answer.ok, 'it did not start')
    return answer
  }
  const run = async (id: string) => {
    const found = await s.runs.get(me, id as RunId)
    assert.ok(found)
    return found
  }
  const file = async (name: string): Promise<{ fileId: FileId; path: string }> => ({ fileId: (await s.files.put(me, { name, body: new TextEncoder().encode(`text of ${name}`), source: 'upload' })).id, path: `inputs/${name}` })
  const chats = async () => (await s.records.list(me, 'agentSessions')).map(record => record.id).toSorted()
  const going = async () => [...(await s.runs.chats.newest(platform.db, me, (await chats()).filter(id => id.startsWith('sub-')))).values()].filter(one => one.goesOn && one.state !== 'stopping').map(one => one.runId)
  const hub = async (name: string, kinds: readonly ('key' | 'local')[]): Promise<string> => {
    const computer = await pair(name)
    await poll(computer, { agents: [], accounts: [] })
    const { machineId } = computer
    platform.config.hub = { mode: 'on', accounts: new Set() }
    await joinedHub(platform.db, { account: me, hub: machineId, caller: desk.machineId, kinds })
    return `claude/hub/${machineId}`
  }
  const drain = () => platform.outbox.drain()
  return { ...s, person, me, desk, pair, roomy, poll, write, settings, works, main, report, done, start, started, refused, run, file, chats, going, hub, drain, call }
}
export type Bench = Awaited<ReturnType<typeof bench>>
