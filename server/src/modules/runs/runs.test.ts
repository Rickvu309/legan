import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import JSZip from 'jszip'
import { newId, type AccountId, type FileId, type Module, type RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, waitFor } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { BROKEN_PDF } from '../files/testing/pdfs.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { workspace } from '../workspace/index.ts'
import { runs, type PromptRulesRun, type RunsHandle, type RunView } from './index.ts'
import { SETTLED_TOPICS } from './store.ts'
import { CLAUDE, claimedRun, closers, errorCode, newAccount, setup, type Setup } from './testing/setup.ts'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))

test('a run that cannot start carries why as a cause the channels can read, and the starter learns it from the run it gets back', async () => {
  const s = await setup()
  const accountId = newAccount()
  const first = await s.start(accountId, { requestId: 'wait-1' })
  assert.equal(first.queuedCause, 'no_computer')
  assert.equal((await s.record(accountId, 'agentRuns', first.id))?.['queuedCause'], 'no_computer')
  await s.start(accountId, { requestId: 'wait-1', sessionId: first.sessionId })
  await s.outbox()
  assert.deepEqual(s.waiting, [])

  const { token } = await s.pair(accountId)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, first.id))?.queuedCause, 'all_offline')
  await s.outbox()
  assert.deepEqual(s.waiting, [])

  const other = newAccount()
  const laptop = await s.pair(other)
  await s.poll(laptop.token, [], [{ ...CLAUDE, problem: 'sandbox' }])
  const ready = await s.start(other, { requestId: 'wait-2' })
  assert.equal(ready.queuedCause, 'chosen_not_ready')

  const [spec] = await s.claim(token)
  assert.equal(spec?.id, first.id)
  const claimed = await s.runs.get(accountId, first.id)
  assert.deepEqual([claimed?.state, claimed?.queuedReason, claimed?.queuedCause], ['running', null, null])
})

test('work for a computer with a wrong folder says so while it waits, and begins once the folder is right', async () => {
  const s = await setup()
  for (const problem of ['own_folder', 'legan_folder', 'system_folder', 'codex_folder']) {
    const [agent, name, seen] = problem === 'codex_folder' ? ['codex', 'Codex', { ...CLAUDE, id: 'codex', name: 'Codex' }] as const : ['claude', 'Claude Code', CLAUDE] as const
    const accountId = newAccount()
    const laptop = await s.pair(accountId, 'Laptop')
    await s.poll(laptop.token, [], [{ ...seen, problem }])
    const run = await s.start(accountId, { requestId: `folder-${problem}`, agent, machineId: laptop.machineId })
    assert.equal(run.queuedCause, 'chosen_not_ready')
    assert.match(run.queuedReason ?? '', new RegExp(`^${name} can’t run on “Laptop” yet\\. .+ says what to fix there, and then the work begins\\.$`))
    assert.deepEqual((await s.poll(laptop.token, [], [seen])).flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [run.id], problem)
  }
})

test('a run queued while a computer looked online says it started waiting once that computer is seen offline, and only once', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  await s.poll(token)
  const run = await s.start(accountId, { requestId: 'late-1' })
  assert.deepEqual([run.state, run.queuedReason, run.queuedCause], ['queued', null, null])
  await s.outbox()
  assert.deepEqual(s.waiting, [])
  s.platform.clock.advance(60_000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.queuedCause, 'chosen_offline')
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['queuedCause'], 'chosen_offline')
  await s.outbox()
  assert.deepEqual(s.waiting, [{ runId: run.id, accountId, cause: 'chosen_offline' }])
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  await s.outbox()
  assert.equal(s.waiting.length, 1)
  const [spec] = await s.claim(token)
  assert.equal(spec?.id, run.id)
})

test('a run tells its computer which live pieces this server takes, and the server takes each of them', async () => {
  const s = await setup()
  const { token, run, spec } = await claimedRun(s)
  assert.deepEqual(spec.streams, ['textDelta', 'writeDelta'])
  const events = [{ seq: 1, type: 'started' }, ...spec.streams.map((type, i) => ({ seq: i + 2, type, id: 'piece', text: 'Xin chào' }))]
  assert.equal((await s.report(token, run.id, spec.leaseToken, events)).status, 200)
})

test('a start is saved as queued before any computer sees it, says why it waits, and a repeated request returns the first run', async () => {
  const s = await setup()
  const accountId = newAccount()
  const first = await s.start(accountId, { requestId: 'req-1', sessionId: 'ses-a' })
  assert.equal(first.state, 'queued')
  assert.match(first.queuedReason ?? '', /No computer is connected yet/)
  const again = await s.start(accountId, { requestId: 'req-1', sessionId: 'ses-a' })
  assert.equal(again.id, first.id)
  const { rows } = await s.platform.db.query('select id from runs_runs')
  assert.equal(rows.length, 1)
  const shown = await s.record(accountId, 'agentRuns', first.id)
  assert.equal(shown?.['state'], 'queued')
  assert.equal(shown?.['session'], 'ses-a')
  const session = await s.record(accountId, 'agentSessions', 'ses-a')
  assert.deepEqual(((session?.['runs'] ?? []) as RunView[]).map(r => [r.id, r.state]), [[first.id, 'queued']])
  assert.deepEqual(((session?.['activities'] ?? []) as Array<{ type: string; body: string }>).map(a => [a.type, a.body]), [['prompt', 'Tóm tắt hợp đồng']])

  await s.pair(accountId)
  await s.runs.sweep()
  assert.match((await s.runs.get(accountId, first.id))?.queuedReason ?? '', /None of your computers is online/)

  const busy = s.start(accountId, { requestId: 'req-2', sessionId: 'ses-a' })
  await assert.rejects(busy, { code: 'session_busy' })
})

test('the browser routes start, read and stop a run, and another account gets 404', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const other = await testSignIn(s.app, s.platform)
  const upload = await s.files.put(browser.accountId, { name: 'hợp đồng.docx', body: new TextEncoder().encode('x'), source: 'upload' })
  const foreign = await s.files.put(other.accountId, { name: 'secret.txt', body: new TextEncoder().encode('y'), source: 'upload' })
  const begin = (fileId: string) =>
    s.app.request('/api/runs', {
      method: 'POST',
      headers: browser.headers,
      body: JSON.stringify({ requestId: `r-${fileId}`, sessionId: 'ses-http', agent: 'claude', message: 'Viết báo cáo', files: [{ fileId }] }),
    })
  assert.equal(await errorCode(await begin(foreign.id)), 'file_not_found')
  const started = await begin(upload.id)
  assert.equal(started.status, 200)
  const { run } = (await started.json()) as { run: RunView }
  assert.deepEqual(run.inputs.map(i => i.path), ['inputs/hợp đồng.docx'])
  for (const path of [`/api/runs/${run.id}`, `/api/runs/${run.id}/events`]) {
    assert.equal((await s.app.request(path, { headers: other.headers })).status, 404)
    assert.equal((await s.app.request(path, { headers: browser.headers })).status, 200)
  }
  for (const action of ['stop', 'answer', 'rerun']) {
    const res = await s.app.request(`/api/runs/${run.id}/${action}`, { method: 'POST', headers: other.headers, body: JSON.stringify({ requestId: 'x', text: 'y' }) })
    assert.equal(res.status, 404, action)
  }
  const stopped = await s.app.request(`/api/runs/${run.id}/stop`, { method: 'POST', headers: browser.headers, body: '{}' })
  assert.equal(((await stopped.json()) as { run: RunView }).run.state, 'stopped')
  assert.equal((await s.app.request('/api/runs/run_nope', { headers: browser.headers })).status, 404)
})

test('many polls at once claim each queued run exactly once', async () => {
  const s = await setup({ router: false })
  const accountId = newAccount()
  const computers = await Promise.all(Array.from({ length: 6 }, (_, i) => s.pair(accountId, `PC ${i}`)))
  const queued = await Promise.all(Array.from({ length: 12 }, (_, i) => s.start(accountId, { sessionId: `ses-${i}` })))
  const claimed: RunSpec[] = []
  for (let round = 0; round < 4 && claimed.length < queued.length; round++) {
    const results = await Promise.all(computers.flatMap(c => [s.claim(c.token), s.claim(c.token)]))
    claimed.push(...results.flat())
  }
  assert.deepEqual(claimed.map(r => r.id).toSorted(), queued.map(r => r.id).toSorted())
  assert.equal(new Set(claimed.map(r => r.leaseToken)).size, queued.length)
})

test('only the account’s own computers claim, and a named computer gets the run', async () => {
  const s = await setup()
  const mine = newAccount()
  const theirs = newAccount()
  const a = await s.pair(mine, 'A')
  const b = await s.pair(mine, 'B')
  const stranger = await s.pair(theirs)
  const run = await s.start(mine, { machineId: b.machineId })
  assert.deepEqual(await s.claim(stranger.token), [])
  assert.deepEqual(await s.claim(a.token), [])
  assert.equal((await s.poll(b.token, [], [{ ...CLAUDE, problem: 'sandbox' }])).length, 0)
  const [spec] = await s.claim(b.token)
  assert.equal(spec?.id, run.id)
  assert.equal(spec?.agent, 'claude')
  assert.match(spec?.folder ?? '', /^ses-[a-z0-9-]+-[0-9a-f]{8}$/)
  const other = await s.report(stranger.token, run.id, spec?.leaseToken ?? '', [])
  assert.equal(other.status, 404)
})

test('a held poll wakes when a run is queued, through pg_notify', async () => {
  const s = await setup()
  setPollHold(s.platform, 10_000)
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const began = Date.now()
  const held = s.claim(token)
  await new Promise(resolve => setTimeout(resolve, 300))
  const run = await s.start(accountId)
  const [spec] = await held
  assert.equal(spec?.id, run.id)
  assert.ok(Date.now() - began < 5000)
})

