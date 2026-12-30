import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import { outboxTries } from '../../platform/testing/index.ts'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { BOT_TOKEN, CLAUDE, fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: 'gpt-5' }
const answer = (why: string, kept = 'Your message is') => `${why} ${kept} kept in the issue. For new issues, you can also choose another default agent.`
const WHY_CLOSED = 'The agent chosen for this work isn’t open to you now. Open the issue in Legan and go on there with another agent.'
const CLOSED = answer(WHY_CLOSED)
const CLOSED_FOR_ALL = answer(WHY_CLOSED, 'Your messages are')
const NOT_CHOSEN = answer('The agent of this work starts only for people who have chosen it themselves, and you haven’t yet. Open the issue in Legan and go on there with this agent or another one.')
const UNKNOWN = 'This version of Legan doesn’t know the agent chosen for this work. Choose another one in Legan, then send your message again. Your message is kept in the issue.'

async function closing(t: TestContext) {
  const { outsideFrom } = AGENTS.codex
  t.after(() => {
    Object.assign(AGENTS.codex, { byChoice: false, outsideFrom })
    Object.assign(AGENTS.codex.can, { outsideText: false })
  })
  Object.assign(AGENTS.codex, { byChoice: true, outsideFrom: null })
  Object.assign(AGENTS.codex.can, { outsideText: true })
  const s = await setup(t, { codexOutside: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId, [CLAUDE, CODEX])
  await computer.claim()
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  let saved = 0
  const save = (agent: AgentId) => s.records.mutate(accountId, 'browser', [{ mutationId: `default-${++saved}`, op: 'put', collection: 'settings', id: 'computer', data: { agent, models: {} } }])
  const open = (to: boolean) => {
    s.platform.config.openAgents = async () => agent => agent !== 'codex' || to
  }
  let date = 1797400000
  const write = (text: string, more: Record<string, unknown> = {}) => postUpdate(s, privateMessage(an, { date: (date += 60), text, ...more }))
  const reply = (text: string) => write(text, { reply_to_message: { message_id: 9001 } })
  const settle = async () => {
    for (let look = 0; look < 3; look++) {
      await settleAll(s)
      s.platform.clock.advance(61_000)
    }
    await settleAll(s)
  }
  const heard = () => texts(s).splice(0).map(text => text.split('\n\nOpen ')[0] ?? '')
  const inbound = async () => (await s.platform.db.query<{ status: string; attempts: number; item: string | null; waits: string | null }>("select status, attempts, work_item_id as item, waits_for as waits from channels_inbound where status <> 'ignored' order by seq")).rows
  const agents = async () => (await s.records.list(accountId, 'agentRuns')).map(run => run.data?.['agent'])
  const said = async () => (await s.records.list<string>(accountId, 'activity')).flatMap(({ data }) => data?.['text'] ?? [])
  const sentAs9001 = () => s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await save('codex')
  return { s, accountId, computer, save, open, write, reply, settle, heard, inbound, agents, said, sentAs9001 }
}

const starting = async (t: TestContext) => {
  const c = await closing(t)
  c.open(true)
  await c.write('Write a memo')
  await c.settle()
  const [memo] = await c.computer.claim()
  assert.equal(memo?.agent, 'codex')
  await c.sentAs9001()
  await c.settle()
  c.s.telegramCalls.length = 0
  return { ...c, memo }
}

for (const [how, send] of [
  ['mail', (c: Awaited<ReturnType<typeof closing>>) => sendEmail(c.s, fixture('1-new-request.eml'))],
  ['message on Telegram', (c: Awaited<ReturnType<typeof closing>>) => c.write('Write a memo')],
] as const) test(`a first ${how} for a default agent that is closed is answered with the reason at once and stays in its issue, and the next one starts with another agent`, async t => {
  const c = await closing(t)
  c.open(false)
  await send(c)
  await c.settle()
  const [row, ...others] = await c.inbound()
  assert.deepEqual([row?.status, row?.attempts, row?.item, row?.waits, others], ['processed', 1, 'ISS-1', null, []])
  const told = how === 'mail' ? c.s.platform.mail.sent.map(mail => mail.text) : texts(c.s)
  assert.equal(told.filter(text => text.includes(CLOSED)).length, 1, told.join('\n'))
  assert.ok(!told.some(text => text.includes('I could not read')))
  assert.ok((await c.s.records.issue(c.accountId, 'ISS-1'))?.title)
  assert.deepEqual(await c.agents(), [])
  await c.save('claude')
  await c.write('Write a letter')
  await c.settle()
  assert.deepEqual(await c.agents(), ['claude'])
})

test('a message that waited for work whose agent has closed is answered with the reason, and the outbox is done with it at its first try', async t => {
  const c = await starting(t)
  await c.reply('Add the deposit')
  await c.settle()
  c.heard()
  c.s.telegramCalls.length = 0
  c.open(false)
  await c.computer.finish(c.memo, 'Done.')
  await c.settle()
  assert.equal(c.heard().filter(text => text === CLOSED).length, 1)
  assert.ok((await c.said()).includes('Add the deposit'))
  const next = await outboxTries(c.s.platform, ['channels.next'])
  assert.ok(next.length > 0)
  assert.ok(next.every(one => one.delivered && one.attempts <= 1), JSON.stringify(next))
  assert.deepEqual(await c.agents(), ['codex'])
})

test('two messages that waited get one answer for both, and it says nothing about files', async t => {
  const c = await starting(t)
  await c.reply('Add the deposit')
  await c.reply('And the dates')
  await c.settle()
  c.s.telegramCalls.length = 0
  c.open(false)
  await c.computer.finish(c.memo, 'Done.')
  await c.settle()
  const heard = c.heard()
  assert.deepEqual(heard.filter(text => /kept in the issue|Files in/.test(text)), [CLOSED_FOR_ALL])
  assert.deepEqual((await c.inbound()).map(row => row.waits), [null, null, null])
  assert.deepEqual(await c.agents(), ['codex'])
})

test('once the person has gone on with another agent in the issue, the next message starts with that one', async t => {
  const c = await starting(t)
  await c.computer.finish(c.memo, 'Done.')
  await c.settle()
  c.open(false)
  await c.save('claude')
  const session = (await c.s.runs.latestForIssue(c.accountId, 'ISS-1'))?.sessionId
  assert.ok(session)
  await c.s.runs.start(c.accountId, { sessionId: session, issueId: 'ISS-1', message: 'Go on', pick: { agent: 'claude', chosen: true } })
  const [went] = await c.computer.claim()
  assert.ok(went)
  await c.computer.finish(went, 'Done.')
  await c.settle()
  await c.reply('Add the deposit')
  await c.settle()
  assert.deepEqual((await c.computer.claim()).map(run => run.agent), ['claude'])
})

test('in an issue whose earlier work ran with an agent that is closed now, another default changes nothing, so the answer names the way through the issue', async t => {
  const c = await starting(t)
  await c.computer.finish(c.memo, 'Done.')
  await c.settle()
  c.open(false)
  await c.save('claude')
  c.heard()
  await c.reply('Add the deposit')
  await c.settle()
  assert.deepEqual(c.heard().filter(text => /kept in the issue/.test(text)), [CLOSED])
  assert.deepEqual(await c.agents(), ['codex'])
})

for (const [code, said] of [['agent_not_chosen', NOT_CHOSEN], ['agent_unknown', UNKNOWN]] as const) test(`a message that can’t start work because of ${code} is answered with that reason`, async t => {
  const c = await closing(t)
  c.open(true)
  t.mock.method(c.s.runs, 'start', async () => {
    throw new HttpError(409, code, 'internal words')
  })
  await c.write('Write a memo')
  await c.settle()
  assert.equal(c.heard().filter(text => text === said).length, 1)
  assert.deepEqual((await c.inbound()).map(row => [row.status, row.attempts]), [['processed', 1]])
})
