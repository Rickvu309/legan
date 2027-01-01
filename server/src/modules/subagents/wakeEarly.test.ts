import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markWaiting, turnsIn } from '../runs/testing/turns.ts'
import { CANT_START_MS, FULL_MS, LOST_MS } from './decide.ts'
import { bench } from './testing/bench.ts'
import { holdsIt } from './testing/sideBySide.ts'
import { family, isWake } from './testing/turns.ts'

test('a sub-agent that can’t start is told within 2 minutes, with the reason, once', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.done(main)
  const session = (await s.run(main.id)).sessionId
  await markWaiting(s.platform.db, sub.run, 'plan_limit', 'Codex is at its limit until 14:30.')
  const wakes = async () => (await turnsIn(s.platform.db, s.me, session)).filter(isWake)
  await s.drain()
  s.platform.clock.advance(CANT_START_MS - 1000)
  await s.drain()
  assert.equal((await wakes()).length, 0)
  s.platform.clock.advance(1000)
  await s.drain()
  const told = await wakes()
  assert.equal(told.length, 1)
  assert.match(told[0]!.prompt, /can’t start yet\. Codex is at its limit until 14:30\./)
})

test('a sub-agent that waits for a full computer is told once, after 10 minutes', async () => {
  const s = await bench()
  const main = await s.main()
  await s.started(main.id)
  await s.done(main)
  const session = (await s.run(main.id)).sessionId
  const wakes = async () => (await turnsIn(s.platform.db, s.me, session)).filter(isWake)
  for (const ms of [CANT_START_MS, FULL_MS - CANT_START_MS - 1000]) {
    s.platform.clock.advance(ms)
    await s.drain()
  }
  assert.equal((await wakes()).length, 0)
  s.platform.clock.advance(16_000)
  await s.drain()
  assert.match((await wakes())[0]!.prompt, /waited for a free place/)
})

test('a sub-agent whose main chat ended while it was being started is still looked after', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const { db } = s.platform
  const { tx } = db
  let ended = false
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (...given: Parameters<typeof query>) => {
      if (!ended && String(given[0]).includes("'workspace:'") && await holdsIt(s, 'talk')(Object.assign(Object.create(held), { query }))) {
        ended = true
        await s.done(main)
        await s.drain()
      }
      return query(...given)
    }) as typeof held.query
    return work(held)
  }, ...more)
  const answer = await s.start(main.id)
  db.tx = tx
  assert.deepEqual([ended, (await s.run(main.id)).state], [true, 'done'])
  assert.ok(answer.ok)
  const wakes = async () => (await turnsIn(s.platform.db, s.me, 'talk')).filter(isWake)
  for (const ms of [CANT_START_MS, FULL_MS - CANT_START_MS]) {
    assert.equal((await wakes()).length, 0)
    s.platform.clock.advance(ms)
    await s.drain()
  }
  assert.match((await wakes())[0]?.prompt ?? '', /waited for a free place/)
})

test('a computer that goes offline while a sub-agent waits for a place there is told 105 seconds after it went', async () => {
  const s = await bench()
  const size = await s.app.request(`/api/machines/${s.desk.machineId}/at-once`, { method: 'PUT', headers: s.person.headers, body: JSON.stringify({ atOnce: 1 }) })
  assert.ok(size.ok)
  const main = await s.main()
  const sub = await s.started(main.id)
  const session = (await s.run(main.id)).sessionId
  const wakes = async () => (await turnsIn(s.platform.db, s.me, session)).filter(isWake)
  await s.done(main)
  await s.runs.start(s.me, { sessionId: 'busy', requestId: 'busy-1', message: 'Other work', startedBy: s.me, work: null })
  const seen: string[] = []
  let since = 0
  for (let at = 0; at < 400_000 && !(await wakes()).length; at += 5000) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
    await s.drain()
    const { queuedCause } = await s.run(sub.run)
    if (queuedCause !== seen.at(-1)) seen.push(String(queuedCause))
    if (queuedCause === 'chosen_offline' && !since) since = at
    if ((await wakes()).length) assert.ok(at - since >= CANT_START_MS && at - since <= CANT_START_MS + 20_000, `${at - since}`)
  }
  assert.ok(since > 0, seen.join())
  assert.match((await wakes())[0]!.prompt, /can’t start yet/)
})

