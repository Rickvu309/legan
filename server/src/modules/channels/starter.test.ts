import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, type AccountId } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'
import type { Steps } from './steps.ts'

type StepPerson<T extends [unknown, unknown, unknown, AccountId, ...unknown[]]> = T[3]

const waiting = 'Legan didn’t use your answer, because only the person who started this work can answer.'
const sender = 'writer@example.test'
const words = 'The third floor.'
type Door = 'mail' | 'Telegram' | 'reply'

function mail(from: string, to: string, subject: string, text: string, reply = false) {
  return ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.test policy.dmarc=reject', `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${from.split('@')[0]}-${reply ? 'answer' : 'note'}@example.test>`, ...(reply ? ['In-Reply-To: <prior@example.test>'] : []), 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n')
}

async function asking(t: TestContext, router: boolean, door: Door, own = false) {
  const s = await setup(t, { router })
  const { accountId, headers } = await signIn(s, sender)
  const telegram = door === 'Telegram'
  if (telegram) await onTelegram(s, accountId)
  const mine = await runner(s, accountId)
  await mine.claim()
  const starter: StepPerson<Parameters<Steps['startWith']>> = own ? accountId : account()
  if (!own) {
    await membersFor(s.platform.db, accountId).allowSeveral()
    await fixtureMember(s.platform.db, accountId, starter)
  }
  const pair = s.machines.createPairingCode
  s.machines.createPairingCode = id => pair(id, starter)
  const on = own ? mine : await runner(s, accountId)
  s.machines.createPairingCode = pair
  if (!own) await on.claim()
  const start = s.runs.start
  s.runs.start = (id, input, options) => start(id, { ...input, startedBy: starter }, options)
  if (telegram) await postUpdate(s, privateMessage(an, { message_id: 3001, text: 'Write a memo' }))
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
  const send = async (unknown = false, reply = false) => {
    const from = unknown ? 'visitor@example.test' : sender
    const response = telegram
      ? await postUpdate(s, privateMessage(unknown ? { id: an.id + 1 } : an, { text: words, ...(reply && { message_id: 3002, reply_to_message: { message_id: 3001 } }) }))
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
  return { send, stillWaiting, on, s, accountId, headers, starter, first }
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

for (const router of [true, false]) {
  const rule = router ? 'the rule on' : 'ROUTER=off'
  for (const door of ['mail', 'Telegram'] as const) {
    for (const ended of [false, true]) {
      test(`${rule}: a reply by ${door} goes on in the sender’s own conversation, also beside another person’s run that ${ended ? 'has ended' : 'waits for an answer'}`, async t => {
        const { s, accountId, headers, first, on, send } = await asking(t, router, door, true)
        const workspace = await s.app.request('/api/auth/workspace', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Studio' }) })
        assert.equal(workspace.status, 201)
        const { accountId: other } = await signIn(s, 'other@example.test')
        const members = membersFor(s.platform.db, accountId)
        await members.allowSeveral()
        await members.join(other, 'Member')
        const pair = s.machines.createPairingCode
        s.machines.createPairingCode = id => pair(id, other)
        const laptop = await runner(s, accountId)
        s.machines.createPairingCode = pair
        await laptop.claim()
        s.platform.clock.advance(1000)
        const next = await s.runs.rerun(accountId, first.id, { startedBy: other })
        assert.notEqual(next.sessionId, first.sessionId)
        const [run] = await laptop.claim()
        assert.ok(run && run.id === next.id)
        if (ended) await laptop.finish(run, 'Ready.')
        else await laptop.ask(run, 'Which room?')
        await settleAll(s)
        const before = await s.runs.session(accountId, next.sessionId)
        await send(false, true)
        const [answer] = await on.claim()
        assert.equal(answer?.sessionId, first.sessionId)
        assert.ok(answer?.prompt.includes(words))
        assert.deepEqual(await s.runs.session(accountId, next.sessionId), before)
        assert.deepEqual(await laptop.claim(), [])
      })
    }

    test(`${rule}: a reply by ${door} stays in the starter’s newest conversation even after it ends`, async t => {
      const { s, accountId, first, on, send } = await asking(t, router, door, true)
      s.platform.clock.advance(1000)
      const next = await s.runs.start(accountId, { startedBy: accountId, issueId: 'ISS-1', sessionId: 'newer', message: 'Check again' })
      const [run] = await on.claim()
      assert.ok(run && run.id === next.id)
      await on.finish(run, 'Ready.')
      await settleAll(s)
      await send(false, true)
      assert.equal((await on.claim())[0]?.sessionId, next.sessionId)
      assert.equal((await s.runs.get(accountId, first.id))?.state, 'waiting_input')
    })
  }
}

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: a reply by mail waits for the latest turn in the sender’s conversation`, async t => {
    const s = await setup(t, { router })
    const { accountId, headers } = await signIn(s, sender)
    const desk = await runner(s, accountId)
    await desk.claim()
    await sendEmail(s, mail(sender, `task@${s.platform.config.channels.taskEmailDomain}`, 'Memo', 'Write a memo'), { from: sender })
    await settleAll(s)
    const [older] = await desk.claim()
    assert.ok(older)
    await desk.finish(older, 'Ready.')
    await settleAll(s)
    s.platform.clock.advance(1000)
    const issue = 'ISS-1'
    const sessionId = 'newer'
    await s.runs.start(accountId, { startedBy: accountId, sessionId, issueId: issue, message: 'Check again' })
    const [newer] = await desk.claim()
    assert.ok(newer)
    await desk.finish(newer, 'Checked.')
    await settleAll(s)
    s.platform.clock.advance(1000)
    const reply = await s.app.request('/api/runs', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 'dates', sessionId, message: 'Check the dates' }) })
    assert.equal(reply.status, 200)
    const { run } = await reply.json() as { run: { id: string; issueId: string | null } }
    assert.equal(run.issueId, null)
    const queued = { sessionId, runId: run.id, state: 'queued' }
    assert.deepEqual(await s.runs.latestForIssue(accountId, issue), queued)
    const preferred = await s.runs.latestForIssue(accountId, issue, { startedBy: accountId })
    const to = await s.handle.replyAddress(accountId, issue)
    assert.ok(to)
    await sendEmail(s, mail(sender, to, 'Re: Memo', words, true), { from: sender, to })
    await settleAll(s)
    assert.deepEqual([preferred, (await s.records.list(accountId, 'agentRuns')).length], [queued, 3])
    assert.deepEqual((await desk.claim()).map(item => item.id), [run.id])
  })
}