test('held polls that look while the reasons sweep works on their account get every queued run, the one it left alone at once and the one it changed when it ends, each once', async t => {
  const s = await setup()
  const accountId = newAccount()
  const desk = await s.pair(accountId, 'Desk')
  const laptop = await s.pair(accountId, 'Laptop')
  const removed = await s.pair(accountId, 'Old PC')
  for (const c of [desk, laptop, removed]) await s.poll(c.token)
  const run = await s.start(accountId, { sessionId: 'ses-sweep-left' })
  assert.equal(run.queuedCause, null)
  const retarget = await s.start(accountId, { sessionId: 'ses-sweep-moved', machineId: removed.machineId })
  await s.machines.revoke(accountId, removed.machineId)

  const gate = Promise.withResolvers<void>()
  const accountLocked = Promise.withResolvers<void>()
  const holder = s.platform.db.tx(async tx => {
    await s.records.mutate(accountId, 'server:runs', [], { tx })
    accountLocked.resolve()
    await waitFor('the polls to release the account lock', gate.promise)
  })
  t.after(() => gate.resolve())
  await waitFor('the sweep test to lock the account', accountLocked.promise, { during: holder })
  const sweeping = s.runs.sweep()
  const deadline = Date.now() + 10_000
  for (;;) {
    const { rows } = await s.platform.db.query<{ n: number }>(`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)
    if ((rows[0]?.n ?? 0) > 0) break
    if (Date.now() > deadline) throw new Error('the sweep never reached the account lock')
    await new Promise(resolve => setTimeout(resolve, 20))
  }

  setPollHold(s.platform, 4000)
  const polls = [s.claim(desk.token), s.claim(laptop.token)]
  await new Promise(resolve => setTimeout(resolve, 500))
  gate.resolve()
  await waitFor('the account lock transaction to finish', holder)
  assert.equal((await sweeping).reasons, 1)

  const claimed = (await Promise.all(polls)).flat().map(r => r.id)
  assert.deepEqual(claimed.toSorted(), [run.id, retarget.id].toSorted())
})

test('events are ordered and idempotent: a resent batch changes nothing and a gap is refused', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  const batch = [
    { seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' },
    { seq: 2, type: 'text', text: 'Đang đọc hợp đồng.' },
  ]
  assert.equal((await s.report(token, spec.id, spec.leaseToken, batch)).status, 200)
  const before = (await s.changes(accountId)).length
  assert.equal((await s.report(token, spec.id, spec.leaseToken, batch)).status, 200)
  assert.equal((await s.changes(accountId)).length, before)
  const gap = await s.report(token, spec.id, spec.leaseToken, [{ seq: 4, type: 'text', text: 'x' }])
  assert.equal(gap.status, 422)
  assert.equal(await errorCode(gap), 'events_gap')
  const page = await s.runs.events(accountId, spec.id, 0)
  assert.deepEqual(page?.events.map(e => [e.seq, e.type]), [[1, 'started'], [2, 'text']])
  assert.equal((await s.runs.events(accountId, spec.id, 1))?.events.length, 1)
  const view = await s.runs.get(accountId, spec.id)
  assert.equal(view?.agentSessionId, 'b5a0c2d4-0000-4000-8000-000000000001')
  assert.equal(view?.model, 'claude-haiku-5-5')
})

test('the run record’s event counter moves at most once a second, and the sweep catches it up', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000001' }])
  assert.equal((await s.record(accountId, 'agentRuns', spec.id))?.['events'], 1)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 2, type: 'text', text: 'a' }])
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 3, type: 'text', text: 'b' }])
  assert.equal((await s.record(accountId, 'agentRuns', spec.id))?.['events'], 1)
  s.platform.clock.advance(1000)
  await s.runs.sweep()
  assert.equal((await s.record(accountId, 'agentRuns', spec.id))?.['events'], 3)
})

test('a sweep that finds nothing due opens no transaction, and the next one still puts back a run whose lease ran out', async () => {
  const s = await setup()
  const { accountId, spec } = await claimedRun(s)
  await s.runs.sweep()
  const { db } = s.platform
  const { tx } = db
  let opened = 0
  db.tx = (fn => (opened++, tx(fn))) as typeof tx
  await s.runs.sweep()
  assert.equal(opened, 0)
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  db.tx = tx
  assert.equal(opened, 2)
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'queued')
})

test('a lease expires to lost, comes back on a report from the same lease, and an old lease gets lease_lost', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  s.platform.clock.advance(59_000)
  assert.equal((await s.report(token, spec.id, spec.leaseToken, [])).status, 200)
  s.platform.clock.advance(59_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'running')
  s.platform.clock.advance(2000)
  await s.runs.sweep()
  const lost = await s.runs.get(accountId, spec.id)
  assert.equal(lost?.state, 'lost')
  assert.equal(lost?.lostWhile, 'running')
  assert.equal((await s.record(accountId, 'agentRuns', spec.id))?.['state'], 'lost')
  assert.deepEqual(await s.claim(token), [])

  const wrong = await s.report(token, spec.id, 'lease_not-the-one', [])
  assert.equal(wrong.status, 409)
  assert.equal(await errorCode(wrong), 'lease_lost')
  assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'text', text: 'still here' }])).status, 200)
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'running')
})

test('a run its computer’s runner restarted under says which computer restarted, in Legan’s words, from an old runner’s sentence or a bare code', async () => {
  const s = await setup()
  const expected = '“Quan laptop” restarted while Legan was working, so this did not finish.'
  for (const event of [
    { seq: 1, type: 'failed', reason: 'runner_restarted', error: 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.' },
    { seq: 1, type: 'failed', error: 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.' },
    { seq: 1, type: 'failed', reason: 'runner_restarted', error: 'The computer restarted while Legan was working, so this did not finish.' },
    { seq: 1, type: 'failed', reason: 'runner_restarted' },
  ]) {
    const { accountId, token, spec } = await claimedRun(s)
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [event])).status, 200)
    const run = await s.runs.get(accountId, spec.id)
    assert.deepEqual([run?.state, run?.error, run?.reason], ['failed', expected, 'runner_restarted'], JSON.stringify(event))
    assert.equal((await s.runs.events(accountId, spec.id, 0))?.events.at(-1)?.['error'], expected)
  }
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'failed', reason: 'agent_crashed', error: 'Claude Code exited.' }])
  assert.equal((await s.runs.get(accountId, spec.id))?.error, 'Claude Code exited.')
})

test('a run stopped at the plan’s limit keeps the window and the reset time beside the program’s own words, and drops what makes no sense', async () => {
  const s = await setup()
  const resetsAt = '2030-01-01T05:00:00.000Z'
  for (const [more, reason, limit] of [
    [{ reason: 'plan_limit', limit: { window: 'five_hour', resetsAt } }, 'plan_limit', { window: 'five_hour', resetsAt }],
    [{ reason: 'plan_limit' }, 'plan_limit', {}],
    [{ reason: 'plan_limit', limit: { window: '../Five hour', resetsAt: 'soon', more: 'x' } }, 'plan_limit', {}],
    [{ reason: 'plan_limit', limit: 'five_hour' }, 'plan_limit', {}],
    [{ limit: { window: 'five_hour', resetsAt } }, null, null],
  ] as const) {
    const { accountId, token, spec } = await claimedRun(s)
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'failed', error: 'Usage limit reached.', ...more }])
    const run = await s.runs.get(accountId, spec.id)
    assert.deepEqual([run?.state, run?.error, run?.reason, run?.limit], ['failed', 'Usage limit reached.', reason, limit])
    const session = await s.records.get(accountId, 'agentSessions', run?.sessionId ?? '')
    const [shown] = (session?.data?.['runs'] ?? []) as { limit?: unknown }[]
    assert.deepEqual(shown?.limit, limit ?? undefined)
  }
})

test('a lost run is never rerun by the server, and once the person runs it again its late report changes no run', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.deepEqual(await s.claim(token), [])
  const again = await s.runs.rerun(accountId, spec.id, { startedBy: accountId, requestId: 'again-1' })
  assert.notEqual(again.id, spec.id)
  assert.equal(again.state, 'queued')
  const late = await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'old result' }])
  assert.equal(late.status, 200)
  assert.equal((await s.runs.get(accountId, again.id))?.text, null)
  assert.equal((await s.runs.get(accountId, spec.id))?.text, null)
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'lost')
})

test('a run its computer never confirmed goes back to the queue when the lease ends, is never lost, and runs on the next poll under a new lease', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const back = await s.runs.get(accountId, spec.id)
  assert.deepEqual([back?.state, back?.machineId, back?.lostAt], ['queued', null, null])
  assert.equal((await s.record(accountId, 'agentRuns', spec.id))?.['state'], 'queued')
  assert.equal(await s.record(accountId, 'inbox', back?.sessionId ?? ''), null)
  const [again] = await s.claim(token)
  assert.equal(again?.id, spec.id)
  assert.equal(await errorCode(await s.report(token, spec.id, spec.leaseToken, [])), 'lease_lost')
  assert.notEqual(again?.leaseToken, spec.leaseToken)
  assert.equal((await s.report(token, spec.id, again?.leaseToken ?? '', [{ seq: 1, type: 'done', text: 'Xong.' }])).status, 200)
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'done')
})

async function requeuedRun(s: Setup, input: Parameters<Setup['start']>[1] = {}) {
  const accountId = newAccount()
  const laptop = await s.pair(accountId, 'Laptop')
  const run = await s.start(accountId, input)
  const [spec] = await s.claim(laptop.token)
  if (!spec) throw new Error('nothing claimed')
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')
  const state = async () => (await s.runs.get(accountId, run.id))?.state
  return { accountId, token: laptop.token, machineId: laptop.machineId, run, spec, state }
}

test('a computer that comes back still working on a requeued run keeps it: its own poll never hands it a second copy, and its next report takes the run back', async () => {
  const s = await setup()
  for (const events of [[], [{ seq: 1, type: 'started' }]]) {
    const { accountId, token, machineId, run, spec, state } = await requeuedRun(s)
    assert.deepEqual(await s.poll(token, [run.id]), [])
    assert.equal((await s.report(token, run.id, spec.leaseToken, events)).status, 200)
    const back = await s.runs.get(accountId, run.id)
    assert.deepEqual([back?.state, back?.machineId, back?.queuedReason], ['running', machineId, null])
    assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['state'], 'running')
    assert.deepEqual(await s.poll(token, [run.id]), [])
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal(await state(), 'lost')
  }
})

test('the thread shows every step of a run that went back to the queue and was taken back, from its first event', async () => {
  const s = await setup()
  const { accountId, token, run, spec, state } = await requeuedRun(s, { sessionId: 'ses-taken-back' })
  await s.report(token, run.id, spec.leaseToken, [])
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'First words.' }])
  await s.report(token, run.id, spec.leaseToken, [{ seq: 3, type: 'text', text: 'More words.' }])
  await s.report(token, run.id, spec.leaseToken, [{ seq: 4, type: 'done', text: 'Xong.' }])
  assert.equal(await state(), 'done')
  assert.deepEqual((await s.runs.events(accountId, run.id, 0))?.events.map(e => e.seq), [1, 2, 3, 4])
  const shown = JSON.stringify((await s.record(accountId, 'agentSessions', 'ses-taken-back'))?.['activities'])
  assert.deepEqual(['First words.', 'More words.', 'Xong.'].map(text => shown.split(text).length - 1), [1, 1, 1])
})

test('a requeued run whose computer comes back with the finished work takes the result and its files', async () => {
  const s = await setup()
  const accountId = newAccount()
  const brief = await s.files.put(accountId, { name: 'brief.md', body: new TextEncoder().encode('brief'), source: 'upload' })
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { inputs: [{ fileId: brief.id, path: 'brief.md' }] })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')
  assert.equal((await s.request('GET', `/api/runner/runs/${run.id}/inputs/${brief.id}`, { token })).status, 200)
  const upload = async (leaseToken: string) => {
    const form = new FormData()
    form.set('leaseToken', leaseToken)
    form.set('path', 'report.md')
    form.set('file', new Blob(['report']), 'report.md')
    return s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  }
  assert.equal(await errorCode(await upload('lease_not-the-one')), 'lease_lost')
  const uploaded = await upload(spec.leaseToken)
  assert.equal(uploaded.status, 200)
  const { fileId } = (await uploaded.json()) as { fileId: string }
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')
  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Xong.', files: [fileId] }])).status, 200)
  const done = await s.runs.get(accountId, run.id)
  assert.deepEqual([done?.state, done?.text, done?.files.map(f => f.path)], ['done', 'Xong.\n\nLegan did not use the web, because this chat includes a file or text from someone else.', ['report.md']])
})

test('the run record says a claimed run is unconfirmed until its computer’s first report, and only a report with something to show updates the session, once', async () => {
  const s = await setup()
  const first: [events: unknown[], sessionUpdates: number][] = [
    [[], 0],
    [[{ seq: 1, type: 'text', text: 'Xin chào' }], 0],
    [[{ seq: 1, type: 'started' }], 1],
    [[{ seq: 1, type: 'started' }, { seq: 2, type: 'step', id: 's1', tool: 'Read', label: 'Read brief.md', detail: '' }], 1],
  ]
  for (const [events, sessionUpdates] of first) {
    const { accountId, token, run, spec } = await claimedRun(s)
    const shown = async () => { const data = await s.record(accountId, 'agentRuns', run.id); return [data?.['state'], data?.['unconfirmed']] }
    const since = async () => (await s.changes(accountId)).at(-1)?.seq ?? 0
    const updates = async (seq: number) => {
      const changed = (await s.changes(accountId)).filter(c => c.seq > seq)
      return ['agentRuns', 'agentSessions'].map(collection => changed.filter(c => c.collection === collection).length)
    }
    assert.deepEqual(await shown(), ['running', true])
    const claimed = await since()
    assert.equal((await s.report(token, run.id, spec.leaseToken, events)).status, 200)
    assert.deepEqual(await updates(claimed), [1, sessionUpdates], JSON.stringify(events))
    assert.deepEqual(await shown(), ['running', undefined])
    const confirmed = await since()
    assert.equal((await s.report(token, run.id, spec.leaseToken, [])).status, 200)
    assert.deepEqual(await updates(confirmed), [0, 0])
  }
})

test('a confirmed run given out again is unconfirmed again until the next report', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  const unconfirmed = async () => (await s.record(accountId, 'agentRuns', run.id))?.['unconfirmed']
  await s.report(token, run.id, spec.leaseToken, [])
  assert.equal(await unconfirmed(), undefined)
  s.platform.clock.advance(1000)
  const [again] = await s.claim(token)
  assert.equal(await unconfirmed(), true)
  await s.report(token, run.id, again?.leaseToken ?? '', [])
  assert.equal(await unconfirmed(), undefined)
})

const sweepReasons = async (s: Setup) => { for (let i = 0; i < 5; i++) await s.runs.sweep() }

test('a queued run its computer still holds says why it waits once that computer has listed it for 40 seconds without a report, and a report clears it', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await requeuedRun(s)
  const why = async () => {
    const got = await s.runs.get(accountId, run.id)
    return [got?.state, got?.queuedCause, got?.queuedReason]
  }
  await s.poll(token, [run.id])
  await sweepReasons(s)
  assert.deepEqual(await why(), ['queued', null, null])
  s.platform.clock.advance(25_000)
  await s.poll(token, [run.id])
  assert.deepEqual(await why(), ['queued', null, null])
  s.platform.clock.advance(20_000)
  await s.poll(token, [run.id])
  const held = ['queued', 'still_held', '“Laptop” took this work but hasn’t reported back. Stop it, then send it again.']
  assert.deepEqual(await why(), held)
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['queuedCause'], 'still_held')
  await sweepReasons(s)
  assert.deepEqual(await why(), held)

  assert.equal((await s.report(token, run.id, spec.leaseToken, [])).status, 200)
  assert.deepEqual(await why(), ['running', null, null])
})

test('a held run wakes no computer while the one that holds it is there, and wakes another one with the same account when it goes', async () => {
  const s = await setup()
  const { accountId, token, run } = await requeuedRun(s)
  const other = await s.pair(accountId, 'Desk')
  await s.poll(token, [run.id])
  s.platform.clock.advance(41_000)
  await s.poll(other.token)
  await s.poll(token, [run.id])
  assert.equal((await s.runs.get(accountId, run.id))?.queuedCause, 'still_held')
  let woken = 0
  const stop = await s.platform.db.listen('runs_work', account => { if (account === accountId) woken++ })
  const settled = async () => {
    woken = 0
    await sweepReasons(s)
    await s.platform.db.query("select pg_notify('runs_work', 'last')")
    await new Promise(resolve => setTimeout(resolve, 100))
    return woken
  }
  assert.equal(await settled(), 0)
  s.platform.clock.advance(30_000)
  await s.poll(other.token)
  s.platform.clock.advance(30_000)
  assert.ok(await settled() > 0)
  await stop()
  assert.deepEqual((await s.claim(other.token)).map(r => r.id), [run.id])
})

test('a held run says its computer is offline while it is, and stopping it lets the work be sent again', async () => {
  const s = await setup()
  const { accountId, token, run } = await requeuedRun(s)
  await s.poll(token, [run.id])
  s.platform.clock.advance(41_000)
  await s.poll(token, [run.id])
  assert.equal((await s.runs.get(accountId, run.id))?.queuedCause, 'still_held')
  s.platform.clock.advance(120_000)
  await sweepReasons(s)
  assert.equal((await s.runs.get(accountId, run.id))?.queuedCause, 'chosen_offline')
  await s.poll(token, [run.id])
  await sweepReasons(s)
  await s.poll(token, [run.id])
  assert.equal((await s.runs.get(accountId, run.id))?.queuedCause, 'still_held')
  await assert.rejects(s.start(accountId, { sessionId: run.sessionId }), { code: 'session_busy' })
  assert.equal((await s.runs.stop(accountId, run.id))?.state, 'stopped')
  assert.equal((await s.start(accountId, { sessionId: run.sessionId })).state, 'queued')
})

test('once another computer has taken a requeued run, the first one is refused and cannot take it back', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await requeuedRun(s)
  const desk = await s.pair(accountId, 'Desk')
  const [taken] = await s.claim(desk.token)
  assert.equal(taken?.id, run.id)
  for (const events of [[], [{ seq: 1, type: 'done', text: 'late' }]]) assert.ok((await s.report(token, run.id, spec.leaseToken, events)).status >= 400)
  const now = await s.runs.get(accountId, run.id)
  assert.deepEqual([now?.state, now?.machineId, now?.text], ['running', desk.machineId, null])
  assert.equal((await s.report(desk.token, run.id, taken?.leaseToken ?? '', [{ seq: 1, type: 'done', text: 'Xong.' }])).status, 200)
})

test('a run stopped while it is back in the queue tells the returning computer to stop, on a heartbeat and on an event', async () => {
  const s = await setup()
  const { accountId, token, run, spec, state } = await requeuedRun(s)
  await s.runs.stop(accountId, run.id)
  for (const events of [[], [{ seq: 1, type: 'started' }], [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }]]) {
    const answer = await s.report(token, run.id, spec.leaseToken, events)
    assert.deepEqual([answer.status, await answer.json()], [200, { stop: true }])
    assert.equal(await state(), 'stopped')
  }
  assert.deepEqual(await s.poll(token, []), [])
})

test('a computer that holds a lease older than the last one is refused, and its next poll can take the run', async () => {
  const s = await setup()
  const { accountId, token, run, spec, state } = await requeuedRun(s)
  const [second] = await s.claim(token)
  assert.equal(second?.id, run.id)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal(await state(), 'queued')
  assert.deepEqual(await s.poll(token, [run.id]), [])
  assert.equal(await errorCode(await s.report(token, run.id, spec.leaseToken, [])), 'lease_lost')
  assert.equal(await state(), 'queued')
  const [third] = await s.claim(token)
  assert.equal(third?.id, run.id)
  assert.equal((await s.report(token, run.id, third?.leaseToken ?? '', [{ seq: 1, type: 'done', text: 'Xong.' }])).status, 200)
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'done')
})

test('a run that sent events through a server that did not know confirmations goes lost, not back to the queue, and still finishes', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'half' }])
  await s.platform.db.query('update runs_runs set confirmed_at = null where id = $1', [spec.id])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'lost')
  assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 3, type: 'done', text: 'Xong.' }])).status, 200)
  assert.deepEqual([(await s.runs.get(accountId, spec.id))?.state, (await s.runs.get(accountId, spec.id))?.text], ['done', 'Xong.'])
})

test('an unconfirmed run that goes back to the queue keeps its chosen computer, and an unpinned one goes to any of the account’s computers', async () => {
  const s = await setup()
  const accountId = newAccount()
  const desk = await s.pair(accountId, 'Desk')
  const laptop = await s.pair(accountId, 'Laptop')
  const pinned = await s.start(accountId, { machineId: laptop.machineId })
  assert.equal((await s.claim(laptop.token))[0]?.id, pinned.id)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.deepEqual(await s.claim(desk.token), [])
  assert.equal((await s.claim(laptop.token))[0]?.id, pinned.id)

  const loose = await s.start(accountId)
  assert.equal((await s.claim(desk.token))[0]?.id, loose.id)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.deepEqual((await s.claim(laptop.token, [pinned.id])).map(r => r.id), [loose.id])
})

test('a stop on a run its computer never confirmed ends it as stopped, at the lease end or once that computer polls without it', async () => {
  const s = await setup()
  const first = await claimedRun(s)
  assert.equal((await s.runs.stop(first.accountId, first.spec.id))?.state, 'stopping')
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(first.accountId, first.spec.id))?.state, 'stopped')

  const second = await claimedRun(s)
  await s.runs.stop(second.accountId, second.spec.id)
  s.platform.clock.advance(1000)
  assert.deepEqual(await s.poll(second.token, [second.spec.id]), [{ type: 'stop', runId: second.spec.id }])
  assert.equal((await s.runs.get(second.accountId, second.spec.id))?.state, 'stopping')
  assert.deepEqual(await s.poll(second.token, []), [])
  assert.equal((await s.runs.get(second.accountId, second.spec.id))?.state, 'stopped')
  for (const { token, spec } of [first, second]) {
    for (const events of [[], [{ seq: 1, type: 'started' }], [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }]]) {
      const answer = await s.report(token, spec.id, spec.leaseToken, events)
      assert.deepEqual([answer.status, await answer.json()], [200, { stop: true }])
    }
  }
  assert.equal((await s.runs.get(second.accountId, second.spec.id))?.state, 'stopped')
})

test('a poll that came after the claim and lacks the run gets it again at once under a new lease, and a poll that lists it never does, however late', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  s.platform.clock.advance(1000)
  assert.deepEqual(await s.poll(token, [spec.id]), [])
  const [again] = await s.claim(token)
  assert.equal(again?.id, spec.id)
  assert.notEqual(again?.leaseToken, spec.leaseToken)
  assert.equal(await errorCode(await s.report(token, spec.id, spec.leaseToken, [])), 'lease_lost')
  s.platform.clock.advance(30_000)
  assert.deepEqual(await s.poll(token, [spec.id]), [])
  assert.equal((await s.report(token, spec.id, again?.leaseToken ?? '', [{ seq: 1, type: 'started' }])).status, 200)
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'running')
})

test('run again after a lost computer restates the work item, the request and its sources in a fresh agent session, and says the earlier files may be in the folder', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'i1', collection: 'issues', id: 'MKT-7', op: 'put', data: { title: 'Danh sách kiểm tra quý 1', description: 'Lập danh sách kiểm tra từ các tệp quý 1.' } },
    { mutationId: 'd1', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Ghi chú khách hàng', body: [{ id: 'b', type: 'p', text: 'Khách cần bản tóm tắt.' }] } },
  ])
  const first = await s.start(accountId, { sessionId: 'ses-again', issueId: 'MKT-7', sources: ['doc-1'], message: 'Viết checklist.md' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000007' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, first.id))?.state, 'lost')

  const again = await s.runs.rerun(accountId, first.id, { startedBy: accountId, requestId: 'again-lost' })
  const [rerun] = await s.claim(token)
  assert.equal(rerun?.id, again.id)
  assert.equal(rerun?.resumeSessionId, undefined)
  const request = rerun?.prompt.split('---')[1] ?? ''
  for (const part of ['MKT-7: Danh sách kiểm tra quý 1', 'Lập danh sách kiểm tra từ các tệp quý 1.', 'Ghi chú khách hàng', 'Khách cần bản tóm tắt.', 'Viết checklist.md']) assert.ok(request.includes(part), part)
  assert.match(rerun?.prompt ?? '', /An earlier attempt at this request did not finish\. Files it saved may already be in this folder/)

  await s.report(token, rerun?.id ?? '', rerun?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000008' }])
  await s.runs.stop(accountId, again.id)
  await s.report(token, rerun?.id ?? '', rerun?.leaseToken ?? '', [{ seq: 2, type: 'stopped' }])
  assert.equal((await s.runs.get(accountId, again.id))?.state, 'stopped')
  const third = await s.runs.rerun(accountId, again.id, { startedBy: accountId, requestId: 'again-stopped' })
  const [resumed] = await s.claim(token)
  assert.equal(resumed?.id, third.id)
  assert.equal(resumed?.resumeSessionId, 'b5a0c2d4-0000-4000-8000-000000000008')
  assert.ok((resumed?.prompt.split('---')[1] ?? '').includes('MKT-7: Danh sách kiểm tra quý 1'))
  assert.ok((resumed?.prompt.split('---')[1] ?? '').includes('Ghi chú khách hàng'))
})

const AGENT_SESSION = 'b5a0c2d4-0000-4000-8000-000000000021'

async function withNotes() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  let write = 0
  const note = (id: string, text: string) =>
    s.records.mutate<string>(accountId, 'browser', [{ mutationId: `note-${++write}`, collection: 'documents', id, op: 'put', data: { title: id, body: [{ id: 'b', type: 'p', text }] } }])
  const send = async (extra: Parameters<Setup['start']>[1]) => {
    await s.start(accountId, { sessionId: 'ses-notes', ...extra })
    return taken()
  }
  const taken = async () => {
    const [spec] = await s.claim(token)
    if (!spec) throw new Error('nothing claimed')
    return spec
  }
  const end = async (spec: RunSpec, events: Array<Record<string, unknown>> = [{ type: 'done', text: 'ok' }], agentSessionId = AGENT_SESSION) => {
    const res = await s.report(token, spec.id, spec.leaseToken, [{ type: 'started', sessionId: agentSessionId }, ...events].map((event, i) => ({ ...event, seq: i + 1 })))
    assert.equal(res.status, 200)
  }
  await note('brief', 'The code is AMBER.')
  await note('prices', 'The price is 40.')
  return { ...s, accountId, token, note, send, taken, end }
}

test('a run reads many sources in two queries and presents them in the order requested', async t => {
  const s = await withNotes()
  const ids = Array.from({ length: 46 }, (_, i) => `guide-${i}`)
  await s.records.mutate<string>(s.accountId, 'browser', [
    ...ids.map(id => ({ mutationId: id, collection: 'documents', id, op: 'put' as const, data: { title: id, body: [{ id: 'b', type: 'p', text: `Read ${id}.` }] } })),
    { mutationId: 'venue', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Venue', description: 'The room holds 60.' } },
    { mutationId: 'private', collection: 'issues', id: 'HIDDEN', op: 'put', data: { title: 'Salary', importedPrivate: true, project: null } },
  ])
  const gets = t.mock.method(s.records, 'get')
  const lists = t.mock.method(s.records, 'list')
  const run = await s.send({ sources: ['prices', 'MKT-9', ...ids, 'HIDDEN', 'brief'], message: 'Read these' })
  assert.match(run.prompt, /The price is 40\.[^]*Read guide-0\.[^]*Read guide-45\.[^]*The code is AMBER\.[^]*The room holds 60\./)
  assert.doesNotMatch(run.prompt, /HIDDEN|Salary/)
  const reads = [...gets.mock.calls, ...lists.mock.calls].filter(({ arguments: [, collection] }) => collection === 'documents' || collection === 'issues')
  assert.equal(reads.length, 2)
})

test('a document or work item attached to a follow-up reaches the agent, and the ones it already read are not sent twice', async () => {
  const s = await withNotes()
  await s.records.mutate<string>(s.accountId, 'browser', [{ mutationId: 'i1', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Venue', description: 'The room holds 60.' } }])
  await s.end(await s.send({ sources: ['brief'], message: 'Read the brief' }))
  const next = await s.send({ sources: ['prices', 'MKT-9'], message: 'What does it cost?' })
  assert.equal(next.resumeSessionId, AGENT_SESSION)
  assert.match(next.prompt, /The price is 40\.[^]*The room holds 60\.[^]*What does it cost\?$/)
  assert.ok(!next.prompt.includes('AMBER'))
  await s.end(next)
  const plain = await s.send({ message: 'Thanks' })
  assert.match(plain.prompt, /\n---\n\nThanks$/)
})

test('a source edited since the agent read it is sent again and marked as changed, also when the edit is undone later', async () => {
  const s = await withNotes()
  await s.end(await s.send({ sources: ['brief', 'prices'], message: 'Read these' }))
  await s.note('brief', 'The code is COBALT.')
  const edited = await s.send({ message: 'What is the code?' })
  assert.match(edited.prompt, /- brief \(.*changed since you last read it[^]*COBALT/)
  assert.ok(!edited.prompt.includes('The price is 40.'))
  await s.end(edited)
  await s.note('brief', 'The code is AMBER.')
  const undone = await s.send({ message: 'And now?' })
  assert.match(undone.prompt, /changed since you last read it[^]*AMBER/)
  await s.end(undone)
  assert.match((await s.send({ message: 'Thanks' })).prompt, /\n---\n\nThanks$/)
})

test('run again in the agent’s own session names the sources it already read instead of sending their text again', async () => {
  const s = await withNotes()
  const first = await s.send({ sources: ['brief'], message: 'Write a plan' })
  await s.end(first, [{ type: 'text', text: 'Reading.' }, { type: 'failed', error: 'overloaded' }])
  await s.runs.rerun(s.accountId, first.id as RunId, { startedBy: s.accountId })
  const again = await s.taken()
  assert.equal(again.resumeSessionId, AGENT_SESSION)
  assert.match(again.prompt, /their text is earlier in this conversation:\n- brief\n\nWrite a plan$/)
  assert.ok(!again.prompt.includes('AMBER'))
})

test('an edit to the work item, its project or a project note reaches a follow-up and an answer, and the unchanged rest is not sent again', async () => {
  const s = await withNotes()
  let write = 0
  const put = (collection: string, id: string, data: Record<string, unknown>) => s.records.mutate<string>(s.accountId, 'browser', [{ mutationId: `put-${++write}`, collection, id, op: 'put', data }])
  const project = (goal: string, tone: string) => put('projects', 'q1', { name: 'Q1 launch', description: goal, files: [{ name: 'brand.pdf', excerpt: [tone] }] })
  const item = (text: string) => put('issues', 'MKT-5', { title: 'Checklist', description: text, project: 'q1' })
  await project('Launch in March.', 'Friendly tone.')
  await item('List the venues.')
  const ask = (message: string) => s.send({ issueId: 'MKT-5', message })
  await s.end(await ask('Start'))
  await item('List the caterers.')
  const second = await ask('Go on')
  assert.match(second.prompt, /MKT-5: Checklist \(.*changed since you last read it.*\n\nList the caterers\.\n\nGo on$/)
  assert.ok(!second.prompt.includes('March'))
  await s.end(second)
  await project('Launch in May.', 'Friendly tone.')
  const third = await ask('And now?')
  assert.match(third.prompt, /Project: Q1 launch \(.*changed since[^]*Launch in May\.\n\nAnd now\?$/)
  assert.ok(!third.prompt.includes('Friendly') && !third.prompt.includes('caterers'))
  await s.end(third, [{ type: 'question', text: 'Which tone?' }])
  await project('Launch in May.', 'Formal tone.')
  await s.runs.answer(s.accountId, third.id as RunId, { startedBy: s.accountId, text: 'See the note' })
  const answer = await s.taken()
  assert.match(answer.prompt, /- brand\.pdf \(.*changed since[^]*Formal tone\.\n\nSee the note$/)
  assert.ok(!answer.prompt.includes('May'))
})

test('an answer in a conversation about a project still sees that project', async () => {
  const s = await withNotes()
  const put = (id: string, description: string) => s.records.mutate<string>(s.accountId, 'browser', [{ mutationId: id, collection: 'projects', id: 'q1', op: 'put', data: { name: 'Q1 launch', description } }])
  await put('p1', 'Launch in March.')
  const first = await s.send({ projectId: 'q1', message: 'Plan it' })
  await s.end(first, [{ type: 'question', text: 'When?' }])
  await put('p2', 'Launch in May.')
  await s.runs.answer(s.accountId, first.id as RunId, { startedBy: s.accountId, text: 'See the project' })
  assert.match((await s.taken()).prompt, /Launch in May\.\n\nSee the project$/)
})

test('a fresh agent session gets the earlier messages, without the request it is asked to run again', async () => {
  const s = await withNotes()
  await s.end(await s.send({ message: 'The launch city is Hue.' }), [{ type: 'text', text: 'Noting it down.' }, { type: 'done', text: 'Noted.' }])
  const second = await s.send({ message: 'Which city?' })
  assert.ok(!second.prompt.includes('Hue'))
  await s.report(s.token, second.id, second.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.runs.rerun(s.accountId, second.id as RunId, { startedBy: s.accountId })
  const fresh = await s.taken()
  assert.equal(fresh.resumeSessionId, undefined)
  assert.match(fresh.prompt, /\nPerson: The launch city is Hue\.\nYou: Noted\.\n\nWhich city\?$/)
})

test('run again after a stop before the first step names the sources when Claude Code has saved the prompt, and sends them again to Codex', async () => {
  for (const agent of ['claude', 'codex'] as const) {
    const s = await withNotes()
    const { id } = await s.start(s.accountId, { sessionId: 'ses-early', agent, sources: ['brief'], message: 'Write a plan' })
    const take = async () => {
      const [command] = await s.poll(s.token, [], [CLAUDE, { ...CLAUDE, id: 'codex', name: 'Codex' }])
      if (command?.type !== 'run') throw new Error('nothing claimed')
      return command.run
    }
    const spec = await take()
    await s.report(s.token, id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: AGENT_SESSION }])
    await s.runs.stop(s.accountId, id)
    await s.report(s.token, id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])
    await s.runs.rerun(s.accountId, id, { startedBy: s.accountId })
    const again = await take()
    assert.equal(again.resumeSessionId, AGENT_SESSION)
    assert.equal(again.prompt.includes('AMBER'), agent === 'codex')
    assert.ok(again.prompt.includes('- brief'))
  }
})

const doneFor = (costUsd?: number) => [{ type: 'done', text: 'ok', ...(costUsd !== undefined && { costUsd }) }]

test('each run of a session stores its own cost, though Claude Code reports the session’s running total on a resumed run', async () => {
  const s = await withNotes()
  const cost = async (events: Array<Record<string, unknown>>, agentSessionId?: string) => {
    const spec = await s.send({ message: 'Go on' })
    await s.end(spec, events, agentSessionId)
    return (await s.runs.get(s.accountId, spec.id as RunId))?.costUsd
  }
  assert.equal(await cost(doneFor(0.1)), 0.1)
  assert.equal(await cost(doneFor(0.125)), 0.025)
  assert.equal(await cost([{ type: 'question', text: 'Which?' }]), null)
  assert.equal(await cost(doneFor(0.2)), null)
  assert.equal(await cost(doneFor(0.05)), 0.05)
  assert.equal(await cost(doneFor()), null)
  assert.equal(await cost(doneFor(0.3), 'b5a0c2d4-0000-4000-8000-000000000099'), 0.3)
})

const used = (output: number) => ({ fresh: 0, cached: 0, written: 0, output })
const tokens = (output: number, turn?: number) => ({ total: { haiku: used(output) }, ...(turn && { turn: used(turn) }) })

test('a question, a failure and a stop store what they spent, and a run whose agent had not finished counts toward the next one’s total only as its tokens say', async () => {
  const s = await withNotes()
  const cost = async (end: Record<string, unknown>) => {
    const spec = await s.send({ message: 'Go on' })
    await s.end(spec, [{ type: 'text', text: 'Working.' }, end])
    return (await s.runs.get(s.accountId, spec.id as RunId))?.costUsd
  }
  assert.equal(await cost({ type: 'done', text: 'ok', costUsd: 0.1 }), 0.1)
  assert.equal(await cost({ type: 'question', text: 'Which?', costUsd: 0.15, finished: true, tokens: tokens(15) }), 0.05)
  assert.equal(await cost({ type: 'stopped', costUsd: 0.17, tokens: tokens(17) }), 0.02)
  assert.equal(await cost({ type: 'failed', error: 'x', costUsd: 0.16, tokens: tokens(16) }), 0.01)
  assert.equal(await cost({ type: 'done', text: 'ok', costUsd: 0.18, tokens: tokens(18, 3) }), 0.03)
  assert.equal(await cost({ type: 'stopped', costUsd: 0.2, finished: true }), 0.02)
  assert.equal(await cost({ type: 'stopped' }), null)
  assert.equal(await cost({ type: 'done', text: 'ok', costUsd: 0.25 }), null)
})

test('every file a prompt names reaches the run, also when no agent of the conversation had started before', async () => {
  for (const before of ['failed', 'stopped'] as const) {
    const s = await withNotes()
    const desk = await s.pair(s.accountId, 'Desk')
    const data = await s.files.put(s.accountId, { name: 'data.csv', body: new TextEncoder().encode('a,b'), source: 'upload', idempotencyKey: 'data' })
    const first = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Read it', inputs: [{ fileId: data.id, path: 'inputs/data.csv' }] })
    if (before === 'stopped') await s.runs.stop(s.accountId, first.id)
    else await s.report(s.token, first.id, (await s.taken()).leaseToken, [{ seq: 1, type: 'failed', error: 'no network' }])
    await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Try again', machineId: desk.machineId })
    const [next] = await s.claim(desk.token)
    assert.match(next?.prompt ?? '', /in this folder too: inputs\/data\.csv\./, before)
    assert.deepEqual(next?.inputs.map(f => f.path), ['inputs/data.csv'], before)
  }
})

test('a run that went back to the queue unreported counts neither as work on the computer that took it nor toward a cost', async () => {
  const s = await withNotes()
  const desk = await s.pair(s.accountId, 'Desk')
  const data = await s.files.put(s.accountId, { name: 'data.csv', body: new TextEncoder().encode('a,b'), source: 'upload', idempotencyKey: 'data' })
  const requeue = async (id: string) => {
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.runs.get(s.accountId, id as RunId))?.state, 'queued')
  }
  await s.end(await s.send({ message: 'Read it', inputs: [{ fileId: data.id, path: 'inputs/data.csv' }] }), [{ type: 'done', text: 'ok', costUsd: 0.1 }])

  const silent = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Go on', machineId: desk.machineId })
  assert.deepEqual((await s.claim(desk.token))[0]?.inputs.map(f => f.path), ['inputs/data.csv'])
  await requeue(silent.id)
  await s.runs.stop(s.accountId, silent.id)
  const next = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Go on', machineId: desk.machineId })
  const [moved] = await s.claim(desk.token)
  assert.equal(moved?.id, next.id)
  assert.deepEqual(moved?.inputs.map(f => f.path), ['inputs/data.csv'])
  await requeue(next.id)
  await s.runs.stop(s.accountId, next.id)

  const back = await s.send({ message: 'Go on' })
  assert.deepEqual([back.resumeSessionId, back.inputs], [AGENT_SESSION, []])
  await requeue(back.id)
  const again = await s.taken()
  assert.deepEqual([again.id, again.resumeSessionId, again.inputs], [back.id, AGENT_SESSION, []])
  await s.end(again, [{ type: 'done', text: 'ok', costUsd: 0.13 }])
  assert.equal((await s.runs.get(s.accountId, again.id as RunId))?.costUsd, 0.03)
})

test('a run that finished without naming its agent session still counts as work on that computer, so no older file is sent over it', async () => {
  const s = await withNotes()
  const data = await s.files.put(s.accountId, { name: 'data.csv', body: new TextEncoder().encode('a,b'), source: 'upload', idempotencyKey: 'data' })
  const first = await s.send({ message: 'Read it', inputs: [{ fileId: data.id, path: 'inputs/data.csv' }] })
  await s.report(s.token, first.id, first.leaseToken, [{ seq: 1, type: 'done', text: 'ok' }])
  assert.deepEqual((await s.send({ message: 'Go on' })).inputs, [])
})

test('a follow-up taken by a computer that does not hold the agent session starts a fresh one with the conversation so far, whether or not that computer was chosen', async () => {
  for (const chosen of [true, false]) {
    const s = await withNotes()
    const second = await s.pair(s.accountId, 'Desk')
    await s.end(await s.send({ sources: ['brief'], message: 'The city is Hue.' }), [{ type: 'done', text: 'Noted.' }])
    if (!chosen) s.platform.clock.advance(120_000)
    const { id } = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Which city?', ...(chosen && { machineId: second.machineId }) })
    const [moved] = await s.claim(second.token)
    if (!moved) throw new Error('nothing claimed')
    assert.equal(moved.resumeSessionId, undefined)
    assert.match(moved.prompt, /AMBER[^]*Person: The city is Hue\.\nYou: Noted\.\n\nWhich city\?$/)
    const away = 'b5a0c2d4-0000-4000-8000-000000000031'
    await s.report(second.token, id, moved.leaseToken, [{ seq: 1, type: 'started', sessionId: away }, { seq: 2, type: 'done', text: 'Hue' }])
    await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Thanks', machineId: second.machineId })
    const [stays] = await s.claim(second.token)
    assert.equal(stays?.resumeSessionId, away)
    assert.match(stays?.prompt ?? '', /\n---\n\nThanks$/)
  }
})

test('a follow-up the session’s computer took but never reported on starts fresh on the computer that takes it next, and the spare prompt goes with the first event', async () => {
  const s = await withNotes()
  const second = await s.pair(s.accountId, 'Desk')
  const spare = async (id: string) => (await s.platform.db.query<{ kept: boolean }>('select fresh_prompt is not null as kept from runs_runs where id = $1', [id])).rows[0]?.kept
  await s.end(await s.send({ message: 'The city is Hue.' }), [{ type: 'done', text: 'Noted.' }])
  const silent = await s.send({ message: 'Which city?' })
  assert.equal(silent.resumeSessionId, AGENT_SESSION)
  assert.equal(await spare(silent.id), true)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(s.accountId, silent.id as RunId))?.state, 'queued')
  assert.equal(await spare(silent.id), true)
  const [moved] = await s.claim(second.token)
  assert.equal(moved?.id, silent.id)
  assert.equal(moved?.resumeSessionId, undefined)
  assert.match(moved?.prompt ?? '', /Person: The city is Hue\.\nYou: Noted\.\n\nWhich city\?$/)
  assert.equal(await spare(silent.id), false)
  await s.report(second.token, silent.id, moved?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000032' }, { seq: 2, type: 'done', text: 'Hue' }])

  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Thanks' })
  const [stays] = await s.claim(second.token)
  assert.equal(stays?.resumeSessionId, 'b5a0c2d4-0000-4000-8000-000000000032')
  s.platform.clock.advance(21_000)
  const [resent] = await s.claim(second.token)
  assert.deepEqual([resent?.id, resent?.prompt, resent?.resumeSessionId], [stays?.id, stays?.prompt, stays?.resumeSessionId])
  assert.equal(await spare(stays?.id ?? ''), true)
  await s.report(second.token, stays?.id ?? '', resent?.leaseToken ?? '', [])
  assert.equal(await spare(stays?.id ?? ''), true)
  await s.report(second.token, stays?.id ?? '', resent?.leaseToken ?? '', [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'ok' }])
  assert.equal(await spare(stays?.id ?? ''), false)
  const waiting = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'One more' })
  assert.equal(await spare(waiting.id), true)
  await s.runs.stop(s.accountId, waiting.id)
  assert.equal(await spare(waiting.id), false)
})

const GONE = { seq: 1, type: 'failed', error: `No conversation found with session ID: ${AGENT_SESSION}`, reason: 'conversation_gone', costUsd: 0 }

async function withDeadConversation() {
  const s = await withNotes()
  await s.end(await s.send({ message: 'The city is Hue.' }), [{ type: 'done', text: 'Noted.' }])
  const dead = await s.send({ message: 'Which city?' })
  assert.equal(dead.resumeSessionId, AGENT_SESSION)
  assert.equal((await s.report(s.token, dead.id, dead.leaseToken, [])).status, 200)
  const shown = async () => ((await s.record(s.accountId, 'agentSessions', 'ses-notes')) ?? {}) as { sessionId: string | null; runs: Array<{ id: string; continued?: true; error?: string }> }
  const again = async () => {
    assert.equal((await s.report(s.token, dead.id, dead.leaseToken, [GONE])).status, 200)
    return s.taken()
  }
  return { ...s, dead, shown, again }
}

test('a follow-up whose saved conversation is gone runs again with the conversation so far and says so, once', async () => {
  const s = await withDeadConversation()
  const again = await s.again()
  assert.equal(again.id, s.dead.id)
  assert.equal(again.resumeSessionId, undefined)
  assert.match(again.prompt, /Person: The city is Hue\.\nYou: Noted\.\n\nWhich city\?$/)
  assert.equal((await s.runs.events(s.accountId, again.id as RunId))?.events.length, 0)
  const shown = await s.shown()
  assert.equal(shown.sessionId, null)
  assert.deepEqual(shown.runs.map(r => [r.continued, r.error]), [[undefined, undefined], [true, undefined]])
  assert.equal((await s.record(s.accountId, 'inbox', 'ses-notes'))?.['outcome'], 'working')
  assert.equal(await errorCode(await s.report(s.token, s.dead.id, s.dead.leaseToken, [GONE])), 'lease_lost')
  assert.ok(!(await s.outbox()).some(m => m.key === again.id), 'nothing hears of an end')

  const fresh = 'b5a0c2d4-0000-4000-8000-000000000051'
  await s.end(again, [{ type: 'done', text: 'Hue' }], fresh)
  assert.equal((await s.runs.get(s.accountId, again.id as RunId))?.text, 'Hue')
  assert.equal((await s.send({ message: 'Thanks' })).resumeSessionId, fresh)
})

test('a run asks for the text only once: the same answer a second time ends it', async () => {
  const s = await withDeadConversation()
  const again = await s.again()
  assert.equal((await s.report(s.token, again.id, again.leaseToken, [GONE])).status, 200)
  assert.equal((await s.runs.get(s.accountId, again.id as RunId))?.state, 'failed')
  assert.deepEqual(await s.claim(s.token), [])
})

test('when the second try ends before the agent starts, the next message and Try again both leave the dead conversation alone', async () => {
  for (const next of ['message', 'again'] as const) {
    const s = await withDeadConversation()
    const again = await s.again()
    await s.report(s.token, again.id, again.leaseToken, [{ seq: 1, type: 'failed', error: 'no network' }])
    assert.equal((await s.runs.get(s.accountId, again.id as RunId))?.error, 'no network')
    if (next === 'message') await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Hello?' })
    else await s.runs.rerun(s.accountId, again.id as RunId, { startedBy: s.accountId })
    const third = await s.taken()
    assert.equal(third.resumeSessionId, undefined, next)
    assert.match(third.prompt, /Person: The city is Hue\.\nYou: Noted\./, next)
  }
})

test('any other failure of a follow-up ends it as before and keeps its conversation', async () => {
  const { reason: _reason, ...older } = GONE
  const ends = [
    [{ seq: 1, type: 'failed', error: 'overloaded' }],
    [{ seq: 1, type: 'failed', error: 'Sign in again.', reason: 'agent_signed_out' }],
    [older],
    [{ seq: 1, type: 'started', sessionId: AGENT_SESSION }, { ...GONE, seq: 2 }],
  ]
  for (const events of ends) {
    const s = await withDeadConversation()
    assert.equal((await s.report(s.token, s.dead.id, s.dead.leaseToken, events)).status, 200)
    assert.equal((await s.runs.get(s.accountId, s.dead.id as RunId))?.state, 'failed', JSON.stringify(events))
    assert.equal((await s.shown()).runs.at(-1)?.continued, undefined)
    assert.deepEqual(await s.claim(s.token), [])
    assert.equal((await s.send({ message: 'Hello?' })).resumeSessionId, AGENT_SESSION)
  }
})

test('a run stopped before its computer says the conversation is gone stays stopped, and the next message starts fresh', async () => {
  const s = await withDeadConversation()
  await s.runs.stop(s.accountId, s.dead.id as RunId)
  assert.equal((await s.report(s.token, s.dead.id, s.dead.leaseToken, [GONE])).status, 200)
  assert.equal((await s.runs.get(s.accountId, s.dead.id as RunId))?.state, 'stopped')
  assert.equal((await s.send({ message: 'Which city?' })).resumeSessionId, undefined)
})

test('a conversation continued from its text on the same computer gets no older file sent over its folder', async () => {
  const s = await withNotes()
  const data = await s.files.put(s.accountId, { name: 'data.csv', body: new TextEncoder().encode('a,b'), source: 'upload', idempotencyKey: 'data' })
  await s.end(await s.send({ message: 'Read it', inputs: [{ fileId: data.id, path: 'inputs/data.csv' }] }), [{ type: 'failed', error: 'overloaded' }])
  const dead = await s.send({ message: 'Go on' })
  assert.deepEqual([dead.resumeSessionId, dead.inputs], [AGENT_SESSION, []])
  await s.report(s.token, dead.id, dead.leaseToken, [GONE])
  const again = await s.taken()
  assert.deepEqual([again.resumeSessionId, again.inputs], [undefined, []])
})

test('a follow-up on another computer gets the files of earlier turns at their latest version, the run does not claim the person attached them, and staying on a computer sends nothing', async () => {
  const s = await withNotes()
  const desk = await s.pair(s.accountId, 'Desk')
  const put = (name: string, text: string) => s.files.put(s.accountId, { name, body: new TextEncoder().encode(text), source: 'upload', idempotencyKey: `${name}:${text}` })
  const save = async (spec: RunSpec, token: string, path: string, text: string) => {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', path)
    form.set('file', new Blob([text]), path)
    const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
    assert.equal(res.status, 200)
    return ((await res.json()) as { fileId: string }).fileId
  }
  const read = async (spec: RunSpec, token: string) => Object.fromEntries(await Promise.all(spec.inputs.map(async f => {
    const res = await s.request('GET', `/api/runner/runs/${spec.id}/inputs/${f.fileId}`, { token })
    return [f.path, res.status === 200 ? await res.text() : res.status] as const
  })))
  const data = await put('data.csv', 'a,b')
  const first = await s.send({ message: 'Write the brief', inputs: [{ fileId: data.id, path: 'inputs/data.csv' }] })
  await s.end(first, [{ type: 'done', text: 'ok', files: [await save(first, s.token, 'brief.md', 'long')] }])
  const second = await s.send({ message: 'Longer' })
  assert.deepEqual(second.inputs, [])
  await s.end(second, [{ type: 'done', text: 'ok', files: [await save(second, s.token, 'brief.md', 'longer')] }])

  const broken = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Shorten it', machineId: desk.machineId })
  const [cut] = await s.claim(desk.token)
  await s.report(desk.token, broken.id, cut?.leaseToken ?? '', [{ seq: 1, type: 'failed', error: 'no network' }])
  const extra = await put('extra.csv', 'c')
  const run = await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Shorten it', machineId: desk.machineId, inputs: [{ fileId: extra.id, path: 'inputs/extra.csv' }] })
  const [moved] = await s.claim(desk.token)
  if (!moved) throw new Error('nothing claimed')
  assert.deepEqual(await read(moved, desk.token), { 'inputs/extra.csv': 'c', 'brief.md': 'longer', 'inputs/data.csv': 'a,b' })
  assert.match(moved.prompt, /this request are in this folder: inputs\/extra\.csv\.\nFiles from earlier in this conversation are in this folder too: brief\.md, inputs\/data\.csv\.\n/)
  assert.deepEqual((await s.runs.get(s.accountId, run.id))?.inputs.map(f => f.path), ['inputs/extra.csv'])
  s.platform.clock.advance(21_000)
  const [resent] = await s.claim(desk.token)
  assert.deepEqual(resent?.inputs, moved.inputs)
  await s.report(desk.token, run.id, resent?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000041' }, { seq: 2, type: 'done', text: 'ok' }])
  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Thanks', machineId: desk.machineId })
  assert.deepEqual((await s.claim(desk.token))[0]?.inputs, [])
})

test('a follow-up on another computer gets template.json with the document it belongs to, though the earlier run does not show it', async () => {
  const s = await withNotes()
  const desk = await s.pair(s.accountId, 'Desk')
  const first = await s.send({ message: 'Write the memo' })
  const saved: string[] = []
  for (const path of ['report.md', 'template.json']) {
    const form = new FormData()
    form.set('leaseToken', first.leaseToken)
    form.set('path', path)
    form.set('file', new Blob(['{}']), path)
    const res = await s.app.request(`/api/runner/runs/${first.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: form })
    saved.push(((await res.json()) as { fileId: string }).fileId)
  }
  await s.end(first, [{ type: 'done', text: 'ok', files: saved }])
  assert.deepEqual((await s.runs.get(s.accountId, first.id))?.files.map(f => f.path), ['report.md'])
  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Shorten it', machineId: desk.machineId })
  assert.deepEqual((await s.claim(desk.token))[0]?.inputs.map(f => f.path).toSorted(), ['report.md', 'template.json'])
})

