import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { AGENTS, bench, REPO, RUNNER } from './testing/router.ts'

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

function alsoSignedIn(s: Bench, more: object = {}) {
  const signIns = s.machines.signIns
  s.machines.signIns = (async (...asked: Parameters<typeof signIns>) =>
    (await signIns(...asked)).flatMap(one => (one.agent === 'claude' ? [one, { ...one, id: `${one.id}x`, agent: LATER, mark: 'f'.repeat(64), ...more }] : [one]))) as typeof signIns
}

const UNKNOWN = 'This version of Legan doesn’t know the agent this work was sent to. Send it again with another agent.'

const polled = async (s: Bench, on: Awaited<ReturnType<Bench['computer']>>, running: string[] = []) =>
  (await s.poll(on, undefined, running, PROGRAMS)).flatMap(command => (command.type === 'run' ? [command.run] : []))

for (const router of [true, false]) {
  const named = (agent: string) => (router ? { pick: { agent } } : { agent })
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
    assert.equal(kept.queuedReason, UNKNOWN)
    const shown = await s.record(s.person.accountId, 'agentRuns', waiting.id)
    assert.equal(shown?.['agent'], LATER)
    assert.equal(shown?.['state'], 'queued')
  })

  test(`${said}, a whole poll goes on when one of two runs is for an agent the server doesn’t know and is signed in there`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    alsoSignedIn(s)
    const first = await s.start()
    await storedFor(s, first.id)
    await s.platform.db.query('update runs_runs set bound = null where id = $1', [first.id])
    const second = await s.start()

    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [second.id])
    assert.equal((await s.run(first.id)).state, 'queued')
  })

  for (const [which, columns] of [['no computer', 'bound = null, machine_id = null'], ['this computer', 'bound = null, machine_id = $2']] as const) {
    test(`${said}, a computer gets its other work after six runs that name ${which}, for an agent it is signed in to and the server doesn’t know`, async () => {
      const s = await bench({ router })
      const laptop = await s.computer('laptop')
      alsoSignedIn(s)
      const waiting: string[] = []
      for (let i = 0; i < 6; i++) {
        const { id } = await s.start()
        await storedFor(s, id)
        await s.platform.db.query(`update runs_runs set ${columns} where id = $1`, columns.includes('$2') ? [id, laptop.machineId] : [id])
        waiting.push(id)
      }
      const other = await s.start()

      assert.deepEqual((await polled(s, laptop)).map(run => run.id), [other.id])
      await s.settled()
      const { rows } = await s.platform.db.query<{ state: string; agent: string }>('select distinct state, agent from runs_runs where id = any($1)', [waiting])
      assert.deepEqual(rows, [{ state: 'queued', agent: LATER }])
    })
  }

  test(`${said}, a run given just before for an agent the server doesn’t know waits and says so when its sign-in has ended`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const given = await s.start()
    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [given.id])
    await storedFor(s, given.id)
    alsoSignedIn(s, { refusal: 'account_signed_out' })
    s.platform.clock.advance(60_000)

    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [])
    await s.settled()
    const kept = await s.run(given.id)
    assert.deepEqual([kept.state, kept.agent, kept.queuedReason], ['queued', LATER, UNKNOWN])
  })

  test(`${said}, a build given just before for an agent the server doesn’t know never says that Legan is too old`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const { id: account, source } = await s.keyOf(laptop, 'claude')
    const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account, proxy: null } as unknown as WorkSpec
    const build = await s.start({ sessionId: 'wo-1', prompt: 'Build it.', ...(router && { pick: { source, machine: laptop.machineId } }), machineId: laptop.machineId, work })
    assert.deepEqual((await polled(s, laptop)).map(run => run.id), [build.id])
    await storedFor(s, build.id)
    s.platform.clock.advance(60_000)

    const repos = [{ ...RUNNER.repos[0], checks: [{ name: 'online', command: 'check', online: true }] }]
    assert.deepEqual((await s.poll(laptop, undefined, [], PROGRAMS, { version: '0.2.100', repos })).filter(command => command.type === 'run'), [])
    assert.doesNotMatch(String((await s.run(build.id)).queuedReason), /too old/)
    await s.settled()
    const kept = await s.run(build.id)
    assert.deepEqual([kept.state, kept.agent, kept.queuedReason], ['queued', LATER, UNKNOWN])
  })

  test(`${said}, a waiting build that is bound to an agent the server doesn’t know says so before it says that Legan is too old`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const { id: account, source } = await s.keyOf(laptop, 'claude')
    const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account, proxy: null } as unknown as WorkSpec
    const build = await s.start({ sessionId: 'wo-1', prompt: 'Build it.', ...(router && { pick: { source, machine: laptop.machineId } }), machineId: laptop.machineId, work })
    const bound = { agent: 'claude', source, only: laptop.machineId, prefer: null, repository: REPO, lent: false }
    await s.platform.db.query('update runs_runs set bound = $2 where id = $1', [build.id, JSON.stringify(bound)])
    const repos = [{ ...RUNNER.repos[0], checks: [{ name: 'online', command: 'check', online: true }] }]
    const old = () => s.poll(laptop, undefined, [], PROGRAMS, { version: '0.2.100', repos })

    await old()
    await s.settled()
    assert.match((await s.run(build.id)).queuedReason ?? '', /too old to build/, 'this Legan is too old for the build')
    await storedFor(s, build.id)
    await old()
    await s.settled()
    const kept = await s.run(build.id)
    assert.deepEqual([kept.state, kept.agent, kept.queuedReason], ['queued', LATER, UNKNOWN])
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

    const headers = { ...s.person.headers, 'x-legan-agents': `claude,codex,${LATER}` }
    let sent = 0
    const send = async (path: string, body: object) => {
      const answer = await s.request('POST', path, { headers, body: { requestId: `page-${++sent}`, ...body } })
      return { status: answer.status, body: (await answer.json()) as { run?: { agent: string }; error?: { code: string } } }
    }
    const read = await s.request('GET', `/api/runs/${first.id}`, { headers })
    assert.equal(read.status, 200)
    assert.equal(((await read.json()) as { run: { agent: string } }).run.agent, LATER)
    assert.equal((await s.request('GET', `/api/runs/${first.id}/events`, { headers })).status, 200)

    const again = await send(`/api/runs/${first.id}/rerun`, {})
    assert.equal(again.status, 409)
    assert.equal(again.body.error?.code, 'agent_unknown')
    const next = await send('/api/runs', { sessionId: first.sessionId, message: 'And then?' })
    assert.equal(next.status, 409)
    assert.equal(next.body.error?.code, 'agent_unknown')
    const picked = await send('/api/runs', { sessionId: first.sessionId, message: 'And then?', ...named('claude') })
    assert.equal(picked.status, 200)
    assert.equal(picked.body.run?.agent, 'claude')
  })

  test(`${said}, a setting that names an agent the server doesn’t know never sends work to Claude Code instead`, async () => {
    const s = await bench({ router })
    await s.computer('laptop')
    await s.set({ agent: LATER })
    const refused = await s.post('/api/runs', { sessionId: 'ses-setting', message: 'Do it' })
    assert.equal(refused.status, 409)
    assert.equal(refused.body.error?.code, 'agent_unknown')
    const chosen = await s.post('/api/runs', { sessionId: 'ses-setting', message: 'Do it', ...named('codex') })
    assert.equal(chosen.status, 200)
    assert.equal(chosen.body.run.agent, 'codex')
  })
}

