import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import { parseId } from '../../platform/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { setupBuilds } from './testing/builds.ts'
import { setupOrders } from './testing/orders.ts'
import type { AttemptInputs } from './workOrders.ts'

const AT = '2027-01-10T08:00:00.000Z'

const attemptOf = ({ order, n, title, outOfScope, criteria, pins, repository }: AttemptInputs, extra: Partial<WorkAttempt> = {}): WorkAttempt => ({
  id: `att-${n}`, order: order.id, project: order.project, n, run: `run-${n}`, session: `wo-${order.id}`, state: 'queued', title, outOfScope, criteria, pins, repository,
  target: { machine: 'm1', machineName: 'Studio', account: 'a1', accountLabel: 'Claude', accountMachine: 'm1', accountMachineName: 'Studio', agent: 'claude', model: null },
  checks: [], feedback: [], builtOn: null, evidence: null, summary: null, error: null, reason: null, review: null, startedAt: AT, endedAt: null, ...extra,
})

const reviewOf = (attempt: WorkAttempt, decision: WorkReview['decision']): WorkReview => ({
  id: `rev-${attempt.n}`, order: attempt.order, attempt: attempt.id, n: attempt.n, decision, findings: [], note: '', criteria: [], unproved: [], proposal: null, guidance: null, at: AT, by: 'me',
})

const deliveryOf = (attempt: WorkAttempt, n: number, state: WorkDelivery['state']): WorkDelivery => ({
  id: `del-${n}`, order: attempt.order, attempt: attempt.id, n, run: `run-d${n}`, state, repository: attempt.repository, branch: 'legan/wo-1-attempt-1', head: 'abc', pullRequest: null, error: null, reason: null, startedAt: AT, endedAt: null,
})

async function ready() {
  const t = await setupOrders()
  const an = await t.person('an@example.com')
  const made = await t.workOrder(an)
  const { id } = made.order
  const start = () => t.inTx(tx => t.orders.startAttempt(tx, an.accountId, id))
  const record = (fact: Parameters<typeof t.orders.record>[2]) => t.inTx(tx => t.orders.record(tx, an.accountId, fact))
  const saved = async (collection: string, key: string) => (await t.record(an, collection, key))?.data
  const order = async () => (await saved('workOrders', id)) as unknown as WorkOrder
  const edit = (who: TestSignIn, collection: string, key: string, data: Record<string, unknown>, m: string) => t.sync(who, { mutationId: m, collection, id: key, op: 'patch', data })
  const revOf = async () => (await t.record(an, 'workOrders', id))?.rev
  return { ...t, newRequirement: t.requirement, ...made, an, id, start, record, revOf, saved, order, edit }
}

test('a work order is marked ready only with text, a repository and criteria, and goes back to draft until it is built', async () => {
  const t = await ready()
  await t.edit(t.an, 'workOrders', t.id, { repository: null }, 'm1')
  assert.equal((await t.act(t.an, t.id, 'ready')).body.error?.code, 'repository_required')
  await t.edit(t.an, 'workOrders', t.id, { repository: 'github.com/kestrel/client-portal', criteria: [{ id: 'c1', text: '  ' }] }, 'm2')
  assert.equal((await t.act(t.an, t.id, 'ready')).body.error?.code, 'criteria_required')
  await t.edit(t.an, 'workOrders', t.id, { criteria: CRITERIA, body: [{ id: 'b1', type: 'p', text: ' ' }] }, 'm3')
  assert.equal((await t.act(t.an, t.id, 'ready')).body.error?.code, 'body_required')
  await t.edit(t.an, 'workOrders', t.id, { body: BODY }, 'm4')
  assert.equal((await t.act(t.an, t.id, 'ready')).body.workOrder.stage, 'ready')
  assert.equal((await t.act(t.an, t.id, 'draft')).body.workOrder.stage, 'draft')
  await assert.rejects(t.start(), { code: 'work_order_draft' })
  await t.act(t.an, t.id, 'ready')
  await t.record({ attempt: attemptOf(await t.start(), { state: 'failed' }) })
  assert.equal((await t.act(t.an, t.id, 'draft')).body.error?.code, 'work_order_started')
})