test('a result under a name that starts with a dot is refused, so it reaches no other computer of the conversation', async () => {
  const s = await withNotes()
  const desk = await s.pair(s.accountId, 'Desk')
  const spec = await s.send({ message: 'Write the brief' })
  const save = async (path: string) => {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', path)
    form.set('file', new Blob(['x']), 'x')
    const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: form })
    return { status: res.status, body: (await res.json()) as { fileId?: string } }
  }
  const tried = [await save('brief.md'), await save('.hidden'), await save('.hidden/notes.md'), await save('notes/.hidden/a.md')]
  await s.end(spec, [{ type: 'done', text: 'ok', files: tried.flatMap(t => t.body.fileId ?? []) }])
  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Shorten it', machineId: desk.machineId })
  const [moved] = await s.claim(desk.token)
  assert.deepEqual([tried.map(t => t.status), moved?.inputs.map(f => f.path)], [[200, 400, 400, 400], ['brief.md']])
  await assert.rejects(s.start(s.accountId, { sessionId: 'ses-dots', inputs: [{ fileId: tried[0]?.body.fileId as FileId, path: '.hidden/a.md' }] }), { code: 'invalid_input' })
})

test('a fresh session gets the whole conversation before the run it runs again, also when the person sent the same words before', async () => {
  const s = await withNotes()
  await s.end(await s.send({ message: 'Continue' }), [{ type: 'done', text: 'Part one.' }])
  const second = await s.send({ message: 'Continue' })
  await s.end(second, [{ type: 'done', text: 'Part two.' }])
  await s.runs.rerun(s.accountId, second.id as RunId, { startedBy: s.accountId })
  const third = await s.taken()
  await s.report(s.token, third.id, third.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.runs.rerun(s.accountId, third.id as RunId, { startedBy: s.accountId })
  assert.match((await s.taken()).prompt, /Person: Continue\nYou: Part one\.\n\nContinue$/)
})

test('sources from a run that ended before the agent said anything are sent with the next message', async () => {
  const s = await withNotes()
  await s.end(await s.send({ sources: ['brief'], message: 'Read the brief' }), [{ type: 'failed', error: 'rate limited' }])
  const next = await s.send({ message: 'Try now' })
  assert.equal(next.resumeSessionId, AGENT_SESSION)
  assert.match(next.prompt, /AMBER/)
  assert.ok(!next.prompt.includes('changed since'))
})

test('a conversation that starts a fresh agent session sends every source of its earlier turns', async () => {
  const s = await withNotes()
  await s.end(await s.send({ sources: ['brief'], message: 'Read the brief' }))
  const second = await s.send({ sources: ['prices'], message: 'Add the price' })
  await s.report(s.token, second.id, second.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.runs.rerun(s.accountId, second.id as RunId, { startedBy: s.accountId })
  const fresh = await s.taken()
  assert.equal(fresh.resumeSessionId, undefined)
  assert.match(fresh.prompt, /AMBER[^]*The price is 40\./)
  assert.ok(!fresh.prompt.includes('changed since'))
})

test('run again, an answer and a follow-up go to another computer of the same account when the one asked for was removed, never to another account’s', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const gone = await s.pair(accountId, 'Old laptop')
  const run = await s.start(accountId, { sessionId: 'ses-moved', machineId: gone.machineId })
  const [spec] = await s.claim(gone.token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(gone.token, run.id, spec.leaseToken, [{ seq: 1, type: 'question', text: 'Năm nào?' }])
  assert.equal(await s.machines.revoke(accountId, gone.machineId), true)
  const stranger = await s.pair(newAccount(), 'Stranger')

  const answered = await s.runs.answer(accountId, run.id, { startedBy: accountId, text: '2025', requestId: 'moved-answer' })
  assert.deepEqual([answered.state, answered.requestedMachineId, answered.queuedCause], ['queued', null, 'no_computer'])
  assert.match(answered.queuedReason ?? '', /^No computer is connected yet\./)
  assert.deepEqual(await s.claim(stranger.token), [])
  const next = await s.pair(accountId, 'New laptop')
  const [taken] = await s.claim(next.token)
  assert.equal(taken?.id, answered.id)
  await s.report(next.token, answered.id, taken?.leaseToken ?? '', [{ seq: 1, type: 'failed', error: 'x' }])

  const again = await s.runs.rerun(accountId, answered.id, { startedBy: accountId, requestId: 'moved-rerun' })
  assert.equal(again.state, 'queued')
  const [rerun] = await s.claim(next.token)
  assert.equal(rerun?.id, again.id)
  await s.report(next.token, again.id, rerun?.leaseToken ?? '', [{ seq: 1, type: 'done', text: 'Xong.' }])

  const followUp = await s.start(accountId, { sessionId: 'ses-moved', requestId: 'moved-follow', machineId: gone.machineId })
  assert.deepEqual([followUp.state, followUp.requestedMachineId], ['queued', null])
  const foreign = await s.start(accountId, { sessionId: 'ses-foreign', requestId: 'moved-foreign', machineId: stranger.machineId })
  assert.equal(foreign.requestedMachineId, null)
  assert.deepEqual(await s.claim(stranger.token), [])
  assert.deepEqual((await s.claim(next.token)).map(r => r.id).toSorted(), [followUp.id, foreign.id].toSorted())
})

test('a run waiting for a computer that gets removed moves to the account’s other computers and says so, and a lost run is left alone', async () => {
  const s = await setup()
  const accountId = newAccount()
  const kept = await s.pair(accountId, 'Desk')
  const removed = await s.pair(accountId, 'Laptop')
  const lost = await s.start(accountId, { sessionId: 'ses-lost-left', machineId: removed.machineId })
  const [lostSpec] = await s.claim(removed.token)
  if (!lostSpec) throw new Error('nothing claimed')
  await s.report(removed.token, lost.id, lostSpec.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, lost.id))?.state, 'lost')

  const waiting = await s.start(accountId, { sessionId: 'ses-retarget', machineId: removed.machineId })
  assert.equal(waiting.queuedCause, 'chosen_offline')
  assert.deepEqual(await s.claim(kept.token), [])
  await s.machines.revoke(accountId, removed.machineId)
  s.platform.clock.advance(61_000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  const moved = await s.runs.get(accountId, waiting.id)
  assert.deepEqual([moved?.state, moved?.requestedMachineId, moved?.queuedCause], ['queued', null, 'chosen_offline'])
  assert.match(moved?.queuedReason ?? '', /^“Desk” is offline\./)
  assert.equal((await s.record(accountId, 'agentRuns', waiting.id))?.['requestedMachine'], null)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, waiting.id))?.queuedCause, 'chosen_offline')
  assert.equal((await s.runs.get(accountId, lost.id))?.state, 'lost')

  const [spec] = await s.claim(kept.token)
  assert.equal(spec?.id, waiting.id)
  assert.equal((await s.runs.get(accountId, lost.id))?.state, 'lost')
})

