import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { WorkOrder } from '../../../../shared/index.ts'
import { HttpError, newId, type RunId, type Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { factory, type Actor, type FactoryHandle } from './index.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { setupBuilds } from './testing/builds.ts'

const REPO = 'github.com/kestrel/client-portal'
const REFUSED = { code: 'connection_ended' }
const spec = (requestId: string, title = 'Remind clients') => ({ requestId, project: 'portal', title, body: BODY })

const refuse = () => {
  throw new HttpError(403, 'connection_ended', 'This connection has ended.')
}

async function withHandle<T>(t: TestContext, make: () => Promise<T>): Promise<T & { handle: FactoryHandle }> {
  let handle: FactoryHandle | undefined
  const start = factory.start.bind(factory)
  t.mock.method(factory, 'start', (...args: Parameters<typeof start>) => {
    const started = start(...args)
    handle = started
    return started
  })
  const bench = await make()
  assert.ok(handle)
  return { ...bench, handle }
}

const still = async (tx: Tx) => {
  const { rows } = await tx.query<{ open: boolean }>('select open from connection for share')
  if (!rows[0]?.open) refuse()
}

async function connected(t: TestContext) {
  const bench = await withHandle(t, setup)
  const who = await bench.person('owner@example.test')
  const { db } = bench.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  const agentOf = (id: string, name = 'Claude Code', person = who.accountId): Actor => ({ workspace: who.accountId, person, agent: { id, name }, still })
  const page: Actor = { workspace: who.accountId, person: who.accountId }
  const kept = async () => (await db.query<{ n: string }>('select count(*) as n from factory_requests')).rows[0]?.n
  return { ...bench, who, page, agentOf, kept, plan: bench.handle.plan, agent: agentOf('one') }
}

type Connected = Awaited<ReturnType<typeof connected>>

async function planned({ plan, page, marks, who }: Connected) {
  const requirement = await plan.createRequirement(page, { ...spec('requirement'), criteria: CRITERIA })
  const blueprint = await plan.createBlueprint(page, { ...spec('blueprint'), requirements: [requirement.id] })
  const approve = async (actor: Actor, requestId: string) => plan.approveBlueprint(actor, blueprint.id, { requestId, marks: await marks(who, blueprint.id) })
  await approve(page, 'approve')
  const order = await plan.createWorkOrder(page, { ...spec('order'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO })
  const other = await plan.createWorkOrder(page, spec('other'))
  return { requirement, blueprint, order, other, approve }
}

const change = async (t: Connected, who: TestSignIn, id: string, title: string) =>
  assert.equal((await t.sync(who, { mutationId: `title-${title}`, collection: 'blueprints', id, op: 'patch', data: { title } }))?.status, 'applied')

test('a requirement goes to a ready work order by calls from code, and the pages show the same records', async t => {
  const s = await connected(t)
  const { plan, agent, who } = s
  const requirement = await plan.createRequirement(agent, { ...spec('r'), criteria: CRITERIA })
  const blueprint = await plan.createBlueprint(agent, { ...spec('b'), requirements: [requirement.id] })
  const approved = await plan.approveBlueprint(agent, blueprint.id, { requestId: 'a', marks: await s.marks(who, blueprint.id) })
  assert.deepEqual([approved.approved?.revision, approved.approved?.by], [1, who.accountId])
  const first = await plan.createWorkOrder(agent, spec('first'))
  const { id } = await plan.createWorkOrder(agent, { ...spec('w'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO })
  assert.deepEqual((await plan.linkWorkOrder(agent, id, { requestId: 'l', blockedBy: [first.id] })).blockedBy, [first.id])
  await change(s, who, blueprint.id, 'Second')
  await plan.approveBlueprint(agent, blueprint.id, { requestId: 'a2', marks: await s.marks(who, blueprint.id) })
  assert.equal((await plan.pinWorkOrder(agent, id, { requestId: 'p', revision: 2 })).pins?.blueprint.revision, 2)
  const stages = []
  for (const move of ['ready', 'draft', 'cancel', 'reopen', 'ready'] as const) stages.push((await plan.moveWorkOrder(agent, id, move, { requestId: `m${stages.length}` })).stage)
  assert.deepEqual(stages, ['ready', 'draft', 'canceled', 'draft', 'ready'])
  assert.deepEqual((await s.record(who, 'workOrders', id))?.data?.['stage'], 'ready')
})

test('a call from code meets the same rules for its input and the same switch as the page', async t => {
  const s = await connected(t)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one', ' ')), { name: 'ZodError' })
  await assert.rejects(s.plan.createRequirement(s.agent, spec('@1:one')), { name: 'ZodError' })
  await s.turn(s.who, false)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), { code: 'factory_off' })
  assert.equal(await s.kept(), '0')
})

test('an answer kept for a request goes only to the page, the person or the connection that sent it', async t => {
  const s = await connected(t)
  const guest = newId('acct')
  const actors = [s.page, { workspace: s.who.accountId, person: guest }, s.agent, s.agentOf('two'), s.agentOf('one', 'Claude Code', guest)]
  const made = []
  for (const actor of actors) made.push(await s.plan.createRequirement(actor, spec('same')))
  assert.equal(new Set(made.map(({ id }) => id)).size, actors.length)
  for (const [i, actor] of actors.entries()) assert.deepEqual(await s.plan.createRequirement(actor, spec('same')), made[i])
  assert.deepEqual(await s.plan.createRequirement(s.agentOf('one', 'Renamed'), spec('same')), made[2])
  assert.equal(await s.kept(), String(actors.length))
})

test('a connection that ended gets neither a new record nor the answer it had before', async t => {
  const s = await connected(t)
  const { db } = s.platform
  const first = await s.plan.createRequirement(s.agent, spec('one'))
  assert.deepEqual(await s.plan.createRequirement(s.agent, spec('one')), first)
  await db.query('update connection set open = false')
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), REFUSED)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('two')), REFUSED)
  assert.equal(await s.kept(), '1')
})

