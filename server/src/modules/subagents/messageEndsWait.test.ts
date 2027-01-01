import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { asksOf, oldChat, question, wakesOf } from './testing/asks.ts'
import { open, TAKING } from './testing/messagesNow.ts'
import { beside } from './testing/sideBySide.ts'
import { calm } from './testing/work.ts'

const TEXT = 'In euros'
const INSIDE = /^chat-prices00 has the question, but no answer yet\. This call stopped waiting because the person wrote meanwhile\. If you have a new message of theirs, do what it says first\. Its answer comes with your next turn\./
const IN_LINE = /^chat-prices00 has the question, but no answer yet\. This call stopped waiting because the person wrote meanwhile\. A message of theirs may wait until this turn ends, so finish soon\. Its answer comes with your next turn\./
const STILL = Symbol('still waits')
const soon = <T>(told: Promise<T>): Promise<T | typeof STILL> => Promise.race([told, sleep(700, STILL)])

async function scene(before: (s: Awaited<ReturnType<typeof open>>) => Promise<unknown> = async () => {}) {
  const s = await open()
  await oldChat(s, 'ses-prices00', [['And the price?', 'The price is 900.']])
  await oldChat(s, 'ses-budget00', [['How much?', 'The budget is 700.']])
  await before(s)
  const spec = await s.begin()
  const alive = new Set([spec.id])
  const asks = async (chat = 'chat-prices00', message?: string) => {
    const told = question(s, spec, chat, message).told().then(({ text }) => text)
    for (let i = 0; i < 100; i++) {
      const copy = (await s.polls([...alive])).flatMap(command => (command.type === 'run' ? [command.run] : []))[0]
      if (copy) {
        alive.add(copy.id)
        return { told, copy }
      }
      await sleep(10)
    }
    throw new Error('No question came to the computer.')
  }
  const gives = async (message: string) => {
    const { id, state } = await s.writes(message)
    assert.equal(state, 'handed')
    assert.deepEqual((await s.polls([...alive])).map(({ type }) => type), ['say'])
    return id
  }
  const answers = async (copy: RunSpec, text: string) => {
    alive.delete(copy.id)
    await s.done(copy, { text })
  }
  const taken = (id: string, by: RunSpec = spec) => s.says(by, { type: 'message', id, state: 'taken' })
  const ends = async (by: RunSpec = spec, messages: object = {}) => {
    await s.says(by, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [], ...messages } })
    await s.drain()
  }
  return { ...s, spec, gives, answers, asks, taken, ends }
}

test('a message of the person ends a call that waits for an answer when the agent has it, and the answer comes once with the next turn', async () => {
  const s = await scene()
  const { told, copy } = await s.asks()
  const id = await s.gives(TEXT)
  assert.equal(await soon(told), STILL)
  await s.taken(id)
  assert.match(await told, INSIDE)
  await s.says(s.spec, { type: 'message', id, state: 'read' })
  await s.answers(copy, 'It is 900 in all.')
  await s.ends(s.spec, { read: [id] })
  const wakes = await wakesOf(s, s.spec)
  assert.deepEqual(wakes.map(({ prompt }) => prompt.match(/It is 900 in all\./g)?.length), [1])
  await s.says(await s.works(wakes[0]!.id), { type: 'started', sessionId: 'agent-wake' }, { type: 'done', text: 'So.' })
  await s.drain()
  assert.equal((await wakesOf(s, s.spec)).length, 1)
})

test('a message that the agent took but has not read ends the next calls too', async () => {
  const s = await scene()
  await s.taken(await s.gives(TEXT))
  for (const chat of ['chat-prices00', 'chat-budget00']) {
    const text = await soon(question(s, s.spec, chat).told().then(told => told.text))
    assert.match(String(text), /This call stopped waiting because the person wrote meanwhile\. If you have a new message of theirs/)
  }
})

test('a message that the agent took more than a minute ago no longer ends a call, also when it was never read', async () => {
  const s = await scene()
  await s.taken(await s.gives(TEXT))
  s.platform.clock.advance(61_000)
  const { told, copy } = await s.asks()
  assert.equal(await soon(told), STILL)
  await s.answers(copy, 'It is 900 in all.')
  assert.match(await told, /It is 900 in all\./)
})

