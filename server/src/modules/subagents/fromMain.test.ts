import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { addGiven } from '../runs/testing/turns.ts'
import { sourceOf } from './testing/bench.ts'
import { heard, nowScene, type NowScene } from './testing/nowToSub.ts'
import { beside } from './testing/sideBySide.ts'
import { calm } from './testing/work.ts'

const LATER = (later: number) => ({ later, next: 0 })
const NEXT = (next: number) => ({ later: 0, next })
const waits = async (c: NowScene) => ((await c.s.records.get(c.s.me, 'agentSessions', c.sub.session))?.data as unknown as AgentSession | undefined)?.fromMain ?? null

const put = (c: Pick<NowScene, 's'>, outside: boolean) => c.s.write('documents', 'NEW', { title: 'New', body: 'x', ...(outside && { outside: true }) })

test('messages of the main chat are counted in the chat of the sub-agent while they wait, and each one leaves the count when it starts', async () => {
  const c = await nowScene({ on: false })
  assert.equal(await waits(c), null)
  await c.says('One')
  assert.deepEqual(await waits(c), LATER(1))
  await c.says('Two')
  assert.deepEqual(await waits(c), LATER(2))
  await c.ends({})
  assert.deepEqual([(await c.own()).at(-1)!.message, await waits(c)], ['One', LATER(1)])
  await c.ends({}, await c.works((await c.own()).at(-1)!.id))
  assert.deepEqual([(await c.own()).at(-1)!.message, await waits(c)], ['Two', null])
})

test('a message that waits for the next step is counted for itself, and leaves the count at once when it is read', async () => {
  const c = await nowScene()
  await c.says('One')
  await c.says('Two')
  assert.deepEqual(await waits(c), NEXT(2))
  const [one, two] = await c.ids()
  await c.gets(c.spec)
  assert.deepEqual(await waits(c), NEXT(2))
  await c.reports(c.spec, { type: 'message', id: one, state: 'read' })
  assert.deepEqual(await waits(c), NEXT(1))
  await c.reports(c.spec, { type: 'message', id: two, state: 'back' })
  assert.deepEqual(await waits(c), LATER(1))
})

for (const isTold of [true, false]) test(`a message that the main agent takes back leaves the count at once, ${isTold ? 'also before the computer has answered' : 'when the computer never got it'}`, async () => {
  const c = await nowScene()
  await c.says('One')
  if (isTold) await c.gets(c.spec)
  await c.stops()
  assert.equal(await waits(c), null)
})

test('a message that waits leaves the count when the sub-agent is stopped', async () => {
  const c = await nowScene({ on: false })
  await c.says('One')
  await c.stops()
  assert.equal(await waits(c), null)
})

for (const on of [true, false]) test(`a message ${on ? 'for the next step' : 'that waits'} leaves the count when the work fails`, async () => {
  const c = await nowScene({ on })
  await c.says('One')
  await c.gets(c.spec)
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'failed', error: 'It broke', ...heard({ unread: await c.ids() }) })
  assert.deepEqual([await c.states(), await waits(c)], [['stopped: turn_failed'], null])
})

test('a message that the sub-agent may no longer get leaves the count before the computer has it', async () => {
  const c = await nowScene()
  await c.says('One')
  assert.deepEqual(await waits(c), NEXT(1))
  await c.s.settings({ not: [sourceOf('claude')] })
  assert.deepEqual([await c.gets(c.spec), await c.states(), await waits(c)], [[], ['stopped: only_named'], null])
})

test('a deleted main chat leaves no message in the count, and a deleted sub-agent comes back without one', async () => {
  const gone = await nowScene({ on: false })
  await gone.says('One')
  await gone.s.write('agentSessions', gone.session, null)
  await calm(gone.s)
  assert.equal(await waits(gone), null)
  const back = await nowScene({ on: false })
  await back.says('One')
  const { data } = (await back.s.records.get(back.s.me, 'agentSessions', back.sub.session))!
  await back.s.write('agentSessions', back.sub.session, null)
  await calm(back.s)
  await back.s.write('agentSessions', back.sub.session, data!)
  assert.equal(await waits(back), null)
})

test('a message of the person is in their own line and not in this count', async () => {
  const c = await nowScene({ on: false })
  const res = await c.s.app.request('/api/runs', { method: 'POST', headers: c.s.person.headers, body: JSON.stringify({ sessionId: c.sub.session, requestId: 'mine', message: 'Of the person', waits: true }) })
  assert.ok(res.ok)
  assert.equal(await waits(c), null)
  await c.says('One')
  assert.deepEqual(await waits(c), LATER(1))
})

test('a message that was not given yet goes back to the count of the line when something in the running work is from someone else now', async () => {
  const c = await nowScene({ before: s => put({ s }, false) })
  await addGiven(c.s.platform.db, c.spec.id, 'NEW', 'documents')
  await c.says('One')
  assert.deepEqual(await waits(c), NEXT(1))
  await put(c, true)
  assert.deepEqual([await c.gets(c.spec), await c.states(), await waits(c)], [[], ['waiting'], LATER(1)])
})

test('a message whose start is refused leaves the count', async t => {
  const c = await nowScene({ on: false })
  const other = await beside(c.s)
  t.after(() => other.platform.close())
  await c.says('One')
  await c.s.done(c.spec)
  await c.s.runs.stop(c.s.me, c.main.id as RunId)
  await c.s.report(c.main, [{ type: 'stopped' }])
  assert.deepEqual(await waits(c), LATER(1))
  await other.runs.line.begin({ order: 'none', owner: c.s.me, session: c.sub.session, after: c.spec.id as RunId })
  assert.deepEqual([await c.states(), await waits(c)], [['refused: with_main'], null])
  await calm(c.s)
})
