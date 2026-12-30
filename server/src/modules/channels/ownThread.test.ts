import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settleAll } from './testing/chatting.ts'
import { arrives, DAY, idOf, mailing, MINUTE, SUBJECT } from './testing/mailing.ts'
import { setup, signIn } from './testing/support.ts'

for (const [when, wait] of [['two minutes later, while Legan works', 2 * MINUTE], ['the day after the result', DAY]] as const) test(`a file sent as a reply to the person’s own mail goes to the issue of that mail: ${when}`, async t => {
  const c = await mailing(t)
  const run = await c.started()
  if (wait === DAY) await c.finish(run)
  c.clock.advance(wait)
  await c.post('m2', 'Tôi quên gửi file hợp đồng.', { answers: idOf('m1'), file: 'thue.txt' })
  assert.deepEqual(await c.items(), ['ISS-1'])
})

test('two mails of one thread that wait while the server restarts become one issue', async t => {
  const c = await mailing(t)
  assert.equal(await arrives(c.s, 'm1', 'Rà soát hợp đồng thuê.', { subject: SUBJECT }), 202)
  assert.equal(await arrives(c.s, 'm2', 'Xem kỹ khoản 4 giúp tôi.', { answers: idOf('m1') }), 202)
  const again = await setup(t, { database: c.s.platform.database })
  await settleAll(again)
  assert.equal((await again.platform.db.query("select 1 from channels_inbound where channel = 'email' and status = 'processed'")).rowCount, 2)
  assert.deepEqual((await again.records.list(c.accountId, 'issues')).map(item => item.id), ['ISS-1'])
  const said = again.platform.mail.sent.map(mail => mail.text)
  assert.match(said.join('\n'), /Your message is saved on ISS-1/)
  assert.doesNotMatch(said.join('\n'), /\/new/)
})

test('a reply to Legan’s own mail in the thread goes to the issue, also when it is written to the first address', async t => {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  c.clock.advance(DAY)
  await c.post('m2', 'Dùng thêm file này.', { answers: result.headers?.['Message-ID'], file: 'thue.txt' })
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual((await c.claimed()).inputs.map(input => input.path), ['inputs/thue.txt'])
})

test('a mail that answers a mail still being read waits for its issue', async t => {
  const c = await mailing(t)
  assert.equal(await arrives(c.s, 'm1', 'Rà soát hợp đồng thuê.', { subject: SUBJECT }), 202)
  assert.equal(await arrives(c.s, 'm2', 'Xem kỹ khoản 4 giúp tôi.', { answers: idOf('m1') }), 202)
  const first = await c.s.handle.claimNextInbound()
  assert.ok(first)
  await settleAll(c.s)
  assert.deepEqual(await c.items(), [])
  c.clock.advance(2 * MINUTE)
  await settleAll(c.s)
  assert.deepEqual(await c.items(), ['ISS-1'])
})

test('a mail with the same subject, or one that answers a mail Legan does not know, is a new issue', async t => {
  const c = await mailing(t)
  await c.started()
  c.clock.advance(DAY)
  await c.post('m2', 'Soạn hợp đồng khác.', { subject: SUBJECT })
  await c.post('m3', 'Soạn thêm một bản.', { answers: idOf('unknown') })
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2', 'ISS-3'])
})

test('a mail that answers another person’s mail never reaches that person’s issue', async t => {
  const c = await mailing(t)
  await c.started()
  const other = await signIn(c.s, 'binh@example.com')
  await c.post('b1', 'Soạn thư mời.', { from: 'binh@example.com', subject: 'Thư mời' })
  assert.equal(await arrives(c.s, 'm2', 'Xem kỹ khoản 4 giúp tôi.', { from: 'binh@example.com', answers: idOf('m1') }), 202)
  await settleAll(c.s)
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual((await c.s.records.list(other.accountId, 'issues')).map(item => [item.id, item.data?.title]).toSorted(), [['ISS-1', 'Thư mời'], ['ISS-2', 'Hợp đồng thuê']])
  assert.equal((await c.s.records.list<string>(c.accountId, 'activity')).filter(entry => entry.data?.['kind'] === 'comment').length, 0)
})

test('a mail that answers a mail whose issue was deleted is a new issue, like an answer to Legan’s mail', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  const [issue] = await c.s.records.list(c.accountId, 'issues')
  assert.ok(issue)
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', collection: 'issues', id: issue.id, op: 'delete' }])
  c.clock.advance(DAY)
  await c.post('m2', 'Xem kỹ khoản 4 giúp tôi.', { answers: idOf('m1') })
  assert.deepEqual((await c.s.records.list(c.accountId, 'issues')).filter(item => !item.deleted).map(item => item.id), ['ISS-2'])
})

const read = async (c: Awaited<ReturnType<typeof mailing>>) => (await c.s.platform.db.query<{ status: string }>("select status from channels_inbound where channel = 'email' order by seq")).rows.map(row => row.status)

test('a mail that names itself as the one it answers is a new issue', async t => {
  const c = await mailing(t)
  assert.equal(await arrives(c.s, 'm1', 'Rà soát hợp đồng thuê.', { subject: SUBJECT, answers: idOf('m1') }), 202)
  await settleAll(c.s)
  assert.deepEqual([await read(c), await c.items()], [['processed'], ['ISS-1']])
})

test('two mails that each answer the other are both read, and the later one joins the first', async t => {
  const c = await mailing(t)
  assert.equal(await arrives(c.s, 'm1', 'Rà soát hợp đồng thuê.', { subject: SUBJECT, answers: idOf('m2') }), 202)
  assert.equal(await arrives(c.s, 'm2', 'Xem kỹ khoản 4 giúp tôi.', { answers: idOf('m1') }), 202)
  const later = "update channels_inbound set claimed_until = $1, attempts = 1 where source_id = $2"
  await c.s.platform.db.query(later, [new Date(c.clock.now().getTime() + MINUTE), idOf('m2')])
  await settleAll(c.s)
  assert.deepEqual(await read(c), ['processed', 'accepted'])
  c.clock.advance(2 * MINUTE)
  await settleAll(c.s)
  assert.deepEqual([await read(c), await c.items()], [['processed', 'processed'], ['ISS-1']])
})
