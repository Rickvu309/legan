import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Blueprint, Requirement, SpecRevisionContent, WorkOrder } from '../../../../shared/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type MutationResult, type Snapshot } from '../workspace/index.ts'
import { factory } from './index.ts'
import { stageOf } from './stage.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

const BODY = [{ id: 'b1', type: 'p', text: 'Nhắc khách hàng trước hạn nộp hồ sơ.' }]
const CRITERIA = [{ id: 'c1', text: 'A client gets one reminder three days before the deadline.' }]

async function setup() {
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory])
  closers.push(() => platform.close())
  const call = async <T>(who: TestSignIn, method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: who.headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: res.status, body: (await res.json()) as T & { error?: { code: string } } }
  }
  const sync = async (who: TestSignIn, mutation: Record<string, unknown>) =>
    (await call<{ results: MutationResult[] }>(who, 'POST', '/sync/mutations', { mutations: [mutation] })).body.results[0]
  const record = async (who: TestSignIn, collection: string, id: string) =>
    (await call<Snapshot>(who, 'GET', '/sync/snapshot')).body.records.find(r => r.collection === collection && r.id === id)
  const person = async (email: string, project = 'portal') => {
    const who = await testSignIn(app, platform, email)
    await sync(who, { mutationId: `project-${project}`, collection: 'projects', id: project, op: 'put', data: { id: project, name: 'Client portal' } })
    return who
  }
  const requirement = async (who: TestSignIn, extra: Record<string, unknown> = {}) =>
    (await call<{ requirement: Requirement }>(who, 'POST', '/factory/requirements', { requestId: 'r1', project: 'portal', title: 'Remind clients', body: BODY, criteria: CRITERIA, ...extra })).body.requirement
  const blueprint = async (who: TestSignIn, requirements: string[], extra: Record<string, unknown> = {}) =>
    (await call<{ blueprint: Blueprint }>(who, 'POST', '/factory/blueprints', { requestId: 'b1', project: 'portal', title: 'Reminder job', body: BODY, requirements, ...extra })).body.blueprint
  const approve = async (who: TestSignIn, id: string, requestId = 'a1') =>
    call<{ blueprint: Blueprint }>(who, 'POST', `/factory/blueprints/${id}/approve`, { requestId, rev: (await record(who, 'blueprints', id))?.rev })
  return { call, sync, record, person, requirement, blueprint, approve }
}

test('a requirement is created once per request, gets the next key, and reads back with its text and criteria', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const first = await t.requirement(an)
  const again = await t.requirement(an)
  const second = await t.requirement(an, { requestId: 'r2', title: 'Second' })
  assert.equal(first.id, again.id)
  assert.deepEqual([first.key, second.key], ['REQ-1', 'REQ-2'])
  const saved = await t.record(an, 'requirements', first.id)
  assert.deepEqual([saved?.data?.['body'], saved?.data?.['criteria'], saved?.data?.['revision']], [BODY, CRITERIA, null])
})

test('the browser edits text but can never create or delete a factory record, or write what the server owns', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const { id } = await t.requirement(an)
  assert.equal((await t.sync(an, { mutationId: 'm1', collection: 'requirements', id, op: 'patch', data: { title: 'Remind every client' } }))?.status, 'applied')
  const refusals = [
    { mutationId: 'm2', collection: 'requirements', id: 'made-up', op: 'put', data: { title: 'x' } },
    { mutationId: 'm3', collection: 'requirements', id, op: 'delete' },
    { mutationId: 'm4', collection: 'requirements', id, op: 'patch', data: { key: 'REQ-99' } },
    { mutationId: 'm5', collection: 'requirements', id, op: 'patch', data: { project: 'other' } },
    { mutationId: 'm6', collection: 'factoryRevisions', id: `${id}:1`, op: 'put', data: { n: 1 } },
    { mutationId: 'm7', collection: 'workReviews', id: 'x', op: 'put', data: { decision: 'accepted' } },
  ]
  for (const mutation of refusals) {
    const result = await t.sync(an, mutation)
    assert.deepEqual([mutation.mutationId, result?.status], [mutation.mutationId, 'refused'])
  }
  assert.equal((await t.record(an, 'requirements', id))?.data?.['title'], 'Remind every client')
})

