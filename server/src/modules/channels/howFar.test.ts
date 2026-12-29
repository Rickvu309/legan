import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mailing } from './testing/mailing.ts'

const ASKED = 'Xong chưa?'
const OPENS = /\n\nOpen ISS-1 in Legan: \S+$/

test('“Xong chưa?” as a mail reply is answered and starts no second work', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('m2', ASKED, { to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  assert.equal(c.mails.at(-1)?.text.replace(OPENS, ''), 'Legan is still working on ISS-1 (Hợp đồng thuê).')
  assert.doesNotMatch((await c.finish(run)).text, /Legan now starts/)
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('“Xong chưa?” as a reply in Telegram is answered and starts no second work', async t => {
  const c = await mailing(t)
  await c.write('Soạn hợp đồng thuê')
  const run = await c.claimed()
  assert.deepEqual(await c.write(ASKED, await c.lastOnTelegram()), ['Legan is still working on ISS-1 (Soạn hợp đồng thuê).'])
  await c.computer.finish(run, 'Xong.')
  await c.s.platform.outbox.drain()
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('“Any update?” by mail while the work waits in line says that it has not started yet', async t => {
  const c = await mailing(t)
  await c.post('m1', 'Rà soát hợp đồng thuê.', { subject: 'Hợp đồng thuê' })
  await c.post('m2', 'Any update?', { to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  assert.match(c.mails.at(-1)?.text ?? '', /^ISS-1 \(Hợp đồng thuê\) has not started yet\./)
  await c.finish(await c.claimed())
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('“Xong chưa?” when nothing runs is a request, as before', async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  await c.post('m2', ASKED, { to: result.replyTo, answers: result.headers?.['Message-ID'] })
  assert.equal((await c.seen(await c.claimed())).message, ASKED)
})

test('a request that waits is still started after “Xong chưa?”', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await c.s.handle.replyAddress(c.accountId, 'ISS-1')
  await c.post('m2', 'Thêm mục tiền cọc.', { to })
  await c.post('m3', ASKED, { to })
  await c.finish(run)
  assert.equal((await c.seen(await c.claimed())).message, 'Thêm mục tiền cọc.')
})
