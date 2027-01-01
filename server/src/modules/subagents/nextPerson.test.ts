import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { send } from './testing/asks.ts'
import { answered, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

type Scene = Awaited<ReturnType<typeof scene>>
const HELD = /A message of the person waits in that sub-agent’s chat, and only they can let it start\. Tell them, or start a new sub-agent for this\./
const texts = async ({ own }: Scene) => (await own()).map(({ message }) => message)

async function writes({ s, sub }: Scene): Promise<string> {
  const response = await s.app.request('/api/runs', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ sessionId: sub.session, requestId: 'mine', message: 'Of the person', waits: true }) })
  const { waiting } = await response.json() as { waiting?: { id: string } }
  assert.ok(waiting)
  return waiting.id
}

for (const when of ['while the sub-agent works', 'after its turn is done and before the line moves'] as const) test(`a message of the person goes first when the main agent writes ${when}`, async () => {
  const f = await scene()
  const { s, spec, says, newest, line } = f
  await writes(f)
  if (when !== 'while the sub-agent works') await s.done(spec)
  assert.match((await says('Of the main agent')).text, /your message waits for it/)
  if (when === 'while the sub-agent works') await s.done(spec)
  await calm(s)
  assert.deepEqual([await texts(f), (await line()).at(-1)], [['Read it', 'Of the person'], 'waiting'])
  await answered(s, await newest(), 'FOR THE PERSON')
  await calm(s)
  assert.deepEqual(await texts(f), ['Read it', 'Of the person', 'Of the main agent'])
})

const ENDS: Record<string, (f: Scene) => Promise<unknown>> = {
  failed: ({ s, spec }) => s.report(spec, [{ type: 'failed', error: 'It broke' }]),
  'was cut off by a restart': ({ s, spec }) => s.report(spec, [{ type: 'failed', error: 'Raw', reason: 'runner_restarted' }]),
  'was stopped': async ({ s, spec }) => {
    await s.runs.stop(s.me, spec.id as RunId)
    await s.report(spec, [{ type: 'stopped' }])
  },
}
for (const [end, act] of Object.entries(ENDS)) test(`when the turn ${end} and a message of the person is held there, the main agent’s message is refused, and starts after the person has let theirs go`, async () => {
  const f = await scene()
  const { s, says, newest } = f
  const id = await writes(f)
  await act(f)
  for (const moment of ['at once', 'later']) {
    const { text, isError } = await says('Of the main agent')
    assert.deepEqual([isError, HELD.test(text)], [true, true], `${moment}: ${text}`)
    await calm(s)
  }
  assert.deepEqual(await texts(f), ['Read it'])
  assert.equal((await s.app.request(`/api/runs/waiting/${id}/send`, { method: 'POST', headers: s.person.headers, body: '{}' })).status, 200)
  await calm(s)
  assert.match((await says('Of the main agent')).text, /your message waits for it/)
  await answered(s, await newest(), 'FOR THE PERSON')
  await calm(s)
  assert.deepEqual(await texts(f), ['Read it', 'Of the person', 'Of the main agent'])
})

test('a question of the sub-agent is still answered while a message of the person waits', async () => {
  const f = await scene()
  const { s, main, spec, newest } = f
  await writes(f)
  await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  assert.match((await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'The first' }] }).told()).text, /has its next task/)
  await calm(s)
  await answered(s, await newest(), 'ONE')
  await calm(s)
  assert.deepEqual(await texts(f), ['Read it', 'The first', 'Of the person'])
})

test('a message that waits behind one of the person doesn’t pass it when that one is held later, and the main chat hears why', async () => {
  const f = await scene()
  const { s, main, spec, says, line, wakes, write } = f
  await s.report(main, [])
  await writes(f)
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  s.platform.clock.advance(1)
  const { id } = await write('Go on')
  const second = (await s.poll(s.desk, { running: [spec.id] })).find(one => one.id === id)!
  await s.report(second, [])
  assert.match((await says('Of the main agent', 'A1', second)).text, /your message waits for it/)
  await calm(s)
  await s.done(second)
  await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual([await texts(f), await line()], [['Read it'], ['refused: person_first']])
  const [wake, ...more] = await wakes()
  assert.deepEqual(more, [])
  assert.match(wake!.prompt, /didn’t read the message that you sent while it worked, because a message of the person waits in its chat first, and only they can let it start\./)
})
