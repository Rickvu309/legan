import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { AccountId } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'
import { ALBUM_QUIET_MS } from './queue.ts'
import { BOT_TOKEN, fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const NO_COMPUTER = 'No computer is connected to Legan yet, so it starts by itself once you connect one in Router.'
const OFFLINE = '“CI laptop” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.'
const OFFLINE_AFTER = 60_000
const DELETED = 'You deleted the issue Legan was working on, so nothing from it is sent.'
const SAVED = 'Your message is saved, and Legan has not started on it. Its issue is private. Share the issue with Legan first, then write again to go on.'
const SAVED_OR_NEW = `${SAVED} To make this a new issue instead, send /new and your request.`
const open = (id: string) => `\n\nOpen ${id} in Legan: https://legan.test/an-legal/issue/${id}`

const drain = (s: Setup) => s.platform.outbox.drain()
const texts = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
const onlyRun = async (s: Setup, accountId: AccountId) => {
  const [record] = await s.records.list(accountId, 'agentRuns')
  return (await s.runs.get(accountId, record?.id as RunView['id'])) as RunView
}

async function account(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return accountId
}

async function telegram(s: Setup, accountId: AccountId) {
  await linkBot(s, accountId, an)
  await drain(s)
  s.telegramCalls.length = 0
}

async function offlineComputer(s: Setup, accountId: AccountId) {
  const computer = await runner(s, accountId)
  await computer.claim()
  s.platform.clock.advance(OFFLINE_AFTER)
  return computer
}

async function deliver(s: Setup, update: unknown) {
  await postUpdate(s, update)
  while (await s.handle.processNext()) {}
  await drain(s)
}

test('Telegram with no computer: one message says it is saved and starts by itself, a redelivery and a restart send nothing more, and the result still comes back', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const update = privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 701)
  await deliver(s, update)
  assert.deepEqual(texts(s), [`Got it. This is a new issue, ISS-1 (Làm báo cáo tháng 12). ${NO_COMPUTER}`])
  const waiting = await onlyRun(s, accountId)
  assert.deepEqual([waiting.state, waiting.queuedCause], ['queued', 'no_computer'])
  assert.match(waiting.queuedReason ?? '', /No computer is connected yet/)
  const record = (await s.records.get(accountId, 'agentRuns', waiting.id))?.data
  assert.deepEqual([record?.['queuedCause'], record?.['queuedReason']], ['no_computer', waiting.queuedReason])

  await deliver(s, update)
  const told = (await outboxMessages(s.platform)).find(({ topic }) => topic === 'channels.notice')?.payload as { accountId: AccountId; runId: string } | undefined
  assert.equal(told?.runId, waiting.id)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'channels.notice', 'restarted', told))
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.equal((await outboxMessages(s.platform)).find(({ key }) => key === 'restarted')?.delivered, true)
  assert.equal(texts(s).length, 1)

  const computer = await runner(s, accountId)
  const [spec] = await computer.claim()
  assert.equal(spec?.id, waiting.id)
  await computer.finish(spec as never, 'Báo cáo xong.')
  await drain(s)
  assert.deepEqual(texts(s).slice(1), ['Báo cáo xong.'])
})

for (const agent of ['codex', 'grok'] as const) for (const router of [true, false]) test(`a private chat offers ${AGENTS[agent].name} just as the page does, ${router ? 'with' : 'without'} the choice of accounts`, async t => {
  const { name, oldest, planSignIn, byChoice } = AGENTS[agent]
  t.after(() => Object.assign(AGENTS[agent], { byChoice }))
  Object.assign(AGENTS[agent], { byChoice: true })
  const s = await setup(t, { router, grokBuild: 'open' })
  const accountId = await account(s)
  await telegram(s, accountId)
  const { token } = await runner(s, accountId)
  const agents = [{ id: agent, name, version: oldest, model: null }]
  const accounts = [{ agent, method: planSignIn.method, fingerprint: 'b'.repeat(64), mark: null, plan: null, label: null, address: null, expiresAt: null }]
  const reported = await s.app.request('/api/runner/poll', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agents, accounts, running: [], version: AGENTS.grok.runsFrom }),
  })
  assert.equal(reported.status, 200)
  await deliver(s, privateMessage(an, { text: 'Soạn thư mời họp' }))
  const run = await onlyRun(s, accountId)
  const offer = `${name} is ready on “CI laptop”. Choose it as your default agent, then ${agent === 'grok' ? 'stop this work and send a new message' : 'send this again'}.`
  assert.equal(run.queuedReason, offer)
  assert.deepEqual(texts(s), [`Got it. This is a new issue, ISS-1 (Soạn thư mời họp). ${offer}`])
})