test('a route that names an agent the server doesn’t know is refused, also when Legan looks before sending', async () => {
  const s = await bench()
  await s.computer('laptop')
  await s.set({ routes: { task: { agent: LATER, source: null, model: null }, chat: { agent: LATER, source: null, model: null } } })
  const looked = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'chat' } })
  assert.equal(looked.status, 200)
  const answer = (await looked.json()) as { chosen: unknown; refused: { reason: string; text: string } | null }
  assert.equal(answer.chosen, null)
  assert.equal(answer.refused?.reason, 'agent_unknown')
  assert.equal(answer.refused?.text, 'This version of Legan doesn’t know the agent chosen for this work. Choose another agent, then send it again.')
})

test('a waiting run keeps the account it was sent to while the server doesn’t know its agent', async () => {
  const s = await bench()
  await s.computer('laptop')
  const waiting = await s.start()
  await storedFor(s, waiting.id)
  const source = `${LATER}/mark/${'f'.repeat(64)}`
  await s.platform.db.query("update runs_runs set source = $2, source_label = 'Their account', bound = bound || jsonb_build_object('source', $2::text) where id = $1", [waiting.id, source])
  await s.settled()
  const { rows } = await s.platform.db.query<{ source: string; source_label: string; bound: { source: string; agent: string } }>('select source, source_label, bound from runs_runs where id = $1', [waiting.id])
  assert.deepEqual([rows[0]?.source, rows[0]?.source_label, rows[0]?.bound.source, rows[0]?.bound.agent], [source, 'Their account', source, LATER])
  assert.equal((await s.run(waiting.id)).queuedCause, 'agent_not_ready')
})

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
