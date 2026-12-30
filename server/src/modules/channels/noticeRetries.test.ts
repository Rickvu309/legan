import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { history, texts } from './testing/chatting.ts'
import { atWork } from './testing/working.ts'

type Work = Awaited<ReturnType<typeof atWork>>

let written = 0

const puts = async ({ s, accountId }: Work, id: string, data: Record<string, unknown>) => {
  const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: `put-${++written}`, collection: 'issues', id, op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], project: null, ...data } }])
  assert.equal(result?.status, 'applied')
}

const closes = (work: Work, id: string, data: Record<string, unknown> = {}) => puts(work, id, { importedPrivate: true, ...data })

const CHANGES = {
  'has changed': closes,
  'is gone': async (work: Work, id: string, data?: Record<string, unknown>) => {
    await closes(work, id, data)
    const [result] = await work.s.records.mutate(work.accountId, 'browser', [{ mutationId: `gone-${++written}`, collection: 'issues', id, op: 'delete' }])
    assert.equal(result?.status, 'applied')
  },
}

const refuses = ({ s }: Work) => {
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 60 } } })
}

const entryOf = async ({ s, headers }: Work, start: string) => (await history(s, headers)).find(entry => entry.text?.startsWith(start))

async function atMorning(t: TestContext) {
  const work = await atWork(t)
  await work.patch({ kinds: { finished: 'morning' } })
  await puts(work, 'ABC-20', { dueDate: '2026-12-17' })
  await work.finishes()
  await work.drain()
  refuses(work)
  await work.at('2026-12-17T08:00:00Z')
  assert.equal(texts(work.s).length, 1)
  assert.match(texts(work.s)[0] ?? '', /ABC-20[\s\S]*ABC-12/)
  work.s.telegramCalls.length = 0
  return work
}

for (const [what, change] of Object.entries(CHANGES)) {
  const isGone = change === CHANGES['is gone']
  test(`a notice that is sent later follows the issue as it is then: the issue ${what}`, async t => {
    const work = await atWork(t)
    const { s, at, drain, finishes, notices } = work
    await finishes()
    refuses(work)
    await drain()
    assert.equal(texts(s).length, 1)
    s.telegramCalls.length = 0
    await change(work, 'ABC-12', { title: 'Client memo' })
    await at('2026-12-16T16:00:00Z')
    assert.deepEqual(texts(s), [])
    assert.deepEqual((await notices()).map(one => one.heldBack), ['not_readable'])
    await at('2026-12-16T18:00:00Z')
    assert.deepEqual(texts(s), isGone ? [] : ['Legan: the rest of today’s notices.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
  })

  test(`a morning message that is sent later follows its issues as they are then: one ${what}`, async t => {
    const work = await atMorning(t)
    const { s, at } = work
    await change(work, 'ABC-12', { title: 'Client memo' })
    await at('2026-12-17T14:00:00Z')
    assert.deepEqual(texts(s), [])
    assert.equal((await entryOf(work, 'Legan: your morning message.'))?.heldBack, 'not_readable')
    await at('2026-12-17T18:00:00Z')
    assert.equal(texts(s).length, 1)
    assert.match(texts(s)[0] ?? '', isGone ? /ABC-20 Send the bill\n\nOpen Legan/ : /ABC-20 Send the bill\n\n1 more in Legan/)
    assert.doesNotMatch(texts(s)[0] ?? '', /ABC-12|memo/)
    await at('2026-12-18T08:00:00Z')
    assert.equal(texts(s).length, 1)
  })
}

test('an issue that a morning message only counted is counted again when the message is not sent', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, notices, patch } = work
  await patch({ kinds: { finished: 'morning' } })
  await closes(work, 'SEC-2', { title: 'Salary review', dueDate: '2026-12-17' })
  await finishes()
  await drain()
  refuses(work)
  await at('2026-12-17T08:00:00Z')
  assert.match(texts(s)[0] ?? '', /ABC-12[\s\S]*1 more in Legan/)
  s.telegramCalls.length = 0
  await closes(work, 'ABC-12', { title: 'Client memo' })
  await at('2026-12-17T14:00:00Z')
  assert.deepEqual(texts(s), [])
  assert.deepEqual((await notices()).map(one => [one.text, one.itemId, one.heldBack]).at(-1), ['One of your issues is due. Open Legan to see it.', null, 'not_readable'])
  const due = (await notices()).at(-1)
  const less = await s.app.request(`/api/bot/notices/${due?.id}/less`, { method: 'POST', headers: work.headers })
  assert.deepEqual([less.status, ((await less.json()) as { kind: string }).kind], [200, 'due'])
  assert.equal((await patch({ kinds: { due: 'morning' } })).status, 200)
  await at('2026-12-17T18:00:00Z')
  assert.deepEqual(texts(s), ['Legan: the rest of today’s notices.\n\n2 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 1)
})

for (const which of ['notice', 'morning message']) test(`a ${which} that was queued without what it is about is held back and counted`, async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, notices, patch } = work
  const { outbox } = s.platform
  const { add } = outbox
  outbox.add = (tx, topic, key, payload) => add(tx, topic, key, JSON.parse(JSON.stringify(payload, (name, value: unknown) => (name === 'about' ? undefined : value))))
  if (which === 'morning message') await patch({ kinds: { finished: 'morning' } })
  await finishes()
  await drain()
  const day = which === 'notice' ? '2026-12-16' : '2026-12-17'
  if (which === 'morning message') await at(`${day}T08:00:00Z`)
  outbox.add = add
  assert.deepEqual(texts(s), [])
  if (which === 'notice') assert.deepEqual((await notices()).map(one => one.heldBack), ['not_readable'])
  await at(`${day}T18:00:00Z`)
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /^Legan: the rest of today’s notices\.[\s\S]*ABC-12/)
})

