import assert from 'node:assert/strict'
import type { PullRequest, WorkAttempt, WorkAttemptContent, WorkDelivery, WorkOrder, WorkReview, WorkSpec } from '../../../../../shared/index.ts'
import type { AccountId, MachineId, Module, RunId, Tx } from '../../../platform/index.ts'
import { documents } from '../../documents/index.ts'
import { files } from '../../files/index.ts'
import { identity, type TestSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../../machines/index.ts'
import { runs, type RunView, type RunsHandle } from '../../runs/index.ts'
import { workspace } from '../../workspace/index.ts'
import type { Factory } from '../context.ts'
import { createDeliveries, type Deliveries } from '../deliveries.ts'
import { factory } from '../index.ts'
import { createRevisions } from '../revisions.ts'
import { createStore } from '../store.ts'
import { createOrders } from '../workOrders.ts'
import { BODY, CRITERIA, setup } from './bench.ts'

export const REPOSITORY = 'github.com/kestrel/client-portal'
export const BASE = 'a'.repeat(40)
export const HEAD = 'b'.repeat(40)
export const AT = '2027-01-10T08:00:00.000Z'
const RUNNER = { version: '0.2.17', commands: true, repos: [{ key: REPOSITORY, name: 'client-portal', defaultBranch: 'main', host: 'github' }] }
const FINAL = new Set(['done', 'failed', 'stopped', 'lost'])

type Claimed = { id: string; leaseToken: string; work?: WorkSpec }

export async function setupDeliveries() {
  let parts: { context: Factory; deliveries: Deliveries; runs: RunsHandle; machines: MachinesHandle } | undefined
  const contents = new Map<string, Pick<WorkAttemptContent, 'body'>>()
  const watched: Module<object> = {
    ...factory,
    start(platform, use) {
      const records = use(workspace)
      const store = createStore(platform, records)
      const revisions = createRevisions(platform, store)
      const context: Factory = {
        platform, requireAccount: use(identity).requireAccount, records, files: use(files), documents: use(documents), machines: use(machines), runs: use(runs),
        store, revisions, orders: createOrders({ platform, records, store, revisions }),
      }
      const attempts = {
        async content(accountId: AccountId, id: string, tx?: Tx) {
          const found = await records.get(accountId, 'workAttempts', id, tx ? { tx } : {})
          const kept = contents.get(id)
          return found?.data && kept ? { ...(found.data as WorkAttempt), ...kept } : null
        },
      }
      const deliveries = createDeliveries({ ...context, attempts })
      platform.outbox.on<{ runId: RunId; accountId: AccountId }>('runs.changed.factory', async ({ payload }) => {
        const run = await context.runs.get(payload.accountId, payload.runId)
        if (run && FINAL.has(run.state)) await deliveries.settleDelivery(payload.accountId, run)
      })
      parts = { context, deliveries, runs: context.runs, machines: context.machines }
      const base = factory.start(platform, use)
      return {
        routes(app) {
          base.routes?.(app)
          deliveries.routes(app)
        },
      }
    },
  }
  const bench = await setup(watched)
  if (!parts) throw new Error('The factory module did not start.')
  const { context, deliveries, runs: started, machines: computers } = parts
  setPollHold(bench.platform, 0)

  const computer = async (who: TestSignIn, name = 'Studio') => {
    const { code } = await computers.createPairingCode(who.accountId)
    const paired = await bench.call<{ token: string; machineId: MachineId }>({ ...who, headers: { 'content-type': 'application/json' } }, 'POST', '/runner/pair', { code, name, os: 'Ubuntu 24.04' })
    const as = { ...who, headers: { 'content-type': 'application/json', authorization: `Bearer ${paired.body.token}` } }
    const claim = async (): Promise<Claimed[]> =>
      (await bench.call<{ commands: { type: string; run: Claimed }[] }>(as, 'POST', '/runner/poll', { agents: [], running: [], ...RUNNER })).body.commands.flatMap(c => (c.type === 'run' ? [c.run] : []))
    const sent = new Map<string, number>()
    const report = async (run: Claimed, event: Record<string, unknown>) => {
      const seq = (sent.get(run.id) ?? 0) + 1
      sent.set(run.id, seq)
      const { status } = await bench.call(as, 'POST', `/runner/runs/${run.id}/events`, { leaseToken: run.leaseToken, events: [{ seq, ...event }] })
      assert.equal(status, 200)
      await bench.platform.outbox.drain()
    }
    await claim()
    return { machineId: paired.body.machineId, claim, report }
  }

  const accepted = async (who: TestSignIn, machineId: MachineId, { decision = 'accepted' as WorkReview['decision'], head = HEAD, unproved = [] as unknown[] } = {}) => {
    const requirement = await bench.requirement(who)
    const blueprint = await bench.blueprint(who, [requirement.id])
    await bench.approve(who, blueprint.id)
    const { workOrder } = (await bench.call<{ workOrder: WorkOrder }>(who, 'POST', '/factory/work-orders', { requestId: 'w1', project: 'portal', blueprint: blueprint.id, title: 'Add the reminder job', body: BODY, criteria: CRITERIA, repository: REPOSITORY })).body
    await bench.call(who, 'POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: 'ready' })
    const attempt = await bench.platform.db.tx(async tx => {
      const inputs = await context.orders.startAttempt(tx, who.accountId, workOrder.id)
      const made: WorkAttempt = {
        id: `att-${workOrder.id}`, order: workOrder.id, project: 'portal', n: inputs.n, run: 'run-build', session: `wo-${workOrder.id}`, state: 'done', title: inputs.title, outOfScope: inputs.outOfScope,
        criteria: inputs.criteria, pins: inputs.pins, repository: inputs.repository, feedback: [], summary: 'secret summary', error: null, reason: null, review: null, startedAt: AT, endedAt: AT,
        target: { machine: machineId, machineName: 'Studio', account: 'a1', accountLabel: 'q***@example.com', accountMachine: machineId, accountMachineName: 'Studio', agent: 'claude', model: 'haiku' },
        evidence: { repository: REPOSITORY, base: BASE, head, branch: 'legan/wo-1-attempt-1', files: [], patch: null, patchTruncated: false, checks: [{ name: 'Tests', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 9, log: null }] },
      }
      contents.set(made.id, { body: inputs.body })
      await context.orders.record(tx, who.accountId, { attempt: made })
      const review = {
        id: `rev-${workOrder.id}`, order: workOrder.id, attempt: made.id, n: 1, decision, findings: [], note: 'private note', criteria: [{ id: 'c1', verdict: 'met', note: 'private note' }], proposal: null, guidance: null, at: AT, by: 'me', unproved,
      } as unknown as WorkReview
      await context.orders.record(tx, who.accountId, { review })
      return made
    })
    const read = async <T>(collection: string, id: string) => (await bench.record(who, collection, id))?.data as unknown as T
    const order = () => read<WorkOrder>('workOrders', workOrder.id)
    const delivery = async () => read<WorkDelivery>('workDeliveries', (await order()).latestDelivery ?? '')
    let asks = 0
    const deliver = (requestId = `d${++asks}`) => bench.call<{ delivery: WorkDelivery }>(who, 'POST', `/factory/attempts/${attempt.id}/deliver`, { requestId })
    const runOf = async (id: string) => (await started.get(who.accountId, id as RunId)) as RunView
    const review = () => read<WorkReview>('workReviews', `rev-${workOrder.id}`)
    return { attempt, order, delivery, deliver, runOf, review, key: workOrder.key }
  }

  const pullRequest = (extra: Partial<PullRequest> = {}): PullRequest => ({ url: 'https://github.com/Kestrel/client-portal/pull/7', number: 7, title: 'WO-1 Add the reminder job', branch: 'legan/wo-1-attempt-1', head: HEAD, state: 'open', seenAt: AT, ...extra })

  return { ...bench, computer, accepted, pullRequest, settleDelivery: deliveries.settleDelivery, sweep: () => started.sweep(), stop: (who: TestSignIn, id: string) => started.stop(who.accountId, id as RunId) }
}