test('stop: a queued run stops at once, a running one waits for the runner to confirm', async () => {
  const s = await setup()
  const accountId = newAccount()
  const queued = await s.start(accountId)
  assert.equal((await s.runs.stop(accountId, queued.id))?.state, 'stopped')
  const session = await s.record(accountId, 'agentSessions', queued.sessionId)
  assert.deepEqual(((session?.['activities'] ?? []) as Array<{ type: string; signal?: string }>).map(a => [a.type, a.signal ?? null]), [['prompt', null], ['response', 'stop']])

  const { token } = await s.pair(accountId)
  const run = await s.start(accountId)
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  assert.equal((await s.runs.stop(accountId, run.id))?.state, 'stopping')
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['state'], 'stopping')
  assert.deepEqual(await s.poll(token, [run.id]), [{ type: 'stop', runId: run.id }])
  const post = await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'text', text: 'x' }])
  assert.deepEqual(await post.json(), { stop: true })
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'stopping')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'stopped')
})

test('a lease that expires while stopping is named as lost while stopping, and a return finishes the stop', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [])
  await s.runs.stop(accountId, spec.id)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const lost = await s.runs.get(accountId, spec.id)
  assert.deepEqual([lost?.state, lost?.lostWhile, lost?.stopRequested], ['lost', 'stopping', true])
  const back = await s.report(token, spec.id, spec.leaseToken, [])
  assert.deepEqual(await back.json(), { stop: true })
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'stopped' }])
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'stopped')
})

test('a stop asked after contact was lost reaches the computer when it reports again, and the job ends as stopped', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, spec.id))?.lostWhile, 'running')
  const asked = await s.runs.stop(accountId, spec.id)
  assert.deepEqual([asked?.state, asked?.lostWhile, asked?.stopRequested], ['lost', 'stopping', true])
  const back = await s.report(token, spec.id, spec.leaseToken, [])
  assert.deepEqual(await back.json(), { stop: true })
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'stopped' }])
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'stopped')
})

test('a question ends the run as waiting_input, and the answer is a new run that resumes the agent’s session', async () => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [
    { seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000001' },
    { seq: 2, type: 'question', text: 'Năm nào?' },
  ])
  const asked = await s.runs.get(accountId, spec.id)
  assert.deepEqual([asked?.state, asked?.question], ['waiting_input', 'Năm nào?'])
  const session = await s.record(accountId, 'agentSessions', asked?.sessionId ?? '')
  assert.equal(((session?.['activities'] ?? []) as Array<{ type: string }>).at(-1)?.type, 'elicitation')
  assert.equal(session?.['sessionId'], 'b5a0c2d4-0000-4000-8000-000000000001')

  const answer = await s.runs.answer(accountId, spec.id, { startedBy: accountId, text: '2025', requestId: 'ans-1' })
  assert.notEqual(answer.id, spec.id)
  assert.equal((await s.runs.answer(accountId, spec.id, { startedBy: accountId, text: '2025', requestId: 'ans-1' })).id, answer.id)
  const [next] = await s.claim(token)
  assert.equal(next?.id, answer.id)
  assert.equal(next?.resumeSessionId, 'b5a0c2d4-0000-4000-8000-000000000001')
  assert.match(next?.prompt ?? '', /\n---\n\n2025$/)
  const late = await s.report(token, spec.id, spec.leaseToken, [{ seq: 3, type: 'done', text: 'late' }])
  assert.equal(late.status, 409)
  await assert.rejects(s.runs.answer(accountId, spec.id, { startedBy: accountId, text: 'again', requestId: 'ans-2' }), { code: 'run_superseded' })
})

test('done settles once: the work item gets the result, the session is updated, and each consumer gets one outbox message', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { issueId: 'MKT-1', sessionId: 'ses-done' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const finish = [
    { seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000001' },
    { seq: 2, type: 'step', id: 't1', tool: 'Read', label: 'Read inputs/brief.md', detail: '' },
    { seq: 3, type: 'stepDone', id: 't1', ok: true },
    { seq: 4, type: 'plan', items: [{ text: 'Đọc', state: 'completed' }] },
    { seq: 5, type: 'text', text: 'Xong rồi.' },
    { seq: 6, type: 'done', text: 'Xong rồi.', files: [], costUsd: 0.01, durationMs: 900, tokens: { total: { haiku: { fresh: 5, cached: 11, written: 13, output: 7 } } } },
  ]
  assert.deepEqual(await (await s.report(token, run.id, spec.leaseToken, finish)).json(), {})
  const changed = (await s.changes(accountId)).length
  assert.equal((await s.report(token, run.id, spec.leaseToken, finish)).status, 200)
  assert.equal((await s.changes(accountId)).length, changed)

  const view = await s.runs.get(accountId, run.id)
  assert.deepEqual([view?.state, view?.text, view?.files, view?.costUsd], ['done', 'Xong rồi.', [], 0.01])
  const comment = await s.record(accountId, 'activity', `act-${run.id}`)
  assert.deepEqual([comment?.['issue'], comment?.['kind'], comment?.['who'], comment?.['text'], comment?.['session']], ['MKT-1', 'comment', 'legan', 'Xong rồi.', 'ses-done'])
  const session = await s.record(accountId, 'agentSessions', 'ses-done')
  assert.deepEqual(((session?.['activities'] ?? []) as Array<{ type: string; action?: { state: string } }>).map(a => [a.type, a.action?.state ?? null]), [
    ['prompt', null],
    ['action', 'done'],
    ['response', null],
  ])
  assert.deepEqual(session?.['plan'], [{ text: 'Đọc', state: 'completed' }])
  assert.deepEqual(((session?.['runs'] ?? []) as Array<{ state: string }>).map(r => r.state), ['done'])
  const rows = await s.outbox()
  assert.deepEqual(rows.map(r => [r.topic, r.key]), SETTLED_TOPICS.map(topic => [topic, run.id]))
  assert.deepEqual(rows[0]?.payload, { runId: run.id, accountId, sessionId: 'ses-done', state: 'done', issueId: 'MKT-1', documentId: null, converts: false })
  const unknown = await s.start(accountId, { sessionId: 'ses-files' })
  const [other] = await s.claim(token)
  const refused = await s.report(token, unknown.id, other?.leaseToken ?? '', [{ seq: 1, type: 'done', text: 'x', files: [newId('file')] }])
  assert.equal(await errorCode(refused), 'unknown_file')
})

test('the final answer keeps the id of the thought it replaces, so a screen keeps the text it already shows', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { sessionId: 'ses-keep' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const activities = async () => ((await s.record(accountId, 'agentSessions', 'ses-keep'))?.['activities'] ?? []) as Array<{ id: string; type: string; body?: string }>
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'Hợp đồng có ba điều khoản.' }])
  const live = (await activities()).find(a => a.type === 'thought')
  assert.equal(live?.body, 'Hợp đồng có ba điều khoản.')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 3, type: 'done', text: 'Hợp đồng có ba điều khoản.' }])
  const ended = await activities()
  assert.deepEqual(ended.filter(a => a.type !== 'prompt').map(a => [a.id, a.type]), [[live?.id, 'response']])

  const other = await s.runs.rerun(accountId, run.id, { startedBy: accountId, requestId: 'keep-2' })
  const [next] = await s.claim(token)
  if (!next) throw new Error('nothing claimed')
  await s.report(token, other.id, next.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'Đang đọc.' }, { seq: 3, type: 'done', text: 'Xong.' }])
  assert.deepEqual((await activities()).filter(a => a.type === 'response').map(a => a.id), [live?.id, `${other.id}-end`])
})

test('the prompt and the session run carry the requestId the browser sent, so a screen can match them to what it drew before the server answered', async () => {
  const s = await setup()
  const accountId = newAccount()
  const run = await s.start(accountId, { sessionId: 'ses-req', requestId: 'req-match-1' })
  const session = await s.record(accountId, 'agentSessions', 'ses-req')
  const prompt = ((session?.['activities'] ?? []) as Array<Record<string, unknown>>).find(a => a['type'] === 'prompt')
  assert.deepEqual([prompt?.['id'], prompt?.['requestId']], [`${run.id}-ask`, 'req-match-1'])
  const summary = ((session?.['runs'] ?? []) as Array<Record<string, unknown>>).find(r => r['id'] === run.id)
  assert.equal(summary?.['requestId'], 'req-match-1')
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['requestId'], 'req-match-1')
  assert.equal(run.requestId, 'req-match-1')

  const bare = await s.start(accountId, { sessionId: 'ses-bare' })
  const plain = await s.record(accountId, 'agentSessions', 'ses-bare')
  assert.equal('requestId' in (((plain?.['activities'] ?? []) as Array<Record<string, unknown>>)[0] ?? {}), false)
  assert.equal('requestId' in (((plain?.['runs'] ?? []) as Array<Record<string, unknown>>)[0] ?? {}), false)
  assert.equal(bare.requestId, null)
})

test('a browser cannot write a run record or the server-owned parts of a session', async () => {
  const s = await setup()
  const accountId = newAccount()
  const run = await s.start(accountId, { sessionId: 'ses-own' })
  const [toRun, toSession] = await s.records.mutate(accountId, 'browser', [
    { mutationId: 'b-1', collection: 'agentRuns', id: run.id, op: 'patch', data: { state: 'done' } },
    { mutationId: 'b-2', collection: 'agentSessions', id: 'ses-own', op: 'patch', data: { runs: [] } },
  ])
  assert.equal(toRun?.status, 'refused')
  assert.equal(toSession?.status, 'refused')
  const title = await s.records.mutate(accountId, 'browser', [{ mutationId: 'b-3', collection: 'agentSessions', id: 'ses-own', op: 'patch', data: { title: 'Hợp đồng' } }])
  assert.equal(title[0]?.status, 'applied')
})

test('every log line about a run names the run, the account and the computer, and no lease token or prompt', async () => {
  const s = await setup()
  const { accountId, token, machineId, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'ok', files: [] }])
  const lines = s.platform.logs.filter(l => typeof l['event'] === 'string' && (l['event'] as string).startsWith('runs.'))
  assert.ok(lines.length >= 3)
  for (const line of lines) {
    assert.equal(line['runId'], spec.id)
    assert.equal(line['accountId'], accountId)
    if (line['event'] !== 'runs.queued') assert.equal(line['machineId'], machineId)
  }
  const all = JSON.stringify(s.platform.logs)
  assert.ok(!all.includes(spec.leaseToken))
  assert.ok(!all.includes('Tóm tắt hợp đồng'))
  const id: RunId = spec.id
  assert.ok(id)
})

test('the runner downloads only its run’s inputs, and a result file uploads once and reaches the account', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const accountId = browser.accountId
  const { token } = await s.pair(accountId)
  const brief = await s.files.put(accountId, { name: 'brief.md', body: new TextEncoder().encode('thuê văn phòng'), source: 'upload' })
  const elsewhere = await s.files.put(accountId, { name: 'other.md', body: new TextEncoder().encode('khác'), source: 'upload' })
  const run = await s.start(accountId, { issueId: 'MKT-7', inputs: [{ fileId: brief.id, path: 'inputs/brief.md' }] })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  assert.deepEqual(spec.inputs, [{ fileId: brief.id, path: 'inputs/brief.md', sha256: brief.sha256, size: brief.size }])
  const got = await s.request('GET', `/api/runner/runs/${run.id}/inputs/${brief.id}`, { token })
  assert.equal(got.status, 200)
  assert.equal(await got.text(), 'thuê văn phòng')
  assert.equal((await s.request('GET', `/api/runner/runs/${run.id}/inputs/${elsewhere.id}`, { token })).status, 404)

  const send = (path: string, text: string, lease = spec.leaseToken) => {
    const form = new FormData()
    form.set('leaseToken', lease)
    form.set('path', path)
    form.set('file', new Blob([text]), path.split('/').at(-1) ?? path)
    return s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  }
  const first = (await (await send('summary.md', 'Tóm tắt')).json()) as { fileId: string }
  const again = (await (await send('summary.md', 'Tóm tắt')).json()) as { fileId: string }
  assert.equal(again.fileId, first.fileId)
  assert.equal((await send('../escape.md', 'x')).status, 400)
  assert.equal((await send('summary.md', 'x', 'lease_wrong')).status, 409)
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Đã tóm tắt.', files: [first.fileId] }])
  const done = await s.runs.get(accountId, run.id)
  assert.deepEqual(done?.files, [{ fileId: first.fileId, path: 'summary.md' }])
  const comment = await s.record(accountId, 'activity', `act-${run.id}`)
  assert.deepEqual(comment?.['attach'], [{ fileId: first.fileId, path: 'summary.md', name: 'summary.md' }])
  const download = await s.app.request(`/api/files/${first.fileId}`, { headers: browser.headers })
  assert.equal(download.status, 200)
  assert.equal(await download.text(), 'Tóm tắt')
  assert.equal((await s.request('GET', `/api/runner/runs/${run.id}/inputs/${brief.id}`, { token })).status, 404)
})

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

test('a result file streams in and answers with its sha256; a hint for bytes already sent skips storing them, and a hint that matches nothing stores the bytes under their real sha256', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { issueId: 'MKT-7' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const stored = () => s.platform.logs.filter(l => l['event'] === 'runs.artifact_saved' && l['runId'] === run.id).length
  const send = async (path: string, text: string, hint?: string) => {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', path)
    if (hint) form.set('sha256', hint)
    form.set('file', new Blob([text]), path)
    const res = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
    assert.equal(res.status, 200)
    return (await res.json()) as { fileId: string; sha256: string }
  }
  const first = await send('report.md', 'Bản một', sha('Bản một'))
  assert.equal(first.sha256, sha('Bản một'))
  const before = stored()
  assert.deepEqual(await send('report.md', 'Bản một', sha('Bản một')), first)
  assert.deepEqual(await send('report.md', 'Bản một'), first)
  assert.equal(stored(), before + 1, 'a hinted resend is not read; an unhinted one is, and ends as the file that is there')
  const lied = await send('report.md', 'Bản hai', sha('Bản ba'))
  assert.equal(lied.sha256, sha('Bản hai'))
  assert.notEqual(lied.fileId, first.fileId)
  assert.deepEqual(await send('report.md', 'Bản hai', sha('Bản hai')), lied)
  assert.equal((await s.files.meta(accountId, lied.fileId as FileId))?.sha256, sha('Bản hai'))
})

const cutHead = (lease: string) => `--BB\r\nContent-Disposition: form-data; name="leaseToken"\r\n\r\n${lease}\r\n--BB\r\nContent-Disposition: form-data; name="path"\r\n\r\ncut.bin\r\n--BB\r\nContent-Disposition: form-data; name="file"; filename="cut.bin"\r\n\r\n`

async function artifactRoute() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { issueId: 'MKT-7' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const post = (body: string | ReadableStream) => s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'multipart/form-data; boundary=BB' }, body, duplex: 'half' } as RequestInit)
  const onDisk = () => readdirSync(s.platform.config.filesDir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)
  return { lease: spec.leaseToken, post, onDisk }
}

test('a result upload that is cut off gets an answer the runner retries, and the server keeps serving', async () => {
  const { lease, post, onDisk } = await artifactRoute()
  assert.equal((await post(`${cutHead(lease)}no closing boundary`)).status, 503)
  assert.ok([503, 409].includes((await post(`${cutHead('lease_wrong')}no closing boundary`)).status))
  const second = `\r\n--BB\r\nContent-Disposition: form-data; name="more"; filename="more.bin"\r\n\r\n`
  assert.equal((await post(`${cutHead(lease)}whole${second}no closing boundary`)).status, 503)
  assert.equal((await post(`${cutHead(lease)}whole\r\n--BB--\r\n`)).status, 200)
  for (const end = Date.now() + 3000; onDisk().length > 1 && Date.now() < end;) await new Promise(ok => setTimeout(ok, 25))
  assert.equal(onDisk().length, 1)
})

test('a result upload whose connection drops midway leaves no partial file', async () => {
  const { lease, post, onDisk } = await artifactRoute()
  let sent = 0
  let peak = 0
  const dropped = await post(new ReadableStream({
    async pull(controller) {
      if (sent === 0) controller.enqueue(new TextEncoder().encode(cutHead(lease)))
      if (++sent > 40) return controller.error(new Error('the connection dropped'))
      controller.enqueue(new Uint8Array(64 * 1024))
      peak = Math.max(peak, onDisk().length)
      await new Promise(ok => setTimeout(ok, 10))
    },
  }))
  assert.equal(dropped.status, 503)
  assert.equal(peak, 1, 'the upload was being written when it dropped')
  for (const end = Date.now() + 3000; onDisk().length && Date.now() < end;) await new Promise(ok => setTimeout(ok, 25))
  assert.deepEqual(onDisk(), [])
})

