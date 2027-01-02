import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpecVersionContent, SpecVersionPage } from '../../../../shared/index.ts'
import type { Db } from '../../platform/index.ts'
import type { MutationResult } from '../workspace/index.ts'
import { versionTextOf } from './agentSteps.ts'
import { markOf } from './revisions.ts'
import { setupAgent } from './testing/agent.ts'
import { setup } from './testing/bench.ts'
import { writeVersions } from './versions.ts'

test('browser batches keep the first earlier text and group a person’s writing from the time it began', async context => {
  const t = await setup()
  const who = await t.person('writer@example.test')
  const draft = await t.requirement(who)
  const path = `/factory/versions/${draft.id}`
  const list = async () => {
    const result = await t.call<SpecVersionPage>(who, 'GET', path)
    assert.equal(result.status, 200)
    return result.body.versions
  }
  const patch = (mutationId: string, data: object) => ({ mutationId, collection: 'requirements', id: draft.id, op: 'patch', data })
  const send = async (...mutations: object[]) => {
    const result = await t.call<{ results: MutationResult[] }>(who, 'POST', '/sync/mutations', { mutations })
    assert.equal(result.status, 200)
    return result.body.results.map(item => item.status)
  }

  const queries: string[] = []
  const transact = t.platform.db.tx
  context.mock.method(t.platform.db, 'tx', (work: Parameters<Db['tx']>[0]) => transact(tx => work({
    ...tx,
    query(sql, params) {
      if (/factory_(versions|revisions)/.test(sql)) queries.push(sql)
      return tx.query(sql, params)
    },
  })))

  assert.deepEqual(await list(), [])
  const odd = { type: 'p', id: 'odd', text: 'Draft', extra: true }
  const first = patch('first', { title: 'Intermediate' })
  const last = patch('last', { title: '', body: [odd], criteria: [{ id: 'c', text: 'Keep this' }] })
  assert.deepEqual(await send(first, last), ['applied', 'applied'])
  const written = await list()
  assert.deepEqual(written.map(row => [row.n, row.title, row.reason, row.by, row.revision]), [
    [2, '', 'saved', who.accountId, null], [1, draft.title, 'before', who.accountId, null],
  ])
  const content = (await t.call<{ version: SpecVersionContent }>(who, 'GET', `${path}/2`)).body.version
  assert.deepEqual([content.body, content.criteria], [[odd], [{ id: 'c', text: 'Keep this' }]])

  queries.length = 0
  assert.deepEqual(await send(first, last, { ...patch('clash', { title: 'Conflict' }), baseRev: 0 },
    patch('order', { order: 30, section: 'section', parent: 'parent', archivedAt: t.platform.clock.now().toISOString() }),
    { ...patch('delete', {}), op: 'delete' }), ['duplicate', 'duplicate', 'conflict', 'applied', 'refused'])
  assert.deepEqual(queries, [])
  assert.deepEqual(await list(), written)

  queries.length = 0
  t.platform.clock.advance(9 * 60_000)
  assert.deepEqual(await send(patch('still', { title: 'Still writing' })), ['applied'])
  assert.equal(queries.length, 2)
  assert.match(queries[0]!, /^select n, title, mark, reason, by, agent, revision, opened_at from factory_versions /)
  assert.match(queries[1]!, /^insert into factory_versions /)
  const grouped = await list()
  assert.deepEqual(grouped.map(row => row.n), [2, 1])
  assert.equal(grouped[0]?.title, 'Still writing')
  assert.equal(grouped[0]?.openedAt, written[0]?.openedAt)
  assert.equal(grouped[0]?.at, t.platform.clock.now().toISOString())

  t.platform.clock.advance(60_000)
  assert.deepEqual(await send(patch('later', { title: 'Later' })), ['applied'])
  assert.deepEqual((await list()).map(row => [row.n, row.title]), [[3, 'Later'], [2, 'Still writing'], [1, draft.title]])
})

test('approval, suggestion and restore start new groups while preserving the preceding text', async () => {
  const t = await setupAgent()
  const { person } = t
  const blueprint = await t.blueprint(person, [t.requirementId], { requestId: 'group-b', title: 'Blueprint' })
  const list = async (id: string) => (await t.call<SpecVersionPage>(person, 'GET', `/factory/versions/${id}`)).body.versions
  const write = async (mutationId: string, data: object) => {
    assert.equal((await t.sync(person, { mutationId, collection: 'blueprints', id: blueprint.id, op: 'patch', data }))?.status, 'applied')
  }
  await write('links', { requirements: [] })
  assert.deepEqual(await list(blueprint.id), [])
  await write('links-back', { requirements: [t.requirementId] })
  await write('first-title', { title: 'Text from before approval' })
  assert.equal((await t.approve(person, blueprint.id, 'approve-group')).status, 200)
  await write('next-title', { title: 'Text from after approval' })
  assert.deepEqual((await list(blueprint.id)).map(row => [row.n, row.title, row.revision]), [
    [3, 'Text from after approval', 1], [1, 'Blueprint', null],
  ])

  await t.type({ title: 'My own edit' })
  const spec = await t.start()
  await t.suggest(spec, { title: 'Suggested text' })
  const [suggestion] = await t.suggestions()
  assert.ok(suggestion)
  assert.equal((await t.decide('accept', [{ suggestion: suggestion.id }])).body.results[0]?.outcome, 'accepted')
  await t.type({ title: 'After suggestion' })
  const path = `/factory/specs/${t.requirementId}/restore`
  const kept = (await t.call<{ version: SpecVersionContent }>(person, 'GET', `/factory/versions/${t.requirementId}/1`)).body.version
  const restored = await t.call(person, 'POST', path, { requestId: 'restore-group', mark: markOf(await t.readRequirement()), version: 1, versionMark: kept.mark })
  assert.equal(restored.status, 200)
  await t.type({ title: 'After restore' })
  assert.deepEqual((await list(t.requirementId)).map(row => [row.reason, row.title]), [
    ['saved', 'After restore'], ['restore', 'My own edit'], ['saved', 'After suggestion'], ['suggestion', 'Suggested text'], ['saved', 'My own edit'],
  ])
})

