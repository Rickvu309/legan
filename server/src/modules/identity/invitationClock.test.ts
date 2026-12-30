import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type Row } from '../../platform/index.ts'
import { testApp, testPlatform, type TestPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

const DAY = 86_400_000

function server(platform: TestPlatform) {
  const jobs: Array<() => unknown> = []
  const stop = new AbortController()
  startModules([identity], {
    ...platform, shutdown: stop.signal,
    every(ms, job) { if (ms === DAY) jobs.push(job) },
  })
  assert.equal(jobs.length, 1)
  const summaries = () => platform.logs.filter(line => line['event'] === 'identity.invitations_removed')
  return { tick: jobs[0]!, stop, summaries }
}

async function setup(t: TestContext, count: number) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db, clock } = platform
  const { accountId, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const ended = new Date(clock.now().getTime() - 31 * DAY)
  await db.query(
    `insert into identity_invitations (id, account_id, email, inviter, role, sent_at, expires_at, state, ended_at)
     select 'invite-' || n, $1, 'private-' || n || '@example.test', $1, 'Member', $2::timestamptz - interval '14 days', $2, 'expired', $2
     from generate_series(1, $3::int) n`, [accountId, ended, count],
  )
  const left = async () => (await db.query('select id from identity_invitations')).rowCount
  const first = server(platform)
  const rounds: number[] = []
  const query = db.query
  let afterBatch: (() => Promise<void>) | undefined
  db.query = async <R extends Row>(sql: string, params?: readonly unknown[]) => {
    const result = await query<R>(sql, params)
    if (sql.includes('delete from identity_invitations')) {
      rounds.push(result.rowCount)
      await afterBatch?.()
    }
    return result
  }
  return { platform, first, left, rounds, after(fn: () => Promise<void>) { afterBatch = fn } }
}

test('only one server removes ended invitations at a time and logs just the total after a short last batch', async t => {
  const { platform, first, left, rounds, after } = await setup(t, 103)
  const other = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => other.close())
  const second = server(other)
  after(async () => { if (rounds.length === 1) await second.tick() })
  await first.tick()
  assert.deepEqual(rounds, [100, 3])
  assert.equal(await left(), 0)
  assert.deepEqual(second.summaries(), [])
  assert.deepEqual(first.summaries(), [{ time: platform.clock.now().toISOString(), level: 'info', event: 'identity.invitations_removed', count: 103 }])
})

test('ten full batches leave the rest of the ended invitations for the next day', async t => {
  const { platform, first, left, rounds } = await setup(t, 1003)
  await first.tick()
  assert.deepEqual(rounds, Array(10).fill(100))
  assert.equal(await left(), 3)
  platform.clock.advance(DAY)
  await first.tick()
  assert.equal(await left(), 0)
  assert.deepEqual(first.summaries().map(line => line['count']), [1000, 3])
})

test('shutdown finishes the current invitation batch and releases the next one to another server', async t => {
  const { platform, first, left, rounds, after } = await setup(t, 201)
  after(async () => first.stop.abort())
  await first.tick()
  assert.deepEqual(rounds, [100])
  assert.equal(await left(), 101)
  assert.deepEqual(first.summaries().map(line => line['count']), [100])
  const other = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => other.close())
  await server(other).tick()
  assert.equal(await left(), 0)
})