test('a Word, PowerPoint, Excel or PDF input comes with the text Legan read from it, which the agent can open', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const docx = await s.files.put(accountId, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
  const xlsx = await s.files.put(accountId, { name: 'budget.xlsx', body: fixture('budget.xlsx'), source: 'upload' })
  const notes = await s.files.put(accountId, { name: 'notes.txt', body: fixture('notes.txt'), source: 'upload' })
  await areRead(s, accountId, [docx, xlsx, notes])
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'p1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Q1', files: [{ id: xlsx.id, name: 'budget.xlsx', usedByLegan: true }] } }])
  const run = await s.start(accountId, { sessionId: 'ses-office', projectId: 'prj-1', inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }, { fileId: notes.id, path: 'inputs/notes.txt' }] })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  assert.deepEqual(spec.inputs.map(i => i.path), ['inputs/report.docx', 'inputs/notes.txt', 'inputs/budget.xlsx', 'inputs/report.docx.txt', 'inputs/budget.xlsx.txt'])
  assert.match(spec.prompt, /in this folder: inputs\/report\.docx, inputs\/notes\.txt, inputs\/budget\.xlsx, inputs\/report\.docx\.txt, inputs\/budget\.xlsx\.txt\.\nEach file ending in \.txt next to a Word, PowerPoint, Excel or PDF file/)
  const copy = async (path: string) => {
    const input = spec.inputs.find(i => i.path === path)
    const res = await s.request('GET', `/api/runner/runs/${run.id}/inputs/${input?.fileId}`, { token })
    assert.equal(res.status, 200)
    return res.text()
  }
  const docText = await s.files.text(accountId, docx.id)
  assert.equal(await copy('inputs/report.docx.txt'), docText?.lines.map(l => l.text).join('\n') + '\n')
  const sheet = await s.files.text(accountId, xlsx.id)
  const first = sheet?.lines[0]
  assert.ok((await copy('inputs/budget.xlsx.txt')).startsWith(`[${first?.sheet}, row ${first?.row}] ${first?.text}\n`))

  const again = await s.start(accountId, { sessionId: 'ses-office-2', inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }] })
  const [second] = await s.claim(token, [spec.id])
  assert.equal(second?.id, again.id)
  assert.equal(second?.inputs.find(i => i.path === 'inputs/report.docx.txt')?.fileId, spec.inputs.find(i => i.path === 'inputs/report.docx.txt')?.fileId)
  for (const input of spec.inputs) {
    const meta = await s.files.meta(accountId, input.fileId)
    assert.deepEqual([input.path, input.sha256, input.size], [input.path, meta?.sha256, meta?.size])
  }
})

test('each run view carries the sources that run was started with, not the conversation’s', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'd1', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Ghi chú khách hàng', body: [] } },
    { mutationId: 'd2', collection: 'documents', id: 'doc-2', op: 'put', data: { title: 'Bảng giá', body: [] } },
  ])
  const first = await s.start(accountId, { sessionId: 'ses-src', sources: ['doc-1', 'MKT-1'] })
  await s.runs.stop(accountId, first.id)
  const second = await s.start(accountId, { sessionId: 'ses-src', sources: ['doc-2'] })
  await s.runs.stop(accountId, second.id)
  const plain = await s.start(accountId, { sessionId: 'ses-src' })
  assert.deepEqual([first.sources, second.sources, plain.sources], [['doc-1', 'MKT-1'], ['doc-2'], []])
  assert.deepEqual((await s.runs.get(accountId, first.id))?.sources, ['doc-1', 'MKT-1'])
  assert.deepEqual((await s.runs.get(accountId, second.id))?.sources, ['doc-2'])
})

test('each input records whether Legan could read its text when the run was sent, and the runner gets only file ids, paths and the bytes’ sha and size', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const docx = await s.files.put(accountId, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
  const broken = await s.files.put(accountId, { name: 'broken.docx', body: fixture('report.docx').subarray(0, 5000), source: 'upload' })
  const strange = await s.files.put(accountId, { name: 'old.doc', body: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(504)]), source: 'upload' })
  await areRead(s, accountId, [docx, broken, strange])
  const run = await s.start(accountId, { sessionId: 'ses-read', inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }, { fileId: broken.id, path: 'inputs/broken.docx' }, { fileId: strange.id, path: 'inputs/old.doc' }] })
  const expected = [
    ['inputs/report.docx', (await s.files.meta(accountId, docx.id))?.text.status],
    ['inputs/broken.docx', (await s.files.meta(accountId, broken.id))?.text.status],
    ['inputs/old.doc', (await s.files.meta(accountId, strange.id))?.text.status],
    ['inputs/report.docx.txt', undefined],
  ]
  assert.deepEqual(expected.map(([, status]) => status), ['ok', 'failed', 'unsupported', undefined])
  assert.deepEqual(run.inputs.map(i => [i.path, i.text]), expected)
  assert.deepEqual((await s.runs.get(accountId, run.id))?.inputs.map(i => [i.path, i.text]), expected)
  const [spec] = await s.claim(token)
  assert.deepEqual(spec?.inputs.map(i => Object.keys(i).toSorted()), expected.map(() => ['fileId', 'path', 'sha256', 'size']))
})

test('a run is told which of its files has a text copy that is not complete, and the copy holds only the text of the file', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const partly = await new JSZip().file('word/document.xml', '<w:document><w:body><w:p><w:t>first</w:t></w:p><w:p><w:t>words').generateAsync({ type: 'uint8array' })
  const lease = await s.files.put(accountId, { name: 'lease.docx', body: partly, source: 'upload' })
  const report = await s.files.put(accountId, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
  await areRead(s, accountId, [lease, report])
  await s.start(accountId, { sessionId: 'ses-partly', inputs: [{ fileId: lease.id, path: 'inputs/lease.docx' }, { fileId: report.id, path: 'inputs/report.docx' }] })
  const [spec] = await s.claim(token)
  assert.match(spec?.prompt ?? '', /could not read a part of these files, so their text copies are not complete: inputs\/lease\.docx\. Open/)
  assert.doesNotMatch(spec?.prompt ?? '', /text copies end early/)
  const copy = spec?.inputs.find(input => input.path === 'inputs/lease.docx.txt')
  assert.ok(copy)
  assert.deepEqual((await s.files.text(accountId, copy.fileId as FileId))?.lines, [{ text: 'first' }])
})

const areRead = async (s: Setup, accountId: AccountId, listed: readonly { id: FileId }[]) => {
  for (const { id } of listed) assert.notEqual((await s.files.text(accountId, id))?.status, 'waiting')
}

const holdStart = (t: TestContext, s: Setup) => {
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  const { promise: held, resolve: reached } = Promise.withResolvers<void>()
  t.after(() => release())
  const { firstRead } = s.files
  let looks = 0
  t.mock.method(s.files, 'firstRead', async (...asked: Parameters<typeof firstRead>) => {
    if (++looks === 1) {
      reached()
      await free
    }
    return firstRead(...asked)
  })
  return { held, release, looks: () => looks }
}

const waitingFile = async (s: Setup, accountId: AccountId) => {
  const node = process.execPath
  process.execPath = '/nowhere/node'
  try {
    const file = await s.files.put(accountId, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
    assert.equal((await s.files.text(accountId, file.id))?.status, 'waiting')
    return file
  } finally {
    process.execPath = node
  }
}
const NOT_READ = /could not read the text of these files right now, so they have no text copy: inputs\/report\.docx\./

test('a project reads finished uploads together and checks waiting and exported files in order', async t => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const put = async (owner: AccountId, input: Parameters<typeof s.files.put>[1]) => {
    const file = await s.files.put(owner, input)
    assert.equal((await s.files.text(owner, file.id))?.status, 'ok')
    return file
  }
  const upload = (owner: AccountId, name: string) => put(owner, { name, body: fixture('notes.txt'), source: 'upload' })
  const first = await upload(accountId, 'first.txt')
  const second = await put(accountId, { name: 'second.txt', body: fixture('notes.txt'), source: 'export', outside: false })
  const foreign = await upload(newAccount(), 'private.txt')
  const waiting = await waitingFile(s, accountId)
  const ready = await s.files.readyUploads(accountId, [first.id, waiting.id, second.id, first.id, newId('file'), foreign.id])
  assert.deepEqual([...ready.values()], [await s.files.meta(accountId, first.id)])
  const listed = [first, waiting, second, first]
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'add', collection: 'projects', id: 'library', op: 'put', data: { name: 'Library', files: listed } }])
  const one = t.mock.method(s.files, 'meta')
  const many = t.mock.method(s.files, 'readyUploads')
  const run = await s.start(accountId, { projectId: 'library' })
  assert.equal(many.mock.callCount(), 1)
  assert.deepEqual(one.mock.calls.map(call => call.arguments[1]), [waiting.id, second.id])
  assert.deepEqual(run.inputs.map(input => input.text), ['ok', 'unread', 'ok', 'ok'])
  const [spec] = await s.claim(token)
  assert.deepEqual(spec?.inputs.map(input => input.path), ['inputs/first.txt', 'inputs/report.docx', 'inputs/second.txt', 'inputs/first (2).txt'])
  assert.deepEqual(spec?.inputs.map(input => [input.fileId, input.sha256, input.size]), listed.map(file => [file.id, file.sha256, file.size]))
  assert.match(spec?.prompt ?? '', NOT_READ)
})

test('a run that starts while a file still waits to be read gets the file, and the agent reads that Legan could not read it right now', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const docx = await waitingFile(s, accountId)
  const run = await s.start(accountId, { sessionId: 'ses-waits', inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }] })
  assert.deepEqual(run.inputs.map(i => [i.path, i.text]), [['inputs/report.docx', 'unread']])
  const [spec] = await s.claim(token)
  assert.match(spec?.prompt ?? '', NOT_READ)
  assert.deepEqual(spec?.inputs.map(i => Object.keys(i).toSorted()), [['fileId', 'path', 'sha256', 'size']])
})

const partlyRead = () => new JSZip().file('word/document.xml', '<w:document><w:body><w:p><w:t>first</w:t></w:p><w:p><w:t>words').generateAsync({ type: 'uint8array' })
const PARTLY = /could not read a part of these files, so their text copies are not complete: inputs\/one\.docx\. Open/

async function startInLine(t: TestContext, s: Setup, accountId: AccountId, { name = 'report.docx', body = fixture('report.docx'), beside = [], requestId = 'in-line' }: { name?: string; body?: Uint8Array; beside?: { fileId: FileId; path: string }[]; requestId?: string } = {}) {
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  t.after(() => release())
  const { open } = s.platform.files
  t.mock.method(s.platform.files, 'open', (key: string) => Readable.from((async function* () {
    await free
    yield* open.call(s.platform.files, key)
  })(), { objectMode: false }))
  const docx = await s.files.put(accountId, { name, body, source: 'upload' })
  assert.equal(docx.text.status, 'waiting')
  const run = await s.start(accountId, { sessionId: 'ses-in-line', requestId, inputs: [...beside, { fileId: docx.id, path: `inputs/${name}` }] })
  assert.equal(run.inputs.find(input => input.fileId === docx.id)?.text, 'waiting')
  return { docx, run, release }
}

async function claimAfter(s: Setup, token: string, ms: number) {
  assert.deepEqual(await s.claim(token), [])
  s.platform.clock.advance(ms)
  assert.deepEqual(await s.claim(token), [])
  const [spec] = await s.claim(token)
  assert.ok(spec)
  return spec
}

const textsOf = async (s: Setup, accountId: AccountId, id: RunId) => (await s.runs.get(accountId, id))?.inputs.map(i => [i.path, i.text])

test('a run waits for the text of a file that is stored and still in line, and gets it', async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const { docx, run, release } = await startInLine(t, s, accountId)
  assert.deepEqual(await s.claim(token), [])
  release()
  await areRead(s, accountId, [docx])
  const spec = await claimAfter(s, token, 1000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [['inputs/report.docx', 'ok'], ['inputs/report.docx.txt', undefined]])
  assert.doesNotMatch(spec.prompt, NOT_READ)
})

test('a start that begins again leaves one run in one conversation, and answers its request once', async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const docx = await s.files.put(accountId, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
  await areRead(s, accountId, [docx])
  const { held, release } = holdStart(t, s)
  const start = s.start(accountId, { sessionId: 'ses-in-line', requestId: 'once', inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }] })
  await held
  const between = await s.start(accountId, { sessionId: 'ses-in-line', requestId: 'between' })
  const [spec] = await s.claim(token)
  assert.equal(spec?.id, between.id)
  assert.equal((await s.report(token, between.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Xong.', files: [] }])).status, 200)
  release()
  const run = await start
  assert.deepEqual(run.inputs.map(input => input.path), ['inputs/report.docx', 'inputs/report.docx.txt'])
  const again = await s.start(accountId, { sessionId: 'ses-in-line', requestId: 'once' })
  assert.equal(again.id, run.id)
  const { rows } = await s.platform.db.query<{ id: string; session_id: string }>('select id, session_id from runs_runs where account_id = $1 order by n', [accountId])
  assert.deepEqual(rows, [between, run].map(({ id }) => ({ id, session_id: 'ses-in-line' })))
  const conversations = (await s.records.snapshot(accountId)).records.filter(record => record.collection === 'agentSessions')
  assert.deepEqual(conversations.map(({ id }) => id), ['ses-in-line'])
  const given = await s.claim(token)
  assert.deepEqual(given.map(({ id }) => id), [run.id])
})

test('a file marked as someone else’s while a run is queued has a text copy with that mark', async t => {
  const s = await setup()
  const accountId = newAccount()
  await s.pair(accountId)
  const input = { name: 'letter.docx', body: fixture('report.docx'), source: 'export', idempotencyKey: 'letter' } as const
  const letter = await s.files.put(accountId, { ...input, outside: false })
  assert.equal((await s.files.text(accountId, letter.id))?.status, 'ok')
  const { held, release } = holdStart(t, s)
  const start = s.start(accountId, { sessionId: 'ses-in-line', inputs: [{ fileId: letter.id, path: 'inputs/letter.docx' }] })
  await held
  await s.files.put(accountId, { ...input, outside: true })
  release()
  const copy = (await start).inputs.find(file => file.path === 'inputs/letter.docx.txt')
  assert.ok(copy)
  assert.equal((await s.files.meta(accountId, copy.fileId))?.outside, true)
})

async function startWithSlowFiles(t: TestContext, body: Uint8Array = fixture('report.docx')) {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const read = await s.files.put(accountId, { name: 'budget.xlsx', body: fixture('budget.xlsx'), source: 'upload' })
  assert.equal((await s.files.text(accountId, read.id))?.status, 'ok')
  const { promise: free, resolve } = Promise.withResolvers<void>()
  const { open } = s.platform.files
  t.mock.method(s.platform.files, 'open', (key: string) => Readable.from((async function* () {
    await free
    yield* open.call(s.platform.files, key)
  })(), { objectMode: false }))
  const { answerMs } = s.files.limits
  s.files.limits.answerMs = 400
  t.after(() => {
    s.files.limits.answerMs = answerMs
    resolve()
  })
  const slow = await Promise.all(['one', 'two'].map(async name => ({ fileId: (await s.files.put(accountId, { name: `${name}.docx`, body, source: 'upload' })).id, path: `inputs/${name}.docx` })))
  const timeouts = t.mock.method(AbortSignal, 'timeout')
  const limits = () => timeouts.mock.calls.filter(call => call.arguments[0] === s.files.limits.answerMs).length
  return { s, accountId, token, slow, release: resolve, read: { fileId: read.id, path: 'inputs/budget.xlsx' }, limits }
}

const LATE = [['inputs/one.docx', 'waiting'], ['inputs/two.docx', 'waiting']]

test('a run whose files stay in line is queued at once, and after ten minutes the agent reads that they could not be read right now', { timeout: 10_000 }, async t => {
  const { s, accountId, token, slow, limits } = await startWithSlowFiles(t)
  const run = await s.start(accountId, { sessionId: 'ses-slow', inputs: slow })
  assert.deepEqual(run.inputs.map(i => [i.path, i.text]), LATE)
  assert.equal(limits(), 0)
  const spec = await claimAfter(s, token, 10 * 60_000)
  assert.match(spec.prompt, /could not read the text of these files right now, so they have no text copy: inputs\/one\.docx, inputs\/two\.docx\./)
})

test('a file that is read has its text copy also when the files before it are not read by the limit', { timeout: 10_000 }, async t => {
  const { s, accountId, slow, read } = await startWithSlowFiles(t)
  const run = await s.start(accountId, { sessionId: 'ses-mixed', inputs: [...slow, read] })
  assert.deepEqual(run.inputs.map(i => [i.path, i.text]), [...LATE, ['inputs/budget.xlsx', 'ok'], ['inputs/budget.xlsx.txt', undefined]])
})

test('a run that waits for many texts holds one of them at a time, and each file goes along with its copy', { timeout: 10_000 }, async t => {
  const { s, accountId, token, slow, read, release } = await startWithSlowFiles(t)
  s.files.limits.answerMs = 25_000
  const { text, put } = s.files
  const held: string[] = []
  t.mock.method(s.files, 'text', async (...asked: Parameters<typeof text>) => {
    held.push('text')
    return text(...asked)
  })
  t.mock.method(s.files, 'put', async (...given: Parameters<typeof put>) => {
    held.push('copy')
    return put(...given)
  })
  const run = await s.start(accountId, { sessionId: 'ses-one-at-a-time', inputs: [...slow, read] })
  assert.deepEqual(held, ['text', 'copy'])
  assert.deepEqual(await s.claim(token), [])
  release()
  for (const { fileId } of slow) assert.equal((await text(accountId, fileId))?.status, 'ok')
  await claimAfter(s, token, 1000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [
    ['inputs/one.docx', 'ok'], ['inputs/two.docx', 'ok'], ['inputs/budget.xlsx', 'ok'],
    ['inputs/budget.xlsx.txt', undefined], ['inputs/one.docx.txt', undefined], ['inputs/two.docx.txt', undefined],
  ])
  assert.deepEqual(held, ['text', 'copy', 'text', 'copy', 'text', 'copy'])
})

test('a run with a file that is read, one that is read while it waits and one that is not read in ten minutes counts each of them the same way', { timeout: 10_000 }, async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const body = await partlyRead()
  const put = async (name: string) => ({ fileId: (await s.files.put(accountId, { name: `${name}.docx`, body, source: 'upload' })).id, path: `inputs/${name}.docx` })
  const read = await put('read')
  assert.equal((await s.files.text(accountId, read.fileId))?.status, 'ok')
  const gates = new Map<string, PromiseWithResolvers<void>>()
  const gate = (id: string) => {
    const held = gates.get(id) ?? Promise.withResolvers<void>()
    gates.set(id, held)
    return held
  }
  t.after(() => gates.forEach(({ resolve }) => resolve()))
  const { open } = s.platform.files
  t.mock.method(s.platform.files, 'open', (key: string) => Readable.from((async function* () {
    await gate(key.split('/').at(-1) ?? '').promise
    yield* open.call(s.platform.files, key)
  })(), { objectMode: false }))
  const [soon, late] = [await put('soon'), await put('late')]
  const run = await s.start(accountId, { sessionId: 'ses-each-way', inputs: [read, soon, late] })
  assert.deepEqual(run.inputs.map(i => [i.path, i.text]), [['inputs/read.docx', 'ok'], ['inputs/soon.docx', 'waiting'], ['inputs/late.docx', 'waiting'], ['inputs/read.docx.txt', undefined]])
  gate(soon.fileId).resolve()
  assert.equal((await s.files.text(accountId, soon.fileId))?.damaged, true)
  const { prompt } = await claimAfter(s, token, 10 * 60_000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [
    ['inputs/read.docx', 'ok'], ['inputs/soon.docx', 'ok'], ['inputs/late.docx', 'unread'],
    ['inputs/read.docx.txt', undefined], ['inputs/soon.docx.txt', undefined],
  ])
  assert.match(prompt, /could not read a part of these files, so their text copies are not complete: inputs\/read\.docx, inputs\/soon\.docx\. Open/)
  assert.match(prompt, /could not read the text of these files right now, so they have no text copy: inputs\/late\.docx\./)
})

test('a start that has to look again, because another run came first, keeps its files as they are now', { timeout: 10_000 }, async t => {
  const { s, accountId, slow } = await startWithSlowFiles(t)
  const { held, release, looks } = holdStart(t, s)
  const start = s.start(accountId, { sessionId: 'ses-again', inputs: slow })
  await held
  const first = await s.start(accountId, { sessionId: 'ses-again', message: 'First' })
  await s.runs.stop(accountId, first.id)
  release()
  assert.deepEqual((await start).inputs.map(i => [i.path, i.text]), LATE)
  assert.equal(looks(), 3)
})

test('a run that waits for a file with a part that could not be read is told so', async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const { docx, run, release } = await startInLine(t, s, accountId, { name: 'one.docx', body: await partlyRead() })
  assert.deepEqual(await s.claim(token), [])
  release()
  await areRead(s, accountId, [docx])
  const { prompt } = await claimAfter(s, token, 1000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [['inputs/one.docx', 'ok'], ['inputs/one.docx.txt', undefined]])
  assert.match(prompt, PARTLY)
})

test('a run with a PDF that can’t be opened gets no line about a part of it', async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const { docx, run, release } = await startInLine(t, s, accountId, { name: 'form.pdf', body: Buffer.from(BROKEN_PDF) })
  assert.deepEqual(await s.claim(token), [])
  release()
  await areRead(s, accountId, [docx])
  const { prompt } = await claimAfter(s, token, 1000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [['inputs/form.pdf', 'failed']])
  assert.doesNotMatch(prompt, /could not read a part of these files/)
})

test('a file whose text comes after a run left without it is told with its mark to the next run', { timeout: 10_000 }, async t => {
  const { s, accountId, token, slow: [one], release } = await startWithSlowFiles(t, await partlyRead())
  assert.ok(one)
  const early = await s.start(accountId, { sessionId: 'ses-early', inputs: [one] })
  assert.deepEqual(early.inputs.map(i => [i.path, i.text]), [['inputs/one.docx', 'waiting']])
  const first = await claimAfter(s, token, 10 * 60_000)
  assert.doesNotMatch(first.prompt, PARTLY)
  s.files.limits.answerMs = 25_000
  release()
  assert.equal((await s.files.text(accountId, one.fileId))?.damaged, true)
  await s.start(accountId, { sessionId: 'ses-later', inputs: [one] })
  const [later] = await s.claim(token)
  assert.match(later?.prompt ?? '', PARTLY)
  assert.deepEqual(later?.inputs.map(i => i.path), ['inputs/one.docx', 'inputs/one.docx.txt'])
})

