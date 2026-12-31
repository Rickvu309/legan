import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubHours, HubUsageWeek, TokenWeek, WorkSpec } from '../../../../shared/index.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO, type Paired } from './testing/router.ts'

const HOUR_MS = 60 * 60_000
const HUB = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
const SIGNED_OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))
const KEY_FOR_CODEX = account('codex', null, { method: 'api_key' })

async function desk(start: Date) {
  const s = await bench({ start, hub: { mode: 'on' } })
  const [studio, laptop] = [await s.pair(s.person.accountId, 'Studio'), await s.pair(s.person.accountId, 'Laptop')]
  const beat = async (on: Paired) => {
    const [accounts, agents, state] = on === studio ? [[account('claude', MARK), KEY_FOR_CODEX], AGENTS, HUB] : [[], SIGNED_OUT, null]
    return (await s.poll(on, accounts, [], agents, { hub: { rev: null, state }, ...(on === studio && { proxy: { address: '100.64.0.9:47810', name: null } }) })).flatMap(one => (one.type === 'run' ? [one.run] : []))
  }
  const ok = async <T>(method: string, path: string, init: object) => {
    const res = await s.request(method, `/api${path}`, init)
    assert.ok(res.ok, `${path} ${res.status}`)
    return await res.json() as T
  }
  for (const on of [studio, laptop]) await beat(on)
  const { join: { id: join } } = await ok<{ join: { id: string } }>('PUT', `/machines/${laptop.machineId}/hub`, { headers: s.person.headers, body: { hub: studio.machineId } })
  await ok('POST', '/runner/hub/offer', { token: laptop.token, body: { join, hash: 'a'.repeat(64), address: '100.64.0.7' } })
  await ok('POST', '/runner/hub/answer', { token: studio.token, body: { join, joined: true } })

  const job = async (on: Paired, tokens: number | null, agent: 'claude' | 'codex' = 'claude', borrows = false) => {
    for (const each of [studio, laptop]) await beat(each)
    const { source, id: signIn } = await s.keyOf(studio, agent)
    const work: WorkSpec = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: signIn, proxy: null } as WorkSpec
    const { id } = await s.start({ agent, pick: { source: on === laptop && !borrows ? `claude/hub/${studio.machineId}` : source, machine: on.machineId }, ...(borrows && { prompt: 'Build it.', machineId: on.machineId, work }) })
    const spec = (await beat(on)).find(one => one.id === id)
    assert.ok(spec, 'the job is taken')
    await s.finish(on, id, spec.leaseToken, { ...(borrows ? { type: 'failed', error: 'No.' } : { type: 'done', text: 'Done.' }), ...(tokens !== null && { tokens: { total: { opus: { fresh: tokens, cached: 1, written: 1, output: 1 }, haiku: { fresh: 1, cached: 0, written: 0, output: 0 } } } }) })
    return spec
  }
  const send = (day: string, tokens: number, requests: number, hours: { at: string; tokens: number; requests: number }[]) =>
    ok('POST', '/runner/hub/usage', { token: studio.token, body: { ledger: 'ledger-one', days: [{ day, totals: [{ caller: join, account: 'acc-1', model: 'opus', kind: null, fresh: tokens, cached: 0, written: 0, output: 0, requests, notCounted: 0 }] }], hours } })
  const hours = (zone = 'UTC') => ok<HubHours>('GET', `/machines/${studio.machineId}/hub/hours?zone=${encodeURIComponent(zone)}`, { headers: s.person.headers })
  const jobWeek = (from: string, zone = 'UTC') => ok<TokenWeek>('GET', `/runs/tokens?from=${from}&days=1&zone=${encodeURIComponent(zone)}`, { headers: s.person.headers })
  const hubWeek = (from: string) => ok<HubUsageWeek>('GET', `/machines/${studio.machineId}/hub/usage?from=${from}`, { headers: s.person.headers })
  return { ...s, studio, laptop, job, send, hours, jobWeek, hubWeek }
}

const tokensOf = (rows: readonly { fresh: number; cached: number; written: number; output: number }[]) => rows.reduce((sum, { fresh, cached, written, output }) => sum + fresh + cached + written + output, 0)
const barsOf = (hours: HubHours['today']) => hours.map(({ at, tokens, requests, jobs }) => [at.slice(0, 13), tokens, requests, jobs])

