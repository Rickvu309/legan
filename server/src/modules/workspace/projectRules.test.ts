import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ActivityNote, HealthLabel, Milestone, Project, Update } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import type { AskedProject } from './agent/projects.ts'
import { workspace, type Mutation } from './index.ts'
import rules from './projectRules.json' with { type: 'json' }

type Data = Record<string, unknown>
type Asked = Omit<AskedProject, 'lead' | 'team'> & { lead?: string | null; team?: string }
type Table = {
  people: { id: string; name: string; first: string }[]; teams: { id: string; name: string }[]; usual: Data; before: { milestones: Milestone[] } & Data
  created: { name: string; asked: Asked & { name: string; team: string }; record: Data }[]
  changed: { name: string; before?: Data; asked: Asked; record?: Data; milestones?: Record<string, Data>; lines: string[] }[]
  updated: { name: string; before?: Data; issues?: string[]; asked: { lines: string[]; health?: HealthLabel }; record: Data }[]
}

const AGENT = { id: 'grant-helper', name: 'Helper' }
const table = rules as unknown as Table
const { app, platform } = await testApp([identity, workspace], { start: new Date(rules.now) })
after(() => platform.close())
const { db } = platform
const people = identity.start(platform, () => assert.fail('identity uses no other module'))
const records = workspace.start(platform, <H extends object>() => people as unknown as H)
const { forAgents } = records

let n = 0
async function write(place: AccountId, rows: readonly Pick<Mutation, 'collection' | 'id' | 'op' | 'data'>[]) {
  const results = await records.mutate<string>(place, 'browser', rows.map(row => ({ mutationId: `put-${++n}`, ...row })))
  assert.deepEqual(results.filter(({ status }) => status !== 'applied'), [])
}
const put = (place: AccountId, collection: string, rows: readonly ({ id: string } & Data)[]) => write(place, rows.map(data => ({ collection, id: data.id, op: 'put' as const, data })))

async function studio(before?: Data, issues: readonly string[] = []) {
  const { accountId: owner } = await testSignIn(app, platform)
  await put(owner, 'teams', table.teams.map(team => ({ ...team, access: 'open', members: ['mv'], joined: true })))
  await put(owner, 'people', table.people)
  if (before) await put(owner, 'projects', [{ ...table.usual, ...before, id: 'plan', activity: [] }])
  if (issues.length) await put(owner, 'issues', issues.map((status, at) => ({ id: `ISS-${at}`, title: 'Step', project: 'plan', team: 'crew', status })))
  return { workspace: owner, person: owner }
}

const theOne = <T extends { id: string }>(all: readonly T[], id: string): T => all.find(one => one.id === id) ?? assert.fail(id)
const askedOf = ({ lead, team, ...asked }: Asked) => ({ ...asked, ...(lead !== undefined && { lead: lead && theOne(table.people, lead) }), ...(team && { team: theOne(table.teams, team) }) }) as AskedProject
const isKnown = (id: string) => table.before.milestones.some(milestone => milestone.id === id)

async function stored(place: AccountId, id: string) {
  const data = (await records.get(place, 'projects', id))?.data
  assert.ok(data)
  const { id: _id, activity = [], agentWords: _words, outside: _outside, ...record } = data
  return { record: { ...record, milestones: record.milestones?.map(one => ({ ...one, id: isKnown(one.id) ? one.id : 'new' })) }, lines: activity.map(({ id: _line, ...line }) => line) }
}
const lineOf = (text: string): Omit<ActivityNote, 'id'> => ({ who: 'mv', text, time: rules.now, agent: AGENT })

for (const { name, asked, record } of table.created) {
  test(`the server makes the project of the shared table for an agent: ${name}`, async () => {
    const reader = await studio()
    const wanted = { ...askedOf(asked), name: asked.name, team: theOne(table.teams, asked.team) }
    const [result] = [await db.tx(tx => forAgents.createProject(tx, reader, AGENT, { key: `make-${++n}`, id: 'plan', project: forAgents.projectFrom(reader, 'Ana', wanted) }))]
    assert.equal(result?.status, 'applied')
    const { record: { descriptionBody, ...made }, lines } = await stored(reader.workspace, 'plan')
    assert.deepEqual(made, { ...table.usual, ...record })
    assert.deepEqual(descriptionBody, asked.body)
    assert.deepEqual(lines, [lineOf(rules.createdLine)])
  })
}

async function changed(reader: Awaited<ReturnType<typeof studio>>, asked: AskedProject, posted?: { lines: readonly string[]; health?: HealthLabel }) {
  return db.tx(async tx => {
    const row = await records.get(reader.workspace, 'projects', 'plan', { tx })
    assert.ok(row?.data)
    const data: Project = { ...row.data, id: 'plan' }
    const update = posted && await forAgents.updateFrom(tx, reader, data, { id: 'news', ...posted })
    return forAgents.changeProject(tx, reader, AGENT, { key: `change-${++n}`, stored: { ...row, data }, by: 'Ana', change: forAgents.projectChange('Ana', data, asked), update })
  })
}

for (const { name, before, asked, record, milestones, lines } of table.changed) {
  test(`the server changes the project of the shared table for an agent: ${name}`, async () => {
    const was = { ...table.before, ...before }
    const reader = await studio(was)
    assert.deepEqual((await changed(reader, askedOf(asked))).map(({ status }) => status), ['applied'])
    const after = milestones && Object.entries(milestones).map(([id, change]) => ({ ...table.before.milestones.find(one => one.id === id), id, ...change }))
    const now = await stored(reader.workspace, 'plan')
    assert.deepEqual(now.record, { ...table.usual, ...was, ...record, ...(after && { milestones: after }) })
    assert.deepEqual(now.lines, lines.map(lineOf))
  })
}

for (const { name, before, issues, asked, record } of table.updated) {
  test(`the server posts the update of the shared table for an agent: ${name}`, async () => {
    const reader = await studio({ ...table.before, ...before }, issues)
    assert.deepEqual((await changed(reader, {}, asked)).map(({ status }) => status), ['applied', 'applied'])
    const news: Partial<Update> = (await records.get(reader.workspace, 'updates', 'news'))?.data ?? {}
    assert.deepEqual(news, { id: 'news', kind: 'project', target: 'plan', who: 'mv', date: rules.now, style: 'bullets', links: [], ...record, agent: AGENT, outside: true })
    const now = await stored(reader.workspace, 'plan')
    assert.equal(now.record.health, record['health'])
    assert.deepEqual(now.lines, [lineOf(rules.updatedLine)])
  })
}

const nextId = (place: AccountId, name: string) => db.tx(tx => forAgents.nextProjectId(tx, place, name))

for (const { name, project, taken, next } of rules.ids) {
  test(`the server gives the id of the shared table: ${name}`, async () => {
    const { workspace: place } = await studio()
    await put(place, 'projects', taken.map(id => ({ ...table.usual, id })))
    assert.equal(await nextId(place, project), next)
  })
}

test('the id of a deleted project is not given again', async () => {
  const { workspace: place } = await studio(table.before)
  await write(place, [{ collection: 'projects', id: 'plan', op: 'delete' }])
  assert.equal(await nextId(place, 'Plan'), 'plan-2')
})