test('a file deleted while a run waits for its text is not named as one Legan could not read right now', async t => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const { docx, run } = await startInLine(t, s, accountId)
  assert.deepEqual(await s.claim(token), [])
  await s.files.remove(accountId, docx.id)
  const spec = await claimAfter(s, token, 1000)
  assert.deepEqual(await textsOf(s, accountId, run.id), [['inputs/report.docx', undefined]])
  assert.doesNotMatch(spec.prompt, NOT_READ)
  assert.deepEqual(spec.inputs.map(i => [i.path, i.sha256, i.size]), [['inputs/report.docx', undefined, undefined]])
})

test('a file that is read while a run starts goes along with its text copy when a computer takes the run, and is not named as not read', async () => {
  const s = await setup()
  const { meta } = s.files
  const alone = ['inputs/report.docx']
  const withCopy = ['inputs/report.docx', 'inputs/report.docx.txt']
  for (const [readAfter, queuedWith] of [[1, withCopy], [2, alone]] as const) {
    const accountId = newAccount()
    const { token } = await s.pair(accountId)
    const docx = await waitingFile(s, accountId)
    let looks = 0
    s.files.meta = async (account, id, options) => {
      const was = await meta(account, id, options)
      if (id === docx.id && ++looks === readAfter) {
        assert.equal(was?.text.status, 'waiting')
        s.platform.clock.advance(60_000)
        assert.equal((await s.files.text(account, id))?.status, 'ok')
      }
      return was
    }
    const run = await s.start(accountId, { sessionId: `ses-${readAfter}`, inputs: [{ fileId: docx.id, path: 'inputs/report.docx' }] }).finally(() => { s.files.meta = meta })
    assert.ok(looks >= readAfter)
    assert.deepEqual(run.inputs.map(i => i.path), queuedWith, `read after look ${readAfter}`)
    const [spec] = [...await s.claim(token), ...await s.claim(token)]
    assert.deepEqual([spec?.inputs.map(i => i.path), NOT_READ.test(spec?.prompt ?? '')], [withCopy, false], `read after look ${readAfter}`)
  }
})

const shape = (record: Record<string, unknown> | null | undefined) => [record?.['sources'], record?.['inputs']]

test('the synced run record carries the sources and inputs its run view has, through a rerun and an answer', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'd1', collection: 'documents', id: 'doc-sync', op: 'put', data: { title: 'Ghi chú', body: [] } }])
  const note = await s.files.put(accountId, { name: 'note.md', body: new TextEncoder().encode('# Ghi chú'), source: 'upload' })
  await areRead(s, accountId, [note])
  const first = await s.start(accountId, { sessionId: 'ses-sync', sources: ['doc-sync', 'MKT-1'], inputs: [{ fileId: note.id, path: 'inputs/note.md' }] })
  const view = async (id: RunId) => {
    const run = await s.runs.get(accountId, id)
    return [run?.sources, run?.inputs.map(({ fileId, path, text }) => ({ fileId, path, ...(text && { text }) }))]
  }
  assert.deepEqual(shape(await s.record(accountId, 'agentRuns', first.id)), [['doc-sync', 'MKT-1'], [{ fileId: note.id, path: 'inputs/note.md', text: 'ok' }]])
  assert.deepEqual(shape(await s.record(accountId, 'agentRuns', first.id)), await view(first.id))
  const [spec] = await s.claim(token)
  await s.report(token, first.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000021' }, { seq: 2, type: 'question', text: 'Năm nào?' }])
  assert.deepEqual(shape(await s.record(accountId, 'agentRuns', first.id)), await view(first.id))
  const answer = await s.runs.answer(accountId, first.id, { startedBy: accountId, text: '2025', requestId: 'sync-answer' })
  assert.deepEqual(shape(await s.record(accountId, 'agentRuns', answer.id)), [[], []])
  await s.runs.stop(accountId, answer.id)
  const stopped = await s.start(accountId, { sessionId: 'ses-sync-again', sources: ['doc-sync', 'MKT-1'] })
  await s.runs.stop(accountId, stopped.id)
  const again = await s.runs.rerun(accountId, stopped.id, { startedBy: accountId, requestId: 'sync-again' })
  assert.deepEqual((await s.record(accountId, 'agentRuns', again.id))?.['sources'], ['doc-sync', 'MKT-1'])
  assert.deepEqual(shape(await s.record(accountId, 'agentRuns', again.id)), await view(again.id))
})

test('a run with so many inputs that they would crowd its synced record leaves them out of it, and the record still syncs', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const note = await s.files.put(accountId, { name: 'note.md', body: new TextEncoder().encode('# Ghi chú'), source: 'upload' })
  const inputs = Array.from({ length: 600 }, (_, i) => ({ fileId: note.id, path: `inputs/${'tài liệu '.repeat(8)}${i}.md` }))
  const run = await s.start(accountId, { sessionId: 'ses-many', sources: ['MKT-2'], inputs })
  const record = await s.record(accountId, 'agentRuns', run.id)
  assert.equal(record?.['state'], 'queued')
  assert.deepEqual(record?.['sources'], ['MKT-2'])
  assert.equal('inputs' in (record ?? {}), false)
  assert.equal((await s.runs.get(accountId, run.id))?.inputs.length, 600)
})

test('the prompt rules provider learns the run id before the run is saved, and the files it adds reach the agent', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const doc = await s.files.put(accountId, { name: 'report.md', body: new TextEncoder().encode('# Báo cáo\n'), source: 'export' })
  const seen: PromptRulesRun[] = []
  s.runs.promptRules(async (_accountId, run) => {
    seen.push(run)
    return run.issueId ? { instructions: 'The document is report.md.', inputs: [{ fileId: doc.id, path: 'report.md', sha256: 'f'.repeat(64), size: 1 }] } : null
  })
  const run = await s.start(accountId, { requestId: 'req-rules', sessionId: 'ses-rules', issueId: 'MKT-1', message: 'Write it' })
  assert.deepEqual(seen.map(one => ({ ...one, readDocument: typeof one.readDocument })), [{ readDocument: 'function', runId: run.id, sessionId: 'ses-rules', requestId: 'req-rules', issueId: 'MKT-1', documentId: null, projectId: null, sources: [], given: [], chosen: [], factory: null, tool: null, hasSources: false, message: 'Write it', startedBy: accountId }])
  const [spec] = await s.claim(token)
  assert.deepEqual(spec?.inputs.map(i => [i.path, i.fileId, i.sha256, i.size]), [['report.md', doc.id, doc.sha256, doc.size]])
  const head = spec?.prompt.split('---')[0] ?? ''
  assert.match(head, /The document is report\.md\.\nThe files for this request are in this folder: report\.md\./)

  const plain = await s.start(accountId, { sessionId: 'ses-plain' })
  const [other] = await s.claim(token, [spec?.id ?? ''])
  assert.equal(other?.id, plain.id)
  assert.deepEqual(other?.inputs, [])
})

test('with no check registered every tool is refused; a check that refuses leaves no run, and one that passes keeps the tool on it', async () => {
  const s = await setup()
  const accountId = newAccount()
  const start = () => s.start(accountId, { tool: { id: 'client-memo' } })
  await assert.rejects(start(), { status: 422, code: 'tool_unknown' })
  s.runs.checkTool(async () => { throw new Error('refused') })
  await assert.rejects(start(), /refused/)
  assert.equal((await s.platform.db.query('select id from runs_runs')).rows.length, 0)
  s.runs.checkTool(async () => {})
  assert.deepEqual((await start()).tool, { id: 'client-memo' })
})

test('a chat, one that began earlier and a Factory chat refuse a tool, whose rules they would never get', async () => {
  const s = await setup()
  const accountId = (await testSignIn(s.app, s.platform)).accountId
  const { token } = await s.pair(accountId)
  await s.poll(token, [], [CLAUDE], { version: '1.0.0' })
  s.runs.checkTool(async () => {})
  const tool = { id: 'client-memo' }
  const refused = { status: 422, code: 'chat_takes_no_tool' }
  await assert.rejects(s.start(accountId, { sessionId: 'ses-bot', mode: 'chat', tool }), refused)
  await assert.rejects(s.start(accountId, { sessionId: 'ses-factory', factory: { record: null }, tool }), refused)
  assert.equal((await s.platform.db.query('select id from runs_runs')).rows.length, 0)
  const turn = await s.start(accountId, { sessionId: 'ses-bot', mode: 'chat' })
  await assert.rejects(s.start(accountId, { sessionId: 'ses-bot', tool }), refused)
  assert.deepEqual((await s.platform.db.query('select id from runs_runs')).rows, [{ id: turn.id }])
})

test('check rules are handed to a runner that holds the run, and they are not stored on it', async () => {
  const s = await setup({ router: false })
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  s.runs.promptRules(async () => ({ instructions: 'Write report.md.', check: 'CHECK THE REPORT' }))
  const claimAs = async (version: string | null) => {
    const res = await s.request('POST', '/api/runner/poll', { token, body: { agents: [CLAUDE], running: [], ...(version && { version }) } })
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run.prompt] : []))
  }
  const run = await s.start(accountId, { sessionId: 'ses-gate' })
  assert.deepEqual(await claimAs('0.2.29'), [])
  assert.match((await claimAs('0.2.30'))[0] ?? '', /Write report\.md\.[\s\S]*\nCHECK THE REPORT\n\n---\n\n/)
  const stored = await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [run.id])
  assert.match(stored.rows[0]?.prompt ?? '', /Write report\.md\./)
  assert.doesNotMatch(stored.rows[0]?.prompt ?? '', /CHECK THE REPORT/)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')
  assert.deepEqual(await claimAs('0.2.13'), [])
  assert.match((await claimAs('0.2.30'))[0] ?? '', /CHECK THE REPORT/)
  for (const [version, asked] of [[null, false], ['0.2.29', false], ['0.3.0', true], ['1.0.0', true]] as const) {
    await s.start(accountId)
    assert.equal(Boolean((await claimAs(version))[0]?.includes('CHECK THE REPORT')), asked, String(version))
  }
})

const session = (id: string, issue: string, createdAt: string, list: unknown[]) =>
  ({ mutationId: `runs:test:${id}`, collection: 'agentSessions', id, op: 'put' as const, data: { issue, createdAt, runs: list } })

test('latestForIssue names the conversation of a work item whose last run started latest, with that run and its state', async () => {
  const s = await setup()
  const accountId = newAccount()
  await s.records.mutate(accountId, 'server:runs', [
    session('ses-old', 'ISS-1', '2026-01-01T00:00:00.000Z', [{ id: 'run-a', state: 'done', startedAt: '2026-01-01T00:00:00.000Z' }]),
    session('ses-new', 'ISS-1', '2026-01-02T00:00:00.000Z', [{ id: 'run-b', state: 'done', startedAt: '2026-01-02T00:00:00.000Z' }, { id: 'run-c', state: 'waiting_input', startedAt: '2026-01-03T00:00:00.000Z' }]),
    session('ses-empty', 'ISS-2', '2026-01-04T00:00:00.000Z', []),
    session('ses-other', 'ISS-3', '2026-01-05T00:00:00.000Z', [{ id: 'run-d', state: 'running', startedAt: '2026-01-05T00:00:00.000Z' }]),
  ])
  assert.deepEqual(await s.runs.latestForIssue(accountId, 'ISS-1'), { sessionId: 'ses-new', runId: 'run-c', state: 'waiting_input' })
  assert.deepEqual(await s.runs.latestForIssue(accountId, 'ISS-2'), { sessionId: 'ses-empty', runId: null, state: null })
  assert.equal(await s.runs.latestForIssue(accountId, 'ISS-9'), null)
})

const inboxChanges = async (s: Setup, accountId: AccountId) => (await s.changes(accountId)).filter(c => c.collection === 'inbox')

test('a run that finishes, fails or asks writes one unread Inbox row for its conversation, and a later run of that conversation says it waits, then that it is working, then brings the row back', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { issueId: 'MKT-1', sessionId: 'ses-inbox' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'Năm nào?' }])
  const asked = await s.record(accountId, 'inbox', 'ses-inbox')
  assert.deepEqual(asked, { issue: 'MKT-1', session: 'ses-inbox', run: run.id, who: 'legan', kind: 'agent', outcome: 'waiting_input', line: 'Legan needs your input', detail: null, at: asked?.['at'], read: false, archived: false, snoozed: null })
  assert.match(String(asked?.['at']), /^\d{4}-\d\d-\d\dT/)

  const [read] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'b-read', collection: 'inbox', id: 'ses-inbox', op: 'patch', data: { read: true, snoozed: 'Tomorrow' } }])
  assert.equal(read?.status, 'applied')
  const answer = await s.runs.answer(accountId, run.id, { startedBy: accountId, text: '2025', requestId: 'ans-inbox' })
  const working = await s.record(accountId, 'inbox', 'ses-inbox')
  assert.deepEqual([working?.['run'], working?.['outcome'], working?.['line'], working?.['read'], working?.['at']], [answer.id, 'queued', 'Waiting to start', true, asked?.['at']])
  const [next] = await s.claim(token)
  if (!next) throw new Error('nothing claimed')
  assert.deepEqual([(await s.record(accountId, 'inbox', 'ses-inbox'))?.['outcome'], (await s.record(accountId, 'inbox', 'ses-inbox'))?.['at']], ['working', asked?.['at']])
  await s.report(token, answer.id, next.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Xong.' }])
  const done = await s.record(accountId, 'inbox', 'ses-inbox')
  assert.deepEqual([done?.['run'], done?.['outcome'], done?.['line'], done?.['read'], done?.['snoozed']], [answer.id, 'done', 'Legan finished working on this', false, null])
  assert.equal((await inboxChanges(s, accountId)).filter(c => c.origin === 'server:runs').length, 4)

  const chat = await s.start(accountId, { sessionId: 'ses-chat' })
  const [third] = await s.claim(token)
  if (!third) throw new Error('nothing claimed')
  await s.report(token, chat.id, third.leaseToken, [{ seq: 1, type: 'failed', error: 'The agent stopped.' }])
  const failed = await s.record(accountId, 'inbox', 'ses-chat')
  assert.deepEqual([failed?.['issue'], failed?.['session'], failed?.['line']], [null, 'ses-chat', 'Legan couldn’t finish'])

  const again = await s.runs.rerun(accountId, chat.id, { startedBy: accountId, requestId: 'rerun-inbox' })
  assert.equal((await s.record(accountId, 'inbox', 'ses-chat'))?.['line'], 'Waiting to start')
  await s.runs.stop(accountId, again.id)
  const stopped = await s.record(accountId, 'inbox', 'ses-chat')
  assert.deepEqual([stopped?.['run'], stopped?.['outcome'], stopped?.['line'], stopped?.['read']], [again.id, 'stopped', 'You stopped Legan', true])
})

test('the Inbox row of a conversation says only what the server has confirmed: waiting to start, then working once a computer takes the run, then lost contact, unread', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const first = await s.start(accountId, { sessionId: 'ses-truth' })
  const [one] = await s.claim(token)
  if (!one) throw new Error('nothing claimed')
  await s.report(token, first.id, one.leaseToken, [{ seq: 1, type: 'done', text: 'Xong.' }])
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'b-read', collection: 'inbox', id: 'ses-truth', op: 'patch', data: { read: true } }])
  const line = async () => {
    const row = await s.record(accountId, 'inbox', 'ses-truth')
    return [row?.['outcome'], row?.['line'], row?.['read']]
  }

  const again = await s.runs.rerun(accountId, first.id, { startedBy: accountId, requestId: 'truth-again' })
  assert.deepEqual(await line(), ['queued', 'Waiting to start', true])
  const [two] = await s.claim(token)
  if (!two) throw new Error('nothing claimed')
  assert.deepEqual(await line(), ['working', 'Legan is working on this', true])
  await s.report(token, again.id, two.leaseToken, [])

  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, again.id))?.state, 'lost')
  assert.deepEqual(await line(), ['lost', 'Legan lost contact with “Quan laptop”', false])
  const lostAt = (await s.runs.get(accountId, again.id))?.lostAt
  assert.equal((await s.record(accountId, 'inbox', 'ses-truth'))?.['at'], lostAt)

  assert.equal((await s.report(token, again.id, two.leaseToken, [{ seq: 1, type: 'text', text: 'still here' }])).status, 200)
  assert.deepEqual(await line(), ['working', 'Legan is working on this', true])
})

test('a session run carries when a computer took it and, while lost, when contact was lost', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { sessionId: 'ses-times' })
  const sessionRun = async () => {
    const list = (await s.record(accountId, 'agentSessions', 'ses-times'))?.['runs'] as Array<Record<string, unknown>> | undefined
    return list?.find(r => r['id'] === run.id)
  }
  const queued = await sessionRun()
  assert.equal(queued?.['state'], 'queued')
  assert.equal('claimedAt' in (queued ?? {}), false)
  assert.equal('lostAt' in (queued ?? {}), false)

  s.platform.clock.advance(3 * 60 * 60 * 1000)
  const claimedAt = s.platform.clock.now().toISOString()
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const working = await sessionRun()
  assert.deepEqual([working?.['state'], working?.['startedAt'], working?.['claimedAt']], ['running', run.createdAt, claimedAt])
  assert.equal('lostAt' in (working ?? {}), false)

  s.platform.clock.advance(20_000)
  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  const lastHeard = s.platform.clock.now().getTime()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const lost = await sessionRun()
  const lostAt = new Date(lastHeard + 60_000).toISOString()
  assert.deepEqual([lost?.['state'], lost?.['claimedAt'], lost?.['lostAt'], lost?.['endedAt']], ['lost', claimedAt, lostAt, undefined])
  assert.equal((await s.runs.get(accountId, run.id))?.lostAt, lostAt)
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['lostAt'], lostAt)

  await s.runs.stop(accountId, run.id)
  assert.equal((await sessionRun())?.['lostAt'], lostAt)
  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])).status, 200)
  const stopped = await sessionRun()
  assert.equal(stopped?.['state'], 'stopped')
  assert.equal('lostAt' in (stopped ?? {}), false)
  assert.equal(stopped?.['claimedAt'], claimedAt)
})

test('a lost run ends its history with one lost-contact block at the time contact was lost, which goes away only if the run really comes back', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId, 'Bàn làm việc')
  const run = await s.start(accountId, { sessionId: 'ses-lost-end' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'Working on it.' }, { seq: 3, type: 'step', id: 's1', tool: 'Write', label: 'Write report.md', detail: '' }])
  const activities = async () => ((await s.record(accountId, 'agentSessions', 'ses-lost-end'))?.['activities'] ?? []) as Array<Record<string, unknown>>
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const lostAt = (await s.runs.get(accountId, run.id))?.lostAt
  assert.ok(lostAt)
  const lost = await activities()
  assert.deepEqual(lost.map(a => [a['type'], a['signal'] ?? null]), [['prompt', null], ['thought', null], ['action', null], ['error', 'lost']])
  assert.equal((lost[2]?.['action'] as { state: string } | undefined)?.state, 'failed')
  assert.deepEqual(lost.at(-1), {
    id: `${run.id}-end`, runId: run.id, at: lostAt, type: 'error', signal: 'lost', computer: 'Bàn làm việc',
    title: 'Lost contact with “Bàn làm việc”', body: 'Legan stopped hearing from this computer. It may have done part of the work.',
  })
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  assert.deepEqual(await activities(), lost)

  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 4, type: 'text', text: 'Back.' }])).status, 200)
  const back = await activities()
  assert.equal(back.some(a => a['signal'] === 'lost'), false)
  assert.equal((back.find(a => a['type'] === 'action')?.['action'] as { state: string } | undefined)?.state, 'active')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 5, type: 'done', text: 'Xong.' }])
  assert.deepEqual((await activities()).at(-1)?.['type'], 'response')
})

test('a conversation whose first outcome is lost contact gets one unread Inbox row that names the computer and opens the thread', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId, 'Bàn làm việc')
  const run = await s.start(accountId, { sessionId: 'ses-lost-first', issueId: 'MKT-7' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [])
  assert.equal(await s.record(accountId, 'inbox', 'ses-lost-first'), null)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const lostAt = (await s.runs.get(accountId, run.id))?.lostAt
  assert.deepEqual(await s.record(accountId, 'inbox', 'ses-lost-first'), {
    issue: 'MKT-7', session: 'ses-lost-first', run: run.id, who: 'legan', kind: 'agent', outcome: 'lost',
    line: 'Legan lost contact with “Bàn làm việc”', detail: null, at: lostAt, read: false, archived: false, snoozed: null,
  })
  assert.equal((await inboxChanges(s, accountId)).length, 1)

  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'text', text: 'still here' }])).status, 200)
  const back = await s.record(accountId, 'inbox', 'ses-lost-first')
  assert.deepEqual([back?.['outcome'], back?.['line'], back?.['read']], ['working', 'Legan is working on this', true])
})

test('a run that ends stopped when the person did not ask gets an unread Inbox row, and a stop the person asked for still gets none', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { sessionId: 'ses-unasked' })
  const asked = await s.start(accountId, { sessionId: 'ses-asked' })
  const specs = await s.claim(token)
  const spec = specs.find(r => r.id === run.id)
  const askedSpec = specs.find(r => r.id === asked.id)
  if (!spec || !askedSpec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'stopped' }])
  const row = await s.record(accountId, 'inbox', 'ses-unasked')
  assert.deepEqual([row?.['run'], row?.['outcome'], row?.['line'], row?.['read']], [run.id, 'interrupted', 'Legan stopped before finishing', false])
  const sessionRun = async (sessionId: string, id: string) =>
    ((await s.record(accountId, 'agentSessions', sessionId))?.['runs'] as Array<Record<string, unknown>> | undefined)?.find(r => r['id'] === id)
  assert.equal((await sessionRun('ses-unasked', run.id))?.['interrupted'], true)
  assert.equal((await s.record(accountId, 'agentRuns', run.id))?.['interrupted'], true)
  assert.equal((await s.runs.get(accountId, run.id))?.interrupted, true)

  await s.runs.stop(accountId, asked.id)
  await s.report(token, asked.id, askedSpec.leaseToken, [{ seq: 1, type: 'stopped' }])
  assert.equal((await s.runs.get(accountId, asked.id))?.state, 'stopped')
  assert.equal(await s.record(accountId, 'inbox', 'ses-asked'), null)
  assert.equal('interrupted' in ((await sessionRun('ses-asked', asked.id)) ?? {}), false)
  assert.equal((await s.record(accountId, 'agentRuns', asked.id))?.['interrupted'], false)
})

