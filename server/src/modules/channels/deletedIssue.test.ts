import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { afterRestart, killedBeforeTheSecondSend } from './testing/stopping.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const DELETED = 'You deleted the issue Legan was working on, so nothing from it is sent.'
const REPORT = '# Lease review\n\nThe rent is nine.\n'
const CHANNELS = ['email', 'telegram'] as const
const MOMENTS = ['while the work runs', 'after the work ended', 'while the reply is being sent', 'before the next try'] as const

type Channel = (typeof CHANNELS)[number]

async function working(t: TestContext, channel: Channel) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  if (channel === 'email') await sendEmail(s, fixture('1-new-request.eml'))
  else await postUpdate(s, privateMessage(an, { text: 'Read the lease' }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  const issue = await s.records.get(accountId, 'issues', 'ISS-1')
  assert.ok(issue?.data)
  s.platform.mail.sent.length = 0
  s.telegramCalls.length = 0
  let change = 0
  const applied = async (mutation: object) => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: `change-${++change}`, collection: 'issues', id: 'ISS-1', ...mutation } as never])
    assert.equal(result?.status, 'applied')
  }
  const again = async () => {
    s.platform.clock.advance(11 * 60_000)
    await settleAll(s)
  }
  const sent = () => [
    ...s.platform.mail.sent.map(mail => ['email', mail.text, (mail.attachments ?? []).map(file => file.filename)]),
    ...s.telegramCalls.filter(call => call.method !== 'sendChatAction').map(call => ['telegram', call.method === 'sendMessage' ? call.body['text'] : call.method, []]),
  ]
  const refuseOnce = () => {
    if (channel === 'telegram') {
      s.telegramAnswer.next = () => {
        s.telegramAnswer.next = null
        s.telegramCalls.length = 0
        return { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
      }
      return
    }
    const { send } = s.platform.mail
    s.platform.mail.send = async () => {
      s.platform.mail.send = send
      throw new MailError(422, 'validation_error')
    }
  }
  const whileSending = (act: () => Promise<unknown>) => {
    const { record } = s.conversation
    s.conversation.record = async (...args) => {
      s.conversation.record = record
      await act()
      return record(...args)
    }
  }
  const last = async () => (await history(s, headers)).findLast(entry => entry.author === 'legan')
  const stopsBeforeSending = () => {
    const { shown } = s.conversation
    s.conversation.shown = async () => {
      s.conversation.shown = shown
      throw new Error('The server stopped.')
    }
  }
  const kept = async () => {
    const entry = await last()
    return [entry?.text, ((entry?.content['files'] ?? []) as Array<string | { name: string }>).map(file => (typeof file === 'string' ? file : file.name)), entry?.heldBack]
  }
  const found = async (words: string) => {
    const res = await s.app.request('/api/bot/search', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ words }) })
    return ((await res.json()) as { hits: Array<{ text: string }> }).hits.map(hit => hit.text)
  }
  const saved = async () => (await s.app.request('/api/bot/export', { headers })).text()
  return { s, accountId, computer, run, again, sent, last, kept, found, saved, refuseOnce, whileSending, stopsBeforeSending, remove: () => applied({ op: 'delete' }), restore: () => applied({ op: 'put', data: issue.data }), hide: () => applied({ op: 'patch', data: { importedPrivate: true } }) }
}

type Case = Awaited<ReturnType<typeof working>>

const ENDS: Record<string, (c: Case, run: RunSpec) => Promise<unknown>> = {
  'a result with a Word file': (c, run) => c.computer.finish(run, 'The rent is nine.', [{ path: 'report.md', content: REPORT }]),
  'a result with a file': (c, run) => c.computer.finish(run, 'The rent is nine.', [{ path: 'rent.txt', content: 'nine' }]),
  'a question': (c, run) => c.computer.ask(run, 'Is the rent nine?'),
  'a failure': (c, run) => c.computer.events(run, [{ seq: 1, type: 'failed', error: 'The rent is nine' }]),
  'a stop': async (c, run) => {
    await c.s.runs.stop(c.accountId, run.id)
    await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  },
}

