import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const waiting = 'Legan didn’t use your answer, because only the person who started this work can answer.'
const sender = 'writer@example.test'
const words = 'The third floor.'
type Door = 'mail' | 'Telegram' | 'reply'

function mail(from: string, to: string, subject: string, text: string, reply = false) {
  return ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.test policy.dmarc=reject', `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${from.split('@')[0]}-${reply ? 'answer' : 'note'}@example.test>`, ...(reply ? ['In-Reply-To: <prior@example.test>'] : []), 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n')
}

async function asking(t: TestContext, router: boolean, door: Door, own = false) {
  const s = await setup(t, { router })
  const { accountId } = await signIn(s, sender)
  const telegram = door === 'Telegram'
  if (telegram) await onTelegram(s, accountId)
  const mine = await runner(s, accountId)
  await mine.claim()
  const starter = own ? accountId : account()
  const pair = s.machines.createPairingCode
  s.machines.createPairingCode = id => pair(id, starter)
  const on = own ? mine : await runner(s, accountId)
  s.machines.createPairingCode = pair
  if (!own) await on.claim()
  const start = s.runs.start
  s.runs.start = (id, input, options) => start(id, { ...input, startedBy: starter }, options)
  if (telegram) await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  else await sendEmail(s, mail(sender, `task@${s.platform.config.channels.taskEmailDomain}`, 'Memo', 'Write a memo'), { from: sender })
  await settleAll(s)
  s.runs.start = start
  const [first] = await on.claim()
  assert.ok(first)
  await on.ask(first, 'Which floor?')
  await settleAll(s)
  const note = s.platform.mail.sent.at(-1)
  const to = door === 'reply' ? note?.replyTo : await s.handle.replyAddress(accountId, 'ISS-1')
  assert.ok(to)
  s.platform.mail.sent.length = 0
  s.telegramCalls.length = 0
  const send = async (unknown = false) => {
    const from = unknown ? 'visitor@example.test' : sender
    const response = telegram
      ? await postUpdate(s, privateMessage(unknown ? { id: an.id + 1 } : an, { text: words }))
      : await sendEmail(s, mail(from, to, door === 'reply' ? note!.subject : 'Re: Memo', words, true), { from, to })
    const body = (await response.json()) as { status: string; reason: string | null }
    await settleAll(s)
    return { status: body.status, reason: body.reason, said: telegram ? texts(s) : s.platform.mail.sent.map(m => m.text) }
  }
  const stillWaiting = async () => {
    assert.equal((await s.records.list(accountId, 'agentRuns')).length, 1)
    assert.deepEqual((await s.records.list(accountId, 'agentSessions')).map(row => row.id), [first.sessionId])
    assert.equal((await s.runs.get(accountId, first.id))?.state, 'waiting_input')
    assert.deepEqual(await mine.claim(), [])
    if (!own) assert.deepEqual(await on.claim(), [])
  }
  return { send, stillWaiting, on, s, accountId, starter, first }
}

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'
  for (const door of ['mail', 'Telegram', 'reply'] as const) {
    test(`${named}: an answer waits for the person who started the work (${door})`, async t => {
      const q = await asking(t, router, door)
      const { said } = await q.send()
      await q.stillWaiting()
      assert.ok(said.some(text => text.includes(waiting)))
    })

    test(`${named}: the question waits for the person who started the work (${door} follow-up)`, async t => {
      const { s, first, starter, accountId, send, stillWaiting, on } = await asking(t, router, door)
      const { answer, start } = s.runs
      const stored = async () => ({
        run: await s.runs.get(accountId, first.id),
        shown: await s.records.list(accountId, 'agentSessions'),
        outbox: await outboxMessages(s.platform),
      })
      const calls: string[] = []
      const snapshots: Awaited<ReturnType<typeof stored>>[] = []
      s.runs.answer = async (_id, run) => {
        calls.push(run)
        throw new HttpError(409, 'run_superseded', 'A newer run has started here since. Answer or run that one instead.')
      }
      s.runs.start = async (id, input, options) => {
        calls.push(input.sessionId)
        snapshots.push(await stored())
        try {
          return await start(id, input, options)
        } finally {
          snapshots.push(await stored())
        }
      }
      const { said } = await send()
      s.runs.answer = answer
      s.runs.start = start
      assert.deepEqual(calls, [first.id, first.sessionId])
      assert.equal(said.filter(text => text.includes(waiting)).length, 1)
      assert.deepEqual(snapshots[1], snapshots[0])
      await stillWaiting()
      const next = await s.runs.answer(accountId, first.id, { startedBy: starter, text: words })
      assert.deepEqual((await on.claim()).map(run => run.id), [next.id])
    })

    test(`${named}: an answer goes on for the person who started the work (${door})`, async t => {
      const q = await asking(t, router, door, true)
      await q.send()
      const [next] = await q.on.claim()
      assert.ok(next)
      assert.ok(next.prompt.includes(words))
      if (door === 'reply') assert.match(next.prompt, /This came as the reply to your question/)
    })

    if (door !== 'reply') test(`${named}: an unknown sender hears only about the connection (${door})`, async t => {
      const q = await asking(t, router, door)
      const { status, reason, said } = await q.send(true)
      assert.deepEqual([status, reason], ['held', 'unknown_sender'])
      assert.doesNotMatch(said.join('\n'), /Only the person|only the person|Which floor|ISS-1/)
      await q.stillWaiting()
    })
  }
}