test('an archived work order is not built until it is restored', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  await t.edit(t.an, 'workOrders', t.id, { archivedAt: AT }, 'm1')
  await assert.rejects(t.start(), { code: 'work_order_archived', message: 'WO-1 is archived. Restore it before you build it.' })
  await t.edit(t.an, 'workOrders', t.id, { archivedAt: null }, 'm2')
  assert.equal((await t.start()).n, 1)
})

test('nothing is built in a deleted project, not even again after a failed build', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const attempt = attemptOf(await t.start())
  await t.record({ attempt: { ...attempt, state: 'failed', endedAt: AT } })
  assert.equal((await t.start()).n, 2)
  await t.sync(t.an, { mutationId: 'm1', collection: 'projects', id: (await t.order()).project, op: 'delete' })
  await assert.rejects(t.start(), { code: 'project_deleted', message: 'This project was deleted, so nothing can be built in it.' })
})

test('a ready work order whose text is cleared reads Draft, and is ready again when the text is back', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const { title, body, criteria } = await t.order()
  for (const [field, empty, full] of [['title', '', title], ['body', [], body], ['criteria', [], criteria]] as const) {
    const before = Number(await t.revOf())
    const cleared = await t.edit(t.an, 'workOrders', t.id, { [field]: empty }, `clear-${field}`)
    assert.equal(cleared?.status === 'applied' && (cleared.record.data as Partial<WorkOrder>).stage, 'draft', `${field} is gone`)
    assert.equal(await t.revOf(), before + 1)
    await t.edit(t.an, 'workOrders', t.id, { [field]: full }, `fill-${field}`)
    assert.equal((await t.order()).stage, 'ready', `${field} is back`)
  }
  await t.act(t.an, t.id, 'draft')
  await t.edit(t.an, 'workOrders', t.id, { title: 'Another title' }, 'm-draft')
  assert.equal((await t.order()).stage, 'draft', 'an edit never marks it ready')
})

test('a work order that was built keeps its stage when its text is cleared, and Build says what is missing', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  await t.record({ attempt: { ...attemptOf(await t.start()), state: 'failed', endedAt: AT } })
  await t.edit(t.an, 'workOrders', t.id, { criteria: [] }, 'm1')
  assert.equal((await t.order()).stage, 'failed')
  await assert.rejects(t.start(), { code: 'criteria_required' })
})

test('criteria removed after ready are missed when the attempt starts', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  await t.edit(t.an, 'workOrders', t.id, { criteria: [] }, 'm1')
  await assert.rejects(t.start(), { code: 'criteria_required' })
})

test('one query reads the pinned blueprint and its requirements in order, even after a later approval', async context => {
  const t = await ready()
  const extra = await t.newRequirement(t.an, { requestId: 'r2', title: 'Send a receipt' })
  await t.edit(t.an, 'blueprints', t.blueprint.id, { requirements: [extra.id, t.requirement.id] }, 'm1')
  await t.approve(t.an, t.blueprint.id, 'a2')
  await t.act(t.an, t.id, 'pins', { revision: 2 })
  await t.act(t.an, t.id, 'ready')
  await t.edit(t.an, 'requirements', extra.id, { title: 'New text' }, 'm2')
  await t.approve(t.an, t.blueprint.id, 'a3')

  await t.inTx(async tx => {
    const query = context.mock.method(tx, 'query')
    const { blueprint, requirements } = await t.orders.startAttempt(tx, t.an.accountId, t.id)
    assert.equal(blueprint.n, 2)
    assert.deepEqual(requirements.map(r => [r.of, r.n, r.title]), [[extra.id, 1, 'Send a receipt'], [t.requirement.id, 1, 'Remind clients']])
    assert.equal(query.mock.calls.filter(({ arguments: [sql] }) => sql.includes('factory_revisions')).length, 1)
  })
})

