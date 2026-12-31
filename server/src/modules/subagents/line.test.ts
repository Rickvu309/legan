import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { startSays, turnsIn } from '../runs/testing/turns.ts'
import { asker, oldChat } from './testing/asks.ts'
import { bench, type Bench } from './testing/bench.ts'
import { beside, firstThen, type Other } from './testing/sideBySide.ts'

const TO = 'ses-prices00'

async function office() {
  const s = await bench()
  await oldChat(s, TO)
  const main = await asker(s)
  return { s, main }
}

const put = (s: Pick<Bench, 'platform' | 'runs'>, me: Bench['me'], main: RunSpec, message: string) => s.platform.db.tx(tx => s.runs.line.put(tx, me, {
  session: TO, person: me, from: main.sessionId, writtenBy: { by: 'agent', run: main.id as RunId }, key: `line-${message}`, countsFor: main.id, message, carries: [],
}))
const lineOf = async (s: Bench, main: RunSpec) => (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ message, state, reason }) => [message, state, reason])
const messages = async (s: Bench) => (await turnsIn(s.platform.db, s.me, TO)).map(({ message }) => message)
const newest = async (s: Bench) => (await turnsIn(s.platform.db, s.me, TO)).at(-1)!

test('a message to a chat where nothing works starts at once, and the same one again starts nothing', async () => {
  const { s, main } = await office()
  assert.equal((await put(s, s.me, main, 'One')).isNew, true)
  assert.equal((await put(s, s.me, main, 'One')).isNew, false)
  await s.drain()
  assert.deepEqual(await messages(s), ['How much is it?', 'One'])
  assert.equal((await put(s, s.me, main, 'One')).message.state, 'started')
  await s.drain()
  assert.deepEqual(await messages(s), ['How much is it?', 'One'])
})

test('messages to a chat that works wait, and start one after the other in the order they were sent', async () => {
  const { s, main } = await office()
  const works = await asker(s, { sessionId: TO, message: 'The person first' })
  for (const message of ['One', 'Two']) await put(s, s.me, main, message)
  await s.drain()
  assert.deepEqual((await lineOf(s, main)).map(([, state]) => state), ['waiting', 'waiting'])
  await s.done(works)
  await s.drain()
  assert.deepEqual((await messages(s)).slice(2), ['One'])
  await s.done(await s.works((await newest(s)).id))
  await s.drain()
  assert.deepEqual((await messages(s)).slice(2), ['One', 'Two'])
  assert.deepEqual((await lineOf(s, main)).map(([, state]) => state), ['started', 'started'])
})

for (const [name, event, startsAgain] of [
  ['failed', { type: 'failed', error: 'It broke.' }, true],
  ['asks the person something', { type: 'question', text: 'Which one?' }, false],
] as const) test(`a turn that ${name} holds the line; the same message again ${startsAgain ? 'starts it' : 'does not start it either'}`, async () => {
  const { s, main } = await office()
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  await put(s, s.me, main, 'One')
  await s.report(works, [event])
  await s.drain()
  assert.deepEqual(await lineOf(s, main), [['One', 'waiting', null]])
  await put(s, s.me, main, 'One')
  await s.drain()
  assert.deepEqual(await lineOf(s, main), [['One', startsAgain ? 'started' : 'waiting', null]])
  assert.equal((await messages(s)).filter(message => message === 'One').length, startsAgain ? 1 : 0)
})

test('a chat that is deleted leaves no text of the messages to it or from it', async () => {
  for (const [gone, state] of [['to', 'refused'], ['from', 'stopped']] as const) {
    const { s, main } = await office()
    await asker(s, { sessionId: TO, message: 'Go' })
    await put(s, s.me, main, 'One')
    await s.write('agentSessions', gone === 'to' ? TO : main.sessionId, null)
    await s.drain()
    assert.deepEqual(await lineOf(s, main), [['', state, 'chat_deleted']])
    assert.ok(!(await messages(s)).includes('One'))
  }
})

async function twoServers(t: { after(work: () => unknown): void }) {
  const { s, main } = await office()
  const other: Other = await beside(s)
  t.after(() => other.platform.close())
  return { s, main, other }
}