test('a message that waits in the line ends the call at once, and its turn brings the answer once', async () => {
  const s = await scene()
  const { told, copy } = await s.asks()
  const { state } = await s.writes(TEXT, { now: false })
  assert.equal(state, 'waiting')
  assert.match(await told, IN_LINE)
  await s.answers(copy, 'It is 900 in all.')
  await s.ends()
  const next = await s.newest()
  assert.match(next.prompt, /In euros/)
  assert.equal(next.prompt.match(/It is 900 in all\./g)?.length, 1)
  await s.says(next, { type: 'started', sessionId: 'agent-next' }, { type: 'done', text: 'So.' })
  await s.drain()
  assert.deepEqual(await wakesOf(s, s.spec), [])
})

test('a message ends each call that waits at that moment, and a later call waits again', async () => {
  const s = await scene()
  const one = await s.asks()
  const two = await s.asks('chat-budget00')
  await s.writes(TEXT, { now: false })
  for (const text of await Promise.all([one.told, two.told])) assert.match(text, /This call stopped waiting because the person wrote/)
  await s.answers(one.copy, 'It is 900 in all.')
  s.platform.clock.advance(1000)
  const again = await s.asks('chat-prices00', 'And with tax?')
  assert.equal(await soon(again.told), STILL)
  await s.answers(again.copy, 'It is 990.')
  assert.match(await again.told, /It is 990\./)
})

test('a message that the person takes back before the agent has it leaves the call waiting', async () => {
  const s = await scene()
  const { told, copy } = await s.asks()
  const { id } = await s.writes(TEXT)
  await s.press('remove', id)
  assert.equal(await soon(told), STILL)
  await s.answers(copy, 'It is 900 in all.')
  assert.match(await told, /It is 900 in all\./)
})

test('a message that reaches another server ends the call too', async t => {
  const s = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const { told } = await s.asks()
  await s.writes(TEXT, { now: false }, other)
  assert.match(await told, IN_LINE)
})

test('an answer that is there together with the message is given by the call, and not told again', async () => {
  const s = await scene()
  const { told, copy } = await s.asks()
  await Promise.all([s.answers(copy, 'It is 900 in all.'), s.writes(TEXT, { now: false })])
  const text = await told
  await s.ends()
  const next = await s.newest()
  await s.says(next, { type: 'started', sessionId: 'agent-next' }, { type: 'done', text: 'So.' })
  await s.drain()
  const given = [text, ...(await wakesOf(s, s.spec)).map(({ prompt }) => prompt)].filter(one => one.includes('It is 900 in all.'))
  assert.equal(given.length, 1)
})

for (const isGiven of [true, false]) test(`a question whose call ended goes to another computer when the first one ${isGiven ? 'took it and stays silent' : 'never takes it'}, while the work goes on`, async () => {
  const s = await scene()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { agents: TAKING })
  const told = isGiven ? (await s.asks()).told : question(s, s.spec, 'chat-prices00').told().then(({ text }) => text)
  for (let i = 0; i < 100 && !(await asksOf(s, s.spec)).length; i++) await sleep(10)
  await s.writes(TEXT, { now: false })
  assert.match(await told, IN_LINE)
  s.platform.clock.advance(6000)
  await calm(s)
  const again = (await s.poll(laptop)).find(one => one.sessionId.startsWith('ask-'))
  assert.ok(again, 'the other computer has the question')
  assert.equal((await s.record(s.spec.id)).state, 'running')
})

test('a message that was held and that the person sends now ends the call', async () => {
  let held = ''
  const s = await scene(async at => {
    const stopped = await at.begin('First')
    held = (await at.writes(TEXT, { now: false })).id
    await at.runs.stop(at.me, stopped.id as RunId)
    await at.says(stopped, { type: 'stopped' })
    assert.deepEqual(await at.states(), ['paused'])
  })
  const { told } = await s.asks()
  assert.equal(await soon(told), STILL)
  await s.press('send', held)
  assert.match(await told, IN_LINE)
})