test('the first missing pin stops a build even when another account has the revision', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const other = await t.person('binh@example.com')
  const startWithout = (ids: string[]) => t.inTx(async tx => {
    await tx.query('update factory_revisions set account_id = $1 where account_id = $2 and object_id = any($3)', [other.accountId, t.an.accountId, ids])
    return t.orders.startAttempt(tx, t.an.accountId, t.id)
  })
  await assert.rejects(startWithout([t.requirement.id, t.blueprint.id]), { message: `The pinned revision ${t.blueprint.id}:1 is missing.` })
  await assert.rejects(startWithout([t.requirement.id]), { message: `The pinned revision ${t.requirement.id}:1 is missing.` })
  assert.equal((await t.start()).n, 1)
})

test('an attempt keeps the text, criteria and revisions it started with, whatever is edited or approved later', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const inputs = await t.start()
  assert.deepEqual([inputs.n, inputs.title, inputs.body, inputs.criteria, inputs.blueprint.title, inputs.requirements.map(r => [r.title, r.n])], [1, 'Add the reminder job', BODY, CRITERIA, 'Reminder job', [['Remind clients', 1]]])
  const first = attemptOf(inputs)
  await t.record({ attempt: first })
  const other = [{ id: 'c1', text: 'Something else.' }]
  await t.edit(t.an, 'workOrders', t.id, { title: 'Changed', outOfScope: 'Changed', criteria: other }, 'm1')
  await t.edit(t.an, 'requirements', t.requirement.id, { title: 'Changed', criteria: other }, 'm2')
  await t.edit(t.an, 'blueprints', t.blueprint.id, { title: 'Changed' }, 'm3')
  await t.approve(t.an, t.blueprint.id, 'a2')
  await t.record({ attempt: { ...first, state: 'done', title: 'Changed', criteria: other, endedAt: AT } })
  const kept = await t.saved('workAttempts', first.id)
  assert.deepEqual([kept?.['state'], kept?.['title'], kept?.['criteria'], kept?.['pins']], ['done', first.title, CRITERIA, first.pins])
  assert.deepEqual((await t.order()).pins, first.pins)
  await t.record({ review: reviewOf(first, 'changes_requested') })
  const second = await t.start()
  assert.deepEqual([second.n, second.title, second.criteria, second.blueprint.title, second.requirements[0]?.criteria], [2, 'Changed', other, 'Reminder job', CRITERIA])
})

test('pins move only when asked, only to the revision the person read, and never while a build runs or after it is accepted', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  await t.edit(t.an, 'requirements', t.requirement.id, { title: 'Remind every client' }, 'm1')
  await t.approve(t.an, t.blueprint.id, 'a2')
  const attempt = attemptOf(await t.start(), { state: 'running' })
  await t.record({ attempt })
  assert.equal((await t.act(t.an, t.id, 'pins', { revision: 2 })).body.error?.code, 'work_order_building')
  await t.record({ attempt: { ...attempt, state: 'failed' } })
  assert.equal((await t.act(t.an, t.id, 'pins', { revision: 1 })).body.error?.code, 'revision_changed')
  const taken = [...CRITERIA, { id: 'c2', text: 'Taken from the new revision.' }]
  const moved = (await t.act(t.an, t.id, 'pins', { revision: 2, criteria: taken })).body.workOrder
  assert.deepEqual([moved.pins?.blueprint.revision, moved.pins?.requirements, moved.criteria], [2, [{ id: t.requirement.id, revision: 2 }], taken])
  assert.equal((await t.saved('workAttempts', attempt.id) as unknown as WorkAttempt).pins.blueprint.revision, 1)
  const next = await t.start()
  assert.equal(next.requirements[0]?.title, 'Remind every client')
  await t.record({ attempt: attemptOf(next, { state: 'done' }) })
  await t.record({ review: reviewOf(attemptOf(next), 'accepted') })
  assert.equal((await t.act(t.an, t.id, 'pins', { revision: 2 })).body.error?.code, 'work_order_accepted')
})

