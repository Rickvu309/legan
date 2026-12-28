import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { AGENTS, bench, REPO } from './testing/router.ts'

const LATER = 'later-agent'
const PROGRAMS = [...AGENTS, { id: LATER, name: 'Later Agent', version: '3.0.0' }]

type Bench = Awaited<ReturnType<typeof bench>>

async function storedFor(s: Bench, id: string, more = '') {
  await s.platform.db.query('alter table runs_runs drop constraint if exists runs_runs_agent_check')
  await s.platform.db.query(
    `update runs_runs set agent = $2, source = null, bound = case when bound is null then null else bound || jsonb_build_object('agent', $2::text, 'source', null) end${more} where id = $1`,
    [id, LATER],
  )
}

const polled = async (s: Bench, on: Awaited<ReturnType<Bench['computer']>>, running: string[] = []) =>
  (await s.poll(on, undefined, running, PROGRAMS)).flatMap(command => (command.type === 'run' ? [command.run] : []))

for (const router of [true, false]) {
  const said = router ? 'with the router' : 'without the router'

  test(`${said}, a waiting run for an agent the server doesn’t know stays, and other work on that computer goes on`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const waiting = await s.start()
    await storedFor(s, waiting.id)
    const other = await s.start()

    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [other.id], 'only the run for a known agent is given')
    await s.settled()
    assert.deepEqual((await polled(s, laptop, [other.id])).map(run => run.id), [])

    const kept = await s.run(waiting.id)
    assert.equal(kept.state, 'queued')
    assert.equal(kept.agent, LATER)
    assert.equal(kept.queuedReason, 'This version of Legan doesn’t know the agent this work was sent to. Send it again with another agent.')
    const shown = await s.record(s.person.accountId, 'agentRuns', waiting.id)
    assert.equal(shown?.['agent'], LATER)
    assert.equal(shown?.['state'], 'queued')
  })

  test(`${said}, a run given to a computer just before isn’t given again when the server doesn’t know its agent`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const given = await s.start()
    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [given.id])
    await storedFor(s, given.id)
    s.platform.clock.advance(60_000)

    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [])
    assert.equal((await s.run(given.id)).agent, LATER)
  })

  test(`${said}, a finished run of an agent the server doesn’t know is shown, and isn’t continued or repeated`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const first = await s.start()
    const [spec] = await polled(s, laptop)
    assert.ok(spec)
    await s.finish(laptop, first.id, spec.leaseToken)
    await storedFor(s, first.id)

    const read = await s.request('GET', `/api/runs/${first.id}`, { headers: s.person.headers })
    assert.equal(read.status, 200)
    assert.equal(((await read.json()) as { run: { agent: string } }).run.agent, LATER)
    assert.equal((await s.request('GET', `/api/runs/${first.id}/events`, { headers: s.person.headers })).status, 200)

    const again = await s.post(`/api/runs/${first.id}/rerun`, {})
    assert.equal(again.status, 409)
    assert.equal(again.body.error?.code, 'agent_unknown')
    const next = await s.post('/api/runs', { sessionId: first.sessionId, message: 'And then?' })
    assert.equal(next.status, 409)
    assert.equal(next.body.error?.code, 'agent_unknown')
    const picked = await s.post('/api/runs', { sessionId: first.sessionId, message: 'And then?', pick: { agent: 'claude' } })
    assert.equal(picked.status, 200)
    assert.equal(picked.body.run.agent, 'claude')
  })

  test(`${said}, a setting that names an agent the server doesn’t know never sends work to Claude Code instead`, async () => {
    const s = await bench({ router })
    await s.computer('laptop')
    await s.set({ agent: LATER })
    const refused = await s.post('/api/runs', { sessionId: 'ses-setting', message: 'Do it' })
    assert.equal(refused.status, 409)
    assert.equal(refused.body.error?.code, 'agent_unknown')
    const route = await s.post('/api/runs', { sessionId: 'ses-setting', message: 'Do it', pick: { agent: 'codex' } })
    assert.equal(route.status, 200)
    assert.equal(route.body.run.agent, 'codex')
  })
}

test('a build for an agent the server doesn’t know isn’t given to a computer', async () => {
  const s = await bench()
  const laptop = await s.computer('laptop')
  const { id: account, source } = await s.keyOf(laptop, 'claude')
  const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account, proxy: null } as unknown as WorkSpec
  const build = await s.start({ sessionId: 'wo-1', prompt: 'Build it.', pick: { source, machine: laptop.machineId }, machineId: laptop.machineId, work })
  await storedFor(s, build.id)

  assert.deepEqual((await polled(s, laptop)).map(run => run.id), [])
  assert.equal((await s.run(build.id)).agent, LATER)
})

test('a server that starts on a database with runs for an agent it doesn’t know gives every list', async () => {
  const before = await bench()
  const laptop = await before.computer('laptop')
  const waiting = await before.start()
  await storedFor(before, waiting.id)

  const s = await bench({ database: before.platform.database })
  await s.settled()
  assert.deepEqual((await polled(s, laptop)).map(run => run.id), [])
  const kept = await s.runs.get(before.person.accountId, waiting.id)
  assert.equal(kept?.agent, LATER)
  assert.equal((await s.record(before.person.accountId, 'agentRuns', waiting.id))?.['state'], 'queued')
  assert.equal((await s.machines.list(before.person.accountId)).length, 1)
  const week = await s.request('GET', '/api/runs/tokens?from=2026-01-01&zone=UTC', { headers: before.person.headers })
  assert.equal(week.status, 200)
})
