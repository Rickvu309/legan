import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import type { AgentStep, Blueprint, Requirement, SpecRevision, SpecVersionContent, SpecVersionPage, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { MutationResult } from '../workspace/index.ts'
import { branchFor } from './attempts.ts'
import type { AgentBuilder, Builder } from './actor.ts'
import { markOf } from './revisions.ts'
import { setupAgent } from './testing/agent.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { REPO, branchOf, evidence, setupBuilds } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { withHandle } from './testing/handle.ts'
import { factoryMember, somebodyElse } from './testing/twoPeople.ts'

const FORGED = { by: 'somebody', agent: { id: 'forged', name: 'Forged' } }
const FIELDS = ['createdBy', 'textBy', 'readyBy', 'canceledBy']
const spec = (requestId: string, title = 'Remind clients') => ({ requestId, project: 'portal', title, body: BODY })
const signedKeys = (record: object | null | undefined) => Object.entries(record ?? {}).flatMap(([key, value]) => (FIELDS.includes(key) && value !== undefined ? [key] : []))
const still = async () => {}
const actorOf = (workspace: AccountId, person: AccountId, name = 'Claude Code'): AgentBuilder => ({ workspace, person, agent: { id: 'one', name }, still, mayBuild: async () => {} })
const stepBy = (person: string, name = 'Claude Code'): AgentStep => ({ by: person, agent: { id: 'one', name } })

type Asks = Pick<Awaited<ReturnType<typeof setup>>, 'call' | 'sync' | 'record'>

const reading = ({ call, sync, record }: Asks, who: TestSignIn) => {
  let writes = 0
  return {
    data: async <T>(collection: string, id: string) => (await record(who, collection, id))?.data as T | undefined,
    revisions: async (of: string) => (await call<{ records: { collection: string; data: SpecRevision }[] }>(who, 'GET', '/sync/snapshot')).body.records.filter(one => one.collection === 'factoryRevisions' && one.data.of === of).map(one => one.data).toSorted((a, b) => a.n - b.n),
    versions: async (id: string) => (await call<SpecVersionPage>(who, 'GET', `/factory/versions/${id}`)).body.versions,
    content: async (id: string, n: number) => (await call<{ version: SpecVersionContent }>(who, 'GET', `/factory/versions/${id}/${n}`)).body.version,
    type: async (collection: string, id: string, data: object, op = 'patch'): Promise<MutationResult | undefined> => sync(who, { mutationId: `type-${++writes}`, collection, id, op, data }),
    restore: (id: string, body: object) => call<{ error?: object }>(who, 'POST', `/factory/specs/${id}/restore`, { requestId: `restore-${++writes}`, ...body }),
  }
}

async function planning(t: TestContext) {
  const bench = await withHandle(t, setup)
  const who = await bench.person('owner@example.test')
  const colleague = await factoryMember({ ...bench, person: who, someone: bench.person })
  return { ...bench, ...reading(bench, who), who, plan: bench.handle.plan, colleague, agent: actorOf(who.accountId, colleague), step: stepBy(colleague) }
}

type Planning = Awaited<ReturnType<typeof planning>>

async function planned({ plan, agent, marks, who }: Planning) {
  const requirement = await plan.createRequirement(agent, { ...spec('r'), criteria: CRITERIA })
  const blueprint = await plan.createBlueprint(agent, { ...spec('b', 'Reminder job'), requirements: [requirement.id] })
  const approve = async (requestId: string) => plan.approveBlueprint(agent, blueprint.id, { requestId, marks: await marks(who, blueprint.id) })
  const order = await plan.createWorkOrder(agent, spec('w'))
  return { requirement, blueprint, approve, order }
}

test('each planning step by an agent keeps the agent and the person it worked for', async t => {
  const s = await planning(t)
  const { requirement, blueprint, approve, order } = await planned(s)
  for (const [collection, id, keys] of [['requirements', requirement.id, ['createdBy', 'textBy']], ['blueprints', blueprint.id, ['createdBy', 'textBy']], ['workOrders', order.id, ['createdBy']]] as const) {
    const data = await s.data<Record<string, unknown>>(collection, id)
    assert.deepEqual([signedKeys(data).toSorted(), keys.map(key => data?.[key])], [[...keys], keys.map(() => s.step)], collection)
  }

  await approve('a')
  const approved = await s.data<Blueprint>('blueprints', blueprint.id)
  assert.deepEqual([approved?.approved?.by, approved?.approved?.agent], [s.colleague, s.step.agent])
  for (const id of [requirement.id, blueprint.id]) assert.deepEqual((await s.revisions(id)).map(({ n, by, agent, textBy }) => ({ n, by, agent, textBy })), [{ n: 1, ...s.step, textBy: s.step }])

  const build = await s.plan.createWorkOrder(s.agent, { ...spec('w2'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO })
  const at = s.platform.clock.now().toISOString()
  assert.deepEqual((await s.plan.moveWorkOrder(s.agent, build.id, 'ready', { requestId: 'm1' })).readyBy, { ...s.step, at })
  const page: Builder = { workspace: s.who.accountId, person: s.who.accountId }
  assert.deepEqual((await s.plan.moveWorkOrder(page, build.id, 'ready', { requestId: 'm2' })).readyBy, { ...s.step, at })
  assert.deepEqual(signedKeys(await s.plan.moveWorkOrder(page, build.id, 'draft', { requestId: 'm3' })), ['createdBy'])
  assert.deepEqual(signedKeys(await s.plan.moveWorkOrder(page, build.id, 'ready', { requestId: 'm4' })), ['createdBy'])
  assert.deepEqual((await s.plan.moveWorkOrder(s.agent, build.id, 'cancel', { requestId: 'm5' })).canceledBy, s.step)
  assert.deepEqual(signedKeys(await s.plan.moveWorkOrder(page, build.id, 'reopen', { requestId: 'm6' })), ['createdBy'])
  assert.deepEqual(signedKeys(await s.plan.moveWorkOrder(page, build.id, 'cancel', { requestId: 'm7' })), ['createdBy'])
})

test('the name of the agent is cleaned as on a comment', async t => {
  const s = await planning(t)
  const made = await s.plan.createRequirement(actorOf(s.who.accountId, s.colleague, `  Claude\u200b\n\u202eCode ${'x'.repeat(200)}`), spec('r'))
  assert.match(made.createdBy?.agent.name ?? '', /^Claude Code x+…?$/)
  assert.ok((made.createdBy?.agent.name.length ?? 0) <= 80)
})

test('a step on a page has the fields it had before', async t => {
  const s = await planning(t)
  const requirement = await s.requirement(s.who, { createdBy: FORGED, textBy: FORGED })
  const blueprint = await s.blueprint(s.who, [requirement.id], { createdBy: FORGED, textBy: FORGED })
  assert.equal((await s.type('blueprints', blueprint.id, { title: 'Written by a person' }))?.status, 'applied')
  assert.equal((await s.approve(s.who, blueprint.id)).status, 200)
  const order = (await s.call<{ workOrder: WorkOrder }>(s.who, 'POST', '/factory/work-orders', { ...spec('w'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO, createdBy: FORGED, readyBy: FORGED })).body.workOrder
  assert.deepEqual([requirement, blueprint, order].flatMap(signedKeys), [])
  await s.call(s.who, 'POST', `/factory/work-orders/${order.id}/ready`, { requestId: 'ready', agent: FORGED.agent })
  const [data, moved, [revision], versions] = [await s.data<Blueprint>('blueprints', blueprint.id), await s.data<WorkOrder>('workOrders', order.id), await s.revisions(blueprint.id), await s.versions(blueprint.id)]
  assert.deepEqual([signedKeys(data), signedKeys(moved), moved?.stage], [[], [], 'ready'])
  assert.deepEqual(Object.keys(data?.approved ?? {}).toSorted(), ['at', 'by', 'requirements', 'revision'])
  assert.equal(data?.approved?.by, s.who.accountId)
  assert.equal(revision?.by, s.who.accountId)
  for (const record of [revision, ...versions]) assert.deepEqual(Object.keys(record ?? {}).filter(key => key === 'agent' || key === 'textBy'), [])
})

test('a page can neither send, change nor remove who did a step', async t => {
  const s = await planning(t)
  const { requirement, blueprint, approve, order } = await planned(s)
  await approve('a')
  const records = [['requirements', requirement.id, ['createdBy', 'textBy']], ['blueprints', blueprint.id, ['createdBy', 'textBy', 'approved']], ['workOrders', order.id, ['createdBy', 'readyBy', 'canceledBy']]] as const
  for (const [collection, id, fields] of records) {
    const before = await s.data<Record<string, unknown>>(collection, id)
    for (const field of fields) for (const value of [FORGED, null]) {
      const { status, reason } = (await s.type(collection, id, { [field]: value })) as { status: string; reason?: string }
      assert.deepEqual([status, reason], ['refused', 'server_owned'], `${collection} ${field}`)
    }
    const { createdBy: _createdBy, textBy: _textBy, ...without } = before ?? {}
    await s.type(collection, id, without, 'put')
    for (const at of [s.platform.clock.now().toISOString(), null]) await s.type(collection, id, { archivedAt: at })
    const after = await s.data<Record<string, unknown>>(collection, id)
    for (const field of fields) assert.deepEqual(after?.[field], before?.[field], `${collection} ${field}`)
  }
  for (const [collection, data] of [['factoryRevisions', { agent: FORGED.agent }], ['workAttempts', { startedBy: FORGED }], ['workReviews', { agent: FORGED.agent }], ['workDeliveries', { startedBy: FORGED }], ['factorySuggestions', { from: FORGED }]] as const)
    assert.equal((await s.type(collection, 'forged', data, 'put'))?.status, 'refused', collection)
})

test('text an agent wrote says when it was edited since, and an approval keeps its agent', async t => {
  const s = await planning(t)
  const { requirement, blueprint, approve } = await planned(s)
  await approve('a')
  const textBy = async (collection: string, id: string) => (await s.data<Requirement | Blueprint>(collection, id))?.textBy
  await s.type('blueprints', blueprint.id, { requirements: [], archivedAt: null })
  assert.deepEqual(await textBy('blueprints', blueprint.id), s.step)
  await s.type('blueprints', blueprint.id, { requirements: [requirement.id], title: blueprint.title })
  assert.deepEqual(await textBy('blueprints', blueprint.id), s.step)
  await s.type('requirements', requirement.id, { criteria: [{ id: 'c1', text: 'Changed by a person.' }] })
  assert.deepEqual(await textBy('requirements', requirement.id), { ...s.step, edited: true })
  await s.type('blueprints', blueprint.id, { title: 'Changed by a person' })
  const edited = await s.data<Blueprint>('blueprints', blueprint.id)
  assert.deepEqual([edited?.textBy, edited?.approved?.agent, edited?.createdBy], [{ ...s.step, edited: true }, s.step.agent, s.step])

  const page: Builder = { workspace: s.who.accountId, person: s.who.accountId }
  await s.plan.approveBlueprint(page, blueprint.id, { requestId: 'a2', marks: await s.marks(s.who, blueprint.id) })
  const [, second] = await s.revisions(blueprint.id)
  assert.deepEqual([second?.by, second?.agent, second?.textBy], [s.who.accountId, undefined, { ...s.step, edited: true }])
  assert.equal((await s.data<Blueprint>('blueprints', blueprint.id))?.approved?.agent, undefined)
})

test('the versions say which agent wrote the earlier text, and restoring it brings its agent back', async t => {
  const s = await planning(t)
  const { id, title } = await s.plan.createRequirement(s.agent, { ...spec('r'), criteria: CRITERIA })
  await s.type('requirements', id, { title: 'Changed by a person' })
  const listed = async () => (await s.versions(id)).map(({ n, reason, by, agent, textBy }) => ({ n, reason, by, agent, textBy }))
  const edited = { ...s.step, edited: true }
  const saved = { n: 2, reason: 'saved', by: s.who.accountId, agent: undefined, textBy: edited }
  const earlier = { n: 1, reason: 'before', by: s.who.accountId, agent: undefined, textBy: s.step }
  assert.deepEqual(await listed(), [saved, earlier])

  const restore = async (n: number) => {
    const { mark } = await s.content(id, n)
    assert.equal((await s.restore(id, { mark: markOf((await s.data<Requirement>('requirements', id)) ?? {}), version: n, versionMark: mark })).status, 200)
    return s.data<Requirement>('requirements', id)
  }
  const back = await restore(1)
  assert.deepEqual([back?.title, back?.textBy], [title, s.step])
  assert.deepEqual((await listed())[0], { n: 3, reason: 'restore', by: s.who.accountId, agent: undefined, textBy: s.step })
  assert.deepEqual((await restore(2))?.textBy, edited)
})

const seedText = (t: Awaited<ReturnType<typeof setupAgent>>, data: object) =>
  t.records.mutate<string>(t.person.accountId, 'server:factory', [{ mutationId: 'factory:seed-text', collection: 'requirements', id: t.requirementId, op: 'patch', data: { ...data } }])

test('restoring a revision a person wrote takes the agent of the later text away', async () => {
  const t = await setupAgent()
  const { data, restore } = reading(t, t.person)
  const first = await t.readRequirement()
  const step = stepBy(somebodyElse())
  await seedText(t, { title: 'Written by an agent', textBy: step })
  const current = await t.readRequirement()
  assert.deepEqual(current.textBy, step)
  assert.equal((await restore(t.requirementId, { mark: markOf(current), revision: first.revision })).status, 200)
  const back = await data<Requirement>('requirements', t.requirementId)
  assert.deepEqual([back?.title, signedKeys(back)], [first.title, []])
})

test('a report of the computer leaves who started the attempt and who made the order ready', async () => {
  const s = await setupBuilds()
  const step = stepBy(somebodyElse())
  assert.equal((await s.press('build')).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build)
  const readyBy = { ...step, at: s.platform.clock.now().toISOString() }
  const seeded = await s.records.mutate<string>(s.person.accountId, 'server:factory', [
    { mutationId: 'factory:seed-attempt', collection: 'workAttempts', id: `${s.id}:1`, op: 'patch', data: { startedBy: step } },
    { mutationId: 'factory:seed-order', collection: 'workOrders', id: s.id, op: 'patch', data: { readyBy } },
  ])
  assert.deepEqual(seeded.map(one => one.status), ['applied', 'applied'])
  assert.equal(await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence() }]), 200)
  const attempt = async () => (await s.record(s.person, 'workAttempts', `${s.id}:1`))?.data as WorkAttempt
  const built = await attempt()
  assert.deepEqual([built.state, built.startedBy, (await s.order()).readyBy], ['done', step, readyBy])
  await s.inTx(tx => s.orders.record(tx, s.person.accountId, { attempt: { ...built, summary: 'A later fact.', startedBy: stepBy('another') } }))
  assert.deepEqual([(await attempt()).summary, (await attempt()).startedBy], ['A later fact.', step])
})

