import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunView } from '../runs/index.ts'
import type { Setup } from './testing/support.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'
import { an, onTelegram, settleAll } from './testing/chatting.ts'
import { MAIL, talking } from './testing/talking.ts'

type Shown = { id: string; startedIn?: string; startedFrom?: string; startedAgain?: string }

const shown = async (s: Setup, accountId: Parameters<Setup['records']['list']>[0]): Promise<Shown[]> => (await s.records.list(accountId, 'agentSessions')).flatMap(({ data }) => (data?.['runs'] ?? []) as Shown[])

const starts = (runs: readonly Shown[]) => runs.map(({ startedIn, startedFrom, startedAgain }) => [startedIn, startedFrom, startedAgain])

test('a run says that it started from Telegram, and what follows from the app does not', async t => {
  const c = await talking(t)
  await c.write('Write the client memo')
  const one = await c.turn()
  assert.match(await one.use('start_work', { messages: one.ids }), /^Noted\./)
  await one.done()
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.deepEqual(starts(await shown(c.s, c.accountId)), [['telegram', undefined, undefined]])
  await c.computer.ask(run, 'Which client?')
  await c.settle()
  assert.deepEqual(starts(await shown(c.s, c.accountId)), [['telegram', undefined, undefined]])
  await c.s.runs.answer(c.accountId, run.id as RunView['id'], { startedBy: c.accountId, text: 'The one in Hanoi' })
  const [answered] = await c.work()
  assert.ok(answered)
  await c.computer.fail(answered, 'The disk is full.')
  await c.settle()
  await c.s.runs.rerun(c.accountId, answered.id as RunView['id'], { startedBy: c.accountId })
  const runs = await shown(c.s, c.accountId)
  assert.deepEqual(starts(runs), [['telegram', undefined, undefined], [undefined, undefined, undefined], [undefined, undefined, undefined]])
  assert.doesNotMatch(JSON.stringify(runs), new RegExp(`${an.id}|memo`), 'only the channel is told')
})

test('a Telegram answer to a question from work that began in the app says so for the answer only', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'Write the client memo' }, 7001))
  await settleAll(s)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Ready.')
  await s.runs.rerun(accountId, first.id as RunView['id'], { startedBy: accountId })
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.ask(second, 'Which client?')
  await settleAll(s)
  await postUpdate(s, privateMessage(an, { text: 'The one in Hanoi' }, 7002))
  await settleAll(s)
  assert.deepEqual(starts(await shown(s, accountId)), [['telegram', undefined, undefined], [undefined, undefined, undefined], ['telegram', undefined, undefined]])
})

test('a run from a mail keeps its address and names no chat', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, MAIL)
  await settleAll(s)
  assert.deepEqual(starts(await shown(s, accountId)), [[undefined, 'an@khachhang.vn', undefined]])
})
