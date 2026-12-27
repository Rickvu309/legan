import assert from 'node:assert/strict'
import { mkdir, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import type { TokenWeek, WorkSpec } from '../../../../shared/index.ts'
import { startModules, type RunId } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import type { StartInput } from './index.ts'
import { NOTICES_TOPIC, WORK_TOPIC, type WorkRunChanged } from './store.ts'
import { bench, REPO, type Paired } from './testing/router.ts'
import { errorCode, MODULES } from './testing/setup.ts'

type Deliver = Extract<WorkSpec, { action: 'deliver' }>

const pull = { url: `https://${REPO}/pull/7`, number: 7, title: 'WO-1 Add it', branch: 'legan/wo-1', head: 'b'.repeat(40), state: 'merged', seenAt: '2025-12-11T08:00:00.000Z' }

const check = (order = 'wor_1', more: Partial<Deliver> = {}): Deliver => ({ action: 'deliver', order, key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: 7, ...more })

async function quietBench() {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const heard: RunId[] = []
  s.platform.outbox.on<WorkRunChanged>(WORK_TOPIC, async message => void heard.push(message.payload.runId))
  let n = 0
  const ask = (on: Paired, work: WorkSpec = check('wor_1', { quiet: true }), more: Partial<StartInput> = {}) => s.start({ sessionId: `pull-${work.order}`, requestId: `timer:${++n}`, machineId: on.machineId, work, ...more })
  const press = (on: Paired, order = 'wor_1') => ask(on, check(order), { sessionId: `wo-${order}`, requestId: `refresh:${++n}` })
  const heardAll = async () => {
    await s.platform.outbox.drain()
    return heard
  }
  return { ...s, laptop, ask, press, heardAll }
}

test('a quiet check leaves no record, session or notice, and the Factory hears its answer', async () => {
  const s = await quietBench()
  const before = (await s.changes(s.person.accountId)).length
  const run = await s.ask(s.laptop)
  const [spec] = await s.claim(s.laptop)
  assert.deepEqual([spec?.id, spec?.work], [run.id, check('wor_1', { quiet: true })])
  assert.equal((await s.report(s.laptop.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'step', id: 'a', label: 'Looking' }, { seq: 2, type: 'done', text: '', pullRequest: pull }])).status, 200)
  await s.settled()
  const written = (await s.changes(s.person.accountId)).slice(before).map(change => change.collection)
  assert.deepEqual(written.filter(name => name !== 'computers'), [])
  assert.deepEqual((await s.platform.db.query('select session_id from runs_sessions')).rows, [])
  assert.deepEqual([await s.runs.latest(s.person.accountId), await s.outbox(), s.waiting], [[], [], []])
  assert.deepEqual(await s.platform.outbox.waiting([NOTICES_TOPIC]), [])
  assert.ok((await s.heardAll()).includes(run.id))
  const { state, pullRequest } = await s.run(run.id)
  assert.deepEqual([state, pullRequest?.state], ['done', 'merged'])
})

test('a quiet check counts in no week of tokens, also when its computer reports some', async () => {
  const s = await quietBench()
  const run = await s.ask(s.laptop)
  const [spec] = await s.claim(s.laptop)
  const total = { haiku: { fresh: 9, cached: 9, written: 9, output: 9 } }
  assert.equal((await s.report(s.laptop.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId: 'conversation-1' }, { seq: 2, type: 'done', text: '', pullRequest: pull, tokens: { total } }])).status, 200)
  assert.equal((await s.run(run.id)).state, 'done')
  const day = s.platform.clock.now().toISOString().slice(0, 10)
  const week = await s.request('GET', `/api/runs/tokens?from=${day}&days=1&zone=UTC`, { headers: s.person.headers })
  assert.deepEqual([week.status, (await week.json() as TokenWeek).rows], [200, []])
  assert.equal((await s.platform.db.query('select 1 from runs_runs where agent_session_id is null')).rowCount, 0)
  const next = await s.ask(s.laptop)
  const [again] = await s.claim(s.laptop)
  assert.deepEqual([again?.id, again?.resumeSessionId ?? null], [next.id, null])
})

test('only a check of a pull request may be quiet, and no request can ask for one', async () => {
  const s = await quietBench()
  const build = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: 'agac_1', proxy: null, quiet: true } as unknown as WorkSpec
  for (const work of [build, check('wor_1', { quiet: true, pullRequest: null }), { ...check(), quiet: 'yes' } as unknown as WorkSpec]) await assert.rejects(s.ask(s.laptop, work), { code: 'quiet_refused' })
  const sent = await s.post('/api/runs', { sessionId: 'ses-web', message: 'Look', quiet: true, work: check('wor_1', { quiet: true }) })
  assert.equal(sent.status, 200)
  assert.deepEqual((await s.platform.db.query('select work from runs_runs')).rows, [{ work: null }])
})