for (const channel of CHANNELS)
for (const [what, ends] of Object.entries(ENDS))
for (const when of MOMENTS)
  test(`${channel}: ${what} on an issue that was deleted ${when} is one sentence`, async t => {
    const c = await working(t, channel)
    if (when === 'while the work runs') await c.remove()
    if (when === 'before the next try') c.refuseOnce()
    if (when === 'while the reply is being sent') c.whileSending(c.remove)
    await ends(c, c.run)
    if (when === 'after the work ended') {
      assert.deepEqual(c.sent(), [])
      await c.remove()
    }
    await settleAll(c.s)
    if (when === 'before the next try') {
      assert.deepEqual(c.sent(), [])
      await c.remove()
    }
    await c.again()
    await c.again()
    assert.deepEqual(c.sent(), [[channel, DELETED, []]])
    assert.doesNotMatch(JSON.stringify(c.sent()), /ISS-1|legan\.test|rent/)
  })

test('telegram: when the server dies between the reply that was held back and the sentence, the next server sends the sentence once', async t => {
  const c = await working(t, 'telegram')
  await c.computer.finish(c.run, 'The rent is nine.')
  await killedBeforeTheSecondSend(t, c.s, async () => {
    assert.match(String((await c.last())?.text), /^The rent is nine\./)
    await c.remove()
  })
  assert.deepEqual(c.sent(), [])
  await afterRestart(t, c.s)
  await afterRestart(t, c.s)
  assert.deepEqual(c.sent(), [['telegram', DELETED, []]])
  assert.equal((await c.last())?.heldBack, null)
})

for (const when of ['while the reply is being sent', 'before the next try'] as const) test(`the conversation, its search and its export hold the sentence that was sent for a deleted issue, ${when}`, async t => {
  const c = await working(t, 'telegram')
  if (when === 'before the next try') c.refuseOnce()
  else c.whileSending(c.remove)
  await ENDS['a result with a file']!(c, c.run)
  await settleAll(c.s)
  if (when === 'before the next try') await c.remove()
  await c.again()
  assert.deepEqual(c.sent(), [['telegram', DELETED, []]])
  assert.deepEqual(await c.kept(), [DELETED, [], null])
  assert.deepEqual([await c.found('rent is nine'), await c.found('rent.txt'), await c.found('deleted the issue')], [[], [], [DELETED]])
  const saved = await c.saved()
  assert.deepEqual([DELETED, 'The rent is nine', 'rent.txt'].map(words => saved.includes(words)), [true, false, false])
})

for (const channel of CHANNELS) test(`${channel}: the conversation holds the sentence that was sent for a deleted issue after a restart of the server`, async t => {
  const c = await working(t, channel)
  c.stopsBeforeSending()
  await ENDS['a result with a file']!(c, c.run)
  await settleAll(c.s)
  assert.deepEqual([c.sent(), (await c.kept())[1]], [[], ['rent.txt']])
  await c.remove()
  await c.again()
  await c.again()
  assert.deepEqual(c.sent(), [[channel, DELETED, []]])
  assert.deepEqual(await c.kept(), [channel === 'telegram' ? DELETED : null, [], null])
})

test('the conversation holds the reply that was sent when its issue was brought back before the sentence went out', async t => {
  const c = await working(t, 'telegram')
  await c.remove()
  c.refuseOnce()
  await ENDS['a result with a file']!(c, c.run)
  await settleAll(c.s)
  assert.deepEqual([c.sent(), (await c.kept())[0]], [[], DELETED])
  await c.restore()
  await c.again()
  const [text, files, heldBack] = await c.kept()
  assert.match(String(text), /^The rent is nine\./)
  assert.deepEqual([c.sent().length, files, heldBack], [2, ['rent.txt'], null])
})

test('the conversation keeps the reply when a part of it was sent before its issue was deleted', async t => {
  const c = await working(t, 'telegram')
  c.s.telegramAnswer.next = async () => {
    c.s.telegramAnswer.next = null
    await c.remove()
    return null
  }
  await ENDS['a result with a file']!(c, c.run)
  await settleAll(c.s)
  await c.again()
  const [text, files] = await c.kept()
  assert.match(String(text), /^The rent is nine\./)
  assert.deepEqual([c.sent().length, files], [1, []])
})

