import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Db, Row, Tx } from '../../platform/index.ts'
import { eraseAccount, testApp, untilWaiting } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import * as history from './history.ts'
import { workspace } from './index.ts'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace], { start: new Date('2027-01-01T01:00:00Z') })
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(db, owner)
  let n = 0
  const put = async (collection: string, id: string, data: Record<string, unknown>, tx?: Tx) => {
    const [result] = await records.mutate(owner, 'browser', [{ mutationId: 'change-' + ++n, collection, id, op: 'put', data }], { tx })
    assert.equal(result?.status, 'applied')
  }
  const log: string[] = []
  const observed: Db = {
    ...db,
    tx: (work, limits) => db.tx(inner => work({
      beforeCommit: fn => inner.beforeCommit(fn),
      afterCommit: fn => inner.afterCommit(fn),
      async query<R extends Row>(sql: string, params?: readonly unknown[]) {
        if (/\bworkspace_changes\b/i.test(sql)) log.push(sql)
        return inner.query<R>(sql, params)
      },
    }), limits),
  }
  const read = (person = owner, zone = 'UTC', membership = people.membershipIn) =>
    history.readHistory(observed, { workspace: owner, person }, membership, history.dayIn(zone)!)
  const scans = () => log.filter(sql => /\blag\s*\(/i.test(sql) && !/\bseq\s*>\s*\$/i.test(sql)).length
  await put('projects', 'p', { team: null, members: [] })
  return { platform, db, owner, records, put, read, members, people, log, scans, join: async () => {
    const member = (await testSignIn(app, platform)).accountId
    await members.allowSeveral()
    await members.join(member, 'Member')
    return member
  } }
}

const issue = { project: 'p', status: 'todo', team: null }
const todo = { day: '2027-01-01', done: 0, active: 0, todo: 1 }
const done = { ...todo, todo: 0, done: 1 }

test('a second writer cannot publish a later change before the first writer commits', async t => {
  const { platform, db, put, owner } = await setup(t)
  const visible = async () => (await db.query<{ id: string }>(
    "select id from workspace_changes where account_id = $1 and collection = 'issues' order by seq", [owner],
  )).rows.map(row => row.id)
  let second: Promise<void> | undefined
  try {
    await db.tx(async tx => {
      await put('issues', 'first', issue, tx)
      second = put('issues', 'second', issue)
      await untilWaiting(platform, 1)
      assert.deepEqual(await visible(), [])
    })
  } finally {
    await second
  }
  assert.deepEqual(await visible(), ['first', 'second'])
})

test('one person gets the same project bytes across reads, zone changes and new issue steps', async t => {
  const { read, scans, put } = await setup(t)
  await put('issues', 'one', issue)
  const bytes = JSON.stringify({ p: [todo] })
  assert.equal(JSON.stringify(await read()), bytes)
  assert.equal(JSON.stringify(await read()), bytes)
  assert.deepEqual(await read(undefined, 'America/New_York'), { p: [{ ...todo, day: '2026-12-31' }] })
  await put('issues', 'one', { ...issue, title: 'Changed' })
  assert.equal(JSON.stringify(await read()), bytes)
  await put('issues', 'one', { ...issue, status: 'done' })
  assert.deepEqual(await read(), { p: [done] })
  assert.equal(scans(), 1)
})

test('two readers share only steps and losing access takes effect before the next count', async t => {
  const { owner, join, members, put, read, scans, log } = await setup(t)
  const member = await join()
  await put('teams', 'closed', { access: 'invite', members: [member] })
  await put('issues', 'one', { ...issue, team: 'closed' })
  await put('issues', 'two', issue)
  assert.deepEqual(await read(owner), { p: [todo] })
  assert.deepEqual(await read(member), { p: [{ ...todo, todo: 2 }] })
  await put('teams', 'closed', { access: 'invite', members: [owner] })
  assert.deepEqual(await read(member), { p: [todo] })
  assert.deepEqual(await read(owner), { p: [{ ...todo, todo: 2 }] })
  await members.leave(member)
  const before = log.length
  assert.deepEqual(await read(member), {})
  assert.equal(log.length, before)
  assert.equal(scans(), 1)
})

test('an older snapshot neither uses nor replaces the steps of a newer snapshot', async t => {
  const { put, read, people, log } = await setup(t)
  await put('issues', 'one', issue)
  const old = await read(undefined, 'UTC', async (tx, reader) => {
    const membership = await people.membershipIn(tx, reader)
    await put('issues', 'one', { ...issue, status: 'done' })
    assert.deepEqual(await read(), { p: [done] })
    return membership
  })
  assert.deepEqual(old, { p: [todo] })
  log.length = 0
  assert.deepEqual(await read(), { p: [done] })
  assert.ok(!log.some(sql => /\blag\s*\(/i.test(sql)))
})

const sample = { seq: 1, id: 'i', project: 'p', status: 'done', at: new Date(0) }
const key = (i: number) => String(i) as AccountId

test('only five fields survive storage and a timer drops idle steps five minutes after last use', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const store = history.createHistoryMemory(true)
  const input = { ...sample, title: 'Private', person: 'author', day: 'yesterday', counts: {}, answer: {} }
  store.publish(key(1), 1, 1, [input])
  t.mock.timers.tick(299_999)
  assert.deepEqual(store.lookup(key(1), 1, 1), [sample])
  t.mock.timers.tick(299_999)
  assert.equal(store.size(), 1)
  t.mock.timers.tick(1)
  assert.equal(store.size(), 0)
})


