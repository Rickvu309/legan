import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactoryComment, Requirement, TestCase, TestRun } from '../../../../shared/index.ts'
import type { Snapshot } from '../workspace/index.ts'
import { setupBuilds } from './testing/builds.ts'
import { factoryMember } from './testing/twoPeople.ts'

const losses = {
  'Factory is turned off for them': (s: Awaited<ReturnType<typeof setupBuilds>>, person: string) => s.call(s.person, 'PATCH', '/members/' + person, { factory: false }),
  'the project goes to a private team': async (s: Awaited<ReturnType<typeof setupBuilds>>) => {
    await s.sync(s.person, { mutationId: 'board', collection: 'teams', id: 'board', op: 'put', data: { name: 'Board', access: 'private', members: [s.person.accountId] } })
    return s.sync(s.person, { mutationId: 'close', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'board' } })
  },
}

for (const [loss, lose] of Object.entries(losses)) test(`a change that a person began is not saved once ${loss}`, async () => {
  const s = await setupBuilds()
  const person = await factoryMember(s)
  const reader = { workspace: s.person.accountId, person }
  const { store } = s.parts
  const make = (key: string, before: () => Promise<unknown>) => store.onceFor(reader, { projects: ['portal'] }, key, async tx => {
    await before()
    return (await store.create(tx, reader.workspace, 'requirement', { project: 'portal', title: key, body: [], criteria: [], revision: null, revisionMark: null, section: 'features', parent: null })).data.id
  })
  const titles = async () => (await s.records.list(reader.workspace, 'requirements')).map(({ data }) => data?.title)
  assert.ok(await make('kept', async () => {}))
  await assert.rejects(make('dropped', () => lose(s, person)), { status: 404 })
  assert.ok((await titles()).includes('kept'))
  assert.ok(!(await titles()).includes('dropped'))
  await assert.rejects(make('kept', async () => {}), { status: 404 })
})

test('a comment stays open to its project after what it is about was deleted', async () => {
  const s = await setupBuilds()
  const person = await factoryMember(s)
  const reader = { workspace: s.person.accountId, person }
  const { body: { requirement } } = await s.call<{ requirement: Requirement }>(s.person, 'POST', '/factory/requirements', { requestId: 'to-delete', project: 'portal', title: 'Remind clients' })
  const comment: Omit<FactoryComment, 'id'> = { project: 'portal', on: { kind: 'requirement', id: requirement.id }, quote: null, messages: [], resolvedAt: null, resolvedBy: null, createdAt: '2027-01-01T08:00:00.000Z' }
  const send = async (mutationId: string, op: 'put' | 'patch', data: object, id = 'note') => (await s.records.mutate<string>(reader, 'browser', [{ mutationId, collection: 'factoryComments', id, op, data: { ...data } }]))[0]?.status
  assert.equal(await send('write', 'put', { id: 'note', ...comment }), 'applied')
  await s.records.mutate(reader.workspace, 'server:factory', [{ mutationId: 'factory:gone', collection: 'requirements', id: requirement.id, op: 'delete' }])
  assert.equal(await send('resolve', 'patch', { resolvedAt: '2027-01-01T09:00:00.000Z' }), 'applied')
  assert.equal(await send('new', 'put', { id: 'late', ...comment }, 'late'), 'refused')
})

const noLonger = {
  ...losses,
  'the project is deleted': (s: Awaited<ReturnType<typeof setupBuilds>>) => s.sync(s.person, { mutationId: 'drop', collection: 'projects', id: 'portal', op: 'delete' }),
}

for (const [loss, lose] of Object.entries(noLonger)) test(`once ${loss}, a test result is answered “not found” and the person’s copy no longer holds its run, which is how the page tells it apart`, async () => {
  const s = await setupBuilds()
  const signIn = await s.someone('member@example.com', 'their-project')
  await factoryMember(s, signIn.accountId)
  const member = { ...signIn, headers: { ...signIn.headers, 'x-legan-workspace': s.person.accountId } }
  const { body: { testCase } } = await s.call<{ testCase: TestCase }>(s.person, 'POST', '/factory/test-cases', { requestId: 'case', project: 'portal', title: 'A paid invoice' })
  const { body: { testRun } } = await s.call<{ testRun: TestRun }>(s.person, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [testCase.id] })
  const send = (id: string) => s.call(member, 'POST', '/factory/test-results', { id, run: testRun.id, case: testCase.id, status: 'passed', tested: { title: testCase.title, preconditions: '', steps: [] }, recordedAt: '2027-01-10T08:00:00.000Z' })
  const held = async () => (await s.call<Snapshot>(member, 'GET', '/sync/snapshot')).body.records.filter(one => !one.deleted && [testRun.id, testCase.id].includes(one.id)).length
  assert.deepEqual([(await send('before')).status, await held()], [200, 2])
  await lose(s, signIn.accountId)
  const { status, body } = await send('after')
  assert.deepEqual([status, body.error?.code, await held()], [404, 'not_found', 0])
})