for (const channel of CHANNELS) {
  test(`${channel}: an issue that was private and then deleted is told as deleted`, async t => {
    const c = await working(t, channel)
    await c.hide()
    await c.remove()
    await ENDS['a result with a file']!(c, c.run)
    await settleAll(c.s)
    assert.deepEqual(c.sent(), [[channel, DELETED, []]])
  })

  test(`${channel}: work that is stopped because its private issue was deleted is told in the one sentence only`, async t => {
    const c = await working(t, channel)
    await c.hide()
    await c.remove()
    await settleAll(c.s)
    assert.equal((await c.s.runs.get(c.accountId, c.run.id))?.state, 'stopping')
    assert.deepEqual(c.sent(), [])
    assert.equal((await c.computer.events(c.run, [{ seq: 1, type: 'stopped' }])).status, 200)
    await settleAll(c.s)
    await c.again()
    assert.equal((await c.s.runs.get(c.accountId, c.run.id))?.reason, 'issue_gone')
    assert.deepEqual(c.sent(), [[channel, DELETED, []]])
  })

  test(`${channel}: a question that is closed because its private issue was deleted sends nothing more`, async t => {
    const c = await working(t, channel)
    await c.hide()
    await c.computer.ask(c.run, 'Is the rent nine?')
    await settleAll(c.s)
    const before = c.sent()
    assert.equal(before.length, 1)
    assert.doesNotMatch(JSON.stringify(before), /rent/)
    await c.remove()
    await settleAll(c.s)
    await c.again()
    assert.equal((await c.s.runs.get(c.accountId, c.run.id))?.state, 'stopped')
    assert.deepEqual(c.sent(), before)
  })

  test(`${channel}: an issue that is private keeps its own sentence`, async t => {
    const c = await working(t, channel)
    await c.hide()
    await ENDS['a result with a file']!(c, c.run)
    await settleAll(c.s)
    assert.deepEqual(c.sent().map(([to, text, files]) => [to, String(text).split('\n')[0], files]), [[channel, 'Work on one of your issues is done. Open Legan to see it.', []]])
  })

  for (const when of ['while the work runs', 'after the work ended', 'before the next try'] as const) test(`${channel}: an issue that was deleted and brought back ${when} gets its reply as usual`, async t => {
    const c = await working(t, channel)
    const back = async () => {
      await c.remove()
      await c.restore()
    }
    if (when === 'while the work runs') await back()
    if (when === 'before the next try') c.refuseOnce()
    await ENDS['a result with a file']!(c, c.run)
    if (when === 'after the work ended') await back()
    await settleAll(c.s)
    if (when === 'before the next try') await back()
    await c.again()
    const [first, ...rest] = c.sent()
    assert.match(String(first?.[1]), /^The rent is nine\./)
    assert.deepEqual(channel === 'email' ? [first?.[2], rest] : rest, channel === 'email' ? [['rent.txt'], []] : [['telegram', 'sendDocument', []]])
  })
}

for (const drafted of [false, true]) test(`work on a deleted issue that /stop ended is in its list only${drafted ? ', also when it had a draft' : ''}`, async t => {
  const c = await working(t, 'telegram')
  if (drafted) await c.computer.upload(c.run, 'report.md', REPORT, true)
  await c.remove()
  await postUpdate(c.s, privateMessage(an, { text: '/stop' }))
  await settleAll(c.s)
  assert.deepEqual(c.sent(), [['telegram', 'Stopped:\n• ISS-1', []]])
  await c.computer.events(c.run, [{ seq: 1, type: 'stopped' }])
  await settleAll(c.s)
  await c.again()
  const run = await c.s.runs.get(c.accountId, c.run.id)
  assert.deepEqual([run?.state, !!run?.unchecked], ['stopped', drafted])
  assert.equal(c.sent().length, 1)
})

async function reply(c: Case, channel: Channel) {
  if (channel === 'email') {
    const replyTo = c.s.platform.mail.sent.at(-1)?.replyTo
    assert.ok(replyTo)
    await sendEmail(c.s, fixture('2-reply.eml').replace(/^To: .*$/m, `To: ${replyTo}`), { to: replyTo })
  } else {
    const { rows: [sent] } = await c.s.platform.db.query<{ telegram_message_id: string }>("select telegram_message_id from channels_outbound where work_item_id = 'ISS-1' order by telegram_message_id desc limit 1")
    await postUpdate(c.s, privateMessage(an, { text: 'Shorten it', reply_to_message: { message_id: Number(sent?.telegram_message_id) } }, 502))
  }
  await settleAll(c.s)
}