test('the stage follows the attempt, its review and its delivery, each recorded once', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const attempt = attemptOf(await t.start())
  const stages: string[] = []
  const step = async (fact: Parameters<typeof t.record>[0]) => stages.push((await t.record(fact)).stage)
  await step({ attempt })
  await assert.rejects(t.start(), { code: 'work_order_building' })
  await step({ attempt: { ...attempt, state: 'waiting_input' } })
  await step({ attempt: { ...attempt, state: 'running', run: 'run-1b' } })
  assert.equal((await t.order()).attempts, 1)
  await step({ attempt: { ...attempt, state: 'done', run: 'run-1b' } })
  await assert.rejects(t.start(), { code: 'work_order_review' })
  await step({ review: reviewOf(attempt, 'accepted') })
  await step({ delivery: deliveryOf(attempt, 1, 'delivering') })
  await step({ delivery: deliveryOf(attempt, 1, 'failed') })
  await step({ delivery: deliveryOf(attempt, 2, 'delivering') })
  await step({ delivery: deliveryOf(attempt, 1, 'failed') })
  await step({ delivery: deliveryOf(attempt, 2, 'delivered') })
  assert.deepEqual(stages, ['queued', 'needs_input', 'running', 'review', 'accepted', 'delivering', 'delivery_failed', 'delivering', 'delivering', 'delivered'])
  const rev = await t.revOf()
  await t.record({ delivery: deliveryOf(attempt, 2, 'delivered') })
  assert.equal(await t.revOf(), rev)
  const last = await t.order()
  assert.deepEqual([last.acceptedAttempt, last.latestAttempt, last.latestDelivery], ['att-1', 'att-1', 'del-2'])
  await assert.rejects(t.start(), { code: 'work_order_delivered' })
})

test('after a failed delivery the order can be built again, and the new attempt needs its own review', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const first = attemptOf(await t.start(), { state: 'done' })
  await t.record({ attempt: first })
  await t.record({ review: reviewOf(first, 'accepted') })
  await assert.rejects(t.start(), { code: 'work_order_accepted' })
  await t.record({ delivery: deliveryOf(first, 1, 'failed') })
  assert.equal((await t.act(t.an, t.id, 'pins', { revision: 1 })).body.error?.code, 'work_order_undelivered')
  const second = attemptOf(await t.start(), { state: 'done' })
  const after = await t.record({ attempt: second })
  assert.deepEqual([after.stage, after.attempts, after.acceptedAttempt], ['review', 2, null])
  assert.equal((await t.record({ review: reviewOf(second, 'accepted') })).stage, 'accepted')
})

test('a late result from an older attempt is saved and leaves the order alone', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const first = attemptOf(await t.start(), { state: 'lost' })
  await t.record({ attempt: first })
  await t.record({ attempt: attemptOf(await t.start(), { state: 'running' }) })
  const after = await t.record({ attempt: { ...first, state: 'done' } })
  assert.deepEqual([after.stage, after.latestAttempt, after.attempts], ['running', 'att-2', 2])
  assert.equal((await t.saved('workAttempts', 'att-1'))?.['state'], 'done')
})

test('cancel keeps the order canceled whatever the build still reports, and reopen brings back the stage the facts give', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const attempt = attemptOf(await t.start(), { state: 'running' })
  await t.record({ attempt })
  assert.equal((await t.act(t.an, t.id, 'cancel')).body.workOrder.stage, 'canceled')
  assert.equal((await t.record({ attempt: { ...attempt, state: 'done' } })).stage, 'canceled')
  await assert.rejects(t.start(), { code: 'work_order_canceled' })
  assert.equal((await t.act(t.an, t.id, 'ready')).body.error?.code, 'work_order_canceled')
  assert.equal((await t.act(t.an, t.id, 'reopen')).body.workOrder.stage, 'review')
})

