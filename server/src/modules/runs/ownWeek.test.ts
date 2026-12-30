import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TokenCounts, TokenWeek } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { markRun } from './testing/chosen.ts'
import { account, bench, OTHER, SHARED, type Paired } from './testing/router.ts'
import type { StartInput } from './index.ts'

const MINUTE = 60_000
const DAY = '2026-12-21'
const WEEK = `from=${DAY}&zone=UTC`
const THEIR_LABEL = 'l•••@k•••.example'
const DONE = { type: 'done', text: 'Done.' }
const EMPTY: TokenWeek = { from: DAY, first: null, rows: [] }

const counts = (n: number): TokenCounts => ({ fresh: n, cached: n + 1, written: n + 2, output: n + 3 })
const using = (model: string, n: number) => ({ ...DONE, tokens: { total: { [model]: counts(n) } } })

async function studio() {
  const s = await bench({ start: new Date(`${DAY}T10:00:00Z`) })
  const owner = s.person
  const lan = await testSignIn(s.app, s.platform)
  assert.equal((await s.post('/api/auth/workspace', { name: 'Studio' })).status, 201)
  const people = membersFor(s.platform.db, owner.accountId)
  await people.allowSeveral()
  await people.join(lan.accountId, 'Member')
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop', [account('claude', OTHER, { label: THEIR_LABEL })], undefined, lan.accountId)
  const job = async (on: Paired, last: object, more: Partial<StartInput> = {}) => {
    s.platform.clock.advance(MINUTE)
    const { id } = await s.start({ startedBy: on === laptop ? lan.accountId : owner.accountId, ...more })
    const spec = (await s.claim(on)).find(one => one.id === id)
    assert.ok(spec)
    await s.finish(on, id, spec.leaseToken, last)
    const { endedAt } = await s.run(id)
    assert.ok(endedAt)
    return { id, endedAt }
  }
  const read = async (who: typeof owner, query = WEEK) => {
    const res = await s.request('GET', `/api/runs/tokens?${query}`, { headers: { ...who.headers, 'x-legan-workspace': owner.accountId } })
    assert.equal(res.status, 200)
    return res.text()
  }
  const week = async (who: typeof owner, query?: string) => JSON.parse(await read(who, query)) as TokenWeek
  const row = (on: Paired, model: string | null, n: number | null, notCounted = 0): TokenWeek['rows'][number] => ({
    day: DAY, machine: on.machineId, agent: 'claude', kind: 'chat', source: on === laptop ? `claude/mark/${OTHER}` : SHARED, label: on === laptop ? THEIR_LABEL : 'm•••@e•••.com', model,
    ...(n === null ? { fresh: 0, cached: 0, written: 0, output: 0 } : counts(n)), notCounted,
  })
  return { ...s, owner, lan, people, desk, laptop, job, read, week, row }
}

test('each person’s week counts the work they started', async () => {
  const s = await studio()
  const theirs = await s.job(s.laptop, using('opus', 100))
  await s.job(s.laptop, DONE)
  const mine = await s.job(s.desk, using('haiku', 7))
  assert.deepEqual(await s.week(s.owner), { from: DAY, first: mine.endedAt, rows: [s.row(s.desk, 'haiku', 7)] })
  assert.deepEqual(await s.week(s.lan), { from: DAY, first: theirs.endedAt, rows: [s.row(s.laptop, 'opus', 100), s.row(s.laptop, null, null, 1)] })
  const [ownersText, lansText] = [await s.read(s.owner), await s.read(s.lan)]
  for (const theirWord of [s.laptop.machineId, OTHER, THEIR_LABEL, 'opus', theirs.endedAt]) assert.ok(!ownersText.includes(theirWord), theirWord)
  for (const ownersWord of [s.desk.machineId, SHARED, 'haiku', mine.endedAt]) assert.ok(!lansText.includes(ownersWord), ownersWord)
})

test('with one person the week is the same, letter for letter', async () => {
  const s = await studio()
  await s.people.leave(s.lan.accountId)
  const first = await s.job(s.desk, using('haiku', 7))
  await s.job(s.desk, using('opus', 20))
  const unnamed = await s.job(s.desk, DONE)
  await markRun(s.platform.db, unnamed.id, { startedBy: null })
  assert.equal(await s.read(s.owner), JSON.stringify({ from: DAY, first: first.endedAt, rows: [s.row(s.desk, 'haiku', 7), s.row(s.desk, 'opus', 20), s.row(s.desk, null, null, 1)] }))
  assert.equal(await s.read(s.owner, 'from=2026-12-28&zone=UTC'), JSON.stringify({ from: '2026-12-28', first: first.endedAt, rows: [] }))
})

test('work without a named starter is in the week of the workspace’s owner', async () => {
  const s = await studio()
  const { id, endedAt } = await s.job(s.desk, using('haiku', 7))
  const named = await s.read(s.owner)
  await markRun(s.platform.db, id, { startedBy: null })
  assert.equal(await s.read(s.owner), named)
  assert.deepEqual(JSON.parse(named), { from: DAY, first: endedAt, rows: [s.row(s.desk, 'haiku', 7)] })
  assert.equal(await s.read(s.lan), JSON.stringify(EMPTY))
})

test('the week is the one of the person who is signed in', async () => {
  const s = await studio()
  await s.job(s.laptop, using('opus', 100))
  await s.job(s.desk, using('haiku', 7))
  const own = await s.read(s.lan)
  assert.deepEqual((JSON.parse(own) as TokenWeek).rows, [s.row(s.laptop, 'opus', 100)])
  for (const name of ['person', 'startedBy', 'started_by', 'starter', 'accountId', 'workspace']) {
    assert.equal(await s.read(s.lan, `${WEEK}&${name}=${s.owner.accountId}`), own, name)
  }
  const refused = await s.request('GET', `/api/runs/tokens?${WEEK}&account=${s.owner.accountId}`, { headers: s.lan.headers })
  assert.equal(refused.status, 401)
})

test('the use of a person who left, or whose account was deleted, is in nobody else’s week', async () => {
  const s = await studio()
  const { id } = await s.job(s.laptop, using('opus', 100))
  await s.people.leave(s.lan.accountId)
  assert.equal(await s.read(s.owner), JSON.stringify(EMPTY))
  const denied = await s.request('GET', `/api/runs/tokens?${WEEK}`, { headers: { ...s.lan.headers, 'x-legan-workspace': s.owner.accountId } })
  assert.equal(denied.status, 404)
  await s.people.join(s.lan.accountId, 'Member')
  assert.deepEqual((await s.week(s.lan)).rows, [s.row(s.laptop, 'opus', 100)])
  await markRun(s.platform.db, id, { startedBy: 'gone' })
  for (const who of [s.owner, s.lan]) assert.equal(await s.read(who), JSON.stringify(EMPTY))
})

test('the day the count began is the person’s own', async () => {
  const s = await studio()
  await s.job(s.laptop, using('opus', 100))
  await s.job(s.desk, DONE)
  assert.equal(await s.read(s.owner), JSON.stringify(EMPTY))
  const mine = await s.job(s.desk, using('haiku', 7))
  await s.job(s.desk, DONE)
  assert.deepEqual(await s.week(s.owner), { from: DAY, first: mine.endedAt, rows: [s.row(s.desk, 'haiku', 7), s.row(s.desk, null, null, 1)] })
})
