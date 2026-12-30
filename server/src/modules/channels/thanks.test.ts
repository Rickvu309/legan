import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, mailing } from './testing/mailing.ts'

const saved = async ({ s, accountId }: Awaited<ReturnType<typeof mailing>>): Promise<unknown[]> =>
  (await s.records.list<string>(accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' && data['source'] ? [[data['issue'], String(data['text']).split('\n')[0]]] : []))

for (const words of ['Cảm ơn bạn!', 'Thanks!', 'cam on nhe', 'Thanks,\nAn', 'Thank you very much!\n\n-- \nAn']) {
  test(`${JSON.stringify(words)} in answer to yesterday’s result by mail starts no work, gets no answer and is saved on the issue`, async t => {
    const c = await mailing(t)
    const result = await c.finish(await c.started())
    c.clock.advance(DAY)
    const before = c.mails.length
    await c.post('m2', words, { to: result.replyTo, answers: result.headers?.['Message-ID'] })
    assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
    assert.equal(c.mails.length, before)
    assert.deepEqual([await c.items(), await saved(c)], [['ISS-1'], [['ISS-1', words.split('\n')[0]]]])
  })
}

for (const words of ['Cảm ơn bạn!', 'Thanks!']) test(`“${words}” in answer to yesterday’s result in Telegram starts no work and gets no answer`, async t => {
  const c = await mailing(t)
  await c.write('Soạn hợp đồng thuê')
  await c.computer.finish(await c.claimed(), 'Xong.')
  await c.s.platform.outbox.drain()
  c.clock.advance(DAY)
  assert.deepEqual(await c.write(words, await c.lastOnTelegram()), [])
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
  assert.deepEqual(await saved(c), [['ISS-1', words]])
})

test('thanks sent twice for the same mail gets no answer either time', async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  const before = c.mails.length
  for (const name of ['m2', 'm3']) await c.post(name, 'Thanks!', { to: result.replyTo, answers: result.headers?.['Message-ID'] })
  assert.equal(c.mails.length, before)
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('thanks with a request beside it starts work', async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  await c.post('m2', 'Cảm ơn. Thêm mục tiền cọc.', { to: result.replyTo, answers: result.headers?.['Message-ID'] })
  assert.equal((await c.seen(await c.claimed())).message, 'Cảm ơn. Thêm mục tiền cọc.')
})

test('thanks with a file beside it starts work', async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  await c.post('m2', 'Thanks!', { to: result.replyTo, answers: result.headers?.['Message-ID'], file: 'coc.txt' })
  assert.deepEqual((await c.seen(await c.claimed())).inputs.map(input => input.path), ['inputs/coc.txt'])
})

test('thanks in answer to a question goes to the work that asked', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.computer.ask(run, 'Mức cọc 10% được chưa?')
  await c.s.platform.outbox.drain()
  const question = c.mails.at(-1)
  await c.post('m2', 'Cảm ơn!', { to: question?.replyTo, answers: question?.headers?.['Message-ID'] })
  assert.equal((await c.seen(await c.claimed())).message, 'Cảm ơn!')
})