test('a failed run’s Inbox row carries one clean line of why: no stack trace, no folder of the person’s computer, no secret', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { sessionId: 'ses-why' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const error = [
    'Could not open /home/someone/work/legan/ses-why/inputs/hợp đồng.docx with key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 because the agent quit unexpectedly while it was still reading the second half of the contract and the tables in it',
    '    at readFile (/usr/lib/node_modules/claude/cli.js:12:3)',
  ].join('\n')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'failed', error }])
  const row = await s.record(accountId, 'inbox', 'ses-why')
  const detail = String(row?.['detail'])
  assert.equal(row?.['line'], 'Legan couldn’t finish')
  assert.match(detail, /^Could not open hợp đồng\.docx with key \[hidden\] because the agent quit/)
  assert.ok(detail.length <= 140, detail)
  assert.match(detail, /\S…$/)
  for (const leak of ['/home', 'someone', 'sk-ant', '\n', ' at readFile', 'cli.js']) assert.ok(!detail.includes(leak), leak)
})

test('the duration a run publishes is the server’s own, from when a computer took it to when it ended or contact was lost, and the agent’s number is kept apart', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const run = await s.start(accountId, { sessionId: 'ses-took' })
  const lost = await s.start(accountId, { sessionId: 'ses-took-lost' })
  const sessionRun = async (sessionId: string, id: string) =>
    ((await s.record(accountId, 'agentSessions', sessionId))?.['runs'] as Array<Record<string, unknown>> | undefined)?.find(r => r['id'] === id)
  s.platform.clock.advance(5000)
  const specs = await s.claim(token)
  const spec = specs.find(r => r.id === run.id)
  const lostSpec = specs.find(r => r.id === lost.id)
  if (!spec || !lostSpec) throw new Error('nothing claimed')
  await s.report(token, lost.id, lostSpec.leaseToken, [{ seq: 1, type: 'started' }])
  for (let seq = 1; seq <= 8; seq++) {
    s.platform.clock.advance(1000)
    await s.report(token, run.id, spec.leaseToken, [{ seq, type: 'text', text: `bước ${seq}` }])
  }
  const working = await s.runs.get(accountId, run.id)
  assert.deepEqual([working?.durationMs, working?.agentDurationMs], [null, null])
  assert.equal('durationMs' in ((await sessionRun('ses-took', run.id)) ?? {}), false)
  s.platform.clock.advance(1000)
  await s.report(token, run.id, spec.leaseToken, [{ seq: 9, type: 'done', text: 'Xong.', durationMs: 10 }])
  const done = await s.runs.get(accountId, run.id)
  assert.deepEqual([done?.durationMs, done?.agentDurationMs], [9000, 10])
  const record = await s.record(accountId, 'agentRuns', run.id)
  assert.deepEqual([record?.['durationMs'], record?.['agentDurationMs'], record?.['claimedAt'], record?.['endedAt']], [9000, 10, done?.claimedAt, done?.endedAt])
  const summary = await sessionRun('ses-took', run.id)
  assert.deepEqual([summary?.['durationMs'], summary?.['agentDurationMs'], summary?.['claimedAt'], summary?.['endedAt']], [9000, 10, done?.claimedAt, done?.endedAt])

  s.platform.clock.advance(60_000)
  await s.runs.sweep()
  const gone = await s.runs.get(accountId, lost.id)
  assert.equal(gone?.state, 'lost')
  assert.equal(gone?.durationMs, Date.parse(gone?.lostAt ?? '') - Date.parse(gone?.claimedAt ?? ''))
  assert.equal(gone?.durationMs, 60_000)
  s.platform.clock.advance(300_000)
  await s.runs.sweep()
  assert.equal((await sessionRun('ses-took-lost', lost.id))?.['durationMs'], 60_000)
})

test('a stopped run writes no Inbox row, and a switch turned off in Settings › Notifications means no row for that kind', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const stopped = await s.start(accountId, { sessionId: 'ses-stop' })
  await s.runs.stop(accountId, stopped.id)
  assert.equal(await s.record(accountId, 'inbox', 'ses-stop'), null)

  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'b-set', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { notifications: { draftReady: false, agentInput: true } } } }])
  const quiet = await s.start(accountId, { sessionId: 'ses-quiet' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, quiet.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Xong.' }])
  assert.equal((await s.runs.get(accountId, quiet.id))?.state, 'done')
  assert.equal(await s.record(accountId, 'inbox', 'ses-quiet'), null)

  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'b-set-2', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { notifications: { draftReady: true, agentInput: false } } } }])
  const ask = await s.start(accountId, { sessionId: 'ses-ask' })
  const [asking] = await s.claim(token)
  if (!asking) throw new Error('nothing claimed')
  await s.report(token, ask.id, asking.leaseToken, [{ seq: 1, type: 'question', text: 'Năm nào?' }])
  assert.equal((await s.runs.get(accountId, ask.id))?.state, 'waiting_input')
  assert.equal(await s.record(accountId, 'inbox', 'ses-ask'), null)
  assert.deepEqual(await inboxChanges(s, accountId), [])
})

test('the runner resending a finished run after a server restart adds no second Inbox row and changes nothing', async () => {
  const first = await setup()
  const { accountId } = await testSignIn(first.app, first.platform)
  const { token } = await first.pair(accountId)
  const run = await first.start(accountId, { issueId: 'MKT-2', sessionId: 'ses-restart' })
  const [spec] = await first.claim(token)
  if (!spec) throw new Error('nothing claimed')
  const finish = [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Xong.' }]
  assert.equal((await first.report(token, run.id, spec.leaseToken, finish)).status, 200)
  await first.records.mutate(accountId, 'browser', [{ mutationId: 'b-read', collection: 'inbox', id: 'ses-restart', op: 'patch', data: { read: true } }])
  const before = await first.changes(accountId)
  await first.platform.close()

  const second = await setup({ database: first.platform.database })
  assert.equal((await second.report(token, run.id, spec.leaseToken, finish)).status, 200)
  await second.runs.sweep()
  assert.deepEqual(await second.changes(accountId), before)
  assert.deepEqual((await second.records.list(accountId, 'inbox')).map(r => [r.id, r.data?.['read']]), [['ses-restart', true]])
})

test('a run keeps the model the person picked as requestedModel, even after the agent reports the model it ran', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId)
  const picked = await s.start(accountId, { sessionId: 'ses-picked', model: 'sonnet' })
  const plain = await s.start(accountId, { sessionId: 'ses-plain' })
  assert.deepEqual([picked.model, picked.requestedModel], ['sonnet', 'sonnet'])
  assert.deepEqual([plain.model, plain.requestedModel], [null, null])
  const specs = await s.claim(token)
  for (const spec of specs) {
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', model: 'claude-sonnet-5-5' }, { seq: 2, type: 'done', text: 'Xong.' }])
  }
  const record = (id: string) => s.record(accountId, 'agentRuns', id)
  assert.deepEqual([(await record(picked.id))?.['model'], (await record(picked.id))?.['requestedModel']], ['claude-sonnet-5-5', 'sonnet'])
  assert.deepEqual([(await record(plain.id))?.['model'], (await record(plain.id))?.['requestedModel']], ['claude-sonnet-5-5', null])
  assert.equal((await s.runs.get(accountId, picked.id))?.requestedModel, 'sonnet')
})

const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }

const USUAL = { usual: { usualModel: true } } as const

test('a Codex run is sent only a model its computer reports, and a saved model it does not have runs on Codex’s own default and says so', async () => {
  const s = await setup()
  const offers = { ...CODEX, models: ['gpt-6.3-astra', 'gpt-6.2-sol'] }
  const ran = async (model: string | null, agent: unknown) => {
    const accountId = newAccount()
    const { token } = await s.pair(accountId)
    const run = await s.start(accountId, { agent: 'codex', model, ...USUAL })
    const [command] = await s.poll(token, [], [agent])
    assert.ok(command?.type === 'run')
    await s.report(token, run.id, command.run.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Xong.' }])
    const record = await s.record(accountId, 'agentRuns', run.id)
    return [command.run.model, record?.['model'], record?.['requestedModel']]
  }
  assert.deepEqual(await ran('gpt-6.2-sol', offers), ['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6.2-sol'])
  assert.deepEqual(await ran('gpt-5-codex', offers), [null, 'default', 'gpt-5-codex'])
  assert.deepEqual(await ran('gpt-5-codex-mini', CODEX), [null, 'default', 'gpt-5-codex-mini'], 'an old runner that reports no models')
  assert.deepEqual(await ran('default', offers), [null, 'default', 'default'])
  assert.deepEqual(await ran(null, offers), [null, null, null])
})

test('a run that goes back to the queue forgets that its first computer lacked the model, once one that has it takes the run', async () => {
  const s = await setup()
  const accountId = newAccount()
  const first = await s.pair(accountId, 'First')
  const second = await s.pair(accountId, 'Second')
  const run = await s.start(accountId, { agent: 'codex', model: 'gpt-6.2-sol', ...USUAL })
  const [lacking] = await s.poll(first.token, [], [CODEX])
  assert.ok(lacking?.type === 'run')
  assert.deepEqual([lacking.run.model, (await s.runs.get(accountId, run.id))?.model], [null, 'default'])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const [having] = await s.poll(second.token, [], [{ ...CODEX, models: ['gpt-6.2-sol'] }])
  assert.ok(having?.type === 'run')
  assert.deepEqual([having.run.model, (await s.runs.get(accountId, run.id))?.model], ['gpt-6.2-sol', 'gpt-6.2-sol'])
})

test('a run for a Codex that is too old waits, names the update to install, and starts once it is updated', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [{ ...CODEX, version: '0.138.0' }])
  const expected = 'Codex 0.138.0 on “Quan laptop” is too old for Legan. Run npm install -g @openai/codex@latest there, and the work begins.'
  const chosen = await s.start(accountId, { agent: 'codex', machineId })
  const any = await s.start(accountId, { agent: 'codex' })
  assert.deepEqual([chosen.queuedCause, chosen.queuedReason], ['chosen_not_ready', expected])
  assert.deepEqual([any.queuedCause, any.queuedReason], ['chosen_not_ready', expected])
  assert.deepEqual(await s.poll(token, [], [{ ...CODEX, version: '0.138.0' }]), [])
  assert.equal((await s.poll(token, [], [{ ...CODEX, version: '0.139.0' }])).length, 2)
})

test('a run already queued when its computer turns out to have an old Codex says so on the next check', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [CODEX])
  const run = await s.start(accountId, { agent: 'codex', machineId })
  assert.equal(run.queuedReason, null)
  assert.deepEqual(await s.poll(token, [], [{ ...CODEX, version: '0.60.1' }]), [])
  await s.runs.sweep()
  assert.match((await s.runs.get(accountId, run.id))?.queuedReason ?? '', /^Codex 0\.60\.1 on “Quan laptop” is too old for Legan\. Run npm install/)
})

test('a Claude Code without the options a run needs keeps its runs waiting, queued before or after, and they start once it is updated', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [CLAUDE])
  const before = await s.start(accountId, { agent: 'claude', machineId })
  assert.equal(before.queuedReason, null)
  const old = { ...CLAUDE, version: '2.0.30' }
  assert.deepEqual(await s.poll(token, [], [old]), [])
  await s.runs.sweep()
  const later = await s.start(accountId, { agent: 'claude' })
  const expected = 'Claude Code 2.0.30 on “Quan laptop” is too old for Legan. Run npm install -g @anthropic-ai/claude-code@latest there, and the work begins.'
  const waiting = await s.runs.get(accountId, before.id)
  assert.deepEqual([waiting?.queuedReason, later.queuedReason], [expected, expected])
  assert.equal((await s.poll(token, [], [{ ...old, version: '2.1.319' }])).length, 2)
})

test('Claude Code 2.1.318 keeps a document run and a chat run waiting, and 2.1.319 starts them', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  const old = { ...CLAUDE, version: '2.1.318' }
  await s.poll(token, [], [old])
  const document = await s.start(accountId, { machineId, documentId: 'doc-1' })
  const chat = await s.start(accountId, { sessionId: 'ses-chat', machineId })
  const expected = 'Claude Code 2.1.318 on “Quan laptop” is too old for Legan. Run npm install -g @anthropic-ai/claude-code@latest there, and the work begins.'
  assert.deepEqual([document.queuedReason, chat.queuedReason], [expected, expected])
  assert.deepEqual(await s.poll(token, [], [old]), [])
  assert.equal((await s.poll(token, [], [{ ...old, version: '2.1.319' }])).length, 2)
})

test('a run aimed at a computer whose Legan is too old names that computer and waits until Legan there is current', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [CLAUDE], { version: '0.2.29' })
  const run = await s.start(accountId, { machineId })
  const expected = 'Legan on “Quan laptop” is too old. It updates itself when it is idle, and the work begins.'
  assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_not_ready', expected])
  const unnamed = await s.start(accountId, { sessionId: 'ses-any' })
  assert.equal(unnamed.queuedReason, 'Legan on “Quan laptop” is too old. It updates itself when it is idle, and the work begins.')
  assert.deepEqual(await s.poll(token, [], [CLAUDE], { version: '0.2.29', closes: true }), [])
  assert.equal((await s.poll(token, [], [CLAUDE], { version: '0.2.30' })).length, 2)
})

test('Codex waits for a newer Legan than Claude Code does, for a document and for a chat', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [CLAUDE, CODEX], { version: '0.2.33' })
  const document = await s.start(accountId, { agent: 'codex', machineId, documentId: 'doc-1' })
  const chat = await s.start(accountId, { agent: 'codex', machineId, sessionId: 'ses-chat' })
  const expected = 'Legan on “Quan laptop” is too old. It updates itself when it is idle, and the work begins.'
  assert.deepEqual([document.queuedReason, chat.queuedReason], [expected, expected])
  const claude = await s.start(accountId, { machineId, sessionId: 'ses-claude' })
  const given = async (version: string) => (await s.poll(token, [], [CLAUDE, CODEX], { version })).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const [only] = await given('0.2.33')
  assert.equal(only?.id, claude.id)
  await s.report(token, claude.id, only!.leaseToken, [{ seq: 1, type: 'done', text: 'Done.' }])
  assert.deepEqual((await given('0.2.34')).map(run => run.id), [document.id, chat.id])
})

test('a run queued while Legan was current says the computer is too old once a later poll shows an older Legan', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  await s.poll(token, [], [CLAUDE], { version: '0.2.30' })
  const run = await s.start(accountId, { machineId })
  assert.equal(run.queuedReason, null)
  assert.deepEqual(await s.poll(token, [], [CLAUDE], { version: '0.2.29' }), [])
  await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.queuedReason, 'Legan on “Quan laptop” is too old. It updates itself when it is idle, and the work begins.')
})

const ON_WINDOWS = (next: string) => `“Quan PC” runs Windows, and Legan can’t yet keep work inside its own folder there. ${next}.`

test('a document or chat waits on a Windows computer and says why, until its workspace is one that may try Windows', async () => {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId, 'Quan PC', 'Windows 11 Pro')
  await s.poll(token)
  const chosen = await s.start(accountId, { machineId })
  assert.deepEqual([chosen.queuedCause, chosen.queuedReason], ['chosen_not_ready', ON_WINDOWS('Choose a Mac or a Linux computer, then send this again')])
  const any = await s.start(accountId, { documentId: 'doc-1' })
  assert.deepEqual([any.queuedCause, any.queuedReason], ['chosen_not_ready', ON_WINDOWS('Use the same account on a Mac or a Linux computer, and the work begins')])
  assert.deepEqual(await s.poll(token), [])
  const other = newAccount()
  s.platform.mayTryWindows(other)
  assert.deepEqual(await s.poll(token), [])
  s.platform.mayTryWindows(accountId)
  assert.equal((await s.poll(token)).length, 2)
  assert.equal((await s.start(accountId, { machineId })).queuedReason, 'Waiting for “Quan PC”. This is next.')
})

test('with a Windows computer and a Mac whose Legan is too old, the work waits for the Mac and says so', async () => {
  const s = await setup()
  const accountId = newAccount()
  const pc = await s.pair(accountId, 'Quan PC', 'Windows 11 Pro')
  const mac = await s.pair(accountId, 'Quan Mac', 'macOS 15.2')
  await s.poll(pc.token)
  await s.poll(mac.token, [], [CLAUDE], { version: '0.2.29' })
  const run = await s.start(accountId)
  assert.equal(run.queuedReason, 'Legan on “Quan Mac” is too old. It updates itself when it is idle, and the work begins.')
  assert.deepEqual(await s.poll(pc.token), [])
  assert.deepEqual((await s.poll(mac.token)).map(command => command.type), ['run'])
})

test('a model the provider turns down is explained with what to change, whichever runner sent it', async () => {
  const s = await setup()
  for (const [error, expected] of [
    ["The 'gpt-5-codex' model is not supported when using Codex with a ChatGPT account.", 'The ChatGPT account Codex uses on “Quan laptop” can’t run gpt-5-codex. Pick another Codex model, or update Codex there with npm install -g @openai/codex@latest.'],
    ["The 'gpt-6.3-astra' model requires a newer version of Codex. Please upgrade to the latest app or CLI and try again.", 'Codex on “Quan laptop” is too old to run gpt-6.3-astra. Update it there with npm install -g @openai/codex@latest, then try again.'],
  ]) {
    const { accountId, token, spec } = await claimedRun(s)
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'failed', error }])
    assert.equal((await s.runs.get(accountId, spec.id))?.error, expected)
  }
})