for (const channel of CHANNELS)
for (const what of ['its own private issue', 'an earlier private issue', 'an earlier deleted issue'])
  test(`${channel}: waiting work sends only the fixed reply for ${what}`, async t => {
    const c = await working(t, channel)
    await c.computer.finish(c.run, 'First draft.')
    await settleAll(c.s)
    const earlier = what !== 'its own private issue'
    if (earlier) {
      const [made] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'earlier', collection: 'issues', id: 'OLD-1', op: 'put', data: { title: 'Salary review', description: 'Private figures', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
      assert.equal(made?.status, 'applied')
      await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId: c.run.sessionId, issueId: 'OLD-1', agent: 'claude', message: 'Read this too' })
      const [other] = await c.computer.claim()
      assert.ok(other)
      await c.computer.finish(other, 'Nine.')
      await settleAll(c.s)
    }
    await reply(c, channel)
    const latest = await c.s.runs.latestForIssue(c.accountId, 'ISS-1')
    assert.equal(latest?.sessionId, c.run.sessionId)
    assert.equal(latest?.state, 'queued')
    c.s.platform.mail.sent.length = 0
    c.s.telegramCalls.length = 0
    if (earlier) {
      const [hidden] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'close', collection: 'issues', id: 'OLD-1', op: 'patch', data: { importedPrivate: true, project: null } }])
      assert.equal(hidden?.status, 'applied')
      if (what === 'an earlier deleted issue') {
        const [gone] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'delete', collection: 'issues', id: 'OLD-1', op: 'delete' }])
        assert.equal(gone?.status, 'applied')
      }
    } else await c.hide()
    assert.deepEqual(await c.computer.claim(), [])
    await settleAll(c.s)
    await c.again()
    const sent = c.sent()
    assert.deepEqual(sent.map(([to, text, files]) => [to, String(text).split('\n')[0], files]), [[channel, 'Work on one of your issues could not finish. Open Legan to see it.', []]])
    assert.doesNotMatch(JSON.stringify(sent), /ISS-1|OLD-1|Salary review|Private figures|Nine|lease|rent|earlier|Share it/)
  })

for (const channel of CHANNELS) test(`${channel}: work says when its document was deleted before it started`, async t => {
  const c = await working(t, channel)
  await c.computer.finish(c.run, 'First draft.', [{ path: 'report.md', content: REPORT }])
  await settleAll(c.s)
  const document = (await c.s.records.issue(c.accountId, 'ISS-1'))?.document
  assert.ok(document)
  await reply(c, channel)
  const [deleted] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'remove-memo', op: 'delete', collection: 'documents', id: document }])
  assert.equal(deleted?.status, 'applied')
  assert.deepEqual(await c.computer.claim(), [])
  await settleAll(c.s)
  const reason = 'Its document was deleted before the work started. Restore it, then send the work again.'
  const inbox = (await c.s.records.get(c.accountId, 'inbox', c.run.sessionId))?.data
  assert.deepEqual([inbox?.['line'], inbox?.['detail']], ['Legan couldn’t finish', reason])
  assert.ok(c.sent().some(([to, text]) => to === channel && String(text).includes(reason)))
})

