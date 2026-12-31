import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { AskedIssue } from './agent/issues.ts'
import { workspace, type Reader } from './index.ts'
import rules from './issueRules.json' with { type: 'json' }

type Data = Record<string, unknown>
type Row = { name: string; asked: AskedIssue; record: Data; shared?: true; me?: string }
type Listed = { id: string; members?: string[] } & Data
type Table = {
  now: string; line: string; usual: Data; created: Row[]
  places: Record<'teams' | 'projects' | 'labels' | 'issues', Listed[]>
  teams: { name: string; teams: string[]; team?: string }[]
  numbers: { name: string; live?: string[]; deleted?: string[]; inQuestion?: string[]; next: string }[]
}

const OWNER = 'mv'
const MEMBER = 'acct_00000000000000000000000002'
const AGENT = { id: 'grant-helper', name: 'Helper' }

const { app, platform } = await testApp([identity, workspace], { start: new Date(rules.now) })
after(() => platform.close())
const { db } = platform
const people = identity.start(platform, () => assert.fail('identity uses no other module'))
const records = workspace.start(platform, <H extends object>() => people as unknown as H)

let n = 0
async function put(place: AccountId, rows: readonly (readonly [collection: string, data: Listed])[]) {
  const results = await records.mutate<string>(place, 'browser', rows.map(([collection, data]) => ({ mutationId: `put-${++n}`, op: 'put', collection, id: data.id, data })))
  assert.deepEqual(results.filter(({ status }) => status !== 'applied'), [])
}

async function studio(isShared = false, teams?: readonly string[]) {
  const { accountId: owner, headers } = await testSignIn(app, platform)
  const { accountId: member } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: `Studio ${++n}` }) })).status, 201)
  const table = JSON.parse(JSON.stringify(rules).replaceAll(MEMBER, member)) as Table
  const { places } = table
  const shown = places.teams.filter(({ id }) => !teams || teams.includes(id)).map(team => ({ ...team, joined: team.members?.includes(OWNER) }))
  await put(owner, [
    ...shown.map(team => ['teams', team] as const),
    ['storeOrder', { id: 'teams', ids: shown.map(({ id }) => id) }],
    ...(isShared ? [OWNER, member] : [OWNER]).map(id => ['people', { id, name: id === OWNER ? 'Ana' : 'Linh' }] as const),
    ...(['projects', 'labels', 'issues'] as const).flatMap(collection => places[collection].map(data => [collection, data] as const)),
  ])
  if (isShared) {
    const members = membersFor(db, owner)
    await members.allowSeveral()
    await members.join(member, 'Member')
  }
  return { table, owner, member }
}

const alone = await studio()
const beside = await studio(true)

async function made(reader: Reader, asked: AskedIssue) {
  const id = await db.tx(async tx => {
    const issue = await records.forAgents.issueFrom(tx, reader, asked)
    assert.ok(issue)
    const next = await records.nextIssueId(tx, reader.workspace, issue.team)
    assert.equal((await records.forAgents.createIssue(tx, reader, AGENT, { key: `make-${++n}`, id: next, issue, line: `line-${n}` }))?.status, 'applied')
    return next
  })
  const stored = (await records.get<string>(reader.workspace, 'issues', id))?.data
  const line = (await records.get<string>(reader.workspace, 'activity', `line-${n}`))?.data
  assert.ok(stored && line)
  return { id, stored, line }
}

for (const [at, { name }] of (rules as unknown as Table).created.entries()) {
  test(`the server makes the issue of the shared table for an agent: ${name}`, async () => {
    const isShared = !!(rules as unknown as Table).created[at]?.shared
    const { table, owner, member } = isShared ? beside : alone
    const row = table.created[at]
    assert.ok(row)
    const { id, stored, line } = await made({ workspace: owner, person: row.me ? member : owner }, row.asked)
    const { outside, agentWords, ...record } = stored
    assert.equal(outside, true)
    assert.equal(typeof agentWords, 'string')
    assert.deepEqual(record, Object.fromEntries(Object.entries({ id, ...table.usual, ...row.record }).filter(([field, value]) => field !== 'subscribed' || value !== null)))
    assert.deepEqual(line, { issue: id, kind: 'event', who: row.record['creator'] ?? OWNER, text: table.line, at: table.now, agent: AGENT })
  })
}

for (const { name, teams, team } of (rules as unknown as Table).teams) {
  test(`the server finds the team of the shared table: ${name}`, async () => {
    const { owner } = await studio(false, teams)
    const issue = await db.tx(tx => records.forAgents.issueFrom(tx, { workspace: owner, person: owner }, { title: 'Plan' }))
    assert.equal(issue?.team, team)
  })
}

for (const { name, live = [], deleted = [], next } of (rules as unknown as Table).numbers.filter(({ inQuestion }) => !inQuestion)) {
  test(`the server gives the number of the shared table: ${name}`, async () => {
    const { accountId: owner } = await testSignIn(app, platform)
    const all = [...live, ...deleted]
    await put(owner, [...rules.places.teams.map(team => ['teams', team] as const), ...all.map(id => ['issues', { id, title: 'Plan', team: 'crew' }] as const)])
    await records.mutate<string>(owner, 'browser', deleted.map(id => ({ mutationId: `drop-${id}-${++n}`, op: 'delete', collection: 'issues', id })))
    assert.equal(await db.tx(tx => records.nextIssueId(tx, owner, 'crew')), next)
  })
}

test('a due date names its year when that is another year in the time zone of the workspace', async t => {
  const { owner } = await studio()
  const reader = { workspace: owner, person: owner }
  const dueOf = async () => (await db.tx(tx => records.forAgents.issueFrom(tx, reader, { title: 'Plan', due: '2027-01-15' })))?.due
  const now = platform.clock.now()
  platform.clock.set(new Date('2026-12-31T20:00:00.000Z'))
  t.after(() => platform.clock.set(now))
  assert.equal(await dueOf(), 'Jan 15, 2027')
  await put(owner, [['storeValues', { id: 'settings', value: { workspace: { timeZone: 'Asia/Ho_Chi_Minh' } } }]])
  assert.equal(await dueOf(), 'Jan 15')
})
