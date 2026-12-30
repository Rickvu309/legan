import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentStep, Blueprint, FactorySuggestion, Requirement, SpecRevision, SpecVersionContent, SpecVersionPage, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { MutationResult } from '../workspace/index.ts'
import type { Actor } from './index.ts'
import { markOf } from './revisions.ts'
import { setupAgent } from './testing/agent.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { REPO, evidence, setupBuilds } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'
import { withHandle } from './testing/handle.ts'
import { somebodyElse } from './testing/twoPeople.ts'

const FORGED = { by: 'somebody', agent: { id: 'forged', name: 'Forged' } }
const FIELDS = ['createdBy', 'textBy', 'readyBy', 'canceledBy']
const spec = (requestId: string, title = 'Remind clients') => ({ requestId, project: 'portal', title, body: BODY })
const signedKeys = (record: object | null | undefined) => Object.entries(record ?? {}).flatMap(([key, value]) => (FIELDS.includes(key) && value !== undefined ? [key] : []))
const still = async () => {}
const actorOf = (workspace: AccountId, person: AccountId, name = 'Claude Code'): Actor => ({ workspace, person, agent: { id: 'one', name }, still })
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
  const colleague = somebodyElse()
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
  const page: Actor = { workspace: s.who.accountId, person: s.who.accountId }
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

  const page: Actor = { workspace: s.who.accountId, person: s.who.accountId }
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

test('an accepted suggestion of Legan leaves the agent of the text and says it was edited, and undo takes that back', async () => {
  const t = await setupAgent()
  const step = stepBy(somebodyElse())
  await seedText(t, { textBy: step })
  await t.suggest(await t.start(), { title: 'Suggested by Legan' })
  const [suggestion] = await t.suggestions()
  assert.ok(suggestion)
  assert.equal(suggestion.from, undefined)
  const decided = await t.decide('accept', [{ suggestion: suggestion.id }], 'accept')
  assert.equal(decided.body.results[0]?.outcome, 'accepted')
  assert.deepEqual((await t.readRequirement()).textBy, { ...step, edited: true })
  const { versions } = (await t.call<SpecVersionPage>(t.person, 'GET', `/factory/versions/${t.requirementId}`)).body
  assert.deepEqual(versions.map(({ reason, by, agent, textBy }) => ({ reason, by, agent, textBy })), [
    { reason: 'suggestion', by: 'legan', agent: undefined, textBy: { ...step, edited: true } },
  ])
  assert.equal((await t.undo('accept')).status, 200)
  assert.deepEqual((await t.readRequirement()).textBy, step)
})

test('an accepted suggestion of a connection names its agent on the text and in the versions, and undo takes both back', async () => {
  const t = await setupAgent()
  const step = stepBy(somebodyElse())
  const before = await t.readRequirement()
  const suggestion: Omit<FactorySuggestion, 'id'> = {
    project: 'portal', session: null, run: null, from: step, kind: 'requirement', of: t.requirementId, why: 'It was unclear.', state: 'open', record: null, made: null, at: before.createdAt, updatedAt: before.createdAt, decidedAt: null,
    changes: [{ id: 'chg-1', part: 'title', before: before.title, after: 'Suggested by a connection', state: 'open', decidedAt: null }],
  }
  const [kept] = await t.records.mutate<string>(t.person.accountId, 'server:factory', [{ mutationId: 'factory:seed-suggestion', collection: 'factorySuggestions', id: 'sug-1', op: 'put', data: { ...suggestion, id: 'sug-1' } }])
  assert.equal(kept?.status, 'applied')
  assert.equal((await t.decide('accept', [{ suggestion: 'sug-1' }], 'accept')).body.results[0]?.outcome, 'accepted')
  const after = await t.readRequirement()
  assert.deepEqual([after.title, after.textBy], ['Suggested by a connection', step])
  const { versions } = (await t.call<SpecVersionPage>(t.person, 'GET', `/factory/versions/${t.requirementId}`)).body
  assert.deepEqual(versions.map(({ reason, by, agent, textBy }) => ({ reason, by, agent, textBy })), [
    { reason: 'suggestion', by: step.by, agent: step.agent, textBy: step },
  ])
  assert.equal((await t.undo('accept')).status, 200)
  const undone = await t.readRequirement()
  assert.deepEqual([undone.title, signedKeys(undone)], [before.title, []])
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
  const { id } = await s.deliverAs('deliver')
  await seed('workDeliveries', id, { startedBy: step })
  assert.equal((await s.refresh(id, 'refresh')).status, 200)
  await s.claimed()
  assert.deepEqual([(await attempt())?.startedBy, ((await s.delivery()) as WorkDelivery | undefined)?.startedBy], [step, step])
  assert.equal(((await s.saved('workReviews', 'review-1')) as { by: string }).by, review.by)
  const told = JSON.stringify([preview, await s.preview()])
  assert.match(told, /WO-1 Add the reminder job/)
  for (const word of [name, step.by, step.agent.id, s.person.accountId, 'an@example.com']) assert.ok(!told.includes(word), word)
})