test('cancel stops the run that is building the order, also when it is asked again', async () => {
  const t = await setupBuilds()
  const { status, body: { attempt } } = await t.press('first')
  assert.equal(status, 200)
  const id = parseId('run', attempt.run)
  assert.ok(id)
  const run = await t.runs.get(t.person.accountId, id)
  assert.equal(run?.work?.action, 'build')
  assert.equal(run.work.order, t.id)
  assert.equal(run.requestId, `attempt:${attempt.id}`)
  assert.equal(run.state, 'queued')
  const cancel = () => t.call(t.person, 'POST', `/factory/work-orders/${t.id}/cancel`, { requestId: 'same' })
  assert.equal((await cancel()).status, 200)
  assert.equal((await cancel()).status, 200)
  assert.equal((await t.runs.get(t.person.accountId, id))?.state, 'stopped')
})

test('two starts at once give one attempt', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const build = () => t.inTx(async tx => t.orders.record(tx, t.an.accountId, { attempt: attemptOf(await t.orders.startAttempt(tx, t.an.accountId, t.id)) }))
  const results = await Promise.allSettled([build(), build()])
  assert.deepEqual(results.map(r => r.status).toSorted(), ['fulfilled', 'rejected'])
  assert.equal((await t.order()).attempts, 1)
})

test('another account can’t change or start someone else’s work order, and the browser can’t write its stage', async () => {
  const t = await ready()
  const binh = await t.person('binh@example.com')
  for (const action of ['ready', 'draft', 'cancel', 'reopen']) assert.equal((await t.act(binh, t.id, action)).status, 404)
  assert.equal((await t.act(binh, t.id, 'pins', { revision: 1 })).status, 404)
  await assert.rejects(t.inTx(tx => t.orders.startAttempt(tx, binh.accountId, t.id)), { status: 404 })
  assert.equal((await t.edit(t.an, 'workOrders', t.id, { stage: 'delivered' }, 'm1'))?.status, 'refused')
  assert.equal((await t.edit(t.an, 'workOrders', t.id, { latestDelivery: 'x' }, 'm2'))?.status, 'refused')
})

test('a new work order keeps the computer and account the person picked, and has none when they picked none', async () => {
  const t = await ready()
  const made = async (requestId: string, more: object) => (await t.call<{ workOrder: WorkOrder }>(t.an, 'POST', '/factory/work-orders', { requestId, project: 'portal', title: 'x', ...more })).body.workOrder.target
  const target = { machine: 'studio', account: 'claude', model: null }
  assert.deepEqual(await made('with', { target }), target)
  const longest = { ...target, model: `open-models/${'m'.repeat(88)}` }
  assert.deepEqual(await made('long', { target: longest }), longest)
  assert.equal(await made('without', {}), null)
})

test('an archived blueprint makes no new work order, and the ones made from it stay', async () => {
  const t = await ready()
  await t.edit(t.an, 'blueprints', t.blueprint.id, { archivedAt: AT }, 'm1')
  const refused = await t.call(t.an, 'POST', '/factory/work-orders', { requestId: 'w2', project: 'portal', blueprint: t.blueprint.id, title: 'x' })
  assert.deepEqual([refused.status, refused.body.error?.code], [422, 'blueprint_archived'])
  assert.equal((await t.act(t.an, t.id, 'ready')).body.workOrder.stage, 'ready')
})

test('a work order made from what the agent found remembers it, and only a finding that exists can be named', async () => {
  const t = await ready()
  await t.act(t.an, t.id, 'ready')
  const said = { criteria: [], decisions: [], differs: [], notRun: [], missing: [], alsoFound: ['Void invoices still show as due.'] }
  await t.record({ attempt: attemptOf(await t.start(), { state: 'done', said }) })
  const binh = await t.person('binh@example.com')
  const make = (who: TestSignIn, requestId: string, from: Record<string, unknown>) => t.call<{ workOrder: WorkOrder }>(who, 'POST', '/factory/work-orders', { requestId, project: 'portal', title: 'Hide void invoices', from })
  const { body: { workOrder } } = await make(t.an, 'f1', { attempt: 'att-1', finding: 0 })
  assert.deepEqual(workOrder.from, { attempt: 'att-1', finding: 0 })
  assert.equal((await make(t.an, 'f2', { attempt: 'att-1', finding: 1 })).body.error?.code, 'finding_not_found')
  assert.equal((await make(t.an, 'f3', { attempt: 'att-9', finding: 0 })).body.error?.code, 'finding_not_found')
  assert.equal((await make(binh, 'f4', { attempt: 'att-1', finding: 0 })).body.error?.code, 'finding_not_found')
  assert.equal((await t.edit(t.an, 'workOrders', workOrder.id, { from: { attempt: 'att-1', finding: 4 } }, 'm9'))?.status, 'refused')
})