test('history storage can be switched off and has limits per workspace and per process', () => {
  const create = history.createHistoryMemory
  const off = create(false)
  off.publish(key(1), 1, 1, [sample])
  assert.equal(off.size(), 0)
  const store = create(true)
  for (let i = 0; i < 33; i++) store.publish(key(i), 1, 1, [sample])
  assert.equal(store.size(), 32)
  assert.equal(store.lookup(key(0), 1, 1), undefined)
  const block = 'x'.repeat(1024)
  const steps = Array.from({ length: 8192 }, (_, i) => ({ ...sample, id: block + i, seq: i + 1 }))
  const limited = create(true)
  limited.publish(key(1), 1, 8192, steps)
  assert.equal(limited.size(), 0)
  for (let i = 0; i < 6; i++) limited.publish(key(i), 1, 6000, steps.slice(0, 6000))
  assert.ok(limited.size() > 0 && limited.size() < 6)
})

test('a stored change cannot move an issue to a different project', async t => {
  const { db, owner, put } = await setup(t)
  await put('issues', 'one', issue)
  await assert.rejects(db.query(
    "update workspace_changes set data = data || '{\"project\":\"other\"}'::jsonb where account_id = $1 and collection = 'issues' and id = 'one'",
    [owner],
  ), /Workspace history is append only/)
})

test('marking and unmarking an issue leaves warm project days equal to a fresh calculation', async t => {
  const { db, owner, records, put, read, scans } = await setup(t)
  await put('issues', 'one', issue)
  await put('issues', 'one', { ...issue, status: 'done' })
  const check = async (outside: boolean) => {
    const { rows } = await db.query<history.IssueStep & { outside: boolean }>(
      `select id, created_at as at, data->>'project' as project, data->>'status' as status,
         data @> '{"outside":true}'::jsonb as outside
       from workspace_changes where account_id = $1 and collection = 'issues' order by seq`,
      [owner],
    )
    assert.deepEqual(rows.map(row => row.outside), [outside, outside])
    const fresh = history.foldHistory(rows, history.dayIn('UTC')!)
    assert.deepEqual(fresh, { p: [done] })
    assert.deepEqual(await read(), fresh)
  }
  await check(false)
  await db.tx(tx => records.markInPlace(tx, owner, 'issues', ['one']))
  await check(true)
  await db.tx(tx => records.unmarkInPlace(tx, owner, 'issues', async () => ['one']))
  await check(false)
  assert.equal(scans(), 1)
})

test('an older position leaves a longer entry intact but a different first change or an empty log drops it', () => {
  const store = history.createHistoryMemory(true)
  store.publish(key(1), 1, 3, [sample])
  assert.equal(store.lookup(key(1), 1, 2), undefined)
  store.publish(key(1), 1, 2, [])
  assert.deepEqual(store.lookup(key(1), 1, 3), [sample])
  assert.equal(store.lookup(key(1), 4, 5), undefined)
  assert.equal(store.size(), 0)
  store.publish(key(1), 1, 3, [sample])
  assert.equal(store.lookup(key(1), 0, 0), undefined)
  assert.equal(store.size(), 0)
})

test('an erased workspace written again under the same id starts with its own project days', async t => {
  const { db, platform, people, records, owner, put, read, scans } = await setup(t)
  await put('issues', 'old', issue)
  assert.deepEqual(await read(), { p: [todo] })
  assert.deepEqual(await read(), { p: [todo] })
  await eraseAccount(platform, [people, records], owner, { settleMs: 0, stopMs: 0 })
  assert.equal((await db.query('select seq from workspace_changes where account_id = $1', [owner])).rowCount, 0)
  await put('projects', 'other', { team: null, members: [] })
  await put('issues', 'new', { ...issue, project: 'other' })
  const { rows } = await db.query<history.IssueStep>(
    "select id, created_at as at, data->>'project' as project, data->>'status' as status from workspace_changes where account_id = $1 and collection = 'issues' order by seq",
    [owner],
  )
  const fresh = history.foldHistory(rows, history.dayIn('UTC')!)
  assert.deepEqual(fresh, { other: [todo] })
  const again = () => read(owner, 'UTC', async () => ({ role: 'Owner', sole: true, rightsRevision: '1' }))
  assert.deepEqual(await again(), fresh)
  assert.deepEqual(await again(), fresh)
  assert.equal(scans(), 2)
})
