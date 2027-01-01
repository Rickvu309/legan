import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, SpecRevisionContent, WorkOrder } from '../../../../shared/index.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { stageOf } from './stage.ts'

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
  const stale = await t.marks(an, blueprint.id)
  await t.approve(an, blueprint.id)
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.blueprint.approved?.revision, 1)
  await t.sync(an, { mutationId: 'e1', collection: 'blueprints', id: blueprint.id, op: 'patch', data: { title: 'Another job' } })
  const old = await t.approve(an, blueprint.id, 'a3', stale)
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
  assert.equal((await t.call(binh, 'POST', `/factory/blueprints/${blueprint.id}/approve`, { requestId: 'x', marks: {} })).status, 404)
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
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'failed', pullRequest: null } }), 'delivery_failed')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'delivered', pullRequest: null } }), 'delivered')
  assert.deepEqual((['open', 'merged', 'closed'] as const).map(state => stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'delivered', pullRequest: { url: '', number: 7, title: '', branch: '', head: '', state, seenAt: '' } } })), ['delivered', 'delivered', 'closed'])
  assert.equal(stageOf({ ...facts, attempt: { state: 'lost' } }), 'failed')
})

test('a merged pull request is delivered once nothing is in progress, and a pull request opened late stays as it was', () => {
  const facts = { canceled: false, ready: true, attempt: null, review: null, delivery: null }
  const attempt = { state: 'done' } as const
  const merged = { state: 'delivered' as const, pullRequest: { url: '', number: 7, title: '', branch: '', head: '', state: 'merged' as const, seenAt: '' } }
  assert.equal(stageOf({ ...facts, attempt: { state: 'running' }, latest: merged }), 'running')
  assert.equal(stageOf({ ...facts, attempt: { state: 'stopping' }, latest: merged }), 'running')
  assert.equal(stageOf({ ...facts, attempt: { state: 'queued' }, latest: merged }), 'queued')
  assert.equal(stageOf({ ...facts, attempt: { state: 'waiting_input' }, latest: merged }), 'needs_input')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'changes_requested' }, latest: merged }), 'delivered')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, latest: merged }), 'delivered')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'failed', pullRequest: merged.pullRequest, reason: 'pull_request_closed' } }), 'delivered')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'changes_requested' }, delivery: { state: 'failed', pullRequest: merged.pullRequest, reason: 'opened_late' } }), 'changes_requested')
  assert.equal(stageOf({ ...facts, attempt, review: { decision: 'accepted' }, delivery: { state: 'delivering', pullRequest: merged.pullRequest } }), 'delivering')
  assert.equal(stageOf({ ...facts, attempt: { state: 'lost' }, latest: merged }), 'delivered')
  assert.equal(stageOf({ ...facts, attempt: { state: 'failed' } }), 'failed')
})