async function three() {
  const t = await ready()
  const make = async (n: number) => (await t.call<{ workOrder: WorkOrder }>(t.an, 'POST', '/factory/work-orders', { requestId: `more-${n}`, project: 'portal', title: `Part ${n}` })).body.workOrder.id
  return { ...t, two: await make(2), last: await make(3) }
}

test('a work order can’t sit under itself or under one of its own children', async () => {
  const t = await three()
  assert.equal((await t.act(t.an, t.two, 'links', { parent: t.id })).body.workOrder.parent, t.id)
  assert.equal((await t.act(t.an, t.last, 'links', { parent: t.two })).status, 200)
  assert.equal((await t.act(t.an, t.id, 'links', { parent: t.last })).body.error?.code, 'parent_loop')
  assert.equal((await t.act(t.an, t.id, 'links', { parent: t.id })).body.error?.code, 'parent_loop')
  assert.equal((await t.order()).parent ?? null, null)
  assert.equal((await t.act(t.an, t.two, 'links', { parent: null })).body.workOrder.parent, null)
  assert.equal((await t.act(t.an, t.id, 'links', { parent: t.last })).status, 200)
})

test('two work orders can’t wait for each other, also through a third one', async () => {
  const t = await three()
  await t.act(t.an, t.two, 'links', { blockedBy: [t.id] })
  assert.deepEqual((await t.act(t.an, t.last, 'links', { blockedBy: [t.two, t.two] })).body.workOrder.blockedBy, [t.two])
  assert.equal((await t.act(t.an, t.id, 'links', { blockedBy: [t.last] })).body.error?.code, 'blocker_loop')
  assert.equal((await t.act(t.an, t.id, 'links', { blockedBy: [t.id] })).body.error?.code, 'blocker_loop')
  await t.act(t.an, t.two, 'links', { blockedBy: [] })
  assert.equal((await t.act(t.an, t.id, 'links', { blockedBy: [t.last] })).status, 200)
})

test('of two links that would close a loop at the same moment, one is refused', async () => {
  const t = await three()
  const results = await Promise.all([t.act(t.an, t.id, 'links', { blockedBy: [t.two] }), t.act(t.an, t.two, 'links', { blockedBy: [t.id] })])
  assert.deepEqual(results.map(one => one.status).toSorted(), [200, 422])
})

test('links stay inside the project, belong to one account, and the browser can’t write them past the check', async () => {
  const t = await three()
  const binh = await t.person('binh@example.com')
  await t.sync(t.an, { mutationId: 'other', collection: 'projects', id: 'other', op: 'put', data: { id: 'other', name: 'Other' } })
  const far = (await t.call<{ workOrder: WorkOrder }>(t.an, 'POST', '/factory/work-orders', { requestId: 'far', project: 'other', title: 'Far' })).body.workOrder.id
  assert.equal((await t.act(t.an, t.id, 'links', { parent: far })).body.error?.code, 'link_not_found')
  assert.equal((await t.act(binh, t.id, 'links', { parent: null })).status, 404)
  assert.equal((await t.call(t.an, 'POST', '/factory/work-orders', { requestId: 'w9', project: 'portal', title: 'x', blockedBy: [far] })).body.error?.code, 'link_not_found')
  assert.equal((await t.edit(t.an, 'workOrders', t.id, { parent: t.id }, 'm1'))?.status, 'refused')
})