test('a first message that is refused or stopped passes the line on to the next one', async () => {
  for (const how of ['refused', 'stopped'] as const) {
    const { s, main } = await office()
    const works = await asker(s, { sessionId: TO, message: 'Go' })
    const { message: first } = await put(s, s.me, main, 'One')
    await put(s, s.me, main, 'Two')
    await s.done(works)
    if (how === 'refused') startSays(s.platform.db, 'not_found', 'One')
    else assert.deepEqual(await s.platform.db.tx(tx => s.runs.line.stop(tx, s.me, [first.id], 'taken')), [first.id])
    await s.drain()
    await s.drain()
    assert.deepEqual((await lineOf(s, main)).map(([, state]) => state), [how, 'started'])
    assert.deepEqual((await messages(s)).slice(2), ['Two'])
  }
})

test('a chat that says it is busy although nothing works is tried again', async () => {
  const { s, main } = await office()
  await put(s, s.me, main, 'One')
  const works = startSays(s.platform.db, 'session_busy')
  await s.drain()
  works()
  assert.deepEqual(await lineOf(s, main), [['One', 'waiting', null]])
  s.platform.clock.advance(10 * 60_000)
  await s.drain()
  assert.deepEqual(await lineOf(s, main), [['One', 'started', null]])
})

test('a turn of the person that fails between the end and the start holds the line', async () => {
  const { s, main } = await office()
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  await put(s, s.me, main, 'One')
  await s.done(works)
  await s.report(await asker(s, { sessionId: TO, message: 'The person first' }), [{ type: 'failed', error: 'It broke.' }])
  await s.drain()
  assert.deepEqual(await lineOf(s, main), [['One', 'waiting', null]])
})

test('a message that is stopped just as it starts passes the line on to the next one', async t => {
  const { s, main, other } = await twoServers(t)
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  const { message: first } = await put(s, s.me, main, 'One')
  await put(s, s.me, main, 'Two')
  await s.done(works)
  const { tx } = s.platform.db
  const at = { stopped: false }
  s.platform.db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    if (!at.stopped && (await turnsIn(held, s.me, TO)).at(-1)?.message === 'Go') {
      at.stopped = true
      await other.platform.db.tx(own => other.runs.line.stop(own, s.me, [first.id], 'taken'))
    }
    return work(held)
  }, ...more)
  await s.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: works.id as RunId })
  s.platform.db.tx = tx
  await s.drain()
  assert.ok(at.stopped)
  assert.deepEqual((await lineOf(s, main)).map(([, state]) => state), ['stopped', 'started'])
})

test('a server that stops between the end of a turn and the start of the next message: another one starts it, once', async t => {
  const { s, main, other } = await twoServers(t)
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  await put(s, s.me, main, 'One')
  await s.done(works)
  assert.ok(!(await messages(s)).includes('One'))
  await Promise.all([other.platform.outbox.drain(), other.platform.outbox.drain(), s.drain()])
  assert.equal((await messages(s)).filter(message => message === 'One').length, 1)
  assert.deepEqual(await lineOf(s, main), [['One', 'started', null]])
})

test('a turn of the person between the end and the start goes first, and the message starts after it', async t => {
  const { s, main, other } = await twoServers(t)
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  for (const message of ['One', 'Two']) await put(s, s.me, main, message)
  await s.done(works)
  const first = await asker(s, { sessionId: TO, message: 'The person first' })
  await other.platform.outbox.drain()
  assert.deepEqual((await lineOf(s, main)).map(([, state]) => state), ['waiting', 'waiting'])
  await s.done(first)
  await other.platform.outbox.drain()
  assert.deepEqual((await messages(s)).slice(1), ['Go', 'The person first', 'One'])
})

test('a message against the end of the turn before it, on two servers: it always starts, once', async t => {
  const { s, main, other } = await twoServers(t)
  for (let i = 0; i < 12; i++) {
    const works = await asker(s, { sessionId: TO, message: `Turn ${i}` })
    await Promise.all([s.done(works), put(other, s.me, main, `Late ${i}`)])
    await Promise.all([s.drain(), other.platform.outbox.drain()])
    await s.drain()
    assert.equal((await messages(s)).filter(message => message === `Late ${i}`).length, 1, `round ${i}`)
    await s.done(await s.works((await newest(s)).id))
    await s.drain()
  }
})

test('a message that is put in line while the turn before it is just ending starts after it', async t => {
  const { s, main, other } = await twoServers(t)
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  await firstThen(s, async tx => (await turnsIn(tx, s.me, TO)).at(-1)?.state === 'done', () => s.done(works), () => put(other, s.me, main, 'One'))
  await s.drain()
  assert.deepEqual((await messages(s)).slice(1), ['Go', 'One'])
})
