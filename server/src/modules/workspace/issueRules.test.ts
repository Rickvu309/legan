import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { AskedChange, AskedIssue } from './agent/issues.ts'
import { workspace, type Reader } from './index.ts'
import rules from './issueRules.json' with { type: 'json' }

type Data = Record<string, unknown>
type Row = { name: string; asked: AskedIssue; record: Data; shared?: true; me?: string }
type Listed = { id: string; members?: string[] } & Data
type Changed = Pick<Row, 'name' | 'record' | 'shared' | 'me'> & { names?: string; was?: Data; below?: Listed[]; asked: AskedChange; lines: Record<string, string[]> }
type Table = {
  now: string; line: string; usual: Data; created: Row[]; standing: Listed; changed: Changed[]
  places: Record<'people' | 'teams' | 'projects' | 'labels' | 'issues', Listed[]>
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
    ...places.people.filter(({ id }) => isShared || id === OWNER).map(person => ['people', person] as const),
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

for (const [at, { name }] of (rules as unknown as Table).changed.entries()) {
  test(`the server changes the issue of the shared table for an agent: ${name}`, async () => {
    const isShared = !!(rules as unknown as Table).changed[at]?.shared
    const { table, owner, member } = await studio(isShared)
    const row = table.changed[at]
    assert.ok(row)
    const { was = {}, below = [], asked, record, lines, names } = row
    const reader = { workspace: owner, person: row.me ? member : owner }
    const before = [{ ...table.standing, ...was }, ...below.map(one => ({ ...table.standing, ...one }))]
    await put(owner, before.map(issue => ['issues', issue] as const))
    if (names) assert.equal((await records.mutate<string>(reader, 'browser', [{ mutationId: `names-${++n}`, op: 'put', collection: 'storeValues', id: 'settings', data: { value: { preferences: { names } } } }]))[0]?.status, 'applied')
    const issues = async () => new Map((await records.list<string>(owner, 'issues', { ids: before.map(({ id }) => id) })).map(({ id, rev, data }) => [id, { rev, data }]))
    const stood = await issues()
    const { id } = table.standing
    await db.tx(async tx => {
      const held = await records.forAgents.heldIssue(tx, owner, id)
      assert.ok(held?.data)
      const change = await records.forAgents.issueChange(tx, reader, id, held.data, asked)
      if (!Object.keys(change.data).length) return
      const { finishes } = change.data.status === 'done' ? await records.forAgents.openBelow(tx, reader, id, async ids => new Set(ids)) : { finishes: [] }
      const results = await records.forAgents.changeIssue(tx, reader, AGENT, { key: `change-${++n}`, id, change, finishes, newLine: async () => `line-${++n}` })
      assert.ok(results.every(result => result?.status === 'applied'))
    })
    const now = await issues()
    const said = Map.groupBy((await records.list<string>(owner, 'activity')).map(({ data }) => data).toSorted((one, other) => String(one?.['at']).localeCompare(String(other?.['at']))), data => String(data?.['issue']))
    for (const issue of before) {
      const { finishedAt, changedAt: _, outside: _outside, agentWords: _words, ...kept } = now.get(issue.id)?.data ?? {}
      const { finishedAt: _finished, ...expected } = { ...issue, ...(issue.id === id ? record : lines[issue.id] && { status: 'done' }) } as Data
      assert.deepEqual(kept, expected, issue.id)
      assert.equal(!!finishedAt, ['done', 'canceled'].includes(String(expected['status'])), issue.id)
      const entries = said.get(issue.id) ?? []
      assert.deepEqual(entries.map(entry => entry?.['text']), lines[issue.id] ?? [], issue.id)
      for (const [place, entry] of entries.entries()) assert.deepEqual(entry, { issue: issue.id, kind: 'event', who: row.me ? member : OWNER, text: entry?.['text'], at: new Date(Date.parse(table.now) + place).toISOString(), agent: AGENT })
      const isWritten = issue.id === id ? Object.keys(record).length > 0 : !!lines[issue.id]
      assert.equal(now.get(issue.id)?.rev, (stood.get(issue.id)?.rev ?? 0) + (isWritten ? 1 : 0), issue.id)
    }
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