test('a chat keeps the usual Claude Code message when an account needs a choice', () => {
  const queuedReason = 'No Claude Code account is ready on your computers. “Work” is used only when you choose it. Sign in to Claude Code and the work begins, or send this again with “Work”.'
  const run = { state: 'queued', agent: 'claude', mode: 'work', queuedCause: 'agent_not_ready', queuedReason } as RunView
  assert.equal(untilItStarts(run), 'Claude Code is not ready on any online computer, so it starts by itself once it is ready on one.')
})

test('a person with only Codex who sends a mail reads that Claude Code is missing, why, and what to do', async t => {
  const s = await setup(t, { router: false })
  const accountId = await account(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'codex', models: {} } }])
  const computer = await runner(s, accountId, [{ id: 'codex', name: 'Codex', version: '1.0.0', model: 'gpt-5-codex' }])
  await computer.claim()
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(await computer.claim(), [])
  const run = await onlyRun(s, accountId)
  const why = 'Only Claude Code may do this work for now, because it includes a file or text from someone else.'
  assert.deepEqual([run.agent, run.state, run.queuedReason], ['claude', 'queued', `No online computer has Claude Code ready. ${why} Set it up on one, and the work begins.`])
  assert.equal(s.platform.mail.sent.length, 1)
  assert.ok(s.platform.mail.sent[0]?.text?.includes(`Claude Code is not ready on any online computer. ${why} Set it up on a computer, and the work starts by itself.`), s.platform.mail.sent[0]?.text)
})

test('a mail’s work runs with the Claude model saved in Default agent, also one with a slash, and an invalid name gives the default', async t => {
  const modelFor = async (claude: string) => {
    const s = await setup(t, { router: false })
    const accountId = await account(s)
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'codex', models: { claude } } }])
    await sendEmail(s, NEW)
    while (await s.handle.processNext()) {}
    const { agent, model } = await onlyRun(s, accountId)
    return [agent, model]
  }
  assert.deepEqual(await modelFor('open-models/big-model:free'), ['claude', 'open-models/big-model:free'])
  assert.deepEqual(await modelFor('not a model'), ['claude', null])
})

test('the waiting message names Router and links to the workspace’s computers on both channels', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })
  assert.equal(made.status, 201)
  s.platform.mail.sent.length = 0
  const add = `${NO_COMPUTER}\n\nAdd a computer: https://legan.test/an-legal/router`
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 731))
  assert.deepEqual(texts(s), [`Got it. This is a new issue, ISS-1 (Làm báo cáo tháng 12). ${add}${open('ISS-1')}`])
  assert.equal((await onlyRun(s, accountId)).queuedReason, 'No computer is connected yet. Connect one in Router, and the work begins.')

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.equal(s.platform.mail.sent.at(-1)?.text, `Legan saved your request as ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${add}${open('ISS-2')}`)
})