test('the earlier text keeps its reason when a revision hides the following save', async () => {
  const t = await setup()
  const who = await t.person('writer@example.test')
  const requirement = await t.requirement(who)
  const draft = await t.blueprint(who, [requirement.id], { title: 'Earlier text' })
  const path = `/factory/versions/${draft.id}`
  const list = async () => (await t.call<SpecVersionPage>(who, 'GET', path)).body.versions.map(({ n, title, reason }) => [n, title, reason])
  const title = 'Approved text'
  assert.equal((await t.sync(who, { mutationId: 'edit-before-approval', collection: 'blueprints', id: draft.id, op: 'patch', data: { title } }))?.status, 'applied')
  assert.equal((await t.approve(who, draft.id)).status, 200)
  assert.deepEqual(await list(), [[1, 'Earlier text', 'before']])

  const kept = (await t.call<{ version: SpecVersionContent }>(who, 'GET', `${path}/1`)).body.version
  const restored = await t.call(who, 'POST', `/factory/specs/${draft.id}/restore`, { requestId: 'earlier', mark: markOf({ ...draft, title }), version: 1, versionMark: kept.mark })
  assert.equal(restored.status, 200)
  assert.equal((await t.approve(who, draft.id, 'approve-earlier')).status, 200)
  assert.deepEqual(await list(), [[3, 'Earlier text', 'restore']])
  assert.equal((await t.call<{ version: SpecVersionContent }>(who, 'GET', `${path}/1`)).body.version.reason, 'before')
})

test('restoring a grouped autosave uses the text shown to the reader', async () => {
  const t = await setupAgent()
  const { person } = t
  await t.type({ title: 'Shown autosave' })
  const rows = await t.call<SpecVersionPage>(person, 'GET', `/factory/versions/${t.requirementId}`)
  assert.equal(rows.body.versions[0]?.reason, 'saved')
  const path = `/factory/versions/${t.requirementId}/${rows.body.versions[0]!.n}`
  const shown = (await t.call<{ version: SpecVersionContent }>(person, 'GET', path)).body.version
  await t.type({ title: 'Newer autosave' })
  const newer = (await t.call<{ version: SpecVersionContent }>(person, 'GET', path)).body.version
  assert.equal(newer.n, shown.n)
  assert.notEqual(newer.mark, shown.mark)
  const current = await t.readRequirement()
  const answered = await t.call<{ error: { code: string; message: string } }>(person, 'POST', `/factory/specs/${t.requirementId}/restore`, {
    requestId: 'shown-autosave', mark: markOf(current), version: shown.n, versionMark: shown.mark,
  })
  assert.equal(answered.status, 409)
  assert.equal(answered.body.error.code, 'spec_changed')
  assert.equal(answered.body.error.message, 'This version changed since you opened it. Read it again, then restore.')
  assert.deepEqual(await t.readRequirement(), current)
})

test('the save of an agent and the save of a person stay apart, and a grouped save has the author the text has now', async () => {
  const t = await setupAgent()
  const { person: { accountId: by }, requirementId: id } = t
  const step = { by, agent: { id: 'one', name: 'Claude Code' } }
  const list = async () => (await t.call<SpecVersionPage>(t.person, 'GET', `/factory/versions/${id}`)).body.versions.map(row => [row.title, row.agent, row.textBy])
  const seed = (key: string, data: object) => t.records.mutate<string>(by, 'server:factory', [{ mutationId: `factory:${key}`, collection: 'requirements', id, op: 'patch', data: { ...data } }])
  await t.type({ title: 'Person' })
  const before = versionTextOf(await t.readRequirement())
  const { revision } = await t.readRequirement()
  await t.inTx(tx => writeVersions(t.parts, tx, by, { id, kind: 'requirement', before, after: { ...before, title: 'Agent' }, reason: 'saved', by, agent: step.agent, textBy: step, session: null, restoredFrom: null, revision }))
  await seed('agent', { title: 'Agent', textBy: step })
  await t.type({ title: 'Person again' })
  const edited = { ...step, edited: true }
  const kept = [['Agent', step.agent, step], ['Person', undefined, undefined]]
  assert.deepEqual(await list(), [['Person again', undefined, edited], ...kept])
  await seed('nobody', { textBy: null })
  await t.type({ title: 'Person once more' })
  assert.deepEqual(await list(), [['Person once more', undefined, undefined], ...kept])
})