test('a new offer after an attachment closes keeps the inbox read and the Bot quiet', async t => {
  const { s, accountId, begins, claimed, computer, drain, notices } = await atWork(t)
  const [made] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'memo', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Budget', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  assert.equal(made?.status, 'applied')
  const first = await begins()
  await computer.ask(await claimed(), 'Which year?')
  const next = await s.runs.answer(accountId, first.id, { startedBy: accountId, text: 'Next year', sources: ['ABC-13'] })
  const offered = await claimed()
  assert.equal(offered.id, next.id)
  const [hidden] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ABC-13', op: 'patch', data: { importedPrivate: true } }])
  assert.equal(hidden?.status, 'applied')
  s.platform.clock.advance(2000)
  assert.deepEqual(await computer.claim(), [])
  const run = await s.runs.get(accountId, next.id)
  assert.deepEqual([run?.state, run?.interrupted], ['queued', false])
  const inbox = (await s.records.get(accountId, 'inbox', next.sessionId))?.data
  assert.deepEqual([inbox?.['run'], inbox?.['outcome'], inbox?.['line'], inbox?.['read']], [next.id, 'queued', 'Waiting to start', true])
  const signals = (await outboxMessages(s.platform)).filter(message => message.topic === 'runs.changed.bot' && message.key.startsWith(next.id + ':'))
  assert.equal(signals.length, 0)
  await drain()
  assert.deepEqual(await notices(), [])
  const again = await claimed()
  assert.equal(again.id, next.id)
  assert.doesNotMatch(again.prompt, /Budget|ABC-13/)
})

for (const channel of CHANNELS)
for (const change of ['private', 'deleted'])
  test(`${channel}: a document from a ${change} issue gives the fixed reply while the inbox says why`, async t => {
    const c = await working(t, channel)
    await c.computer.finish(c.run, 'First draft.', [{ path: 'report.md', content: REPORT }])
    await settleAll(c.s)
    const document = (await c.s.records.issue(c.accountId, 'ISS-1'))?.document
    assert.ok(document)
    const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>) => {
      const [result] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: `${op}-${id}`, collection, id, op, ...(data && { data }) }])
      assert.equal(result?.status, 'applied')
    }
    await write('issues', 'OLD-1', 'put', { title: 'Salary review' })
    await write('documents', document, 'patch', { issue: 'OLD-1' })
    await reply(c, channel)
    c.s.platform.mail.sent.length = 0
    c.s.telegramCalls.length = 0
    await write('issues', 'OLD-1', 'patch', { importedPrivate: true })
    if (change === 'deleted') await write('issues', 'OLD-1', 'delete')
    assert.deepEqual(await c.computer.claim(), [])
    await settleAll(c.s)
    const reason = change === 'deleted' ? 'Its document comes from an issue that was deleted, so Legan can’t work on it.' : 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.'
    const inbox = (await c.s.records.get(c.accountId, 'inbox', c.run.sessionId))?.data
    assert.deepEqual([inbox?.['line'], inbox?.['detail']], ['Legan couldn’t finish', reason])
    assert.deepEqual(c.sent().map(([to, text, files]) => [to, String(text).split('\n')[0], files]), [[channel, 'Work on one of your issues could not finish. Open Legan to see it.', []]])
    assert.doesNotMatch(JSON.stringify(c.sent()), /Salary review|OLD-1|rent/)
  })

for (const channel of CHANNELS) test(`${channel}: the reply says when Legan worked without an attachment`, async t => {
  const c = await working(t, channel)
  await c.computer.finish(c.run, 'First draft.')
  await settleAll(c.s)
  const [made] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'attach', collection: 'issues', id: 'OLD-1', op: 'put', data: { title: 'Salary review', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  assert.equal(made?.status, 'applied')
  const { start } = c.s.runs
  c.s.runs.start = async (accountId, input, options) => {
    c.s.runs.start = start
    return start(accountId, { ...input, sources: ['OLD-1'] }, options)
  }
  await reply(c, channel)
  const [hidden] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'hide', collection: 'issues', id: 'OLD-1', op: 'patch', data: { importedPrivate: true } }])
  assert.equal(hidden?.status, 'applied')
  assert.deepEqual(await c.computer.claim(), [])
  const [next] = await c.computer.claim()
  assert.ok(next)
  assert.doesNotMatch(next.prompt, /Salary review|OLD-1/)
  c.s.platform.mail.sent.length = 0
  c.s.telegramCalls.length = 0
  await c.computer.finish(next, 'Shorter.')
  await settleAll(c.s)
  const sent = c.sent()
  assert.equal(sent.length, 1)
  assert.equal(sent[0]?.[0], channel)
  assert.ok(String(sent[0]?.[1]).includes('Shorter.\n\nSomething attached to this work was deleted or is private now, so Legan worked without it.'))
  assert.doesNotMatch(JSON.stringify(sent), /Salary review|OLD-1/)
})