test('one quiet check at a time for a work order, and none beside what a person started, who can still check while a quiet one waits', async () => {
  const s = await quietBench()
  const first = await s.ask(s.laptop)
  await assert.rejects(s.ask(s.laptop, undefined, { sessionId: 'elsewhere' }), { code: 'order_busy' })
  const pressed = await s.press(s.laptop)
  assert.equal(pressed.state, 'queued')
  assert.ok(await s.record(s.person.accountId, 'agentRuns', pressed.id))
  await s.runs.stop(s.person.accountId, first.id)
  await assert.rejects(s.ask(s.laptop), { code: 'order_busy' })
  await s.runs.stop(s.person.accountId, pressed.id)
  assert.equal((await s.ask(s.laptop)).state, 'queued')
})

test('a quiet check changes nobody’s place: not the reason, not the limit, and not who is taken first', async () => {
  const s = await quietBench()
  const { id, source } = await s.keyOf(s.laptop, 'claude')
  const build = (n: number) => s.start({ sessionId: `wo-${n}`, prompt: 'Build it.', pick: { source, machine: s.laptop.machineId }, machineId: s.laptop.machineId, work: { action: 'build', order: `built_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } })
  const builds = [await build(1), await build(2), await build(3), await build(4)]
  const reasons = async () => Promise.all(builds.map(async one => (await s.run(one.id)).queuedReason))
  const before = await reasons()
  assert.deepEqual(before.slice(2), ['Waiting for “Laptop”. This is next.', 'Waiting for “Laptop”. 1 job is ahead.'])
  const checks = []
  for (let i = 0; i < 6; i++) checks.push(await s.ask(s.laptop, check(`wor_${i}`, { quiet: true })))
  assert.deepEqual(checks.map(one => one.queuedReason), checks.map(() => null))
  await s.settled()
  assert.deepEqual(await reasons(), before)
  const taken = (await s.claim(s.laptop)).map(run => run.id)
  assert.equal(builds.slice(0, 2).every(one => taken.includes(one.id)), true)
  await s.settled()
  assert.deepEqual((await reasons()).slice(2), before.slice(2))
})

test('a quiet check whose computer went away announces nothing', async () => {
  const s = await quietBench()
  await s.ask(s.laptop)
  const pressed = await s.press(s.laptop, 'wor_2')
  s.platform.clock.advance(120_000)
  await s.machines.sweep()
  await s.settled()
  await s.platform.outbox.drain()
  assert.deepEqual(s.waiting.map(one => one.runId), [pressed.id])
})

test('a press made after five quiet checks goes out in the same poll, and the checks use up no place', async () => {
  const s = await quietBench()
  for (let i = 0; i < 5; i++) await s.ask(s.laptop, check(`wor_${i}`, { quiet: true }))
  const pressed = await s.press(s.laptop, 'wor_9')
  const chats = [await s.start(), await s.start()]
  assert.deepEqual(chats.map(chat => chat.queuedReason), [null, null])
  const taken = (await s.claim(s.laptop)).map(run => run.id)
  assert.deepEqual([pressed, ...chats].map(one => taken.includes(one.id)), [true, true, true])
})

test('a quiet check ends when its computer is paused or removed, and when the Factory or builds are switched off', async () => {
  const s = await quietBench()
  const endOf = async (id: RunId) => {
    const { state, reason } = await s.run(id)
    return [state, reason]
  }
  const paused = await s.ask(s.laptop)
  await s.machines.setPaused(s.person.accountId, s.laptop.machineId, true)
  assert.deepEqual(await endOf(paused.id), ['failed', 'machine_paused'])
  await assert.rejects(s.ask(s.laptop), { code: 'machine_paused' })
  const desk = await s.computer('Desk')
  const removed = await s.ask(desk)
  await s.machines.revoke(s.person.accountId, desk.machineId)
  assert.deepEqual(await endOf(removed.id), ['failed', 'machine_revoked'])
  const attic = await s.computer('Attic')
  const off = await s.ask(attic)
  s.machines.workSwitch(async () => ({ reason: 'factory_off', error: 'Off.' }))
  await s.settled()
  assert.deepEqual(await endOf(off.id), ['stopped', 'factory_off'])
  s.machines.workSwitch(async () => null)
  const [gated, pressed] = [await s.ask(attic), await s.press(attic, 'wor_2')]
  s.runs.buildGate(async () => ({ reason: 'build_not_open', error: 'Not open.' }))
  await s.settled()
  assert.deepEqual([await endOf(gated.id), (await s.run(pressed.id)).state], [['stopped', 'build_not_open'], 'queued'])
})

test('a quiet check may send no file, so its row never holds one', async () => {
  const s = await quietBench()
  const kept = async () => [(await s.platform.db.query('select * from runs_artifacts')).rows, (await readdir(s.platform.config.filesDir, { recursive: true })).toSorted()]
  const send = (spec: { id: string; leaseToken: string } | undefined) => {
    assert.ok(spec)
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', 'note.txt')
    form.set('file', new Blob(['hello']), 'note.txt')
    return s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.laptop.token}` }, body: form })
  }
  await mkdir(s.platform.config.filesDir, { recursive: true })
  await s.ask(s.laptop)
  const before = await kept()
  const refused = await send((await s.claim(s.laptop))[0])
  assert.deepEqual([refused.status, await errorCode(refused)], [409, 'check_makes_no_files'])
  assert.deepEqual(await kept(), before)
  await s.press(s.laptop, 'wor_2')
  assert.equal((await send((await s.claim(s.laptop))[0])).status, 200)
  assert.notDeepEqual(await kept(), before)
})