test('each hour holds the requests through the hub and the jobs on its subscription, and a job through a key counts once', async () => {
  const s = await desk(new Date('2026-12-28T09:10:00.000Z'))
  await s.job(s.studio, 46)
  s.platform.clock.advance(24 * HOUR_MS)
  await s.job(s.studio, 96)
  const through = await s.job(s.laptop, 496)
  assert.ok(through.hub, 'this job goes through the hub')
  assert.equal((await s.job(s.studio, 7_000, 'codex')).agent, 'codex')
  s.platform.clock.advance(HOUR_MS)
  await s.job(s.studio, 196)
  await s.job(s.studio, null)
  const lent = await s.job(s.laptop, 296, 'claude', true)
  assert.deepEqual([lent.hub, lent.work?.action], [undefined, 'build'])
  assert.ok((await s.job(s.laptop, null)).hub)
  await s.send('2026-12-29', 800, 5, [{ at: '2026-12-29T09:00:00.000Z', tokens: 500, requests: 3 }, { at: '2026-12-29T10:00:00.000Z', tokens: 300, requests: 2 }])

  const found = await s.hours()
  assert.deepEqual(barsOf(found.today), [['2026-12-29T09', 600, 3, 2], ['2026-12-29T10', 800, 2, 3]])
  assert.deepEqual(barsOf(found.yesterday), [['2026-12-28T09', 50, 0, 1]])
  assert.equal(found.notCounted, 1)

  const { rows } = await s.jobWeek('2026-12-29')
  const onPlan = rows.filter(row => row.agent === 'claude' && row.source !== `claude/hub/${s.studio.machineId}`)
  const hub = (await s.hubWeek('2026-12-29')).rows
  assert.equal(found.today.reduce((sum, { tokens }) => sum + tokens, 0), tokensOf(onPlan) + tokensOf(hub))
  assert.equal(found.notCounted, onPlan.reduce((sum, row) => sum + row.notCounted, 0))
  assert.equal(tokensOf(rows.filter(row => row.source === `claude/hub/${s.studio.machineId}`)), 500, 'Router’s page for jobs has the job through the key too')

  await s.platform.db.query("update runs_runs set source = 'claude/hub/' || $2 where id = $1", [through.id, s.laptop.machineId])
  assert.deepEqual(barsOf((await s.hours()).today)[0], ['2026-12-29T09', 600, 3, 1], 'a job through another hub is not this hub’s')
})

test('a job belongs to the hour and the day it ended in, for the person who looks', async () => {
  const s = await desk(new Date('2026-12-28T18:20:00.000Z'))
  await s.job(s.studio, 46)
  s.platform.clock.advance(20 * 60_000)
  await s.job(s.studio, 96)
  assert.deepEqual(barsOf((await s.hours()).today), [['2026-12-28T18', 150, 0, 2]])
  const kolkata = await s.hours('Asia/Kolkata')
  assert.deepEqual([kolkata.today, kolkata.yesterday].map(hours => hours.map(({ at, tokens }) => [at, tokens])), [[['2026-12-28T18:30:00.000Z', 100]], [['2026-12-28T17:30:00.000Z', 50]]])
  assert.equal(tokensOf((await s.jobWeek('2026-12-29', 'Asia/Kolkata')).rows), 100)
})

const PLAN = account('codex', OTHER)
const KEY = account('codex', null, { method: 'api_key', label: 'sk-•••1' })
type On = 'plan' | 'key'

async function changing() {
  const s = await bench({ start: new Date('2026-12-29T09:10:00.000Z'), hub: { mode: 'on' } })
  const beat = (on: Paired, how: On) => s.poll(on, [account('claude', MARK), how === 'plan' ? PLAN : KEY], [], AGENTS, { hub: { rev: null, state: HUB } })
  const job = async (on: Paired, how: On, tokens: number | null = 100) => {
    await beat(on, how)
    const { id } = await s.start({ agent: 'codex', pick: { source: (await s.keyOf(on, 'codex')).source, machine: on.machineId } })
    const spec = (await beat(on, how)).flatMap(one => (one.type === 'run' ? [one.run] : [])).find(one => one.id === id)
    assert.ok(spec, 'the job is taken')
    await s.finish(on, id, spec.leaseToken, { type: 'done', text: 'Done.', ...(tokens !== null && { tokens: { total: { gpt: { fresh: tokens, cached: 0, written: 0, output: 0 } } } }) })
    return id
  }
  const hours = async (on: Paired) => {
    const res = await s.request('GET', `/api/machines/${on.machineId}/hub/hours?zone=UTC`, { headers: s.person.headers })
    assert.equal(res.status, 200)
    return await res.json() as HubHours
  }
  const sum = async (on: Paired) => (await hours(on)).today.reduce<[number, number]>(([tokens, jobs], one) => [tokens + one.tokens, jobs + one.jobs], [0, 0])
  const change = async (on: Paired, how: On) => {
    await beat(on, how)
    const { records } = await s.records.snapshot(s.person.accountId)
    const { method, label, person } = records.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === on.machineId && r.data?.['agent'] === 'codex')?.data ?? {}
    const res = await s.request('POST', `/api/machines/${on.machineId}/accounts`, { headers: s.person.headers, body: { agent: 'codex', method, label, person } })
    assert.equal(res.status, 200)
  }
  const onPlan = async (id: string) => (await s.platform.db.query<{ on_plan: boolean | null }>('select on_plan from runs_runs where id = $1', [id])).rows[0]?.on_plan
  return { ...s, job, hours, sum, change, onPlan }
}

