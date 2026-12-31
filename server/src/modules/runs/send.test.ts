import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { OTHER, REPO, SHARED, account, bench, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof bench>>
type Sent = Awaited<ReturnType<Bench['post']>>

const SECOND = `claude/mark/${OTHER}`
const LIMIT = { type: 'failed', error: 'No more today.', reason: 'plan_limit', limit: { window: 'five_hour' } }

const send = (s: Bench, id: string, source: string, requestId?: string) => s.post(`/api/runs/${id}/rerun`, { pick: { source }, ...(requestId && { requestId }) })
const sendWaiting = (s: Bench, id: string, pick: string | { source: string; model?: string | null; machine?: string }, requestId: string = randomUUID()) => s.post(`/api/runs/${id}/rerun`, { pick: typeof pick === 'string' ? { source: pick } : pick, requestId, ifWaiting: true })
const told = ({ status, body }: Sent) => [status, body.error?.code]
const given = async (s: Bench, on: Paired) => (await s.claim(on)).map(run => run.id)
const count = async (s: Bench) => Number((await s.platform.db.query<{ n: string }>('select count(*) as n from runs_runs')).rows[0]?.n)

async function two() {
  const s = await bench()
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop', [account('claude', OTHER, { label: 'n•••@e•••.com' })])
  await s.set({ machine: desk.machineId, models: { claude: 'opus', codex: 'gpt-6-luna' } })
  const codex = (await s.keyOf(desk, 'codex')).source
  return { s, desk, laptop, codex }
}

async function ended(s: Bench, on: Paired, last: object = LIMIT) {
  const run = await s.start({ sessionId: 'talk', message: 'Count the pages' })
  const [spec] = await s.claim(on)
  assert.equal(spec?.id, run.id)
  await s.finish(on, run.id, spec!.leaseToken, last)
  return run
}

test('a waiting job moves to the other sign-in the person picks, as the same job, with its text and model', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start({ message: 'Count the pages' })
  assert.deepEqual([run.choice?.source, run.choice?.reason], [SHARED, 'default_agent'])
  const { status, body } = await send(s, run.id, SECOND)
  assert.equal(status, 200)
  assert.deepEqual([body.run.id, body.run.state, body.run.agent, body.run.requestedModel, body.run.choice?.source, body.run.choice?.reason], [run.id, 'queued', 'claude', 'opus', SECOND, 'sent_by_hand'])
  assert.equal(await count(s), 1)
  assert.deepEqual(await given(s, desk), [])
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.id, run.id)
  assert.match(spec?.prompt ?? '', /Count the pages/)
})

test('a waiting job moves to the other program with the person’s own model for it, and starts there afresh', async () => {
  const { s, desk, codex } = await two()
  const first = await ended(s, desk, { type: 'done', text: 'Twelve.' })
  const next = await s.start({ sessionId: 'talk', message: 'And the words?' })
  assert.notEqual(next.id, first.id)
  const { body } = await send(s, next.id, codex)
  assert.deepEqual([body.run.id, body.run.agent, body.run.requestedModel, body.run.choice?.reason], [next.id, 'codex', 'gpt-6-luna', 'sent_by_hand'])
  const [spec] = await s.claim(desk)
  assert.deepEqual([spec?.id, spec?.agent, spec?.resumeSessionId], [next.id, 'codex', undefined])
  assert.match(spec?.prompt ?? '', /Count the pages[\s\S]*And the words\?/)
})

test('a waiting job moved to the same program on another computer starts there from the text, and moved back it goes on in its conversation', async () => {
  const { s, desk, laptop } = await two()
  await ended(s, desk, { type: 'done', text: 'Twelve.' })
  const next = await s.start({ sessionId: 'talk', message: 'And the words?' })
  assert.equal((await send(s, next.id, SECOND)).status, 200)
  assert.equal((await send(s, next.id, SHARED)).status, 200)
  const [kept] = await s.claim(desk)
  assert.deepEqual([kept?.id, kept?.resumeSessionId], [next.id, 'agent-session-1'])
  await s.finish(desk, next.id, kept!.leaseToken)
  const last = await s.start({ sessionId: 'talk', message: 'And the lines?' })
  assert.equal((await send(s, last.id, SECOND)).status, 200)
  const [fresh] = await s.claim(laptop)
  assert.deepEqual([fresh?.id, fresh?.agent, fresh?.resumeSessionId], [last.id, 'claude', undefined])
  assert.match(fresh?.prompt ?? '', /Count the pages[\s\S]*And the words\?[\s\S]*And the lines\?/)
})

