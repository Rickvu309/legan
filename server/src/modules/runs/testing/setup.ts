import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after } from 'node:test'
import { newId, type AccountId, type MachineId, type Module, type OutboxMessage } from '../../../platform/index.ts'
import { testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { runs, type RunsHandle } from '../index.ts'
import { SETTLED_TOPICS, WAITING_TOPICS, type RunWaiting } from '../store.ts'

export const closers: Array<() => Promise<void>> = []
after(() => Promise.all(closers.map(close => close())))

export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.341', model: 'sonnet' }

export async function setup(options: TestPlatformOptions = {}) {
  await Promise.all(closers.splice(0).map(close => close()))
  const settled: OutboxMessage[] = []
  const waiting: RunWaiting[] = []
  let handles: { machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: pathToFileURL(mkdtempSync(join(tmpdir(), 'legan-probe-')) + '/'),
    start(platform, use) {
      handles = { machines: use(machines), records: use(workspace), runs: use(runs), files: use(files) }
      handles.machines.workSwitch(async () => null)
      handles.runs.buildGate(async () => null)
      for (const topic of SETTLED_TOPICS) platform.outbox.on(topic, async message => void settled.push(message))
      for (const topic of WAITING_TOPICS) platform.outbox.on<RunWaiting>(topic, async message => void waiting.push(message.payload))
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe], options)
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
  const pair = async (accountId: AccountId, name = 'Quan laptop', os = 'Ubuntu 24.04') => {
    const { code } = await h.machines.createPairingCode(accountId)
    const res = await request('POST', '/api/runner/pair', { body: { code, name, os } })
    assert.equal(res.status, 200)
    return (await res.json()) as { token: string; machineId: MachineId }
  }
  const poll = async (token: string, running: string[] = [], agents: unknown[] = [CLAUDE], more: object = {}): Promise<RunnerCommand[]> => {
    const res = await request('POST', '/api/runner/poll', { token, body: { agents, running, version: LATEST_RUNNER_VERSION, ...more } })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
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
  const start = (accountId: AccountId, extra: Partial<Parameters<RunsHandle['start']>[1]> = {}) =>
    h.runs.start(accountId, { sessionId: `ses-${randomUUID()}`, agent: 'claude', message: 'Tóm tắt hợp đồng', ...extra })
  return { app, platform, ...h, request, pair, poll, claim, report, record, changes, outbox, start, waiting }
}

export type Setup = Awaited<ReturnType<typeof setup>>

export const newAccount = (): AccountId => newId('acct')
export const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

export async function claimedRun(s: Setup) {
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  const run = await s.start(accountId)
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  return { accountId, token, machineId, run, spec }
}
