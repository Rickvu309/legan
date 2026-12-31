import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { refusal } from './answers.ts'
import { MISSING } from './scope.ts'
import { bench } from './testing/bench.ts'

const numbered = (all: readonly string[]) => all.toSorted((a, b) => Number(a.slice(4)) - Number(b.slice(4)))

async function studio(t: TestContext) {
  const b = await bench(t)
  const owner = await b.c.person()
  const member = await b.c.join(owner, await b.c.person('Workshop'))
  await b.put(owner.workspace, [
    ['teams', 'crew', { name: 'Crew', key: 'OPS', access: 'open', members: [] }],
    ['teams', 'quiet', { name: 'Quiet', key: 'QUI', access: 'invite', members: [] }],
    ['teams', 'old', { name: 'Old', key: 'OLD', access: 'open', members: [], archived: true }],
    ['teams', 'gone', { name: 'Gone', key: 'GON', access: 'open', members: [] }],
    ['projects', 'launch', { name: 'Launch', team: null, members: [] }],
  ])
  await b.drop(owner.workspace, 'teams', 'gone')
  return { ...b, owner, member }
}

test('a new issue of an agent gets the next number of its team, sub-issues in one call count up, and a deleted number never comes back', async t => {
  const { owner, member, connect, drop, records } = await studio(t)
  const { use } = await connect(member, { projects: ['launch'] })
  const made = async (given: object) => (await use('make', { project: 'launch', ...given })).structuredContent?.['ids']
  assert.deepEqual(await made({ team: 'crew' }), ['OPS-1'])
  assert.deepEqual(await made({ team: 'crew', below: 3 }), ['OPS-2', 'OPS-3', 'OPS-4', 'OPS-5'])
  assert.equal((await records.get<string>(owner.workspace, 'issues', 'OPS-5'))?.data?.['parent'], 'OPS-2')
  await drop(owner.workspace, 'issues', 'OPS-5')
  assert.deepEqual(await made({ team: 'crew' }), ['OPS-6'])
  assert.deepEqual(await made({}), ['ISS-1'])
})

test('a team that is closed to the person, archived or deleted is answered like a missing one, and takes no number', async t => {
  const { owner, member, connect, records } = await studio(t)
  for (const reader of [member, owner]) {
    const { use } = await connect(reader)
    for (const team of ['quiet', 'old', 'gone', 'nowhere']) assert.deepEqual(await use('make', { project: 'launch', team }), refusal(MISSING), team)
  }
  assert.deepEqual(await records.everyId(owner.workspace, 'issues'), [])
})

test('two agents and a page that make issues at the same moment never share a number', async t => {
  const { owner, member, connect, records } = await studio(t)
  const [one, other] = [await connect(owner), await connect(member)]
  const byPage = async (name: string) => {
    for (let number = 1; ; number++) {
      const [result] = await records.mutate<string>(owner, 'browser', [{ mutationId: `${name}-${number}`, collection: 'issues', id: `OPS-${number}`, op: 'put', baseRev: 0, data: { title: 'Page', team: 'crew', project: null } }])
      if (result?.status === 'applied') return [`OPS-${number}`]
      assert.equal(result?.status, 'conflict')
    }
  }
  const ids = (await Promise.all(Array.from({ length: 4 }, (_, at) => [
    ...[one, other].map(async ({ use }) => (await use('make', { project: 'launch', team: 'crew', below: 1 })).structuredContent?.['ids'] as string[]),
    byPage(`page-${at}`),
  ]).flat())).flat()
  assert.deepEqual(numbered(ids), Array.from({ length: 20 }, (_, at) => `OPS-${at + 1}`))
  assert.equal((await records.list<string>(owner.workspace, 'issues')).filter(({ data }) => data?.['title'] === 'Page').length, 4)
})

test('a person alone makes no issue in a team that is not there', async t => {
  const b = await bench(t)
  const owner = await b.c.person()
  await b.put(owner.workspace, [['teams', 'gone', { name: 'Gone', key: 'GON', access: 'open', members: [] }]])
  await b.drop(owner.workspace, 'teams', 'gone')
  const { use } = await b.connect(owner)
  for (const team of ['gone', 'nowhere']) assert.deepEqual(await use('make', { project: null, team }), refusal(MISSING), team)
  assert.deepEqual(await b.records.everyId(owner.workspace, 'issues'), [])
})
