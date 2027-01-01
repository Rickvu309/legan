import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { keepsFreshStart } from '../runs/testing/turns.ts'
import { nowScene, type NowScene } from './testing/nowToSub.ts'
import { beside } from './testing/sideBySide.ts'
import { calm } from './testing/work.ts'

const GONE = { type: 'failed', error: 'No conversation found', reason: 'conversation_gone' }

async function goesOn() {
  const c = await nowScene()
  c.s.platform.config.messagesNow = true
  const next = await c.nextTurn()
  assert.ok(next.resumeSessionId)
  return { c, next }
}

async function writes(c: NowScene, next: RunSpec, message: string): Promise<string> {
  const res = await c.s.app.request('/api/runs', { method: 'POST', headers: c.s.person.headers, body: JSON.stringify({ sessionId: c.session, requestId: message.replaceAll(' ', '-'), message, waits: true, now: true }) })
  const { waiting } = await res.json() as { waiting: { id: string; state: string } }
  assert.equal(waiting.state, 'handed')
  assert.deepEqual(await c.gets(next), [message])
  return waiting.id
}

const given = (c: NowScene) => c.turns().then(turns => turns.at(-1)!)

const WAYS = {
  'heard of it': (id: string) => [{ type: 'message', id, state: 'taken' }],
  'said it came too late': (id: string) => [{ type: 'message', id, state: 'late' }],
  'said nothing of it': () => [],
}

for (const [what, events] of Object.entries(WAYS)) for (const together of [false, true]) test(`a turn whose conversation is gone starts fresh when its computer ${what}${together ? ', all in one report' : ''}, and the message goes back to the line and comes once`, async () => {
  const { c, next } = await goesOn()
  const id = await writes(c, next, 'In euros')
  const before = events(id)
  const end = { ...GONE, messages: { read: [], unread: [], unclear: [id] } }
  if (!together && before.length) await c.reports(next, ...before)
  await c.reports(next, ...(together ? before : []), end)
  const queued = await given(c)
  assert.deepEqual([queued.id, queued.state, queued.reason], [next.id, 'queued', null])
  assert.doesNotMatch(queued.prompt, /In euros/)
  assert.deepEqual(await c.states(), ['own_waiting'])
  c.alive.delete(next.id)
  const again = (await c.polls([])).flatMap(command => command.type === 'run' ? [command.run] : []).find(run => run.id === next.id)
  assert.ok(again, 'it is given out again')
  assert.equal(again.resumeSessionId, undefined)
  const res = (body: object[]) => c.s.call(`/api/runner/runs/${again.id}/events`, c.s.desk.token, { leaseToken: again.leaseToken, events: body })
  assert.equal((await res([{ seq: 1, type: 'started', sessionId: 'agent-fresh', opens: true }, { seq: 2, type: 'text', text: 'I look.' }, { seq: 3, type: 'done', text: 'Fresh.', messages: { read: [], unread: [], unclear: [] } }])).status, 200)
  await calm(c.s)
  const turns = await c.turns()
  assert.deepEqual(turns.map(({ message }) => message).filter(message => message === 'In euros'), ['In euros'])
  assert.equal(turns.find(({ id: run }) => run === next.id)?.state, 'done')
  assert.equal(turns.at(-1)!.message, 'In euros')
  assert.deepEqual(await c.states(), ['started'])
})

