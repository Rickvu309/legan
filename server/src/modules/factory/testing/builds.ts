import assert from 'node:assert/strict'
import type { AgentAccount, WorkAttempt, WorkAttemptContent, WorkEvidence, WorkOrder } from '../../../../../shared/index.ts'
import type { MachineId, Module, Tx } from '../../../platform/index.ts'
import { isOutboxClaim, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { documents, type DocumentsHandle } from '../../documents/index.ts'
import type { TestSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle, type RunSpec } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { files } from '../../files/index.ts'
import { createHolds } from '../holds.ts'
import { createAttemptReader, createStarts } from '../attempts.ts'
import { createBuildGate } from '../switch.ts'
import { createResults } from '../results.ts'
import type { Factory } from '../context.ts'
import { factory } from '../index.ts'
import { createRevisions } from '../revisions.ts'
import { createStore } from '../store.ts'
import { createOrders, type Orders } from '../workOrders.ts'
import { BODY, CRITERIA, setup } from './bench.ts'

export const REPO = 'github.com/kestrel/client-portal'
export const HEAD = 'b'.repeat(40)
const AGENTS = [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }]
const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
export const REPOS = [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Tests', command: 'npm test', online: true }] }]

export const branchOf = (attempt: number): string => `legan/wo-1-attempt-${attempt}`

export const evidence = (more: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: REPO, base: 'a'.repeat(40), head: HEAD, branch: branchOf(1), files: [{ path: 'src/nhắc việc.ts', change: 'added', added: 12, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
  checks: [{ name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 900, log: null }], ...more,
})

type Handles = { parts: Factory; documents: DocumentsHandle; records: WorkspaceHandle; machines: MachinesHandle; runs: RunsHandle; orders: Orders }

export async function setupBuilds(more: Record<string, unknown> = {}, options: TestPlatformOptions = {}) {
  let handles: Handles | undefined
  const watched: Module<object> = {
    ...factory,
    start(platform, use) {
      const records = use(workspace)
      const store = createStore(platform, records)
      const revisions = createRevisions(platform, store)
      const services = { documents: use(documents), records, machines: use(machines), runs: use(runs), orders: createOrders({ platform, records, store, revisions }) }
      const parts = { ...services, platform, store, revisions, files: use(files), requireAccount: async () => assert.fail(), requireReader: async () => assert.fail(), results: createResults({ platform, records, store }), attempts: createAttemptReader(platform.db, records), buildGate: createBuildGate(platform) }
      handles = { ...services, parts: { ...parts, starts: createStarts(parts), holds: createHolds(parts) } }
      return factory.start(platform, use)
    },
  }
  const bench = await setup(watched, options)
  if (!handles) throw new Error('The factory module did not start.')
  const h = handles
  const { platform, call } = bench
  setPollHold(platform, 0)

  const app = async (method: string, path: string, token: string | null, body: unknown) => {
    const res = await bench.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }

  const computer = async (who: TestSignIn, name: string, previousToken?: string, owner = who.accountId) => {
    const { code } = await h.machines.createPairingCode(who.accountId, owner)
    const { body } = await app('POST', '/runner/pair', null, { code, name, os: 'Ubuntu 24.04', previousToken })
    const { token, machineId } = body as { token: string; machineId: MachineId }
    const claim = async (running: string[] = [], runner: Record<string, unknown> = {}): Promise<RunSpec[]> => {
      const polled = await app('POST', '/runner/poll', token, { agents: AGENTS, running, version: '9.0.0', repos: REPOS, commands: true, accounts: [SIGN_IN], ...runner })
      assert.equal(polled.status, 200)
      return (polled.body as { commands: Array<{ type: string; run?: RunSpec }> }).commands.flatMap(c => (c.type === 'run' && c.run ? [c.run] : []))
    }
    const report = async (spec: RunSpec, events: unknown[]) => {
      const sent = await app('POST', `/runner/runs/${spec.id}/events`, token, { leaseToken: spec.leaseToken, events })
      await platform.outbox.drain()
      return sent.status
    }
    const asks = async (spec: RunSpec, text: string, facts: Record<string, unknown> = {}, seq = 1) => {
      assert.equal(await report(spec, [{ seq, type: 'question', text, ...facts }]), 200)
      assert.equal((await app('POST', `/runner/runs/${spec.id}/unfinished`, token, { leaseToken: spec.leaseToken, why: 'nothing' })).status, 200)
      await platform.outbox.drain()
    }
    const upload = async (spec: RunSpec, path: string, text: string | Buffer): Promise<string> => {
      const form = new FormData()
      form.set('leaseToken', spec.leaseToken)
      form.set('path', path)
      form.set('file', new Blob([text]), path)
      const sent = await bench.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
      assert.equal(sent.status, 200)
      return ((await sent.json()) as { fileId: string }).fileId
    }
    await claim()
    const shown = (await h.records.snapshot(who.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === machineId)
    if (owner !== who.accountId) return { name, token, machineId, account: shown?.id ?? '', claim, report, asks, upload }
    const connected = await call<{ account: AgentAccount }>(who, 'POST', `/machines/${machineId}/accounts`, { agent: SIGN_IN.agent, method: SIGN_IN.method, label: SIGN_IN.label, person: shown?.data?.['person'] ?? null })
    assert.equal(connected.status, 200)
    const account = connected.body.account.id
    return { name, token, machineId, account, claim, report, asks, upload }
  }

  const person = await bench.person('an@example.com')
  const desk = await computer(person, 'Desk')
  const requirement = await bench.requirement(person)
  const blueprint = await bench.blueprint(person, [requirement.id])
  await bench.approve(person, blueprint.id)
  const made = await call<{ workOrder: WorkOrder }>(person, 'POST', '/factory/work-orders', {
    requestId: 'w1', project: 'portal', blueprint: blueprint.id, title: 'Add the reminder job', body: BODY, outOfScope: 'The email template.', criteria: CRITERIA, repository: REPO, ...more,
  })
  const id = made.body.workOrder.id
  await call(person, 'POST', `/factory/work-orders/${id}/ready`, { requestId: 'ready' })

  const press = async (requestId: string, choice: Record<string, unknown> = {}, who: TestSignIn = person) => {
    const pressed = await call<{ attempt: WorkAttempt }>(who, 'POST', `/factory/work-orders/${id}/attempts`, (({ machine, account, model, ...rest }) => ({ requestId, pick: { source: `${account}/1`, machine, model }, ...rest }))({ machine: desk.machineId, account: desk.account, model: 'haiku', ...choice } as Record<string, unknown>))
    await platform.outbox.drain()
    return pressed
  }
  const order = async () => (await bench.record(person, 'workOrders', id))?.data as WorkOrder
  const attempt = async (n: number) => (await call<{ attempt: WorkAttemptContent }>(person, 'GET', `/factory/attempts/${id}:${n}`)).body.attempt
  const lose = async () => {
    platform.clock.advance(61_000)
    await h.runs.sweep()
    await platform.outbox.drain()
  }
  const settle = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work
    await platform.outbox.drain()
    return result
  }
  const watchQueries = async <T>(seen: (sql: string) => void, work: () => Promise<T>): Promise<T> => {
    const { tx } = platform.db
    platform.db.tx = run => tx.call(platform.db, inner => run({
      ...inner,
      query: (sql, params) => {
        if (!isOutboxClaim(sql)) seen(sql)
        return inner.query(sql, params)
      },
    })) as ReturnType<typeof run>
    try {
      return await work()
    } finally {
      platform.db.tx = tx
    }
  }
  const countQueries = async (work: () => Promise<unknown>): Promise<number> => {
    let count = 0
    await watchQueries(() => void count++, work)
    return count
  }
  const crashAt = <T>(at: number | string, work: () => Promise<T>): Promise<T> => {
    let count = 0
    return watchQueries(sql => {
      count++
      if (typeof at === 'number' ? count === at : sql.includes(at)) throw new Error('crash')
    }, work)
  }
  const inTx = <T>(run: (tx: Tx) => Promise<T>) => platform.db.tx(run)
  return { ...bench, ...h, someone: bench.person, makeRequirement: bench.requirement, makeBlueprint: bench.blueprint, person, desk, computer, requirement, blueprint, id, press, order, attempt, lose, settle, inTx, countQueries, crashAt }
}