test('who started a delivery stays through its later steps, and the pull request names neither the person nor the agent', async () => {
  const s = await setupDeliveries()
  const name = 'Zephyr Quill'
  const step: AgentStep = { by: 'person-of-zephyr', agent: { id: 'grant-of-zephyr', name } }
  const seed = (collection: string, id: string, data: object) => s.records.mutate<string>(s.person.accountId, 'server:factory', [{ mutationId: `factory:seed-${collection}`, collection, id, op: 'patch', data: { ...data } }])
  const attempt = async () => (await s.saved('workAttempts', s.attemptId)) as WorkAttempt | undefined
  const review = (await s.saved('workReviews', 'review-1')) as { by: string }
  await seed('workAttempts', s.attemptId, { startedBy: step })
  await seed('workOrders', s.id, { createdBy: step, readyBy: { ...step, at: s.platform.clock.now().toISOString() } })
  await seed('blueprints', s.blueprint.id, { createdBy: step, textBy: step })
  await seed('requirements', s.requirement.id, { createdBy: step, textBy: step })
  await seed('workReviews', 'review-1', { agent: step.agent })
  const preview = await s.preview()
  const { id } = (await s.deliver('deliver')).body.delivery
  const job = await s.claimed()
  const { work } = job
  assert.ok(work?.action === 'deliver')
  assert.equal(await s.desk.report(job, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest() }]), 200)
  await seed('workDeliveries', id, { startedBy: step })
  assert.equal((await s.refresh(id, 'refresh')).status, 200)
  await s.claimed()
  assert.deepEqual([(await attempt())?.startedBy, ((await s.delivery()) as WorkDelivery | undefined)?.startedBy], [step, step])
  assert.equal(((await s.saved('workReviews', 'review-1')) as { by: string }).by, review.by)
  assert.deepEqual([work.title, work.body, work.branch], ['WO-1 Add the reminder job', preview.body, branchOf(1)])
  assert.deepEqual([preview.title, preview.branch], [work.title, work.branch])
  const told = JSON.stringify([preview, await s.preview(), work])
  for (const word of [name, step.by, step.agent.id, s.person.accountId, 'an@example.com']) assert.ok(!told.includes(word), word)
})

