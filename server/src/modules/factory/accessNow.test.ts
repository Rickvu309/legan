import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactoryComment, Requirement } from '../../../../shared/index.ts'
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
