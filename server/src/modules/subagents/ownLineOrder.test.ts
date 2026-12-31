import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { CHANGES_TURN, endedByEarlierServer, markStopped, seenByEarlierServer, stopByEarlierServer, turnsIn } from '../runs/testing/turns.ts'
import { asker } from './testing/asks.ts'
import { sourceOf } from './testing/bench.ts'
import { CHAT, own, type Own } from './testing/ownLine.ts'
import { beside, meetAtWrite } from './testing/sideBySide.ts'

const stop = (s: Own, { id }: Pick<RunSpec, 'id'>) => s.runs.stop(s.me, id as RunId)
const stopped = async (s: Own, works: RunSpec) => {
  await s.report(works, [{ type: 'stopped' }])
  await s.drain()
}

async function lose(s: Own, { id }: Pick<RunSpec, 'id'>) {
  for (let i = 0; i < 40 && (await s.run(id)).state !== 'lost'; i++) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
  }
  assert.equal((await s.run(id)).state, 'lost')
  await s.drain()
}

const ENDS: Record<string, (s: Own, works: RunSpec) => Promise<unknown>> = {
  'a failure': (s, works) => s.report(works, [{ type: 'failed', error: 'It broke.' }]),
  'a plan limit': (s, works) => s.report(works, [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: '2027-01-02T00:00:00.000Z' } }]),
  'an end that nobody asked for': (s, works) => s.report(works, [{ type: 'stopped' }]),
  'a lost computer': lose,
}

test('a message sent after Stop starts when the turn has stopped, and what waited before stays paused', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('Before')
  await stop(s, works)
  await s.waits('After')
  await s.waits('And this')
  assert.deepEqual(await s.states(), ['paused', 'waiting', 'waiting'])
  await stopped(s, works)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'After'], ['paused', 'waiting']])
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'After', 'And this'], ['paused']])
})

test('Send on a paused message while the turn is stopping starts it when the turn has stopped', async () => {
  const s = await own()
  const works = await s.working()
  const { id } = await s.waits('One')
  await s.waits('Two')
  await stop(s, works)
  assert.equal((await s.press('send', id)).state, 'waiting')
  await stopped(s, works)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['paused']])
})

test('a message written in the same moment as the stop starts or is paused', async () => {
  const s = await own()
  const works = await s.working()
  const [, said] = await meetAtWrite(s, CHANGES_TURN, () => stop(s, works), () => s.send('Now'))
  assert.ok(said.waiting, JSON.stringify(said))
  await stopped(s, works)
  const started = (await s.messages()).filter(message => message === 'Now').length
  assert.deepEqual(await s.states(), started ? [] : ['paused'])
  assert.ok(started < 2)
})

test('a message of an agent that comes while the chat is stopping starts after the stop', async () => {
  const s = await own()
  const main = await asker(s)
  const works = await s.working()
  await s.waits('Mine, before')
  await stop(s, works)
  await s.platform.db.tx(tx => s.runs.line.put(tx, s.me, { session: CHAT, person: s.me, from: main.sessionId, writtenBy: { by: 'agent', run: main.id as RunId }, key: 'line-agent', countsFor: main.id, message: 'From an agent', carries: [] }))
  await stopped(s, works)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'From an agent'], ['paused']])
})

test('a message sent after Stop starts when the computer goes away before the turn has stopped', async () => {
  const s = await own()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.roomy(laptop)
  await s.poll(laptop)
  const works = await s.working()
  await s.waits('Before')
  await stop(s, works)
  const { id } = await s.waits('After')
  await s.machines.revoke(s.me, s.desk.machineId)
  await s.drain()
  assert.equal((await s.run(works.id)).state, 'stopped')
  assert.deepEqual([await s.messages(), await s.states(), (await s.read(id)).state], [['Go', 'After'], ['paused'], 'started'])
})

test('when a move is refused, the messages wait until Send', async () => {
  const s = await own()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.roomy(laptop)
  await s.poll(laptop)
  const works = await s.working()
  const { id } = await s.waits('One')
  assert.equal((await s.request(`/api/runs/${works.id}/move`, { pick: { source: sourceOf('claude'), machine: laptop.machineId } })).status, 200)
  await s.machines.revoke(s.me, laptop.machineId)
  await stopped(s, works)
  await s.drain()
  assert.equal((await s.run(works.id)).moving?.state, 'refused')
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], ['waiting']])
  await s.press('send', id)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})

for (const [name, ends] of Object.entries(ENDS)) {
  test(`after ${name} a new message goes to the end of the line, and the first one starts`, async () => {
    const s = await own()
    const works = await s.working()
    await s.waits('One')
    await s.waits('Two')
    await ends(s, works)
    await s.drain()
    assert.deepEqual([await s.messages(), await s.states()], [['Go'], ['waiting', 'waiting']])
    assert.ok((await s.send('Three')).waiting)
    await s.drain()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['waiting', 'waiting']])
    await s.ends()
    await s.ends()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One', 'Two', 'Three'], []])
  })

  test(`after ${name} Send on the second of three messages starts the first, and the others follow`, async () => {
    const s = await own()
    const works = await s.working()
    await s.waits('One')
    const { id } = await s.waits('Two')
    await s.waits('Three')
    await ends(s, works)
    await s.drain()
    assert.equal((await s.press('send', id)).state, 'waiting')
    await s.drain()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['waiting', 'waiting']])
    await s.ends()
    await s.ends()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One', 'Two', 'Three'], []])
  })
}

test('after Stop, Send on the second of three messages starts only that one', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  const { id } = await s.waits('Two')
  await s.waits('Three')
  await stop(s, works)
  await stopped(s, works)
  await s.press('send', id)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Two'], ['paused', 'paused']])
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Two'], ['paused', 'paused']])
})