test('the page that shows the work reads the new account at once', async () => {
  const { s, codex } = await two()
  const run = await s.start({ sessionId: 'talk' })
  await send(s, run.id, codex)
  const shown = (await s.records.snapshot(s.person.accountId)).records.find(record => record.id === 'talk')
  const kept = (shown?.data?.['runs'] ?? []) as { id: string; agent: string }[]
  assert.deepEqual(kept.map(({ id, agent }) => [id, agent]), [[run.id, 'codex']])
})

test('a waiting job that moves still says where it started, and an ended one that is sent again does not', async () => {
  const { s, desk } = await two()
  s.runs.startedIn((_, { requestId }) => Promise.resolve(requestId === 'from-chat' ? 'telegram' : null))
  const shown = async () => {
    const session = (await s.records.snapshot(s.person.accountId)).records.find(record => record.id === 'talk')
    assert.ok(session?.data)
    return (session.data['runs'] as { id: string; startedIn?: string }[]).map(({ id, startedIn }) => [id, startedIn])
  }
  const run = await s.start({ sessionId: 'talk', requestId: 'from-chat' })
  await send(s, run.id, SECOND)
  assert.deepEqual(await shown(), [[run.id, 'telegram']])
  await send(s, run.id, SHARED)
  const [spec] = await s.claim(desk)
  await s.finish(desk, run.id, spec!.leaseToken, LIMIT)
  const { body } = await send(s, run.id, SECOND, 'sent-again')
  assert.deepEqual(await shown(), [[run.id, 'telegram'], [body.run.id, undefined]])
})

test('a job at a plan’s limit starts again from its saved text on another sign-in at the same provider, only when the person sends it', async () => {
  const { s, desk, laptop } = await two()
  const run = await ended(s, desk)
  assert.equal((await s.run(run.id)).reason, 'plan_limit')
  await s.settled()
  assert.deepEqual([await count(s), await given(s, laptop), await given(s, desk)], [1, [], []])
  const { status, body } = await send(s, run.id, SECOND)
  assert.equal(status, 200)
  assert.notEqual(body.run.id, run.id)
  assert.deepEqual([body.run.agent, body.run.requestedModel, body.run.choice?.source, body.run.choice?.reason], ['claude', 'opus', SECOND, 'sent_by_hand'])
  assert.deepEqual(await given(s, desk), [])
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.id, body.run.id)
  assert.match(spec?.prompt ?? '', /Count the pages/)
  assert.equal((await s.run(run.id)).state, 'failed')
})

for (const [name, last] of [['failed', { type: 'failed', error: 'No.' }], ['at a plan’s limit', LIMIT]] as const) {
  test(`a job that ${name === 'failed' ? 'failed' : 'stopped at a plan’s limit'} starts again with the other provider, and Try again stays where it was`, async () => {
    const { s, desk, codex } = await two()
    const run = await ended(s, desk, last)
    const { body } = await send(s, run.id, codex)
    assert.deepEqual([body.run.agent, body.run.requestedModel, body.run.choice?.reason], ['codex', 'gpt-6-luna', 'sent_by_hand'])
    const [spec] = await s.claim(desk)
    assert.deepEqual([spec?.id, spec?.agent, spec?.resumeSessionId], [body.run.id, 'codex', undefined])
    await s.finish(desk, spec!.id, spec!.leaseToken, { type: 'failed', error: 'No.' })
    const again = await s.post(`/api/runs/${body.run.id}/rerun`, {})
    assert.deepEqual([again.body.run.agent, again.body.run.choice?.source, again.body.run.choice?.reason], ['codex', codex, 'continues'])
  })
}

test('a job the person stopped can be sent to another account', async () => {
  const { s, laptop } = await two()
  const run = await s.start()
  await s.runs.stop(s.person.accountId, run.id)
  const { body } = await send(s, run.id, SECOND)
  assert.notEqual(body.run.id, run.id)
  assert.deepEqual(await given(s, laptop), [body.run.id])
})

test('an account of another person is refused, and the job stays as it was', async () => {
  const { s, desk } = await two()
  const stranger = await testSignIn(s.app, s.platform)
  const theirs = await s.pair(stranger.accountId, 'Theirs')
  await s.poll(theirs, [account('claude', 'e'.repeat(64))])
  const run = await s.start()
  const refused = await send(s, run.id, `claude/mark/${'e'.repeat(64)}`)
  assert.deepEqual(told(refused), [422, 'source_unknown'])
  assert.deepEqual((await s.run(run.id)).choice, run.choice)
  const res = await s.request('POST', `/api/runs/${run.id}/rerun`, { headers: stranger.headers, body: { requestId: 'theirs', pick: { source: `claude/mark/${'e'.repeat(64)}` } } })
  assert.equal(res.status, 404)
  const [spec] = await s.claim(desk)
  await s.finish(desk, run.id, spec!.leaseToken, LIMIT)
  assert.deepEqual(told(await send(s, run.id, `claude/mark/${'e'.repeat(64)}`)), [422, 'source_unknown'])
  assert.equal(await count(s), 1)
})