test('email with no computer: one reply in the same thread, and the same email again sends nothing', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.equal(s.platform.mail.sent.length, 1)
  const [notice] = s.platform.mail.sent
  assert.equal(notice?.text, `Legan saved your request as ISS-1 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${NO_COMPUTER}`)
  assert.equal(notice?.subject, 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(notice?.headers?.['In-Reply-To'], '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.equal((await onlyRun(s, accountId)).queuedCause, 'no_computer')
  assert.equal((await sendEmail(s, NEW)).status, 200)
  while (await s.handle.processNext()) {}
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.equal(s.platform.mail.sent.length, 1)
})

test('a computer that is paired but offline reads differently: wake it, not connect one', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await offlineComputer(s, accountId)
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Soạn thư mời họp' }, 711))
  assert.deepEqual(texts(s), [`Got it. This is a new issue, ISS-1 (Soạn thư mời họp). ${OFFLINE}`])
  assert.equal((await onlyRun(s, accountId)).queuedCause, 'chosen_offline')

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), [`Legan saved your request as ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${OFFLINE}`])
})

test('follow-ups on a waiting item are saved with a short receipt on Telegram and by email, never the notice again', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 721))
  await deliver(s, privateMessage(an, { text: 'Thêm phần chi phí' }, 722))
  await deliver(s, privateMessage(an, { text: 'Và phần doanh thu' }, 723))
  const receipt = 'Your message is saved on ISS-1 (Làm báo cáo tháng 12), which has not started yet. Legan starts on it when the current request is done. To make this a new issue instead, send /new and your request.'
  assert.deepEqual(texts(s), [`Got it. This is a new issue, ISS-1 (Làm báo cáo tháng 12). ${NO_COMPUTER}`, receipt, receipt])
  assert.equal((await s.records.list(accountId, 'agentRuns')).length, 1)

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  const address = await s.handle.replyAddress(accountId, 'ISS-2')
  await sendEmail(s, REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('.')[0]), ['Legan saved your request as ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu)', 'Your message is saved on ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu), which has not started yet'])
})

test('a request taken while a computer looked online gets one late message when that computer turns out to be offline', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 731))
  assert.deepEqual(texts(s), ['Got it. This is a new issue, ISS-1 (Làm báo cáo tháng 12), and Legan is working on it.'])
  s.platform.clock.advance(OFFLINE_AFTER)
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.deepEqual(texts(s).slice(1), [`ISS-1 (Làm báo cáo tháng 12) has not started yet. ${OFFLINE}`])
  const [spec] = await computer.claim()
  await computer.finish(spec as never, 'Báo cáo xong.')
  await drain(s)
  assert.deepEqual(texts(s).slice(2), ['Báo cáo xong.'])
})

test('a message on an issue that is private again starts nothing and is kept: Legan asks to share it, and the next message goes on with both', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Which year?')
  await drain(s)
  const share = (importedPrivate: boolean) => s.records.mutate(accountId, 'browser', [{ mutationId: `m-${importedPrivate}`, op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate } }])
  await share(true)
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: '2025' }))
  assert.deepEqual(texts(s), [SAVED_OR_NEW])
  assert.deepEqual(await computer.claim(), [])
  assert.equal((await s.runs.get(accountId, first.id))?.state, 'waiting_input')
  await share(false)
  await deliver(s, privateMessage(an, { text: 'Go on' }))
  s.platform.clock.advance(ALBUM_QUIET_MS + 1)
  while (await s.handle.processNext()) {}
  const [next] = await computer.claim()
  assert.match(next?.prompt ?? '', /2025\n\nGo on$/)
})

for (const shared of [true, false]) test(`more than a day after a message was kept on a private issue, ${shared ? 'the issue is shared and the next message goes on with it' : 'the issue is still private and the next message is work of its own'}`, async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Done.')
  await drain(s)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  const share = (importedPrivate: boolean) => s.records.mutate(accountId, 'browser', [{ mutationId: `m-${importedPrivate}`, op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate } }])
  await share(true)
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: 'Make it shorter', reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } }))
  assert.deepEqual(texts(s), [SAVED])
  if (shared) await share(false)
  s.platform.clock.advance(25 * 60 * 60_000)
  await deliver(s, privateMessage(an, { text: shared ? 'Go on' : 'Book the flights' }))
  const [next] = await computer.claim()
  assert.match(next?.prompt ?? '', shared ? /Make it shorter\n\nGo on$/ : /Book the flights$/)
  if (!shared) assert.doesNotMatch(next?.prompt ?? '', /Make it shorter/)
  assert.equal((await s.records.list(accountId, 'issues')).length, shared ? 1 : 2)
})

