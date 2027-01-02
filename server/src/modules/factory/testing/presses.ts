import assert from 'node:assert/strict'
import type { WorkAttempt, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import type { TestSignIn } from '../../identity/index.ts'
import { BODY, CRITERIA, setup } from './bench.ts'
import { evidence, REPO } from './builds.ts'
import { pullRequest, setupDeliveries } from './deliveries.ts'

type Jobs = Array<{ ms: number; job: () => unknown }>
type Pressed = { press: { id: string; started: string[]; waiting: string[]; refused: { order: string; reason: string; text: string }[] } }

const LOOK_EVERY_MS = 10_000
const PULLS_EVERY_MS = 60_000

const collect = (jobs: Jobs): Pick<TestPlatformOptions, 'every'> => ({ every: (ms, job) => void jobs.push({ ms, job }) })

const runLook = async (jobs: Jobs, every = LOOK_EVERY_MS) => {
  const looks = jobs.filter(one => one.ms === every)
  assert.ok(looks.length)
  for (const { job } of looks) await job()
}

export const orderIn = ({ work }: RunSpec): string | null => (work && 'order' in work ? work.order : null)

export async function setupPresses(platformOptions: Pick<TestPlatformOptions, 'limitHold' | 'hub'> = {}) {
  const jobs: Jobs = []
  const s = await setupDeliveries({ platform: { ...collect(jobs), ...platformOptions } })
  let asked = 0
  const next = (what: string) => `${what}-${++asked}`
  const post = <T>(path: string, body: Record<string, unknown> = {}, who: TestSignIn = s.person) => s.settle(s.call<T>(who, 'POST', path, { requestId: next('ask'), ...body }))
  const pick = { source: `${s.desk.account}/1`, machine: s.desk.machineId, model: 'haiku' }
  const add = async (blockedBy: string[] = [], extra: Record<string, unknown> = {}): Promise<string> => {
    const made = await post<{ workOrder: WorkOrder }>('/factory/work-orders', { project: 'portal', blueprint: s.blueprint.id, title: 'Another job', body: BODY, criteria: CRITERIA, repository: REPO, blockedBy, ...extra })
    assert.equal(made.status, 200)
    assert.equal((await post(`/factory/work-orders/${made.body.workOrder.id}/ready`)).status, 200)
    return made.body.workOrder.id
  }
  const orderOf = async (id: string) => (await s.record(s.person, 'workOrders', id)) as unknown as { rev: number; data: WorkOrder }
  const why = async (id: string) => {
    const { data } = await orderOf(id)
    return data.line?.why ?? data.lineEnded ?? null
  }
  const stage = async (id: string) => (await orderOf(id)).data.stage
  const attemptOf = async (id: string, n = 1) => (await s.record(s.person, 'workAttempts', `${id}:${n}`))?.data as WorkAttempt | undefined
  const pressAll = (orders: string[], extra: Record<string, unknown> = {}, who?: TestSignIn) => post<Pressed>('/factory/presses', { project: 'portal', orders, pick, ...extra }, who)
  const done = (spec: RunSpec) => s.desk.report(spec, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence(spec.work?.action === 'build' && spec.work.branch ? { branch: spec.work.branch } : {}) }])
  const review = async (n: number) => {
    const made: string[] = []
    for (let i = 0; i < n; i++) made.push(await add())
    assert.equal((await pressAll(made)).body.press.started.length, n)
    for (let left = n; left > 0;) {
      const specs = await s.desk.claim()
      assert.ok(specs.length)
      for (const spec of specs) assert.equal(await done(spec), 200)
      left -= specs.length
    }
    return made
  }
  const decide = (id: string, extra: Record<string, unknown> = {}) => post<{ review: WorkReview }>(`/factory/attempts/${id}:1/review`, { after: null, decision: 'changes_requested', changesShown: true, note: 'Send one only.', ...extra })
  const open = async () => (await s.deliverAs(next('deliver'))).id
  const see = async (delivery: string, state: 'merged' | 'closed' | 'open') => {
    assert.equal((await post(`/factory/deliveries/${delivery}/refresh`)).status, 200)
    const [run] = await s.desk.claim()
    assert.ok(run)
    s.platform.clock.advance(1000)
    await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Seen.', pullRequest: pullRequest({ state, seenAt: s.platform.clock.now().toISOString() }) }])
  }
  const limit = (reviewLimit: unknown) => s.sync(s.person, { mutationId: next('limit'), collection: 'projects', id: 'portal', op: 'patch', data: { reviewLimit } })
  const look = () => s.settle(runLook(jobs))
  const askGitHub = () => s.settle(runLook(jobs, PULLS_EVERY_MS))
  const minuteLater = async () => {
    s.platform.clock.advance(60_000)
    await s.desk.claim()
  }
  const secondServer = async (options: Pick<TestPlatformOptions, 'limitHold'> = {}) => {
    const others: Jobs = []
    const other = await setup(undefined, { ...collect(others), ...options, database: s.platform.database })
    other.mayBuild(s.person, true)
    return { ...other, look: () => runLook(others) }
  }
  const pressRows = async () => (await s.platform.db.query<{ id: string; pick: unknown; waiting: unknown; ended_at: Date | null }>('select id, pick, waiting, ended_at from factory_presses where account_id = $1 order by created_at, id', [s.person.accountId])).rows
  return { ...s, post, pick, add, orderOf, why, stage, attemptOf, pressAll, done, review, decide, open, see, limit, look, askGitHub, minuteLater, secondServer, pressRows }
}