test('a disconnect waits for the write that was allowed before it', async t => {
  const s = await connected(t)
  const { db } = s.platform
  let closing: Promise<string | undefined> | undefined
  const made = await s.plan.createRequirement({ workspace: s.who.accountId, person: s.who.accountId, agent: { id: 'one', name: 'Claude Code' }, still: async tx => {
    await still(tx)
    closing = db.tx(async other => {
      await other.query('update connection set open = false')
      return (await other.query<{ id: string }>(`select response->>'id' as id from factory_requests`)).rows[0]?.id
    })
    await untilWaiting(s.platform, 1)
  } }, spec('one'))
  assert.equal(await closing, made.id)
})

type Plan = Awaited<ReturnType<typeof planned>>
type Step = (s: Connected, p: Plan, requestId: string) => Promise<unknown>
const moved = (move: Parameters<FactoryHandle['plan']['moveWorkOrder']>[2]): Step => ({ plan, agent }, { order }, requestId) => plan.moveWorkOrder(agent, order.id, move, { requestId })

const LOCKS = {
  connection: (tx: Tx) => tx.query('select open from connection for update'),
  factory: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [id]),
  workspace: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [id]),
}

test('each planning step takes the connection, then the Factory, then the workspace, so another writer in that order never blocks it for good', async t => {
  const STEPS: Record<string, Step> = {
    createRequirement: ({ plan, agent }, _p, requestId) => plan.createRequirement(agent, spec(requestId)),
    createBlueprint: ({ plan, agent }, { requirement }, requestId) => plan.createBlueprint(agent, { ...spec(requestId), requirements: [requirement.id] }),
    approveBlueprint: ({ agent }, { approve }, requestId) => approve(agent, requestId),
    createWorkOrder: ({ plan, agent }, { blueprint }, requestId) => plan.createWorkOrder(agent, { ...spec(requestId), blueprint: blueprint.id }),
    linkWorkOrder: ({ plan, agent }, { order, other }, requestId) => plan.linkWorkOrder(agent, order.id, { requestId, blockedBy: requestId.startsWith('connection') ? [other.id] : [] }),
    pinWorkOrder: ({ plan, agent }, { other, blueprint }, requestId) => plan.pinWorkOrder(agent, other.id, { requestId, blueprint: blueprint.id, revision: 1 }),
    ready: moved('ready'),
    draft: moved('draft'),
    cancel: moved('cancel'),
    reopen: moved('reopen'),
  }
  const ORDERS = [['connection', 'factory', 'workspace'], ['factory', 'workspace']] as const
  const s = await connected(t)
  const p = await planned(s)
  const blocked: string[] = []
  for (const [name, step] of Object.entries(STEPS)) for (const [first, ...rest] of ORDERS) {
    let acting: Promise<unknown> | undefined
    const holding = s.platform.db.tx(async tx => {
      await LOCKS[first](tx, s.who.accountId)
      acting = step(s, p, `${first}-${name}`)
      acting.catch(() => {})
      await untilWaiting(s.platform, 1)
      for (const lock of rest) await LOCKS[lock](tx, s.who.accountId)
    })
    const ended = [await Promise.allSettled([holding]), await Promise.allSettled([acting])].flat()
    for (const one of ended) if (one.status === 'rejected') blocked.push(`${name}, ${first} first: ${String(one.reason)}`)
  }
  assert.deepEqual(blocked, [])
})

test('canceling stops the build also when the connection ends right after the change was allowed', async t => {
  const s = await withHandle(t, setupBuilds)
  assert.equal((await s.press('build')).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build)
  let looks = 0
  const actor: Actor = { workspace: s.person.accountId, person: s.person.accountId, agent: { id: 'one', name: 'Claude Code' }, still: async () => (++looks > 1 ? refuse() : undefined) }
  const order: WorkOrder = await s.handle.plan.moveWorkOrder(actor, s.id, 'cancel', { requestId: 'cancel' })
  assert.deepEqual([order.stage, looks], ['canceled', 1])
  assert.equal((await s.runs.get(s.person.accountId, build.id as RunId))?.stopRequested, true)
  await assert.rejects(s.handle.plan.moveWorkOrder(actor, s.id, 'reopen', { requestId: 'reopen' }), REFUSED)
})
