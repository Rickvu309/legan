import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const AUTH = 'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn'
const mail = (id: number, to: string, text: string) => `${AUTH}\r\nFrom: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Lease\r\nMessage-ID: <m${id}@mail.khachhang.vn>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}\r\n`

for (const channel of ['telegram', 'email'] as const)
for (const what of ['the first message', 'a message that waited for earlier work', 'the answer to a question'] as const)
for (const then of what === 'a message that waited for earlier work' ? ['has not begun', 'is under way', 'is done', 'has a question', 'is on a private issue'] as const : ['is under way'] as const)
  test(`${channel}: the server stops right after work on ${what} was created; the work ${then} when it is back: the person hears its end once`, async t => {
    const s = await setup(t)
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await onTelegram(s, accountId)
    const computer = await runner(s, accountId)
    await computer.claim()
    let sent = 0
    const say = async (text: string) => {
      if (channel === 'telegram') await postUpdate(s, privateMessage(an, { text }))
      else {
        const to = sent ? await s.handle.replyAddress(accountId, 'ISS-1') : undefined
        await sendEmail(s, mail(++sent, to ?? 'task@in.legan.app', text), to ? { to } : {})
      }
    }
    const told = (text: string) => (channel === 'telegram' ? texts(s) : s.platform.mail.sent.map(m => m.text)).filter(one => one.includes(text)).length
    const stopOnce = (name: 'start' | 'answer') => {
      const real = s.runs[name] as (...args: unknown[]) => Promise<unknown>
      Object.assign(s.runs, { [name]: async (...args: unknown[]) => {
        Object.assign(s.runs, { [name]: real })
        await real(...args)
        throw new Error('the server stops')
      } })
    }
    if (what === 'the first message') {
      stopOnce('start')
      await say('Write a memo')
      await settleAll(s)
    } else {
      await say('Write a report')
      await settleAll(s)
      const [first] = await computer.claim()
      assert.ok(first)
      if (what === 'the answer to a question') {
        await computer.ask(first, 'Which year?')
        await settleAll(s)
        stopOnce('answer')
        await say('Last year')
      } else {
        await say('Write a memo')
        await settleAll(s)
        stopOnce('start')
        await computer.finish(first, 'The report.')
      }
      await settleAll(s)
    }
    const [run] = then === 'has not begun' ? [] : await computer.claim()
    if (then !== 'has not begun') assert.ok(run)
    const isPrivate = then === 'is on a private issue'
    if (isPrivate) await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
    if (then === 'is under way') await computer.events(run!, [{ seq: 1, type: 'started' }])
    if (then === 'is done') await computer.finish(run!, 'The memo.')
    if (then === 'has a question') await computer.ask(run!, 'For whom?')
    await settleAll(s)
    for (let i = 0; i < 3; i++) {
      s.platform.clock.advance(61_000)
      await settleAll(s)
    }
    if (then === 'has a question') {
      assert.equal(told('For whom?'), 1)
      await say('For my team')
      await settleAll(s)
      const [next] = await computer.claim([])
      assert.ok(next)
      await computer.finish(next, 'The memo.')
    } else if (then !== 'is done') {
      const claimed = run ?? (await computer.claim())[0]
      assert.ok(claimed)
      await computer.finish(claimed, 'The memo.')
    }
    for (let i = 0; i < 2; i++) {
      await settleAll(s)
      s.platform.clock.advance(61_000)
    }
    assert.equal(told('The memo.'), isPrivate ? 0 : 1)
    assert.equal(told('Work on one of your issues is done.'), isPrivate ? 1 : 0)
    assert.equal((await s.records.list(accountId, 'agentRuns')).length, what === 'the first message' ? 1 : then === 'has a question' ? 3 : 2)
    assert.equal((await s.platform.db.query('select 1 from channels_inbound where waits_for is not null')).rowCount, 0)
  })

test('the server stops twice, and the message it was starting is gone when it is back: the next message waits and answers nothing', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  const say = async (text: string) => {
    await postUpdate(s, privateMessage(an, { text }))
    await settleAll(s)
  }
  await say('Write a report')
  const [first] = await computer.claim()
  assert.ok(first)
  await say('Write a memo')
  const { start } = s.runs
  const stopOnce = (work: typeof start | null) => {
    s.runs.start = async (...args) => {
      s.runs.start = start
      await work?.(...args)
      throw new Error('the server stops')
    }
  }
  stopOnce(start)
  await computer.finish(first, 'The report.')
  await settleAll(s)
  const [memo] = await computer.claim()
  assert.ok(memo)
  stopOnce(null)
  await say('Then make the title shorter')
  await computer.ask(memo, 'For whom?')
  const { rows } = await s.platform.db.query<{ id: string; step: string | null }>('select id, step from channels_inbound where waits_for is not null order by seq')
  assert.deepEqual(rows.map(row => row.step !== null), [true, false])
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'activity', id: `act-${rows[0]?.id}` }])
  s.platform.clock.advance(5000)
  await s.platform.outbox.drain()
  assert.equal((await s.records.list(accountId, 'agentRuns')).length, 2)
  assert.deepEqual((await s.platform.db.query('select id, step from channels_inbound where waits_for is not null')).rows, [{ id: rows[1]?.id, step: null }])
})