for (const state of ['taken', 'late'] as const) test(`two messages that were ${state} before the fresh start take no number of the new one: every server shows all of it, and the page reads it from its first step`, async t => {
  const { c, next } = await goesOn()
  const ids = [await writes(c, next, 'One'), await writes(c, next, 'Two')]
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  await c.tell(next, ids.map(id => ({ type: 'message', id, state })), other)
  const page = (by: Pick<typeof other, 'runs'>) => by.runs.events(c.s.me, next.id as RunId)
  assert.deepEqual((await page(other))?.events, [])
  await c.reports(next, { ...GONE, messages: { read: [], unread: [], unclear: ids } })
  assert.deepEqual(await c.states(), ['own_waiting', 'own_waiting'])
  c.alive.delete(next.id)
  const again = (await c.polls([])).flatMap(command => command.type === 'run' ? [command.run] : []).find(run => run.id === next.id)!
  const post = async (by: Pick<typeof other, 'app'>, events: object[]) => (await by.app.request(`/api/runner/runs/${again.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.s.desk.token}` }, body: JSON.stringify({ leaseToken: again.leaseToken, events }) })).status
  assert.equal(await post(c.s, [{ seq: 1, type: 'text', text: 'FIRST WORDS' }, { seq: 2, type: 'started', sessionId: 'agent-fresh', opens: true }]), 200)
  assert.equal(await post(other, [{ seq: 3, type: 'step', id: 's1', tool: 'read', label: 'Read' }, { seq: 4, type: 'done', text: 'Fresh.' }]), 200)
  assert.deepEqual((await page(other))?.events.map(({ seq }) => seq), [1, 2, 3, 4])
  const { activities } = (await c.s.records.get(c.s.me, 'agentSessions', c.session))!.data as { activities: { body?: string }[] }
  assert.equal(activities.filter(({ body }) => body?.includes('FIRST WORDS')).length, 1)
})

test('a turn that did more than hear of a message ends with the error, and a second dead conversation too', async () => {
  const { c, next } = await goesOn()
  await c.reports(next, { type: 'started', sessionId: 'agent-x', opens: true }, { type: 'text', text: 'I look.' })
  await c.reports(next, { ...GONE })
  const last = await given(c)
  assert.deepEqual([last.state, last.reason], ['failed', 'conversation_gone'])
})

test('a stop that came before the dead conversation is kept, and the message stands in the line', async () => {
  const { c, next } = await goesOn()
  const id = await writes(c, next, 'In euros')
  await c.reports(next, { type: 'message', id, state: 'taken' })
  await c.s.runs.stop(c.s.me, next.id as RunId)
  await c.reports(next, { ...GONE, messages: { read: [], unread: [id], unclear: [] } })
  assert.equal((await given(c)).id, next.id)
  assert.notEqual((await given(c)).state, 'queued')
  assert.match((await c.states()).join(), /^own_waiting/)
})

test('the text for a fresh start is kept while the turn only heard of messages, and goes when it begins', async () => {
  const { c, next } = await goesOn()
  const id = await writes(c, next, 'In euros')
  const kept = () => keepsFreshStart(c.s.platform.db, next.id)
  await c.reports(next, { type: 'message', id, state: 'taken' })
  assert.equal(await kept(), true)
  await c.reports(next, { type: 'started', sessionId: 'agent-x', opens: true })
  assert.equal(await kept(), false)
})

test('the text for a fresh start goes too when a turn that only heard of a message fails before it begins', async () => {
  const { c, next } = await goesOn()
  const id = await writes(c, next, 'In euros')
  await c.reports(next, { type: 'message', id, state: 'taken' })
  assert.equal(await keepsFreshStart(c.s.platform.db, next.id), true)
  await c.reports(next, { type: 'failed', error: 'No room', messages: { read: [], unread: [id], unclear: [] } })
  assert.deepEqual([(await given(c)).state, await keepsFreshStart(c.s.platform.db, next.id)], ['failed', false])
})

for (const together of [false, true]) test(`a turn that read a message has begun${together ? ', also when it says so in its last report' : ''}: it ends with the error, and the message stays read and never comes again`, async () => {
  const { c, next } = await goesOn()
  const id = await writes(c, next, 'In euros')
  const read = { type: 'message', id, state: 'read' }
  const end = { ...GONE, messages: { read: [id], unread: [], unclear: [] } }
  if (together) await c.reports(next, read, end)
  else {
    await c.reports(next, read)
    await c.reports(next, end)
  }
  assert.deepEqual([(await given(c)).state, await c.states()], ['failed', ['read']])
  assert.equal((await c.turns()).filter(({ message }) => message === 'In euros').length, 0)
})