test('the job of a build has a commit title and a branch without the person or the agent', async () => {
  const s = await setupBuilds()
  const step = stepBy('person-of-zephyr', 'Zephyr Quill')
  const signed = { createdBy: step, readyBy: { ...step, at: s.platform.clock.now().toISOString() } }
  await s.records.mutate<string>(s.person.accountId, 'server:factory', [{ mutationId: 'factory:seed-order', collection: 'workOrders', id: s.id, op: 'patch', data: signed }])
  assert.deepEqual((await s.order()).createdBy, step)
  assert.equal((await s.press('build')).status, 200)
  const [job] = await s.desk.claim()
  assert.ok(job?.work?.action === 'build')
  assert.deepEqual([job.work.title, job.work.branch], ['Add the reminder job', branchFor('WO-1', 1, s.id)])
})

test('an approval of a revision that a review made keeps who approved it, and a second press keeps the first', async t => {
  const s = await withHandle(t, setupAgent)
  const { person, blueprintId: id } = s
  const colleague = await factoryMember(s)
  const { accountId } = person
  const { revisions } = reading(s, person)
  const pins = (await s.readBlueprint()).approved?.requirements
  assert.ok(pins)
  await s.records.mutate<string>(accountId, 'server:factory', [{ mutationId: 'factory:seed-blueprint', collection: 'blueprints', id, op: 'patch', data: { title: 'Changed in a review' } }])
  await s.inTx(tx => s.parts.revisions.freeze(tx, accountId, 'blueprint', id, { cause: 'proposal', requirements: pins }))
  assert.deepEqual((await revisions(id)).map(one => [one.n, one.cause, one.approved]), [[1, 'approved', undefined], [2, 'proposal', undefined]])

  await s.handle.plan.approveBlueprint(actorOf(accountId, colleague), id, { requestId: 'agent', marks: await s.marks(person, id) })
  const step = stepBy(colleague)
  const [first, second] = await revisions(id)
  assert.deepEqual([first?.approved, second?.cause, second?.by, second?.approved], [undefined, 'proposal', accountId, { ...step, at: s.platform.clock.now().toISOString() }])
  assert.deepEqual((await s.readBlueprint()).approved, { ...second?.approved, revision: 2, requirements: pins })
  await s.handle.plan.approveBlueprint({ workspace: accountId, person: accountId }, id, { requestId: 'page', marks: await s.marks(person, id) })
  assert.deepEqual((await revisions(id))[1]?.approved, second?.approved)
})