test('a lost turn that answers late does not take the line from the turn beside it', async () => {
  const s = await own()
  const works = await s.working()
  await lose(s, works)
  assert.ok((await s.send('One')).run)
  const next = await s.newest()
  await s.waits('Two')
  await s.done(next)
  await s.report(works, [{ type: 'done', text: 'Late.' }])
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One', 'Two'], []])
})

test('a message starts when a message of Legan gave way to one that was refused', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One', { requestId: 'one', insteadOf: ['zero'] })
  await s.report(works, [{ type: 'failed', error: 'It broke.' }])
  await s.runs.start(s.me, { sessionId: CHAT, requestId: 'legan', message: 'From Legan', startedBy: s.me, writtenBy: { by: 'legan' } })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'From Legan'], ['waiting']])
  assert.equal((await s.send('Old', { insteadOf: ['zero'] })).error?.code, 'edited_elsewhere')
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'From Legan', 'One'], []])
})

async function edits(t: TestContext) {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const works = await s.working()
  await s.waits('One', { requestId: 'one' })
  return { s, other, works }
}

test('two edits of one message at the same time: one waits, the other is refused', async t => {
  const { s, other, works } = await edits(t)
  const said = await Promise.all([s.send('Left', { requestId: 'left', insteadOf: ['one'] }), s.send('Right', { requestId: 'right', insteadOf: ['one'] }, other)])
  const kept = said.find(({ waiting }) => waiting)?.waiting
  const refused = said.find(({ error }) => error)
  assert.ok(kept)
  assert.deepEqual([refused?.status, refused?.error], [409, { code: 'edited_elsewhere', message: 'You already changed this message in another window. This text wasn’t sent.' }])
  assert.deepEqual((await s.line()).map(({ requestId }) => requestId), [kept.requestId])
  await s.done(works)
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', kept.requestId === 'left' ? 'Left' : 'Right'])
})

test('an edit that names every earlier try replaces them, and one that names only the first is refused', async t => {
  const { s, other } = await edits(t)
  await s.waits('Second', { requestId: 'second', insteadOf: ['one'] })
  await s.waits('Third', { requestId: 'third', insteadOf: ['one', 'second'] })
  assert.equal((await s.send('Old', { insteadOf: ['one'] }, other)).error?.code, 'edited_elsewhere')
  assert.equal((await s.send('Third', { requestId: 'third', insteadOf: ['one', 'second'] })).waiting?.state, 'waiting')
  assert.deepEqual((await s.line()).map(({ requestId }) => requestId), ['third'])
})

for (const first of ['failed', 'is done'] as const) test(`an edit is refused in a free chat when the turn of the other edit ${first}`, async t => {
  const { s, other, works } = await edits(t)
  await stop(s, works)
  await stopped(s, works)
  const left = await s.send('Left', { requestId: 'left', insteadOf: ['one'] })
  assert.ok(left.run)
  if (first === 'failed') await s.report(await s.newest(), [{ type: 'failed', error: 'It broke.' }])
  else await s.done(await s.newest())
  const right = await s.send('Right', { requestId: 'right', insteadOf: ['one'] }, other)
  assert.deepEqual([right.status, right.error?.code], [409, 'edited_elsewhere'])
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Left'], []])
})

test('an earlier server sees no message of the person in the line', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  assert.deepEqual(await seenByEarlierServer(s.platform.db, CHAT), [])
  await stop(s, works)
  await stopped(s, works)
  assert.deepEqual([await s.states(), await seenByEarlierServer(s.platform.db, CHAT)], [['paused'], []])
})

test('a message starts also when an earlier server ended the turn before it', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  await s.done(works)
  await endedByEarlierServer(s.platform.db, CHAT)
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go'])
  await s.tidy()
  await s.drain()
  await s.tidy()
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})

test('nothing that a stop or a failure holds is started by the sweep', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  await s.report(works, [{ type: 'failed', error: 'It broke.' }])
  await s.drain()
  await s.tidy()
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], ['waiting']])
  await markStopped(s.platform.db, works.id as RunId, 'stopped')
  await s.tidy()
  await s.drain()
  assert.equal((await turnsIn(s.platform.db, s.me, CHAT)).length, 1)
})

const stoppedElsewhere = (s: Own, { id }: Pick<RunSpec, 'id'>, state: 'stopping' | 'stopped') => {
  s.platform.clock.advance(1000)
  return stopByEarlierServer(s.platform.db, id, state, s.platform.clock.now())
}

test('a stop that an earlier server took pauses what waited before it when the turn ends', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('Before')
  await stoppedElsewhere(s, works, 'stopping')
  s.platform.clock.advance(1000)
  await s.waits('After')
  await stopped(s, works)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'After'], ['paused']])
})

test('after a stop that an earlier server took and ended, a new message starts and what waited before is paused', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('Before')
  await stoppedElsewhere(s, works, 'stopped')
  s.platform.clock.advance(1000)
  assert.ok((await s.send('After')).waiting)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'After'], ['paused']])
})

test('what a stop of an earlier server held stays held after a turn that this server started past it', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('Before')
  await stoppedElsewhere(s, works, 'stopped')
  s.platform.clock.advance(1000)
  assert.ok((await s.send('After', { waits: undefined })).run)
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'After'], ['paused']])
})

test('Send after a stop is not held by that stop when the turn ends', async () => {
  const s = await own()
  const works = await s.working()
  const { id } = await s.waits('One')
  await s.waits('Two')
  s.platform.clock.advance(1000)
  await stop(s, works)
  s.platform.clock.advance(1000)
  assert.equal((await s.press('send', id)).state, 'waiting')
  await stopped(s, works)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['paused']])
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['paused']])
})
