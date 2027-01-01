import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after } from 'node:test'
import type { SourcePick } from '../../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Module, type OutboxMessage } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../../identity/index.ts'
import { fixtureAccounts } from '../../identity/testing/members.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { runs, type RunsHandle } from '../index.ts'
import { SETTLED_TOPICS, WAITING_TOPICS, type RunWaiting } from '../store.ts'

export const closers: Array<() => Promise<void>> = []
after(() => Promise.all(closers.map(close => close())))

export const MODULES: readonly Module[] = [identity, workspace, files, machines, runs]

export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.341', model: 'sonnet' }

const HELD_SAID_MS = 50

const MARKS: Record<string, string> = { claude: 'c'.repeat(64), codex: 'e'.repeat(64) }

export const sharedAccounts = (agents: readonly unknown[]): object[] =>
  (agents as { id: string }[]).flatMap(({ id }) => (MARKS[id] ? [{ agent: id, method: id === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: MARKS[id], address: null, expiresAt: null }] : []))

const commandsOf = async (res: Response) => ((await res.json()) as { commands: RunnerCommand[] }).commands

export async function setup(options: TestPlatformOptions = {}, others: readonly Module[] = []) {
  await Promise.all(closers.splice(0).map(close => close()))
  const settled: OutboxMessage[] = []
  const waiting: RunWaiting[] = []
  let handles: { accounts: IdentityHandle; machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      handles = { accounts: use(identity), machines: use(machines), records: use(workspace), runs: use(runs), files: use(files) }
      handles.machines.workSwitch(async () => null)
      handles.runs.buildGate(async () => null)
      for (const topic of SETTLED_TOPICS) platform.outbox.on(topic, async message => void settled.push(message))
      for (const topic of WAITING_TOPICS) platform.outbox.on<RunWaiting>(topic, async message => void waiting.push(message.payload))
      return {}
    },
  }
  const { app, platform } = await testApp([...MODULES, ...others, probe], options)
  closers.push(() => platform.close())
  if (!handles) throw new Error('runs did not start')
  const h = handles
  setPollHold(platform, 0)
  const request = (method: string, path: string, init: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  const paired: { machineId: MachineId; token: string }[] = []
  const pair = async (accountId: AccountId, name = 'Quan laptop', os = 'Ubuntu 24.04', owner = accountId) => {
    platform.clock.advance(1)
    await fixtureAccounts(platform.db, accountId)
    const { code } = await h.machines.createPairingCode(accountId, owner)
    const res = await request('POST', '/api/runner/pair', { body: { code, name, os } })
    assert.equal(res.status, 200)
    const computer = (await res.json()) as { token: string; machineId: MachineId }
    paired.push(computer)
    return computer
  }
  const answered = async (token: string, running: string[] = [], agents: unknown[] = [CLAUDE], more: object = {}): Promise<Response> => {
    const res = await request('POST', '/api/runner/poll', { token, body: { agents, running, version: LATEST_RUNNER_VERSION, accounts: sharedAccounts(agents), ...more } })
    assert.equal(res.status, 200)
    return res
  }
  const poll = async (...args: Parameters<typeof answered>): Promise<RunnerCommand[]> => commandsOf(await answered(...args))
  const heldPoll = async (holdMs: number, ...args: Parameters<typeof answered>): Promise<{ commands: Promise<RunnerCommand[]> }> => {
    setPollHold(platform, holdMs, HELD_SAID_MS)
    const res = await answered(...args)
    assert.equal(res.headers.get('x-accel-buffering'), 'no', 'the server holds this poll open')
    return { commands: commandsOf(res) }
  }
  const claim = async (token: string, running: string[] = []): Promise<RunSpec[]> =>
    (await poll(token, running)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const report = (token: string, runId: string, leaseToken: string, events: unknown[]) =>
    request('POST', `/api/runner/runs/${runId}/events`, { token, body: { leaseToken, events } })
  const record = async (accountId: AccountId, collection: string, id: string) =>
    (await h.records.snapshot(accountId)).records.find(r => r.collection === collection && r.id === id)?.data ?? null
  const changes = async (accountId: AccountId) => {
    const page = await h.records.changesSince(accountId, 0)
    return page.resync ? [] : page.changes
  }
  const outbox = async () => {
    await platform.outbox.drain()
    return settled
  }
  const pickOf = async (accountId: AccountId, { agent = 'claude', model, machineId, work, pick }: Partial<Parameters<RunsHandle['start']>[1]>, usual = {}) => {
    const mark = MARKS[agent]
    if (work?.action === 'build' && !pick) {
      const own = (await h.machines.signIns(platform.db, accountId, machineId ?? undefined)).find(s => s.agent === agent)
      return own ? { pick: { source: `${own.id}/${own.version}`, model: model ?? null, machine: machineId ?? null }, work: { ...work, account: own.id } } : {}
    }
    if (work || pick || (agent === 'claude' && !model && !machineId)) return {}
    const reported = await h.machines.signIns(platform.db, accountId)
    const linked = (await h.machines.list(accountId)).map(c => c.id)
    const silent = reported.some(s => s.agent === agent && !machineId) ? [] : paired.filter(c => linked.includes(c.machineId) && (!machineId || c.machineId === machineId) && !reported.some(s => s.machine === c.machineId && s.agent === agent))
    for (const { token } of silent) await poll(token, [], [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'codex', name: 'Codex', version: '0.177.3' }])
    const known = (await h.machines.signIns(platform.db, accountId)).some(s => s.agent === agent && s.mark === mark && (!machineId || s.machine === machineId))
    return known ? { pick: { ...usual, source: `${agent}/mark/${mark}`, model: model ?? null, machine: machineId ?? null } } : {}
  }
  const start = async (accountId: AccountId, { usual, ...extra }: Partial<Parameters<RunsHandle['start']>[1]> & { usual?: Pick<SourcePick, 'usualModel'> } = {}, within: Parameters<RunsHandle['start']>[2] = {}) =>
    h.runs.start(accountId, { sessionId: `ses-${randomUUID()}`, agent: 'claude', message: 'Tóm tắt hợp đồng', startedBy: accountId, ...extra, ...await pickOf(accountId, extra, usual) }, within)
  return { app, platform, ...h, request, pair, poll, heldPoll, claim, report, record, changes, outbox, start, waiting }
}

export type Setup = Awaited<ReturnType<typeof setup>>

export const newAccount = (): AccountId => newId('acct')
export const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

export async function claimedRun(s: Setup) {
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token, machineId } = await s.pair(accountId)
  const run = await s.start(accountId)
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  return { accountId, token, machineId, run, spec }
}