test('a job a computer has already taken stays there, and the person reads that it has started', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  const [spec] = await s.claim(desk)
  const refused = await send(s, run.id, SECOND)
  assert.deepEqual(told(refused), [409, 'already_started'])
  assert.match(refused.body.error?.message ?? '', /already started/)
  assert.deepEqual(await given(s, laptop), [])
  await s.finish(desk, run.id, spec!.leaseToken)
  assert.deepEqual(told(await send(s, run.id, SECOND)), [409, 'already_started'])
  assert.deepEqual([(await s.run(run.id)).state, await count(s)], ['done', 1])
})

async function backInLine() {
  const all = await two()
  const { s, desk } = all
  const run = await s.start()
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, run.id)
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'queued')
  return { ...all, run, spec: spec! }
}

test('a job its computer still holds stays there', async () => {
  const { s, desk, run } = await backInLine()
  await s.poll(desk, undefined, [run.id])
  assert.deepEqual(told(await send(s, run.id, SECOND)), [409, 'already_started'])
  assert.equal((await s.run(run.id)).choice?.source, SHARED)
})

test('once a job has moved, the computer that had it can neither report on it nor hold it back', async () => {
  const { s, desk, laptop, run, spec } = await backInLine()
  assert.equal((await send(s, run.id, SECOND)).status, 200)
  assert.deepEqual((await s.platform.db.query('select claimed_by, lease_hash from runs_runs where id = $1', [run.id])).rows, [{ claimed_by: null, lease_hash: null }])
  assert.notEqual((await s.report(desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
  await s.poll(desk, undefined, [run.id])
  s.platform.clock.advance(41_000)
  await s.poll(desk, undefined, [run.id])
  assert.notEqual((await s.run(run.id)).queuedCause, 'still_held')
  assert.deepEqual(await given(s, laptop), [run.id])
})

test('when a computer takes the job while the person sends it, one of the two wins and the job runs once', async () => {
  const { s, desk, laptop } = await two()
  for (let i = 0; i < 20; i++) {
    const run = await s.start()
    const [sent, taken] = i % 2 ? await Promise.all([send(s, run.id, SECOND), s.claim(desk)]) : await Promise.all([s.claim(desk), send(s, run.id, SECOND)]).then(([a, b]) => [b, a] as const)
    const later = await s.claim(laptop)
    const [spec] = [...taken, ...later]
    assert.deepEqual([...taken, ...later].map(({ id }) => id), [run.id])
    assert.deepEqual(told(sent), taken.length ? [409, 'already_started'] : [200, undefined])
    assert.equal((await s.run(run.id)).choice?.source, taken.length ? SHARED : SECOND)
    await s.finish(taken.length ? desk : laptop, run.id, spec!.leaseToken)
  }
})

test('a job moved after a computer looked at the line is not handed out for its old account', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  const claimed = await s.platform.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('runs:places:' || $1, 0))`, [desk.machineId])
    const claiming = s.claim(desk)
    const waits = async () => Number((await tx.query<{ n: string }>(`select count(*) as n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)).rows[0]?.n)
    await waitFor('the claim to wait for the advisory lock', async () => (await waits()) > 0, { during: claiming, seen: () => 'no waiting advisory lock' })
    assert.equal((await send(s, run.id, SECOND)).status, 200)
    return { claiming }
  })
  assert.deepEqual(await waitFor('the claim after the job moved', claimed.claiming), [])
  assert.deepEqual(await given(s, laptop), [run.id])
})

test('a moved job stays in the line for the account it moved to', async () => {
  const { s, desk } = await two()
  const colleague = newAccount()
  const theirs = await s.computer('Theirs', [account('claude', OTHER)], undefined, colleague)
  const moved = await s.start({ pick: { source: SHARED, machine: desk.machineId } })
  await s.platform.db.query('update runs_runs set started_by = $2 where id = $1', [moved.id, colleague])
  const goes = await s.start({ pick: { source: SHARED, machine: desk.machineId } })
  const claimed = await s.platform.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('runs:places:' || $1, 0))`, [desk.machineId])
    const claiming = s.claim(desk)
    const waits = async () => Number((await tx.query<{ n: string }>(`select count(*) as n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)).rows[0]?.n)
    while (!(await waits())) await new Promise(resolve => setImmediate(resolve))
    assert.equal((await s.runs.rerun(s.person.accountId, moved.id, { startedBy: colleague, pick: { source: SECOND } })).id, moved.id)
    return { claiming }
  })
  assert.deepEqual((await claimed.claiming).map(run => run.id), [goes.id])
  assert.equal((await s.run(moved.id)).state, 'queued')
  assert.deepEqual(await given(s, theirs), [moved.id])
})

