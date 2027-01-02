import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Queryable, RunId } from '../../platform/index.ts'
import { GIVES_INSIDE, insideOf, SAYS_INSIDE, turnsIn } from '../runs/testing/turns.ts'
import { heard, nowScene } from './testing/nowToSub.ts'
import { beside, deadlocksIn, firstThen, meetAtWrite, settle } from './testing/sideBySide.ts'
import { sayAs } from './testing/waiting.ts'

const AGAIN = 'In euros'

async function two(t: TestContext) {
  const c = await nowScene()
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  const line = async (q: Queryable = c.s.platform.db) => (await insideOf(q)).map(({ state }) => state)
  const sends = (id = 'a') => sayAs(other, c.main, id, 'message_chat', { messages: [{ chat: 'A1', message: AGAIN }] })
  const texts = async () => (await c.own()).map(({ message }) => message)
  return { ...c, other, line, sends, texts, locks: deadlocksIn(c.s, other) }
}
type Two = Awaited<ReturnType<typeof two>>

async function stopsAll({ spec, main, alive, reports }: Two): Promise<void> {
  for (const one of [main, spec]) {
    alive.delete(one.id)
    await reports(one, { type: 'stopped', ...heard() })
  }
}

test('the same call on two servers at one moment gives the message once', async t => {
  const c = await two(t)
  const same = () => sayAs(c.s, c.main, 'a', 'message_chat', { messages: [{ chat: 'A1', message: AGAIN }] })
  const answers = await firstThen(c.other, async tx => (await c.line(tx)).length > 0, () => c.sends(), same)
  assert.deepEqual([answers[0] === answers[1], await c.line(), (await c.gets(c.spec)).length, c.locks], [true, ['handed'], 1, []])
})

test('the same text in two calls on two servers at one moment gives the message once', async t => {
  const c = await two(t)
  const [, second] = await firstThen(c.other, async tx => (await c.line(tx)).length > 0, () => c.sends('a'), () => sayAs(c.s, c.main, 'b', 'message_chat', { messages: [{ chat: 'A1', message: AGAIN }] }))
  assert.match(second, /has this message already/)
  assert.deepEqual([await c.line(), c.locks], [['handed'], []])
})

test('the turn ends while the message is being handed over: it starts as the next turn, whichever was first', async t => {
  for (const first of ['handed over', 'ended'] as const) {
    const c = await two(t)
    const ends = () => c.ends({})
    if (first === 'handed over') await firstThen(c.other, async tx => (await c.line(tx))[0] === 'handed', () => c.sends(), ends)
    else await firstThen(c.s, async tx => (await turnsIn(tx, c.s.me, c.sub.session))[0]?.state === 'done', ends, () => c.sends())
    await settle(c.s, c.other)
    assert.deepEqual([await c.texts(), c.locks], [['Read it', AGAIN], []], first)
  }
})

const STOPS: Record<string, (c: Two) => Promise<unknown>> = {
  'Stop all': c => c.s.subagents.stopAll(c.s.me, c.s.me, c.session),
  'Stop in the chat of the sub-agent': c => c.s.runs.stop(c.s.me, c.spec.id as RunId),
}
for (const [what, stop] of Object.entries(STOPS)) {
  test(`${what} against the handing over: after both the message is not given out and never starts`, async t => {
    const c = await two(t)
    await meetAtWrite(c.other, GIVES_INSIDE, () => c.sends(), () => stop(c))
    await settle(c.s, c.other)
    assert.deepEqual([(await c.polls([])).filter(({ type }) => type === 'say'), (await c.states())[0]?.split(':')[0]], [[], 'stopped'])
    await stopsAll(c)
    assert.deepEqual([await c.texts(), c.locks], [['Read it'], []])
  })

  test(`${what} against the poll that gives the message out: it is read or ended, and never starts`, async t => {
    for (const first of ['the poll', 'the stop'] as const) {
      const c = await two(t)
      await c.says(AGAIN)
      const poll = () => c.polls([], c.other)
      if (first === 'the poll') await meetAtWrite(c.other, SAYS_INSIDE, poll, () => stop(c))
      else await firstThen(c.s, async tx => (await turnsIn(tx, c.s.me, c.sub.session))[0]?.state === 'stopping', () => stop(c), poll)
      await settle(c.s, c.other)
      const told = first === 'the poll'
      assert.equal((await c.states())[0]?.split(':')[0], told ? 'handed' : 'stopped', first)
      c.alive.delete(c.spec.id)
      await c.reports(c.spec, { type: 'stopped', ...heard(told ? { unread: [(await c.ids())[0]!] } : {}) })
      await settle(c.s, c.other)
      assert.deepEqual([await c.texts(), (await c.states())[0]?.split(':')[0], c.locks], [['Read it'], 'stopped', []], first)
    }
  })
}

test('the main chat is stopped while the message is handed over: nothing of it reaches the sub-agent', async t => {
  const c = await two(t)
  await meetAtWrite(c.other, GIVES_INSIDE, () => c.sends(), () => c.s.runs.stop(c.s.me, c.main.id as RunId))
  assert.deepEqual((await c.polls([])).filter(({ type }) => type === 'say'), [])
  await settle(c.s, c.other)
  await stopsAll(c)
  assert.deepEqual([await c.texts(), (await c.states())[0], c.locks], [['Read it'], 'stopped: with_main', []])
})