for (const [before, after, kept] of [['plan', 'key', [100, 1]], ['key', 'plan', [0, 0]]] as const) {
  test(`a job that ran on a ${before} stays what it was after the sign-in changes to a ${after}`, async () => {
    const s = await changing()
    const studio = await s.pair(s.person.accountId, 'Studio')
    const id = await s.job(studio, before)
    assert.equal(await s.onPlan(id), before === 'plan')
    assert.deepEqual(await s.sum(studio), kept)
    await s.change(studio, after)
    assert.deepEqual(await s.sum(studio), kept)
    await s.job(studio, after, 1000)
    assert.deepEqual(await s.sum(studio), after === 'plan' ? [1000, 1] : kept)
  })
}

test('a job from before plan or key was recorded counts only if its account’s name says that it was a plan', async () => {
  const s = await changing()
  const studio = await s.pair(s.person.accountId, 'Studio')
  const id = await s.job(studio, 'plan')
  const named = async (label: string | null) => {
    await s.platform.db.query('update runs_runs set on_plan = null, source_label = $2 where id = $1', [id, label])
    return (await s.sum(studio))[1]
  }
  assert.deepEqual([await named('m•••@e•••.com'), await named('ChatGPT account')], [1, 1])
  assert.deepEqual([await named(null), await named('API key'), await named('Custom address'), await named('Account Legan can’t read')], [0, 0, 0, 0])
})

test('a computer that joins its earlier entry keeps the jobs of both, and older jobs stay as they are', async () => {
  const s = await changing()
  const was = await s.pair(s.person.accountId, 'Studio')
  await s.job(was, 'plan')
  s.platform.clock.advance(20 * 60_000)
  const now = await s.pair(s.person.accountId, 'Studio')
  const old = await s.job(now, 'plan', 7)
  await s.platform.db.query("update runs_runs set ended_at = ended_at - interval '4 days' where id = $1", [old])
  const signInOf = async () => (await s.platform.db.query<{ sign_in: string }>('select sign_in from runs_runs where id = $1', [old])).rows[0]?.sign_in
  const before = await signInOf()
  await s.job(now, 'plan', 1000)
  assert.deepEqual(await s.sum(now), [1000, 1])
  const res = await s.request('POST', `/api/machines/${now.machineId}/same`, { headers: s.person.headers, body: { earlier: was.machineId, same: true } })
  assert.equal(res.status, 204)
  assert.deepEqual(await s.sum(now), [1100, 2])
  assert.equal(await signInOf(), before)
})

test('a job without a count is said only for today, and only since Legan counts for this person', async () => {
  const s = await changing()
  const studio = await s.pair(s.person.accountId, 'Studio')
  const theirs = await s.job(studio, 'plan')
  await s.platform.db.query("update runs_runs set started_by = 'acct_other' where id = $1", [theirs])
  await s.job(studio, 'plan', null)
  s.platform.clock.advance(HOUR_MS)
  assert.equal((await s.hours(studio)).notCounted, 0, 'the first count of someone else starts nothing')
  await s.job(studio, 'plan')
  assert.equal((await s.hours(studio)).notCounted, 0, 'it ended before the first count')
  s.platform.clock.advance(HOUR_MS)
  await s.job(studio, 'plan', null)
  assert.equal((await s.hours(studio)).notCounted, 1)
  s.platform.clock.advance(24 * HOUR_MS)
  assert.deepEqual([(await s.hours(studio)).notCounted, barsOf((await s.hours(studio)).yesterday)], [0, [['2026-12-29T10', 100, 0, 1]]])
})

test('a join and a job that holds the earlier jobs of its conversation lock them in one order', async () => {
  const s = await changing()
  const was = await s.pair(s.person.accountId, 'Studio')
  await s.job(was, 'plan')
  s.platform.clock.advance(20 * 60_000)
  const now = await s.pair(s.person.accountId, 'Studio')
  const done = await s.job(now, 'plan')
  const waits = await s.start({ agent: 'codex', sessionId: (await s.run(done as Parameters<typeof s.run>[0])).sessionId, message: 'More' })
  await s.platform.db.query('update runs_runs set machine_id = $2 where id = $1', [waits.id, was.machineId])
  assert.equal((await s.run(waits.id)).state, 'queued')
  let join: Promise<Response> | undefined
  await s.platform.db.tx(async tx => {
    await tx.query('select id from runs_runs where id = $1 for update', [done])
    join = Promise.resolve(s.request('POST', `/api/machines/${now.machineId}/same`, { headers: s.person.headers, body: { earlier: was.machineId, same: true } }))
    for (let i = 0; ; i++) {
      const { rows } = await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%from runs_runs%for update%'")
      if (rows.length) break
      assert.ok(i < 100, 'the join waits for the ended job')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await tx.query('select id from runs_runs where id = $1 for update', [waits.id])
  })
  assert.equal((await join)?.status, 204)
})