test('a message that waited for running work is kept and asked about when the issue is private by then', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await deliver(s, privateMessage(an, { text: 'Make it short' }))
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  s.telegramCalls.length = 0
  await computer.finish(first, 'Done.')
  await drain(s)
  await drain(s)
  assert.deepEqual(texts(s).toSorted(), ['Work on one of your issues is done. Open Legan to see it.', SAVED].toSorted())
  assert.deepEqual(await computer.claim(), [])
})

test('work that ends after its private issue was deleted names nothing of it', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }, { mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' }])
  s.telegramCalls.length = 0
  await computer.finish(first, 'Done.')
  await drain(s)
  assert.deepEqual(texts(s), [DELETED])
})

test('the result, the files and the question of work whose private issue was deleted go out nowhere, and the question takes no answer from Telegram', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  await deliver(s, privateMessage(an, { text: '/new Plan the audit' }))
  const [second] = await computer.claim()
  assert.ok(first && second)
  await s.records.mutate(accountId, 'browser', ['ISS-1', 'ISS-2'].flatMap(id => [{ mutationId: `shut-${id}`, op: 'patch' as const, collection: 'issues', id, data: { importedPrivate: true } }, { mutationId: `gone-${id}`, op: 'delete' as const, collection: 'issues', id }]))
  s.telegramCalls.length = 0
  await computer.finish(first, 'Salary memo ready.', [{ path: 'salary.txt', content: 'Salary' }])
  await computer.ask(second, 'Whose salary?')
  await drain(s)
  assert.deepEqual(s.telegramCalls.map(call => call.method), ['sendMessage', 'sendMessage'])
  assert.deepEqual(texts(s), [DELETED, DELETED])
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: 'Everyone' }))
  assert.equal((await s.runs.get(accountId, second.id))?.state, 'stopped')
  assert.doesNotMatch(JSON.stringify(texts(s)), /alary|ISS-[12]|audit/)
  assert.doesNotMatch(await (await s.app.request('/api/bot/history', { headers })).text(), /alary/)
})

for (const asks of [false, true]) test(`the ${asks ? 'question' : 'result'} of work on an open issue is told in fixed words when a source of it became private while it ran`, async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Which year?')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'pay', op: 'put', collection: 'issues', id: 'PAY-1', data: { title: 'Salary', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  await s.runs.start(accountId, { startedBy: accountId, sessionId: first.sessionId, agent: 'claude', message: 'Use the salary too', sources: ['PAY-1'] })
  const [middle] = await computer.claim()
  assert.ok(middle)
  await computer.ask(middle, 'Which month?')
  await drain(s)
  await deliver(s, privateMessage(an, { text: '2025' }))
  const [second] = await computer.claim()
  assert.equal(second?.sessionId, first.sessionId)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'PAY-1', data: { importedPrivate: true } }])
  s.telegramCalls.length = 0
  if (asks) await computer.ask(second, 'Whose salary?', 'The salary is nine.')
  else await computer.finish(second, 'The salary is nine.', [{ path: 'salary.txt', content: 'nine' }])
  await drain(s)
  assert.deepEqual(s.telegramCalls.map(call => call.method), ['sendMessage'])
  assert.deepEqual(texts(s), [`Work on one of your issues ${asks ? 'needs you' : 'is done'}. Open Legan to see it.`])
  if (!asks) return
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: 'What is for lunch?' }))
  const [fresh] = await computer.claim()
  assert.doesNotMatch(JSON.stringify(fresh), /Whose salary|Which year|is nine/)
  await computer.finish(fresh as never, 'Soup.')
  await drain(s)
  assert.deepEqual(texts(s).slice(1), ['Soup.\n\nLegan started fresh here, because this chat used something that is private now.'])
})