test('a check that was lost ends when the next is asked, so it blocks nothing, piles up nothing and can answer no more', async () => {
  const s = await quietBench()
  const lost = []
  for (let i = 0; i < 4; i++) {
    const run = await s.ask(s.laptop)
    const [spec] = await s.claim(s.laptop)
    assert.equal(spec?.id, run.id)
    await s.report(s.laptop.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.run(run.id)).state, 'lost')
    lost.push({ id: run.id, lease: spec?.leaseToken ?? '' })
  }
  const next = await s.ask(s.laptop)
  assert.deepEqual(await Promise.all(lost.map(async one => (await s.run(one.id)).state)), ['failed', 'failed', 'failed', 'failed'])
  const [first] = lost
  assert.equal((await s.report(s.laptop.token, first!.id, first!.lease, [{ seq: 2, type: 'done', text: '', pullRequest: pull }])).status, 409)
  assert.equal((await s.run(first!.id)).pullRequest, null)
  assert.equal(next.state, 'queued')
})

test('what a person starts is refused and stopped as before when builds or the Factory are off', async () => {
  const off = { reason: 'factory_off', error: 'Off.' } as const
  const closed = { reason: 'build_not_open', error: 'Not open.' } as const
  const outcome = async (kind: 'build' | 'deliver' | 'check' | 'quiet' | 'checks', gate: 'switch' | 'builds', when: 'start' | 'poll' | 'sweep') => {
    const { id, source } = await s.keyOf(s.laptop, 'claude')
    const order = `${kind}-${gate}-${when}`
    const works: Record<typeof kind, WorkSpec> = {
      build: { action: 'build', order, key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
      deliver: check(order, { pullRequest: null }), check: check(order), quiet: check(order, { quiet: true }),
      checks: { action: 'checks', order: null, key: null, attempt: null, repository: REPO, commit: null, install: true, online: true },
    }
    const start = () => s.ask(s.laptop, works[kind], kind === 'build' ? { prompt: 'Build it.', pick: { source, machine: s.laptop.machineId } } : {})
    const shut = () => {
      if (gate === 'switch') s.machines.workSwitch(async () => off)
      else s.runs.buildGate(async () => closed)
    }
    const run = when === 'start' ? null : await start()
    shut()
    try {
      if (!run) return await start().then(one => one.state, (error: { code: string }) => error.code)
      if (when === 'poll') await s.claim(s.laptop)
      else await s.settled()
      const { state, reason } = await s.run(run.id)
      return reason ?? state
    } finally {
      s.machines.workSwitch(async () => null)
      s.runs.buildGate(async () => null)
      for (const row of (await s.platform.db.query<{ id: RunId }>("select id from runs_runs where state in ('queued', 'running')")).rows) await s.runs.stop(s.person.accountId, row.id)
    }
  }
  const s = await quietBench()
  const seen = async (kind: Parameters<typeof outcome>[0]) => {
    const answers = []
    for (const gate of ['switch', 'builds'] as const) for (const when of ['start', 'poll', 'sweep'] as const) answers.push(await outcome(kind, gate, when))
    return answers
  }
  const [offs, shut] = [['factory_off', 'factory_off', 'factory_off'], ['build_not_open', 'build_not_open', 'build_not_open']]
  assert.deepEqual(await seen('build'), [...offs, ...shut])
  assert.deepEqual(await seen('deliver'), [...offs, 'queued', 'running', 'queued'])
  assert.deepEqual(await seen('check'), [...offs, 'queued', 'running', 'queued'])
  assert.deepEqual(await seen('quiet'), [...offs, ...shut])
  assert.deepEqual(await seen('checks'), [...offs, ...shut])
})

test('erasing the account removes its quiet checks and their events', async t => {
  const s = await quietBench()
  const run = await s.ask(s.laptop)
  const [spec] = await s.claim(s.laptop)
  await s.report(s.laptop.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'done', text: '', pullRequest: pull }])
  await s.ask(s.laptop)
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules(MODULES, own)
  await eraseAccount(own, handles, s.person.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual((await countAccount(own, handles, s.person.accountId)).rows, {})
  assert.deepEqual((await s.platform.db.query('select run_id from runs_events')).rows, [])
})