test('lost contact is told as lost contact and never as failed, and the answer still comes when the computer is back', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'text', text: 'Reading' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.drain()
  assert.equal((await wakes()).length, 0)
  s.platform.clock.advance(LOST_MS)
  await s.drain()
  const [lost] = await wakes()
  assert.match(lost!.prompt, /has lost contact with its computer\. It has not failed/)
  const [spec] = await s.poll(s.desk, { running: [specs[0]!.id] })
  assert.equal(spec?.id, lost!.id)
  const res = await s.call(`/api/runner/runs/${specs[0]!.id}/events`, s.desk.token, { leaseToken: specs[0]!.leaseToken, events: [{ seq: 3, type: 'done', text: 'Back again.' }] })
  assert.equal(res.status, 200)
  await s.done(spec!)
  await s.drain()
  assert.match((await wakes())[1]!.prompt, /is done\.[\s\S]*Back again\./)
})

test('contact that is lost long after the start is told too', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  const [spec] = specs
  for (let seq = 1; seq <= 12; seq++) {
    const event = seq === 1 ? { type: 'started', sessionId: 'agent-1' } : { type: 'text', text: 'Reading' }
    assert.equal((await s.call(`/api/runner/runs/${spec!.id}/events`, s.desk.token, { leaseToken: spec!.leaseToken, events: [{ seq, ...event }] })).status, 200)
    s.platform.clock.advance(20_000)
    await s.drain()
  }
  assert.deepEqual(await wakes(), [])
  for (let gone = 0; gone < 3 * LOST_MS; gone += 10_000) {
    s.platform.clock.advance(10_000)
    await s.runs.sweep()
    await s.drain()
  }
  assert.match((await wakes())[0]!.prompt, /has lost contact/)
})

test('a question goes to the main chat first and to the person when its turn ends without an answer, once', async () => {
  const s = await bench()
  const { main, specs, subs, wakes } = await family(s, 1)
  const inbox = async () => (await s.records.list(s.me, 'inbox')).filter(record => record.id.includes(subs[0]!.session)).length
  const before = await inbox()
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'question', text: 'Which of the two years?' }])
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /asks something\.[\s\S]*Which of the two years\?/)
  assert.equal(await inbox(), before)
  await s.done(await s.works(wake!.id))
  await s.drain()
  assert.equal(await inbox(), before + 1)
  assert.equal((await wakes()).length, 1)
})

test('when the person answers the question of a sub-agent in its own chat, it works again and the main chat goes on with its answer', async () => {
  const s = await bench()
  const { main, session, specs, subs, wakes } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'question', text: 'May I use the web for this?' }])
  await s.drain()
  assert.equal((await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.state, 'asks_you')
  const answered = await s.runs.answer(s.me, specs[0]!.id, { text: 'No, use the file', requestId: 'answer-1', startedBy: s.me })
  assert.equal(answered.sessionId, subs[0]!.session)
  assert.deepEqual([(await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.state, (await wakes()).length], ['works', 0])
  await s.report(await s.works(answered.id), [{ type: 'done', text: 'The file says nine.' }])
  await s.drain()
  const [wake, ...more] = await wakes()
  assert.match(wake!.prompt, /The file says nine\./)
  assert.equal(more.length, 0)
})

test('a question about rights goes to the person and not to the main chat', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'question', text: 'May I use the web for this?' }])
  await s.drain()
  assert.deepEqual(await wakes(), [])
  const { rows } = await s.platform.db.query("select 1 from subagents_told where sub_run = $1 and what = 'asked_person'", [specs[0]!.id])
  assert.equal(rows.length, 1)
})

test('at its plan limit the main chat gets everything in one turn when the limit ends', async () => {
  const s = await bench()
  const { main, specs, wakes, turns } = await family(s, 3)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3 * 86_400_000)
  await s.report(main, [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window: 'seven_day', resetsAt: resetsAt.toISOString() } }])
  for (const [i, spec] of specs.entries()) await s.done(spec, { text: `Result ${i}.` })
  for (let hours = 0; hours < 71; hours += 10) {
    await s.drain()
    s.platform.clock.advance(10 * 3_600_000)
  }
  assert.equal((await turns()).length, 1 + Number(s.platform.clock.now() >= resetsAt && (await wakes()).length === 1))
  await s.drain()
  s.platform.clock.advance(3_600_000)
  await s.drain()
  assert.equal((await wakes()).length, 1)
  assert.match((await wakes())[0]!.prompt, /Result 0\.[\s\S]*Result 1\.[\s\S]*Result 2\./)
})