test('the result of work whose private source was left out from the start is told in full', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a menu' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Which day?')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'pay', op: 'put', collection: 'issues', id: 'PAY-1', data: { title: 'Salary', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], importedPrivate: true } }])
  await s.runs.start(accountId, { startedBy: accountId, sessionId: first.sessionId, agent: 'claude', message: 'Look here too', sources: ['PAY-1'] })
  const [middle] = await computer.claim()
  assert.ok(middle)
  assert.doesNotMatch(JSON.stringify(middle), /Salary/)
  await computer.ask(middle, 'Which month?')
  await drain(s)
  await deliver(s, privateMessage(an, { text: 'May' }))
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.finish(second, 'Soup on Monday.')
  await drain(s)
  assert.equal(texts(s).at(-1), 'Soup on Monday.')
})

test('a result that is told outside Legan does not name what was left out, and Legan itself does', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a menu' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Which day?')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'pay', op: 'put', collection: 'issues', id: 'PAY-1', data: { title: 'Salary', importedPrivate: true } as never }])
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', op: 'put', collection: 'documents', id: 'doc-pay', data: { title: 'Salary memo', issue: 'PAY-1', body: [] } as never }])
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'held', op: 'patch', collection: 'issues', id: 'ISS-1', data: { document: 'doc-pay' } }])
  await deliver(s, privateMessage(an, { text: 'Monday' }))
  const [second] = await computer.claim()
  assert.ok(second)
  assert.doesNotMatch(JSON.stringify(second), /Salary/)
  await computer.finish(second, 'Soup on Monday.')
  await drain(s)
  assert.equal(texts(s).at(-1), 'Soup on Monday.')
  assert.equal((await s.runs.get(accountId, second.id))?.text, 'Soup on Monday.\n\nLegan left out a private document. To work on it, ask on its own page.')
})

for (const [what, ends] of [
  ['result and files', (computer: Awaited<ReturnType<typeof runner>>, run: RunSpec) => computer.finish(run, 'The salary memo.', [{ path: 'salary.txt', content: 'salary' }])],
  ['question', (computer: Awaited<ReturnType<typeof runner>>, run: RunSpec) => computer.ask(run, 'Whose salary?')],
] as const) test(`the ${what} of work whose private issue was deleted are not mailed, and an answer by mail does not reach that work`, async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  const incoming = async (file: string, options?: Parameters<typeof sendEmail>[2]) => {
    await sendEmail(s, file, options)
    while (await s.handle.processNext()) {}
    await drain(s)
  }
  await incoming(NEW)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'First answer.')
  await drain(s)
  const to = s.platform.mail.sent.at(-1)?.replyTo ?? ''
  await incoming(REPLY, { to })
  const [second] = await computer.claim()
  assert.ok(second)
  const [item] = await s.records.list(accountId, 'issues')
  const id = item?.id ?? ''
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id, data: { importedPrivate: true } }, { mutationId: 'gone', op: 'delete', collection: 'issues', id }])
  s.platform.mail.sent.length = 0
  await ends(computer, second)
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(mail => [mail.text.split('\n')[0], mail.attachments ?? []]), [[DELETED, []]])
  assert.doesNotMatch(await (await s.app.request('/api/bot/history', { headers })).text(), /salary/)
  await incoming(fixture('2-reply.eml').replace(/^Message-ID: .*$/im, 'Message-ID: <again@khachhang.vn>'), { to })
  const fresh = await computer.claim()
  assert.ok(fresh.every(run => run.sessionId !== second.sessionId))
  assert.doesNotMatch(JSON.stringify([fresh, s.platform.mail.sent]), /salary/)
})

test('a message whose work has started while its issue became private is not told that nothing started', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  await runner(s, accountId)
  s.telegramCalls.length = 0
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  assert.equal(await s.handle.processNext(), true)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  await drain(s)
  assert.deepEqual(texts(s), ['Work on one of your issues has started. Open Legan to see it.'])
})