test('a job whose lookup failed keeps its ten minutes when it moves, and does not hold up the next one', async () => {
  const { s, desk, laptop } = await two()
  s.runs.material(async (tx, run) => {
    if (run.requestId === 'channels:inb_1') await tx.query('select 1 / 0')
    return null
  })
  const unread = await s.start({ requestId: 'channels:inb_1', sessionId: 'unread' })
  assert.deepEqual(await given(s, desk), [])
  s.platform.clock.advance(6 * 60_000)
  await s.poll(laptop)
  await s.poll(desk)
  assert.equal((await send(s, unread.id, SECOND)).status, 200)
  const next = await s.start({ sessionId: 'next' })
  const { body } = await send(s, next.id, SECOND)
  assert.equal(body.run.queuedReason, null)
  const [begun] = await s.claim(laptop)
  assert.equal(begun?.id, next.id)
  await s.finish(laptop, next.id, begun!.leaseToken)
  assert.equal((await s.run(unread.id)).state, 'queued')
  s.platform.clock.advance(5 * 60_000)
  assert.deepEqual(await given(s, laptop), [])
  const { state, reason } = await s.run(unread.id)
  assert.deepEqual([state, reason], ['failed', 'material_not_read'])
})

const blocked = async (s: Bench) => Number((await s.platform.db.query<{ n: string }>(`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rows[0]?.n)

async function behind(s: Bench, id: string, ...steps: (() => Promise<unknown>)[]) {
  const begun: Promise<unknown>[] = []
  await s.platform.db.tx(async tx => {
    await tx.query('select 1 from runs_runs where id = $1 for update', [id])
    for (const step of steps) {
      begun.push(step())
      const until = Date.now() + 20_000
      while ((await blocked(s)) < begun.length) {
        assert.ok(Date.now() < until, 'the step waits for the job')
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    }
  })
  return Promise.all(begun)
}

const STOPPED = [409, 'already_stopped', 'This was stopped before it could move. To run it, send it to the account again.']
const ENDED = [409, 'already_ended', 'This ended before it could move. To run it, send it to the account again.']
const read = ({ status, body }: Sent) => [status, body.error?.code, body.error?.message]

for (const waiting of [true, false]) test(`when Stop comes first while a job is being sent${waiting ? '' : ' from an earlier page'}, the person reads that it was stopped, and nothing runs`, async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  const [, sent] = await behind(s, run.id, () => s.runs.stop(s.person.accountId, run.id), () => (waiting ? sendWaiting : send)(s, run.id, SECOND))
  assert.deepEqual(read(sent as Sent), STOPPED)
  assert.deepEqual([(await s.run(run.id)).state, await count(s), await given(s, desk), await given(s, laptop)], ['stopped', 1, [], []])
})

test('when the move comes first, Stop ends the moved job', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  const [sent] = await behind(s, run.id, () => sendWaiting(s, run.id, SECOND), () => s.runs.stop(s.person.accountId, run.id))
  assert.equal((sent as Sent).status, 200)
  const { state, choice } = await s.run(run.id)
  assert.deepEqual([state, choice?.source, await count(s), await given(s, desk), await given(s, laptop)], ['stopped', SECOND, 1, [], []])
})

test('when Stop and the move are pressed together, one comes first and the job never runs', async () => {
  const { s, desk, laptop } = await two()
  for (let i = 0; i < 20; i++) {
    const run = await s.start()
    const stop = () => s.runs.stop(s.person.accountId, run.id)
    const move = () => sendWaiting(s, run.id, SECOND)
    const sent = i % 2 ? (await Promise.all([move(), stop()]))[0] : (await Promise.all([stop(), move()]))[1]
    const { state, choice } = await s.run(run.id)
    if (choice?.source === SECOND) assert.equal(sent.status, 200)
    else assert.deepEqual(read(sent), STOPPED)
    assert.deepEqual([state, await count(s), await given(s, desk), await given(s, laptop)], ['stopped', i + 1, [], []])
  }
})

test('a job stopped before the move arrives stays stopped when the page saw it waiting, and runs again when the page saw it stopped', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  await s.runs.stop(s.person.accountId, run.id)
  assert.deepEqual(read(await sendWaiting(s, run.id, SECOND)), STOPPED)
  assert.deepEqual([(await s.run(run.id)).state, await count(s), await given(s, laptop)], ['stopped', 1, []])
  const { status, body } = await send(s, run.id, SECOND)
  assert.equal(status, 200)
  assert.notEqual(body.run.id, run.id)
  assert.deepEqual([await given(s, desk), await given(s, laptop)], [[], [body.run.id]])
})

test('a job that failed before the move starts nothing and says that it ended', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  const [spec] = await s.claim(desk)
  await s.finish(desk, run.id, spec!.leaseToken, LIMIT)
  assert.deepEqual(read(await sendWaiting(s, run.id, SECOND)), ENDED)
  assert.deepEqual([(await s.run(run.id)).state, await count(s), await given(s, laptop)], ['failed', 1, []])
})

for (const state of ['running', 'stopping', 'waiting_input', 'done', 'lost']) test(`a job that is ${state} has started, and a page that saw it waiting starts nothing`, async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start()
  await s.claim(desk)
  await s.platform.db.query('update runs_runs set state = $2 where id = $1', [run.id, state])
  assert.deepEqual(told(await sendWaiting(s, run.id, SECOND)), [409, 'already_started'])
  assert.deepEqual([(await s.run(run.id)).state, await count(s), await given(s, laptop)], [state, 1, []])
})

test('the same request sent twice answers what the first did, also after the moved job ran, and starts nothing', async () => {
  const { s, laptop } = await two()
  const run = await s.start()
  const pick = { source: SECOND, model: 'sonnet', machine: laptop.machineId }
  const again = async () => { const { status, body } = await sendWaiting(s, run.id, pick, 'once'); return [status, body.run.id, body.run.choice?.source, body.run.requestedModel] }
  const first = await again()
  assert.deepEqual(first, [200, run.id, SECOND, 'sonnet'])
  assert.deepEqual(await again(), first)
  const [spec] = await s.claim(laptop)
  assert.deepEqual(await again(), first)
  await s.finish(laptop, run.id, spec!.leaseToken, LIMIT)
  assert.deepEqual(await again(), first)
  assert.deepEqual([await count(s), await given(s, laptop)], [1, []])
})

test('a second move to the same account with another model or computer takes effect while the job waits, and not after it started', async () => {
  const { s, laptop } = await two()
  const studio = await s.computer('Studio', [account('claude', OTHER, { label: 'n•••@e•••.com' })])
  const run = await s.start()
  const now = async (model: string, machine: Paired) => {
    const { status, body } = await sendWaiting(s, run.id, { source: SECOND, model, machine: machine.machineId })
    return [status, body.run?.requestedModel, (await s.platform.db.query<{ machine_id: string }>('select machine_id from runs_runs where id = $1', [run.id])).rows[0]?.machine_id]
  }
  assert.deepEqual(await now('opus', laptop), [200, 'opus', laptop.machineId])
  assert.deepEqual(await now('sonnet', laptop), [200, 'sonnet', laptop.machineId])
  assert.deepEqual(await now('sonnet', studio), [200, 'sonnet', studio.machineId])
  assert.equal(await count(s), 1)
  const [spec] = await s.claim(studio)
  assert.equal(spec?.id, run.id)
  assert.deepEqual(told(await sendWaiting(s, run.id, { source: SECOND, model: 'opus' })), [409, 'already_started'])
  assert.deepEqual(told(await sendWaiting(s, run.id, { source: SECOND, machine: laptop.machineId })), [409, 'already_started'])
  assert.equal((await sendWaiting(s, run.id, SECOND)).status, 200)
})

test('a request that saw the job waiting must name an account', async () => {
  const { s } = await two()
  const run = await s.start()
  await s.runs.stop(s.person.accountId, run.id)
  assert.equal((await s.post(`/api/runs/${run.id}/rerun`, { ifWaiting: true })).status, 400)
  assert.equal(await count(s), 1)
})

test('sent twice with the same request, a waiting job moves once and an ended one gives one new job', async () => {
  const { s, desk, laptop } = await two()
  const run = await s.start({ sessionId: 'talk' })
  const moves = [await send(s, run.id, SECOND, 'move'), await send(s, run.id, SECOND, 'move')]
  assert.deepEqual(moves.map(({ status, body }) => [status, body.run.id]), [[200, run.id], [200, run.id]])
  const [spec] = await s.claim(laptop)
  assert.deepEqual((await send(s, run.id, SECOND, 'move')).body.run.id, run.id)
  await s.finish(laptop, run.id, spec!.leaseToken, LIMIT)
  const twice = await Promise.all([send(s, run.id, SHARED, 'again'), send(s, run.id, SHARED, 'again')])
  assert.equal(new Set(twice.map(({ body }) => body.run.id)).size, 1)
  assert.equal(await count(s), 2)
  assert.equal((await given(s, desk)).length, 1)
})

test('work with a stranger’s text is refused for Codex with the reason, waiting or ended, and moves between Claude accounts', async () => {
  const { s, desk, laptop, codex } = await two()
  const marked: Record<string, unknown> = { title: 'Mail', description: 'Do it', project: null, outside: true }
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mkt', op: 'put', collection: 'issues', id: 'MKT-1', data: marked as never }])
  const run = await s.start({ sessionId: 'talk', issueId: 'MKT-1' })
  const waiting = await send(s, run.id, codex)
  assert.deepEqual(told(waiting), [409, 'not_held'])
  assert.match(waiting.body.error?.message ?? '', /Claude Code/)
  assert.deepEqual((await s.run(run.id)).choice, run.choice)
  assert.equal((await send(s, run.id, SECOND)).status, 200)
  const [spec] = await s.claim(laptop)
  await s.finish(laptop, run.id, spec!.leaseToken, LIMIT)
  assert.deepEqual(told(await send(s, run.id, codex)), [409, 'not_held'])
  assert.equal(await count(s), 1)
  assert.deepEqual(await given(s, desk), [])
})

test('a job sent to another account gets the earlier reply with the marks of the run that wrote it', async () => {
  const { s, desk, laptop } = await two()
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'issue', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Mail title', project: null, outside: true } as never }])
  const about = { sessionId: 'talk', issueId: 'MKT-1' }
  const first = await s.start({ ...about, message: 'Count the pages' })
  const [spec] = await s.claim(desk)
  await s.finish(desk, first.id, spec!.leaseToken, { type: 'done', text: 'Twelve.' })
  const next = await s.start({ ...about, message: 'And the words?' })
  assert.equal((await send(s, next.id, SECOND)).status, 200)
  const [fresh] = await s.claim(laptop)
  assert.deepEqual([fresh?.id, fresh?.resumeSessionId], [next.id, undefined])
  assert.match(fresh?.prompt ?? '', /\nYou: <<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\n\s*Twelve\.\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>\n\nAnd the words\?$/)
  assert.match(fresh?.prompt ?? '', /can also be your own earlier message/)
})

test('Factory drafting is not sent to Codex', async () => {
  const { s, codex } = await two()
  const run = await s.start({ factory: { record: null } })
  assert.deepEqual(told(await send(s, run.id, codex)), [422, 'needs_claude'])
  assert.deepEqual((await s.run(run.id)).choice, run.choice)
})

test('a job sent to an account whose computer is off waits for it, and says so', async () => {
  const { s, desk, laptop } = await two()
  s.platform.clock.advance(10 * 60_000)
  await s.poll(desk)
  const run = await s.start()
  const { body } = await send(s, run.id, SECOND)
  assert.equal(body.run.queuedCause, 'chosen_offline')
  assert.match(body.run.queuedReason ?? '', /Laptop/)
  assert.deepEqual(await given(s, desk), [])
  assert.deepEqual(await given(s, laptop), [run.id])
})

test('a waiting job that was sent to another account still ends when its private issue is deleted, and neither computer gets it', async () => {
  const { s, desk, laptop } = await two()
  const change = async (op: 'put' | 'patch' | 'delete', data?: object) => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `issue-${op}-${Math.random()}`, collection: 'issues', id: 'SHUT', op, ...(data && { data }) }] as Parameters<typeof s.records.mutate>[2])
    assert.equal(result?.status, 'applied')
  }
  await change('put', { title: 'Salary review', importedPrivate: true, project: 'p-1' })
  const run = await s.start({ issueId: 'SHUT' })
  assert.equal((await send(s, run.id, SECOND)).status, 200)
  await change('patch', { project: null })
  await change('delete')
  assert.deepEqual([await given(s, desk), await given(s, laptop)], [[], []])
  const { state, reason } = await s.run(run.id)
  assert.deepEqual([state, reason], ['stopped', 'issue_gone'])
})

test('a job sent to another account keeps the list of what it was made from, waiting or ended, and is refused once that is private', async () => {
  const { s, desk, codex } = await two()
  const { accountId } = s.person
  const put = (id: string, collection: 'issues' | 'documents', data: object) => s.records.mutate(accountId, 'browser', [{ mutationId: `m-${id}-${JSON.stringify(data).length}`, collection, id, op: 'put', data: data as never }])
  await put('PAY', 'issues', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await put('doc-pay', 'documents', { title: 'Memo', issue: 'PAY', body: [] })
  const run = await s.start({ sessionId: 'talk', documentId: 'doc-pay', message: 'Shorter' })
  const made = (await s.runs.givenTo(accountId, run.id)).toSorted()
  assert.deepEqual(made, ['PAY', 'doc-pay'])
  assert.equal((await send(s, run.id, codex)).status, 200)
  assert.deepEqual((await s.runs.givenTo(accountId, run.id)).toSorted(), made)
  const [spec] = await s.claim(desk)
  await s.finish(desk, run.id, spec!.leaseToken, LIMIT)
  const again = await send(s, run.id, SHARED)
  assert.equal(again.status, 200)
  assert.deepEqual((await s.runs.givenTo(accountId, again.body.run.id)).toSorted(), made)
  const [next] = await s.claim(desk)
  await s.finish(desk, next!.id, next!.leaseToken, LIMIT)
  await put('PAY', 'issues', { title: 'Pay', importedPrivate: true, project: null })
  assert.deepEqual(told(await send(s, again.body.run.id, codex)), [409, 'issue_private'])
})

test('a build can’t be sent to another account by hand, while it waits or once it has ended, and it stays as it was', async () => {
  const { s, desk } = await two()
  const { id, choice } = await s.start({
    sessionId: 'wo-1', prompt: 'Build it.', machineId: desk.machineId,
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: (await s.keyOf(desk, 'claude')).id, proxy: null },
  })
  assert.deepEqual(told(await send(s, id, SECOND)), [409, 'work_order_run'])
  const waiting = await s.run(id)
  assert.deepEqual([waiting.state, waiting.choice?.source], ['queued', choice?.source])
  await s.runs.stop(s.person.accountId, id)
  assert.deepEqual(told(await send(s, id, SECOND)), [409, 'work_order_run'])
  assert.equal((await s.run(id)).state, 'stopped')
})

test('a chat that started fresh keeps out what it left out when its waiting job is sent to the other program, and goes on only from its new folder', async () => {
  const { s, desk, codex } = await two()
  const issue = (data: object) => s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `issue-${Math.random()}`, collection: 'issues', id: 'SHUT', op: 'put', data: { title: 'Salary review', importedPrivate: true, ...data } }] as Parameters<typeof s.records.mutate>[2])
  await issue({ project: 'p-1' })
  let n = 0
  const ask = async (more: object = {}) => { n += 1; return s.start({ sessionId: 'talk', message: `Question ${n}`, sources: ['SHUT'], ...more }) }
  const answer = async () => {
    const [spec] = await s.claim(desk)
    assert.ok(spec)
    assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: `agent-session-${n}` }, { seq: 2, type: 'done', text: `Answer ${n}` }])).status, 200)
    return spec
  }
  await ask()
  const before = await answer()
  await issue({ project: null })
  await ask()
  const fresh = await answer()
  assert.notEqual(fresh.folder, before.folder)
  const waiting = await ask()
  const sent = await send(s, waiting.id, codex)
  assert.deepEqual([sent.status, sent.body.run.id], [200, waiting.id])
  const moved = await answer()
  assert.deepEqual([moved.id, moved.agent, moved.folder, moved.resumeSessionId], [waiting.id, 'codex', fresh.folder, undefined])
  assert.doesNotMatch(moved.prompt, /Answer 1/)
  assert.match(moved.prompt, /Question 1[\s\S]*Question 2[\s\S]*Answer 2[\s\S]*Question 3/)
  await ask()
  const next = await answer()
  assert.deepEqual([next.agent, next.folder, next.resumeSessionId], ['codex', fresh.folder, 'agent-session-3'])
  await ask({ pick: { source: SHARED } })
  const back = await answer()
  assert.deepEqual([back.agent, back.folder, back.resumeSessionId], ['claude', fresh.folder, 'agent-session-2'])
  assert.doesNotMatch(back.prompt, /Answer 1/)
})

test('with ROUTER=off nothing is sent to another account, and the person reads it', async () => {
  const s = await bench({ router: false })
  const desk = await s.computer('Desk')
  await s.computer('Laptop', [account('claude', OTHER)])
  const run = await s.start({ machineId: desk.machineId })
  assert.deepEqual(told(await send(s, run.id, SECOND)), [409, 'accounts_not_chosen'])
  const [spec] = await s.claim(desk)
  await s.finish(desk, run.id, spec!.leaseToken, LIMIT)
  assert.deepEqual(told(await send(s, run.id, SECOND)), [409, 'accounts_not_chosen'])
  assert.equal(await count(s), 1)
  assert.equal((await s.post(`/api/runs/${run.id}/rerun`, {})).status, 200)
})

for (const state of ['queued', 'running', 'done', 'failed'] as const) {
  test(`a start sent again to another account runs once when the first one had arrived and is ${state}`, async () => {
    const { s, desk, laptop } = await two()
    const again = (more: object = {}) => s.post('/api/runs', { requestId: 'second', sessionId: 'talk', message: 'Count the pages', pick: { source: SECOND }, ...more })
    const first = await s.start({ requestId: 'first', sessionId: 'talk', message: 'Count the pages' })
    if (state !== 'queued') {
      const [spec] = await s.claim(desk)
      if (state !== 'running') await s.finish(desk, first.id, spec!.leaseToken, state === 'done' ? { type: 'done', text: 'Twelve.' } : { type: 'failed', error: 'No.' })
    }
    assert.equal((await s.run(first.id)).state, state)
    assert.deepEqual(told(await again({ insteadOf: ['earlier', 'first'] })), [409, 'start_arrived'])
    assert.equal(await count(s), 1)
    assert.deepEqual(await given(s, laptop), [])
    assert.deepEqual(told(await again()), state === 'queued' || state === 'running' ? [409, 'session_busy'] : [200, undefined])
  })
}

test('a start that stands in for ones Legan never got begins, and is the same job when sent again', async () => {
  const { s, laptop } = await two()
  await s.start({ requestId: 'elsewhere', sessionId: 'other' })
  const stranger = await testSignIn(s.app, s.platform)
  await s.runs.start(stranger.accountId, { startedBy: stranger.accountId, requestId: 'theirs', sessionId: 'talk', message: 'Do it' })
  const start = () => s.post('/api/runs', { requestId: 'second', insteadOf: ['first', 'elsewhere', 'theirs'], sessionId: 'talk', message: 'Count the pages', pick: { source: SECOND } })
  const [one, same] = [await start(), await start()]
  assert.deepEqual([one.status, same.status, one.body.run.choice?.source], [200, 200, SECOND])
  assert.equal(same.body.run.id, one.body.run.id)
  assert.deepEqual(await given(s, laptop), [one.body.run.id])
})

test('a run keeps the request ids of the earlier versions its message stands in for', async () => {
  const { s } = await two()
  const edited = await s.start({ requestId: 'third', insteadOf: ['first', 'second'], sessionId: 'talk', message: 'Count the pages.' })
  const plain = await s.start({ requestId: 'only', sessionId: 'other', message: 'Count the lines.' })
  const { rows } = await s.platform.db.query<{ id: string; ids: string[] | null }>('select id, instead_of as ids from runs_runs')
  assert.deepEqual(Object.fromEntries(rows.map(({ id, ids }) => [id, ids])), { [edited.id]: ['first', 'second'], [plain.id]: null })
})

test('a reply added to a start Legan had already finished does not run the first message again', async () => {
  const { s, desk } = await two()
  const first = await s.start({ requestId: 'first', sessionId: 'talk', message: 'Count the pages' })
  const [spec] = await s.claim(desk)
  await s.finish(desk, first.id, spec!.leaseToken)
  assert.deepEqual(told(await s.post('/api/runs', { requestId: 'second', insteadOf: ['first'], sessionId: 'talk', message: 'Count the pages\n\nAnd the words.' })), [409, 'start_arrived'])
  assert.equal(await count(s), 1)
})

for (const [timing, when] of [['finished', 'the first has finished'], ['working', 'the first is working'], ['together', 'both arrive together']] as const) {
  test(`a start and its edited copy make one run when ${when}`, async () => {
    const { s, desk } = await two()
    const first = Promise.withResolvers<void>()
    const edited = Promise.withResolvers<void>()
    const input = { sessionId: 'talk', requestId: 'first', message: 'Count the pages.' }
    const original = first.promise.then(() => s.post('/api/runs', input))
    const replacement = edited.promise.then(() => s.post('/api/runs', { ...input, requestId: 'second', insteadOf: ['first'], message: input.message + '\n\nAnd the words.' }))
    first.resolve()
    if (timing !== 'together') {
      const sent = await original
      assert.equal(sent.status, 200)
      const [spec] = await s.claim(desk)
      assert.equal(spec?.id, sent.body.run.id)
      if (timing === 'finished') await s.finish(desk, spec!.id, spec!.leaseToken)
      assert.equal((await s.run(spec!.id)).state, timing === 'finished' ? 'done' : 'running')
    }
    edited.resolve()
    const [one, twoSent] = await Promise.all([original, replacement])
    if (one.status === 200) assert.deepEqual(told(twoSent), [409, 'start_arrived'])
    else {
      assert.equal(timing, 'together')
      assert.deepEqual(told(one), [409, 'session_busy'])
      assert.equal(twoSent.status, 200)
    }
    assert.equal(await count(s), 1)
  })
}