test('approving a blueprint keeps that revision and its requirement revision after both are edited', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  const { body } = await t.approve(an, blueprint.id)
  assert.deepEqual([body.blueprint.approved?.revision, body.blueprint.approved?.requirements], [1, [{ id: requirement.id, revision: 1 }]])
  const changed = [{ id: 'b1', type: 'p', text: 'Another way.' }]
  await t.sync(an, { mutationId: 'e1', collection: 'blueprints', id: blueprint.id, op: 'patch', data: { body: changed } })
  await t.sync(an, { mutationId: 'e2', collection: 'requirements', id: requirement.id, op: 'patch', data: { title: 'Changed' } })
  const now = await t.record(an, 'blueprints', blueprint.id)
  assert.equal((now?.data?.['approved'] as Blueprint['approved'])?.revision, 1)
  const kept = await t.call<{ revision: SpecRevisionContent }>(an, 'GET', `/factory/revisions/${blueprint.id}/1`)
  assert.deepEqual(kept.body.revision.body, BODY)
  const second = await t.approve(an, blueprint.id, 'a2')
  assert.deepEqual([second.body.blueprint.approved?.revision, second.body.blueprint.approved?.requirements], [2, [{ id: requirement.id, revision: 2 }]])
  assert.equal((await t.call<{ revision: SpecRevisionContent }>(an, 'GET', `/factory/revisions/${requirement.id}/1`)).body.revision.title, 'Remind clients')
})

test('approving the same text again keeps the same revision, and a stale page can’t approve', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  const stale = (await t.record(an, 'blueprints', blueprint.id))?.rev
  await t.approve(an, blueprint.id)
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.blueprint.approved?.revision, 1)
  const old = await t.call(an, 'POST', `/factory/blueprints/${blueprint.id}/approve`, { requestId: 'a3', rev: stale })
  assert.deepEqual([old.status, old.body.error?.code], [409, 'blueprint_changed'])
})

test('a work order needs an approved blueprint and pins the approved revisions', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  const ask = (requestId: string) => t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/work-orders', { requestId, project: 'portal', blueprint: blueprint.id, title: 'Add the job', criteria: CRITERIA })
  assert.equal((await ask('w1')).body.error?.code, 'blueprint_not_approved')
  await t.approve(an, blueprint.id)
  const { workOrder } = (await ask('w2')).body
  assert.deepEqual([workOrder.key, workOrder.stage, workOrder.pins?.blueprint, workOrder.pins?.requirements], ['WO-1', 'draft', { id: blueprint.id, revision: 1 }, [{ id: requirement.id, revision: 1 }]])
})

test('another account can’t read, link, approve or build from someone else’s records', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const binh = await t.person('binh@example.com')
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  await t.approve(an, blueprint.id)
  assert.equal(await t.record(binh, 'requirements', requirement.id), undefined)
  assert.equal((await t.call(binh, 'GET', `/factory/revisions/${blueprint.id}/1`)).status, 404)
  assert.equal((await t.call(binh, 'POST', `/factory/blueprints/${blueprint.id}/approve`, { requestId: 'x', rev: 1 })).status, 404)
  assert.equal((await t.call(binh, 'POST', '/factory/blueprints', { requestId: 'x', project: 'portal', title: 'x', requirements: [requirement.id] })).body.error?.code, 'requirement_not_found')
  assert.equal((await t.call(binh, 'POST', '/factory/work-orders', { requestId: 'x', project: 'portal', blueprint: blueprint.id, title: 'x' })).body.error?.code, 'blueprint_not_found')
  assert.equal((await t.sync(binh, { mutationId: 'm1', collection: 'requirements', id: requirement.id, op: 'patch', data: { title: 'x' } }))?.status, 'refused')
})

test('records of two projects never link to each other', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  await t.sync(an, { mutationId: 'project-two', collection: 'projects', id: 'two', op: 'put', data: { id: 'two', name: 'Two' } })
  const requirement = await t.requirement(an)
  const other = await t.call(an, 'POST', '/factory/blueprints', { requestId: 'b9', project: 'two', title: 'x', requirements: [requirement.id] })
  assert.equal(other.body.error?.code, 'requirement_not_found')
  assert.equal((await t.call(an, 'POST', '/factory/requirements', { requestId: 'r9', project: 'gone', title: 'x' })).body.error?.code, 'project_not_found')
})

test('finished, accepted and delivered are three different stages', () => {
  const facts = { canceled: false, ready: true, attempt: null, review: null, delivery: null }
  const attempt = { state: 'done' } as const
  assert.equal(stageOf(facts), 'ready')
  assert.equal(stageOf({ ...facts, attempt }), 'review')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' } }), 'accepted')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'failed' } }), 'delivery_failed')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'delivered' } }), 'delivered')
  assert.equal(stageOf({ ...facts, attempt: { state: 'lost' } }), 'failed')
})