test('an answer by mail on an issue that is private again starts nothing and says to share it', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })).status, 201)
  const computer = await runner(s, accountId)
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Done.')
  await drain(s)
  const [item] = await s.records.list(accountId, 'issues')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: item?.id ?? '', data: { importedPrivate: true } }])
  const address = s.platform.mail.sent.at(-1)?.replyTo ?? ''
  await sendEmail(s, REPLY, { to: address })
  while (await s.handle.processNext()) {}
  await drain(s)
  const said = s.platform.mail.sent.at(-1)?.text ?? ''
  assert.equal(said, `${SAVED}\n\nOpen Legan: https://legan.test/an-legal`)
  assert.deepEqual(await computer.claim(), [])
})

test('the next receipt does not name the issue before it when that one is private', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Done.')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: 'Another thing' }))
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /^Got it\. This is a new issue, ISS-2/)
  assert.doesNotMatch(texts(s)[0] ?? '', /ISS-1/)
})

test('work on a private issue that was stopped or failed is told as that', async t => {
  for (const [ends, said] of [['stopped', 'was stopped'], ['failed', 'could not finish']] as const) {
    const s = await setup(t)
    const accountId = await account(s)
    await telegram(s, accountId)
    const computer = await runner(s, accountId)
    await deliver(s, privateMessage(an, { text: 'Write a memo' }))
    const [first] = await computer.claim()
    assert.ok(first)
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
    s.telegramCalls.length = 0
    if (ends === 'stopped') await s.runs.stop(accountId, first.id)
    await computer.events(first, [ends === 'stopped' ? { seq: 1, type: 'stopped' } : { seq: 1, type: 'failed', error: 'Out of credit' }])
    await drain(s)
    assert.deepEqual(texts(s), [`Work on one of your issues ${said}. Open Legan to see it.`])
  }
})

test('the late message about work that has not started does not name a private issue', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  s.telegramCalls.length = 0
  s.platform.clock.advance(OFFLINE_AFTER)
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 6; i++) await s.runs.sweep()
    await drain(s)
  }
  assert.deepEqual(texts(s), [`Work on one of your issues has not started yet. ${OFFLINE}`])
})

for (const [when, answer] of [['with a message', 'write again'], ['alone', 'reply to this message']] as const) test(`a forward sent ${when} on a private issue is kept, and Legan asks to share the issue without naming it`, async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Write a memo' }))
  const [first] = await computer.claim()
  assert.ok(first)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  s.telegramCalls.length = 0
  await deliver(s, privateMessage(an, { text: 'Their words', forward_origin: { type: 'hidden_user' }, ...(when === 'alone' && { date: 1797400060 }) }))
  assert.deepEqual(texts(s), [SAVED_OR_NEW.replace('write again', answer)])
  assert.deepEqual((await s.records.list(accountId, 'issues')).map(issue => issue.id), ['ISS-1'])
  await computer.finish(first, 'Done.')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'share', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: false } }])
  s.platform.clock.advance(25 * 60 * 60_000)
  const { rows } = await s.platform.db.query<{ message: number }>('select telegram_message_id::int as message from channels_outbound order by created_at')
  await deliver(s, privateMessage(an, { text: 'Go on', date: 1797500000, ...(when === 'alone' && { reply_to_message: { message_id: rows[0]?.message, from: { id: 1, is_bot: true } } }) }))
  const [next] = await computer.claim()
  assert.match(next?.prompt ?? '', /Their words[\s\S]*Go on$/)
})

test('a message that waits for its chosen model says in a channel where the model can be changed', () => {
  const queuedReason = 'No other account in your order has Opus. The work begins when this account is back from its limit. Edit the message to choose another model.'
  const run = { state: 'queued', agent: 'claude', mode: 'work', queuedCause: 'plan_limit', queuedReason } as RunView
  assert.equal(untilItStarts(run), 'No other account in your order has Opus. The work begins when this account is back from its limit. To choose another model, open this chat in Legan and edit the message.')
})