test('approving again a revision that an approval made keeps the revision as it was', async t => {
  const s = await withHandle(t, setupAgent)
  const { accountId } = s.person
  const revision = async () => (await s.record(s.person, 'factoryRevisions', `${s.blueprintId}:1`))?.data
  const before = await revision()
  assert.equal(before?.['cause'], 'approved')
  await s.records.mutate<string>(accountId, 'server:factory', [{ mutationId: 'factory:seed-approved', collection: 'blueprints', id: s.blueprintId, op: 'patch', data: { approved: null } }])
  await s.handle.plan.approveBlueprint(actorOf(accountId, accountId), s.blueprintId, { requestId: 'again', marks: await s.marks(s.person, s.blueprintId) })
  assert.equal((await s.readBlueprint()).approved?.revision, 1)
  assert.deepEqual(await revision(), before)
})

test('the columns of the steps wait for no save of an older server, so each save ends and the next try adds them', async t => {
  const { platform: { db } } = await withHandle(t, setup)
  const both = ['factory_versions', 'factory_revisions']
  await db.query('alter table factory_revisions drop column agent, drop column text_by, drop column approved; alter table factory_versions drop column agent, drop column text_by, drop column accepted_by')
  const sql = await readFile(new URL('./migrations/025_agent_steps.sql', import.meta.url), 'utf8')
  const add = (statement = sql) => db.tx(tx => tx.query(statement), { queryMs: 600, lockMs: 4000 })
  for (const table of both) {
    await db.tx(async save => {
      await save.query(`select 1 from ${table} limit 1`)
      await assert.rejects(add, { name: 'DatabaseTimeout', kind: 'lock' })
      await assert.rejects(() => add(sql.split('\n').slice(1).join('\n')), { name: 'DatabaseTimeout', kind: 'lock' })
    })
  }
  await add()
  const { rows } = await db.query<{ name: string }>("select column_name as name from information_schema.columns where table_name = any($1) and column_name in ('agent', 'text_by', 'approved', 'accepted_by')", [both])
  assert.equal(rows.length, 6)
})