test('an evening message that is sent later follows its issues as they are then', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch } = work
  await patch({ dailyLimit: 1 })
  await finishes('ses-1')
  await finishes('ses-2')
  await drain()
  refuses(work)
  await at('2026-12-16T18:00:00Z')
  s.telegramCalls.length = 0
  await closes(work, 'ABC-12', { title: 'Client memo' })
  await at('2026-12-16T20:00:00Z')
  assert.deepEqual(texts(s), [])
  assert.equal((await entryOf(work, 'Legan: the rest of today’s notices.'))?.heldBack, 'not_readable')
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(texts(s), ['Legan: your morning message.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
})

for (const [how, about] of Object.entries({ 'on a document': { documentId: 'doc-1' }, 'with a document as its source': { sources: ['doc-1'] } })) for (const when of ['at once', 'in the morning'] as const) test(`work ${how} that is told later, ${when}, follows the issue of the document as it is then`, async t => {
  const work = await atWork(t)
  const { s, accountId, at, claimed, computer, drain, patch } = work
  if (when === 'in the morning') await patch({ kinds: { finished: 'morning' } })
  await puts(work, 'ABC-20', { title: 'Lease' })
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Lease memo', issue: 'ABC-20', body: [] } as never }])
  s.platform.clock.advance(1000)
  await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-doc', ...about, agent: 'claude', title: 'Lease memo', message: 'Check it' })
  await computer.finish(await claimed(), 'Checked.')
  if (when === 'at once') refuses(work)
  await drain()
  if (when === 'in the morning') {
    refuses(work)
    await at('2026-12-17T08:00:00Z')
  }
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /Lease memo/)
  s.telegramCalls.length = 0
  await closes(work, 'ABC-20', { title: 'Lease' })
  const day = when === 'at once' ? '2026-12-16' : '2026-12-17'
  await at(`${day}T14:00:00Z`)
  assert.deepEqual(texts(s), [])
  await at(`${day}T18:00:00Z`)
  assert.deepEqual(texts(s), ['Legan: the rest of today’s notices.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
})

test('a notice and a morning message about issues that are as they were go out once when they are sent later', async t => {
  const work = await atMorning(t)
  const { s, at, drain, finishes, patch } = work
  await at('2026-12-17T14:00:00Z')
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /ABC-20[\s\S]*ABC-12/)
  await patch({ kinds: { finished: 'at_once' } })
  await finishes('ses-2')
  refuses(work)
  await drain()
  s.telegramCalls.length = 0
  await at('2026-12-17T16:00:00Z')
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /^Legan: ABC-12 Client memo is finished\./)
  await at('2026-12-17T18:00:00Z')
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 1)
})

test('a morning message of which a part arrived is not finished once an issue in it has changed, and is not told again', async t => {
  const work = await atMorning(t)
  const { s, accountId, at } = work
  await s.conversation.sent(s.platform.db, accountId, `notices:${accountId}:2026-12-17:morning`, 'telegram:part')
  await closes(work, 'ABC-12', { title: 'Client memo' })
  for (const time of ['2026-12-17T14:00:00Z', '2026-12-17T18:00:00Z', '2026-12-18T08:00:00Z']) await at(time)
  assert.deepEqual(texts(s), [])
  assert.equal((await entryOf(work, 'Legan: your morning message.'))?.heldBack, 'not_readable')
})

for (const isPrivate of [true, false]) test(`a mail that may have arrived is ${isPrivate ? 'not sent or told again once its issue has changed' : 'sent again under the same key while its issue is as it was'}`, async t => {
  const work = await atWork(t, { telegram: false })
  const { s, at, drain, finishes, notices, patch } = work
  await patch({ destination: 'email' })
  const mails = s.platform.mail.sent
  mails.length = 0
  const { send } = s.platform.mail
  const keys: Array<string | undefined> = []
  s.platform.mail.send = async mail => {
    keys.push(mail.idempotencyKey)
    throw new Error('The mail service does not answer.')
  }
  await finishes()
  await drain()
  assert.equal(new Set(keys).size, 1)
  if (isPrivate) await closes(work, 'ABC-12', { title: 'Client memo' })
  s.platform.mail.send = send
  for (const time of ['2026-12-16T16:00:00Z', '2026-12-16T18:00:00Z', '2026-12-17T08:00:00Z']) await at(time)
  assert.deepEqual(mails.map(mail => mail.idempotencyKey), isPrivate ? [] : [keys[0]])
  assert.deepEqual((await notices()).map(one => one.heldBack), [isPrivate ? 'not_readable' : null])
})