test('a computer paired to another account cannot claim, read, report on, fetch from or stop a run that is not its account’s', async () => {
  const s = await setup()
  const owner = newAccount()
  const stranger = newAccount()
  const mine = await s.pair(owner, 'Harbor Roast laptop')
  const theirs = await s.pair(stranger, 'Other laptop')
  const report = await s.files.put(owner, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
  await areRead(s, owner, [report])
  const run = await s.start(owner, { sessionId: 'ses-guard', inputs: [{ fileId: report.id, path: 'inputs/report.docx' }] })

  assert.deepEqual(await s.poll(theirs.token, [run.id]), [])
  assert.equal((await s.runs.get(owner, run.id))?.state, 'queued')

  const [spec] = await s.claim(mine.token)
  if (!spec) throw new Error('the owner’s computer claimed nothing')
  assert.equal(spec.id, run.id)
  const copy = spec.inputs.find(i => i.path === 'inputs/report.docx.txt')
  assert.ok(copy)
  const before = await s.runs.get(owner, run.id)

  assert.deepEqual(await s.poll(theirs.token, [run.id]), [])
  for (const path of [`/api/runs/${run.id}`, `/api/runs/${run.id}/events`]) {
    assert.equal((await s.request('GET', path, { token: theirs.token })).status, 401, path)
  }
  for (const [path, body] of [[`/api/runs/${run.id}/stop`, {}], [`/api/runs/${run.id}/answer`, { text: 'yes' }], [`/api/runs/${run.id}/rerun`, {}]] as const) {
    assert.equal((await s.request('POST', path, { token: theirs.token, body })).status, 401, path)
  }

  for (const events of [
    [{ seq: 1, type: 'started' }],
    [{ seq: 1, type: 'question', text: 'Which client?' }],
    [{ seq: 1, type: 'done', text: 'Done.', files: [] }],
    [{ seq: 1, type: 'failed', error: 'stopped' }],
  ]) {
    const res = await s.report(theirs.token, run.id, spec.leaseToken, events)
    assert.equal(res.status, 404, events[0]?.type)
    assert.equal(await errorCode(res), 'not_found')
  }
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', 'summary.md')
  form.set('file', new Blob(['planted']), 'summary.md')
  const upload = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${theirs.token}` }, body: form })
  assert.equal(upload.status, 404)

  for (const input of [report.id, copy.fileId]) {
    assert.equal((await s.request('GET', `/api/runner/runs/${run.id}/inputs/${input}`, { token: theirs.token })).status, 404, input)
  }
  assert.equal((await s.request('GET', `/api/runner/runs/${run.id}/inputs/${copy.fileId}`, { token: mine.token })).status, 200)

  assert.equal((await s.request('DELETE', `/api/machines/${mine.machineId}`, { token: theirs.token })).status, 401)
  const me = await s.request('GET', '/api/runner/me', { token: theirs.token })
  assert.partialDeepStrictEqual(await me.json(), { machineId: theirs.machineId })
  assert.deepEqual((await s.machines.list(owner)).map(m => m.id), [mine.machineId])

  assert.deepEqual(await s.runs.get(owner, run.id), before)
  assert.deepEqual((await s.runs.events(owner, run.id))?.events, [])
  assert.deepEqual(s.waiting, [])

  await s.runs.stop(owner, run.id)
  assert.deepEqual(await s.poll(theirs.token, [run.id]), [])
  assert.deepEqual(await s.poll(mine.token, [run.id]), [{ type: 'stop', runId: run.id }])
  assert.equal((await s.request('DELETE', '/api/runner/me', { token: theirs.token })).status, 204)
  assert.deepEqual((await s.machines.list(owner)).map(m => m.id), [mine.machineId])
  assert.equal((await s.report(mine.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
})

const GIVE_UP_MS = 5 * 60_000 + 1000

async function endWithFile(s: Setup, end: 'done' | 'failed' | 'stopped' | 'none' = 'done') {
  const { accountId, token, run, spec } = await claimedRun(s)
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', 'report.md')
  form.set('file', new Blob(['Báo cáo']), 'report.md')
  const res = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  const { fileId } = (await res.json()) as { fileId: string }
  const last = end === 'done' ? { type: 'done', text: 'Xong.', files: [fileId] } : end === 'failed' ? { type: 'failed', error: 'The agent crashed.' } : end === 'stopped' ? { type: 'stopped' } : null
  assert.equal((await s.report(token, run.id, spec.leaseToken, last ? [{ seq: 1, ...last }] : [])).status, 200)
  return { accountId, runId: run.id, sessionId: run.sessionId }
}

async function savingState(s: Setup, accountId: AccountId, runId: RunId, sessionId: string) {
  const view = await s.runs.get(accountId, runId)
  const record = await s.record(accountId, 'agentRuns', runId)
  const sessionRecord = await s.record(accountId, 'agentSessions', sessionId)
  const summary = (sessionRecord?.['runs'] as Array<Record<string, unknown>> | undefined)?.find(r => r['id'] === runId) ?? {}
  const read = {
    view: [view?.saving, view?.notKept],
    record: [record?.['saving'], record?.['notKept']],
    session: ['saving' in summary ? summary['saving'] : null, 'notKept' in summary ? summary['notKept'] : null],
  }
  for (const pair of Object.values(read)) assert.ok(!(pair[0] === true && pair[1] === true), `saving and notKept both true: ${JSON.stringify(read)}`)
  return read
}

async function giveUp(s: Setup) {
  s.platform.clock.advance(GIVE_UP_MS)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
}

test('checking for results still being saved skips finished runs with nothing to save', async t => {
  const s = await setup()
  const db = s.platform.db
  await db.query(`insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, ended_at, saving_since)
    select 'run_' || i, 'acct_a', 'ses_' || i, 'claude', 'Check', '', '[]', 'f', 'done', $1, $1, case when i = 1 then $1::timestamptz end from generate_series(1, 5000) i`, [s.platform.clock.now()])
  await db.query('analyze runs_runs')
  const calls = t.mock.method(db, 'query')
  assert.equal((await s.runs.sweep()).saving, 0)
  const call = calls.mock.calls.find(({ arguments: [sql] }) => sql.includes('where saving_since'))
  assert.ok(call)
  const [sql, params] = call.arguments
  const plan = await db.query<{ 'QUERY PLAN': string }>(`explain ${sql}`, params)
  assert.match(plan.rows.map(row => row['QUERY PLAN']).join('\n'), /Index Scan using runs_runs_saving/)
})

test('a finished run whose result files the server gave up saving says the result was not kept, on the run, its record and its session', async () => {
  const s = await setup()
  s.runs.keepResults()
  const { accountId, runId, sessionId } = await endWithFile(s)
  assert.deepEqual(await savingState(s, accountId, runId, sessionId), { view: [true, false], record: [true, false], session: [true, null] })
  await giveUp(s)
  assert.deepEqual(await savingState(s, accountId, runId, sessionId), { view: [false, true], record: [false, true], session: [null, true] })
  assert.equal(s.platform.logs.filter(l => l['event'] === 'runs.results_not_kept' && l['runId'] === runId).length, 1)
  await giveUp(s)
  assert.equal(s.platform.logs.filter(l => l['event'] === 'runs.results_not_kept' && l['runId'] === runId).length, 1)
})

test('a result saved after the server gave up clears the not-kept fact, and the run says nothing about saving any more', async () => {
  const s = await setup()
  s.runs.keepResults()
  const { accountId, runId, sessionId } = await endWithFile(s)
  await giveUp(s)
  assert.deepEqual((await savingState(s, accountId, runId, sessionId)).view, [false, true])
  await s.runs.resultsKept(accountId, runId)
  assert.deepEqual(await savingState(s, accountId, runId, sessionId), { view: [false, false], record: [false, false], session: [null, null] })
  assert.equal(s.platform.logs.filter(l => l['event'] === 'runs.results_kept' && l['runId'] === runId).length, 1)
  await s.runs.resultsKept(accountId, runId)
  await giveUp(s)
  assert.deepEqual((await savingState(s, accountId, runId, sessionId)).view, [false, false])
  assert.equal(s.platform.logs.filter(l => l['event'] === 'runs.results_kept' && l['runId'] === runId).length, 1)
})

test('a run kept in time, one with no result files, and a failed, stopped or lost run never say their result was not kept', async () => {
  const s = await setup()
  s.runs.keepResults()
  const intime = await endWithFile(s)
  await s.runs.resultsKept(intime.accountId, intime.runId)
  const failed = await endWithFile(s, 'failed')
  const stopped = await endWithFile(s, 'stopped')
  const lost = await endWithFile(s, 'none')
  const plain = await claimedRun(s)
  await s.report(plain.token, plain.run.id, plain.spec.leaseToken, [{ seq: 1, type: 'done', text: 'Xong.' }])
  const none = { accountId: plain.accountId, runId: plain.run.id, sessionId: plain.run.sessionId }
  for (const run of [intime, failed, stopped, lost, none]) assert.equal((await savingState(s, run.accountId, run.runId, run.sessionId)).view[0], false)
  await giveUp(s)
  await giveUp(s)
  assert.equal((await s.runs.get(lost.accountId, lost.runId))?.state, 'lost')
  for (const run of [intime, failed, stopped, lost, none]) {
    assert.deepEqual(await savingState(s, run.accountId, run.runId, run.sessionId), { view: [false, false], record: [false, false], session: [null, null] }, run.runId)
  }
})

test('oversized or non-integer events cursor falls back to 0 instead of failing in Postgres', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(browser.accountId)
  const run = await s.start(browser.accountId, { sessionId: 'ses-cursor' })
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  for (const cursor of ['999999999999999999999', '2147483648', '1e5', 'abc']) {
    const res = await s.app.request(`/api/runs/${run.id}/events?after=${cursor}`, { headers: browser.headers })
    assert.equal(res.status, 200, cursor)
    const body = (await res.json()) as { events: Array<{ seq: number }> }
    assert.equal(body.events.length, 1, cursor)
  }
})

async function followedRun(s: Setup) {
  const browser = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(browser.accountId)
  const run = await s.start(browser.accountId)
  const [spec] = await s.claim(token)
  if (!spec) throw new Error('nothing claimed')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  const follow = async (from: number, headers = browser.headers) => {
    const at = performance.now()
    const res = await s.app.request(`/api/runs/${run.id}/events?after=${from}&wait=1`, { headers })
    return { status: res.status, body: (await res.json()) as { events: Array<{ seq: number; type: string }>; lastSeq: number; live: boolean }, ms: performance.now() - at, end: performance.now() }
  }
  return { browser, token, run, spec, follow }
}

test('a following page holds until the next event and has it within 150 ms of the runner sending it, with no record show in between', async () => {
  const s = await setup()
  const { token, run, spec, follow } = await followedRun(s)
  const lags: number[] = []
  for (let seq = 2; seq <= 6; seq++) {
    const waiting = follow(seq - 1)
    await new Promise(resolve => setTimeout(resolve, 50))
    const sent = performance.now()
    assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq, type: 'text', text: `part ${seq}` }])).status, 200)
    const got = await waiting
    assert.equal(got.status, 200)
    assert.deepEqual(got.body.events.map(e => [e.seq, e.type]), [[seq, 'text']])
    assert.equal(got.body.live, true)
    lags.push(got.end - sent)
  }
  assert.ok(lags.toSorted((a, b) => a - b)[2]! < 150, `median lag ${lags.join(', ')} ms`)
})

test('a following page answers at once when events are already there or the run has ended, and says the run is no longer live', async () => {
  const s = await setup()
  const { token, run, spec, follow } = await followedRun(s)
  const ready = await follow(0)
  assert.deepEqual([ready.body.events.length, ready.body.live], [1, true])
  assert.ok(ready.ms < 2000)
  await s.report(token, run.id, spec.leaseToken, [{ seq: 2, type: 'done', text: 'Xong.', files: [] }])
  const ended = await follow(2)
  assert.deepEqual([ended.body.events.length, ended.body.lastSeq, ended.body.live], [0, 2, false])
  assert.ok(ended.ms < 2000, `${ended.ms} ms`)
})

test('a following page wakes only for its own run and gives back an empty live page when the hold runs out', async () => {
  const s = await setup()
  const { browser, token, run, spec } = await followedRun(s)
  const other = await s.start(browser.accountId)
  const [next] = await s.claim(token, [run.id])
  if (next?.id !== other.id) throw new Error('the second run was not claimed')
  const at = performance.now()
  const waiting = s.runs.events(browser.accountId, run.id, 1, AbortSignal.timeout(400)).then(page => ({ page, ms: performance.now() - at }))
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal((await s.report(token, other.id, next.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'khác' }])).status, 200)
  await s.report(token, run.id, spec.leaseToken, [])
  const got = await waiting
  assert.deepEqual([got.page?.events.length, got.page?.live], [0, true])
  assert.ok(got.ms >= 350, `${got.ms} ms`)
})

test('a following page for a run of another account is refused at once and never held open', async () => {
  const s = await setup()
  const { run, follow } = await followedRun(s)
  const stranger = await testSignIn(s.app, s.platform)
  const refused = await follow(1, stranger.headers)
  assert.equal(refused.status, 404)
  assert.ok(refused.ms < 2000, `${refused.ms} ms`)
  const controller = new AbortController()
  assert.equal(await s.runs.events(stranger.accountId, run.id, 1, controller.signal), null)
})

function countEventReads(platform: Setup['platform']) {
  const read = { rows: 0 }
  const tx = platform.db.tx.bind(platform.db)
  platform.db.tx = fn => tx(inner => fn({
    ...inner,
    query: async (sql, params) => {
      const result = await inner.query<never>(sql, params)
      if (/^\s*select seq, type, data/.test(sql)) read.rows += result.rows.length
      return result
    },
  }))
  return read
}

const written = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ seq: from + i, type: 'textDelta', id: 'reply', text: `đoạn ${from + i} ` }))
const sweepAll = async (s: Setup) => {
  for (let i = 0; i < 5; i++) await s.runs.sweep()
}

test('finishing a long run reads only the events that came since it was last shown', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  for (let seq = 2; seq < 302; seq += 100) assert.equal((await s.report(token, spec.id, spec.leaseToken, written(seq, 100))).status, 200)
  const text = written(2, 300).map(e => e.text).join('')
  const read = countEventReads(s.platform)
  assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 302, type: 'text', id: 'reply', text }, { seq: 303, type: 'done', text, files: [] }])).status, 200)
  assert.equal(read.rows, 2)
  const activities = (await s.record(accountId, 'agentSessions', run.sessionId))?.['activities'] as Array<{ type: string; body: string }>
  assert.deepEqual(activities.map(a => [a.type, a.body]), [['prompt', 'Tóm tắt hợp đồng'], ['response', text]])
})

test('a settled run keeps one event for each streamed reply, and still answers with the full text to a reader who starts over or was half way', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  await s.report(token, spec.id, spec.leaseToken, written(2, 150))
  await sweepAll(s)
  assert.equal((await s.runs.events(accountId, spec.id, 0))?.events.length, 151, 'a live run is left alone')
  const text = written(2, 150).map(e => e.text).join('')
  await s.report(token, spec.id, spec.leaseToken, [{ seq: 152, type: 'text', id: 'reply', text }, { seq: 153, type: 'done', text: 'Xong.', files: [] }])
  const before = (await s.record(accountId, 'agentSessions', run.sessionId))?.['activities']
  await sweepAll(s)
  const page = await s.runs.events(accountId, spec.id, 0)
  assert.deepEqual(page?.events.map(e => [e.seq, e.type]), [[1, 'started'], [2, 'textDelta'], [152, 'text'], [153, 'done']])
  assert.deepEqual([page?.lastSeq, page?.more, page?.live], [153, false, false])
  const rest = await s.runs.events(accountId, spec.id, 80)
  assert.deepEqual(rest?.events.map(e => [e.seq, e['text']]), [[152, text], [153, 'Xong.']])
  assert.deepEqual((await s.record(accountId, 'agentSessions', run.sessionId))?.['activities'], before)
  const changes = (await s.changes(accountId)).length
  await sweepAll(s)
  assert.equal((await s.changes(accountId)).length, changes)
  assert.equal((await s.report(token, spec.id, spec.leaseToken, written(100, 3))).status, 200, 'a batch the runner sends again is still taken')
  assert.equal((await s.runs.events(accountId, spec.id, 0))?.events.length, 4)
})

test('a run reported to two servers in turn, with a refused end in between, ends with every step and the whole reply', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  const other = await testApp([identity, workspace, files, machines, runs], { database: s.platform.database })
  closers.push(() => other.platform.close())
  const send = async (app: Setup['app'], events: unknown[]) =>
    (await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events }) })).status
  assert.equal(await send(s.app, [{ seq: 1, type: 'started' }, { seq: 2, type: 'step', id: 'a', tool: 'Read', label: 'Reading', detail: 'a.md' }]), 200)
  assert.equal(await send(other.app, written(3, 5)), 200)
  assert.equal(await send(s.app, written(8, 5)), 200)
  assert.equal(await send(other.app, [{ seq: 13, type: 'stepDone', id: 'a', ok: true }]), 200)
  assert.equal(await send(s.app, [{ seq: 14, type: 'done', text: 'Xong.', files: ['file_missing'] }]), 422)
  assert.equal(await send(s.app, [{ seq: 14, type: 'done', text: 'Xong.', files: [] }]), 200)
  const activities = (await s.record(accountId, 'agentSessions', run.sessionId))?.['activities'] as Array<{ type: string; body?: string; action?: { state: string } }>
  assert.deepEqual(activities.map(a => [a.type, a.body ?? a.action?.state]), [
    ['prompt', 'Tóm tắt hợp đồng'],
    ['action', 'done'],
    ['thought', written(3, 10).map(e => e.text).join('')],
    ['response', 'Xong.'],
  ])
})

const lines = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ seq: from + i, type: 'writeDelta', id: 'edit', text: `dòng ${from + i}\n` }))

test('a server that saw only the start of an edit shows its full line count after another server finished and compacted the run', async () => {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  let theirs: RunsHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      theirs = use(runs)
      return {}
    },
  }
  const other = await testApp([identity, workspace, files, machines, runs, probe], { database: s.platform.database })
  closers.push(() => other.platform.close())
  assert.ok(theirs)
  theirs.keepResults()
  const headers = { authorization: `Bearer ${token}` }
  const step = async () => {
    const activities = (await s.record(accountId, 'agentSessions', run.sessionId))?.['activities'] as Array<{ type: string; action?: { state: string; detail: string } }>
    return activities.find(a => a.type === 'action')?.action
  }

  const opening = [{ seq: 1, type: 'started' }, { seq: 2, type: 'step', id: 'edit', tool: 'Edit', label: 'Editing brief.md', detail: '' }, ...lines(3, 10)]
  assert.equal((await s.report(token, spec.id, spec.leaseToken, opening)).status, 200)
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', 'brief.md')
  form.set('file', new Blob(['# Brief']), 'brief.md')
  const upload = await other.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers, body: form })
  assert.equal(upload.status, 200)
  const { fileId } = (await upload.json()) as { fileId: string }
  const rest = [...lines(13, 30), { seq: 43, type: 'stepDone', id: 'edit', ok: true }, { seq: 44, type: 'done', text: 'Xong.', files: [fileId] }]
  const ended = await other.app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: rest }) })
  assert.equal(ended.status, 200)
  assert.deepEqual([(await step())?.state, (await step())?.detail], ['done', '40 lines'])
  for (let i = 0; i < 5; i++) await theirs.sweep()
  assert.equal((await s.runs.events(accountId, spec.id, 0))?.events.length, 5)

  await s.runs.resultsKept(accountId, spec.id)
  assert.equal((await s.runs.get(accountId, spec.id))?.saving, false)
  assert.deepEqual([(await step())?.state, (await step())?.detail], ['done', '40 lines'])
})

const settledSession = async (s: Setup, accountId: AccountId, sessionId: string) => {
  const record = await s.record(accountId, 'agentSessions', sessionId)
  return ((record?.['activities'] ?? []) as Array<{ type: string; body?: string; reason?: string }>).at(-1)
}

test('removing a computer ends the run it works on at once, says which computer, and that run never moves or comes back', async () => {
  const s = await setup()
  const { accountId, token, machineId, run, spec } = await claimedRun(s)
  const desk = await s.pair(accountId, 'Desk')
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text: 'Đang đọc' }])
  assert.equal(await s.machines.revoke(accountId, machineId), true)
  const ended = await s.runs.get(accountId, run.id)
  assert.deepEqual([ended?.state, ended?.reason, ended?.lastSeq], ['failed', 'machine_revoked', 3])
  assert.match(ended?.error ?? '', /^“Quan laptop” is no longer linked to Legan/)
  const last = await settledSession(s, accountId, run.sessionId)
  assert.deepEqual([last?.type, last?.reason, last?.body], ['error', 'machine_revoked', ended?.error])
  assert.deepEqual((await s.outbox()).filter(m => m.topic === SETTLED_TOPICS[0]).map(m => (m.payload as { state: string }).state), ['failed'])
  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 3, type: 'done', text: 'x' }])).status, 401)
  assert.deepEqual(await s.claim(desk.token), [])
  s.platform.clock.advance(120_000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'failed')
  const again = await s.runs.rerun(accountId, run.id, { startedBy: accountId })
  assert.equal((await s.claim(desk.token))[0]?.id, again.id)
})

test('removing a computer puts work it never confirmed back in the queue, and ends a stop it was asked for', async () => {
  const s = await setup()
  const { accountId, machineId, run } = await claimedRun(s)
  const desk = await s.pair(accountId, 'Desk')
  await s.machines.revoke(accountId, machineId)
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')
  const [spec] = await s.claim(desk.token)
  assert.equal(spec?.id, run.id)
  await s.report(desk.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])
  await s.runs.stop(accountId, run.id)
  await s.machines.revoke(accountId, desk.machineId)
  assert.deepEqual([(await s.runs.get(accountId, run.id))?.state, (await s.runs.get(accountId, run.id))?.interrupted], ['stopped', false])
})

test('a paused computer finishes what it runs, takes nothing new even on a poll it already holds, and resuming starts what waited', async () => {
  const s = await setup()
  const { accountId, token, machineId, run, spec } = await claimedRun(s)
  await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  setPollHold(s.platform, 300)
  const held = s.poll(token, [run.id])
  await new Promise(resolve => setTimeout(resolve, 50))
  await s.machines.setPaused(accountId, machineId, true)
  const waiting = await s.start(accountId, { machineId })
  assert.deepEqual([waiting.queuedCause, waiting.queuedReason], ['chosen_paused', '“Quan laptop” is paused. Resume it in Router, and the work begins.'])
  const anywhere = await s.start(accountId)
  assert.equal(anywhere.queuedCause, 'chosen_paused')
  assert.deepEqual(await held, [])
  setPollHold(s.platform, 0)
  assert.deepEqual(await s.poll(token, [run.id]), [])
  assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 2, type: 'done', text: 'Xong' }])).status, 200)
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'done')
  assert.deepEqual(await s.claim(token), [])

  setPollHold(s.platform, 5000)
  const next = s.claim(token)
  await new Promise(resolve => setTimeout(resolve, 50))
  await s.machines.setPaused(accountId, machineId, false)
  assert.deepEqual((await next).map(r => r.id), [waiting.id, anywhere.id])
})

test('the next run gets the text above a question when it starts fresh, and only the answer when it continues', async () => {
  const s = await withNotes()
  const second = await s.pair(s.accountId, 'Desk')
  const said = [{ type: 'text', text: 'I would cut the history.\n\nLEGAN_QUESTION: Is that fine?' }, { type: 'question', text: 'Is that fine?' }]
  const asked = await s.send({ message: 'Shorten it' })
  await s.end(asked, said)
  assert.equal(await s.runs.textAbove(s.accountId, asked.id as RunId), 'I would cut the history.')
  assert.equal(await s.runs.textAbove(newAccount(), asked.id as RunId), null)
  await s.runs.answer(s.accountId, asked.id as RunId, { startedBy: s.accountId, text: 'Yes', requestId: 'yes-1' })
  const same = await s.taken()
  assert.equal(same.resumeSessionId, AGENT_SESSION)
  assert.doesNotMatch(same.prompt, /cut the history/)
  await s.end(same, said)
  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Yes', machineId: second.machineId })
  const [fresh] = await s.claim(second.token)
  assert.equal(fresh?.resumeSessionId, undefined)
  assert.match(fresh?.prompt ?? '', /Person: Shorten it\nYou: I would cut the history\.\nYou: Is that fine\?\nPerson: Yes\nYou: I would cut the history\.\nYou: Is that fine\?\n\nYes$/)
  assert.doesNotMatch((fresh?.prompt ?? '').split('\n---\n').at(-1) ?? '', /LEGAN_QUESTION/)
})

test('a text streamed in pieces is still known above its question after its pieces are put together', async () => {
  const s = await withNotes()
  const asked = await s.send({ message: 'Shorten it' })
  const pieces = ['I would cut ', 'the history.\n\nLEGAN_', 'QUESTION: Is that fine?']
  await s.end(asked, [...pieces.map(text => ({ type: 'textDelta', id: 't1', text })), { type: 'text', id: 't1', text: pieces.join('') }, { type: 'question', text: 'Is that fine?' }])
  await s.runs.sweep()
  assert.equal(await s.runs.textAbove(s.accountId, asked.id as RunId), 'I would cut the history.')
})

test('a long text above a question reaches a fresh run shortened at its start, with the question whole', async () => {
  const s = await withNotes()
  const second = await s.pair(s.accountId, 'Desk')
  const above = `The first words. ${'More about the parts. '.repeat(400)}The last words.`
  await s.end(await s.send({ message: 'Shorten it' }), [{ type: 'text', text: `${above}\nLEGAN_QUESTION: Is that fine?` }, { type: 'question', text: 'Is that fine?' }])
  await s.start(s.accountId, { sessionId: 'ses-notes', message: 'Yes', machineId: second.machineId })
  const [fresh] = await s.claim(second.token)
  assert.match(fresh?.prompt ?? '', /You: \[…\] [^\n]{3800,4000}The last words\.\nYou: Is that fine\?\n\nYes$/)
  assert.doesNotMatch(fresh?.prompt ?? '', /The first words/)
})
