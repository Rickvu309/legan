import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { send } from './testing/asks.ts'
import { stillGoesOf } from './testing/sideBySide.ts'
import { scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const restart = [{ type: 'failed', reason: 'runner_restarted', error: 'Restarted' }]
const stopped = [{ type: 'stopped' }]

async function working() {
  const { s, main, session, sub, spec, ...rest } = await scene()
  await s.report(main, [])
  await s.report(spec, [])
  const stopAll = () => s.subagents.stopAll(s.me, s.me, session)
  const stopOne = () => s.subagents.stop(s.me, s.me, session, sub.session, 'person')
  const stopByAgent = async () => (await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text
  const ownTurn = () => s.runs.start(s.me, { sessionId: sub.session, requestId: 'own', message: 'Another question', startedBy: s.me })
  const actor = async () => {
    const reply = await s.app.request(`/api/subagents/chats/${sub.session}`, { headers: s.person.headers })
    assert.equal(reply.status, 200)
    return (await reply.json() as { subagent: { stoppedBy: string | null } }).subagent.stoppedBy
  }
  const together = async () => {
    assert.deepEqual(await rest.wakes(), [])
    assert.equal(await actor(), 'with_main')
    assert.equal((await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.stoppedBy, 'with_main')
  }
  return { s, main, session, sub, spec, stopAll, stopOne, stopByAgent, ownTurn, actor, together, ...rest }
}

for (const how of ['Stop', 'Stop all']) test(`${how} on a later turn counts the sub-agent still working from the first turn`, async () => {
  const { s, main, spec, write, stopAll, together } = await working()
  await s.done(main)
  const next = await s.works((await write()).id)
  await s.report(next, [])
  if (how === 'Stop') await s.runs.stop(s.me, next.id as RunId)
  else assert.equal(await stopAll(), 1)
  await s.report(next, stopped)
  await calm(s)
  await s.report(spec, stopped)
  await calm(s)
  await together()
})

test('Stop all counts a new turn in a chat that the person stopped separately before', async () => {
  const { s, main, spec, stopOne, stopAll, actor, ownTurn } = await working()
  await stopOne()
  await s.done(main)
  assert.equal(await stopAll(), 0)
  await s.report(spec, stopped)
  await calm(s)
  assert.equal(await actor(), 'person')
  await ownTurn()
  assert.equal(await stopAll(), 1)
  assert.equal(await actor(), 'with_main')
})

test('a separate Stop on a new turn keeps the person as its author', async () => {
  const { s, main, spec, stopAll, actor, ownTurn, stopOne, newest, write, turns } = await working()
  await s.done(main)
  await stopAll()
  await s.report(spec, stopped)
  await calm(s)
  assert.equal(await actor(), 'with_main')
  await ownTurn()
  const next = await newest()
  assert.equal(await stopOne(), true)
  await s.report(next, stopped)
  await calm(s)
  assert.equal(await actor(), 'person')
  await write()
  assert.match((await turns()).at(-1)!.prompt, /was stopped by the person/)
})

test('Stop all after a restart leaves the interrupted turn alone', async () => {
  const { s, main, spec, stopAll, own, wakes } = await working()
  await s.done(main)
  await s.report(spec, restart)
  await stopAll()
  await calm(s)
  assert.deepEqual([(await own()).length, await wakes()], [1, []])
})

test('Stop all reaches the turn that went on after a restart', async () => {
  const { s, main, spec, stopAll, newest, together } = await working()
  await s.report(spec, restart)
  await calm(s)
  const retry = await newest()
  assert.notEqual(retry.id, spec.id)
  await s.done(main)
  assert.equal(await stopAll(), 1)
  await s.report(retry, stopped)
  await calm(s)
  await together()
})

test('a result after an automatic retry waits for the person after Stop all', async () => {
  const { s, main, spec, stopAll, newest, wakes, write, turns } = await working()
  await s.report(spec, restart)
  await calm(s)
  const retry = await newest()
  await s.done(main)
  await s.done(retry, { text: 'Nine sacks.' })
  await stopAll()
  await calm(s)
  assert.deepEqual(await wakes(), [])
  await write()
  assert.equal((await turns()).at(-1)!.prompt.match(/Nine sacks\./g)?.length, 1)
})

test('taking back a message after a restart leaves the person’s own turn alone', async () => {
  const { s, spec, ownTurn, newest, says, stopByAgent, actor } = await working()
  await s.done(spec)
  await calm(s)
  await ownTurn()
  const next = await newest()
  await s.report(next, [])
  await says('Next')
  await s.report(next, restart)
  await stopByAgent()
  await calm(s)
  assert.equal(await actor(), null)
})

for (const started of [false, true]) test(`an earlier unread result stays quiet when Stop all ends the ${started ? 'running' : 'queued'} second task`, async () => {
  const { s, main, spec, says, newest, stopAll, write, turns, wakes, together } = await working()
  await s.done(spec, { text: 'Nine sacks.' })
  await calm(s)
  await says('Next')
  const next = started ? await newest() : null
  if (next) await s.report(next, [])
  await s.done(main)
  await calm(s)
  assert.deepEqual(await wakes(), [])
  assert.equal(await stopAll(), 1)
  if (next) await s.report(next, stopped)
  await calm(s)
  await together()
  await write()
  assert.equal((await turns()).at(-1)!.prompt.match(/Nine sacks\./g)?.length, 1)
})

test('a separate Stop in the sub-agent’s chat leaves an earlier unread result for the person', async () => {
  const { s, main, spec, stopAll, stopOne, ownTurn, newest, wakes, write, turns, actor } = await working()
  const other = await s.works((await s.started(main.id)).run)
  await s.done(spec, { text: 'Nine sacks.' })
  await s.done(main)
  await calm(s)
  assert.equal(await stopAll(), 1)
  await s.report(other, stopped)
  await calm(s)
  assert.deepEqual(await wakes(), [])
  await ownTurn()
  const next = await newest()
  await stopOne()
  await s.report(next, stopped)
  await calm(s)
  assert.deepEqual(await wakes(), [])
  assert.equal(await actor(), 'person')
  await write()
  assert.equal((await turns()).at(-1)!.prompt.match(/Nine sacks\./g)?.length, 1)
})

for (const first of ['person', 'agent']) test(`the main agent hears that the ${first} already asked for a stop until the computer confirms it`, async () => {
  const { s, spec, stopOne, stopByAgent } = await working()
  if (first === 'person') await stopOne()
  else await stopByAgent()
  assert.match(await stopByAgent(), /is already being stopped/)
  await s.report(spec, stopped)
  assert.match(await stopByAgent(), /had ended before/)
})

test('Stop all takes back a waiting message without claiming it stopped an already interrupted turn', async () => {
  const { s, spec, says, stopAll, actor, own, line } = await working()
  await says('Next')
  s.platform.clock.advance(1)
  await s.report(spec, restart)
  assert.equal(await stopAll(), 1)
  await calm(s)
  assert.deepEqual(await line(), ['stopped: with_main'])
  assert.equal(await actor(), null)
  assert.equal((await own()).length, 1)
})

test('a separate Stop after a second restart only takes back the waiting message', async () => {
  const { s, spec, says, stopOne, actor, own, newest, line } = await working()
  await s.report(spec, restart)
  await calm(s)
  const retry = await newest()
  await s.report(retry, [])
  await says('Next')
  s.platform.clock.advance(1)
  await s.report(retry, restart)
  assert.equal(await stopOne(), true)
  await calm(s)
  assert.deepEqual(await line(), ['stopped: chat_stopped'])
  assert.equal(await actor(), null)
  assert.equal((await own()).length, 2)
})

test('a separate stop followed by Stop all leaves no work pending for the main request', async () => {
  const { s, main, session, spec, stopOne, stopAll } = await working()
  await s.done(main)
  await stopOne()
  await s.report(spec, stopped)
  await stopAll()
  await calm(s)
  const about = { main: session, request: main.id, by: main.id as RunId }
  assert.equal(await s.platform.db.tx(tx => stillGoesOf(s)(tx, s.me, about)), false)
})

test('deleting a sub-agent after Stop all does not wake the main chat about its unread result', async () => {
  const { s, main, spec, sub, stopAll, wakes } = await working()
  await s.done(main)
  await s.done(spec)
  await stopAll()
  await s.write('agentSessions', sub.session, null)
  await calm(s)
  assert.deepEqual(await wakes(), [])
})

for (const how of ['Try again', 'a new task']) test(`${how} after Stop all wakes the main chat once with the new result`, async () => {
  const { s, main, spec, stopAll, newest, says, write, wakes, turns } = await working()
  await s.done(main)
  await stopAll()
  await s.report(spec, stopped)
  await calm(s)
  const next = how === 'Try again' ? null : await s.works((await write()).id)
  if (next) await says('Next', 'A1', next)
  else await s.runs.rerun(s.me, spec.id as RunId, { requestId: 'again', startedBy: s.me })
  await calm(s)
  await s.done(await newest(), { text: 'New result.' })
  if (next) await s.done(next)
  await calm(s)
  assert.equal((await wakes()).length, 1)
  assert.match((await turns()).at(-1)!.prompt, /New result\./)
})
