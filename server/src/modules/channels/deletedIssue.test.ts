import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { afterRestart, killedBeforeTheSecondSend } from './testing/stopping.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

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
