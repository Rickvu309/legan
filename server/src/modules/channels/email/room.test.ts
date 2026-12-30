import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HELD_DAYS } from '../limits.ts'
import { deleteOldText } from '../retention.ts'
import { fixture, sendEmail, setup, signIn } from '../testing/support.ts'
import { UNOWNED_MAIL_BYTES } from './room.ts'

const mail = (id: string) => fixture('1-new-request.eml').replace('CAF1a2b3c4d5', id).replaceAll('an@khachhang.vn', `${id}@khachhang.vn`)

test('mail outside accounts shares one raw file allowance across simultaneous deliveries', async t => {
  const s = await setup(t)
  const { db, clock, config } = s.platform
  const files = () => readdirSync(join(config.filesDir, 'channels/email'))
  const raw = mail('one')
  await db.query(
    `insert into channels_inbound (id, channel, source_id, status, reason, kind, raw_file_key, payload, received_at)
     values ('inb_seed', 'email', 'seed', 'held', 'unknown_sender', 'email', 'channels/email/seed.eml', $1, $2)`,
    [JSON.stringify({ envelope: { rawSize: UNOWNED_MAIL_BYTES - 2 * Buffer.byteLength(raw, 'latin1') } }), clock.now()],
  )
  assert.equal((await sendEmail(s, mail('dup'))).status, 202)
  assert.equal((await sendEmail(s, mail('dup'))).status, 200)
  const responses = await Promise.all([sendEmail(s, raw), sendEmail(s, mail('two'))])
  assert.deepEqual(responses.map(response => response.status), [202, 202])
  assert.equal(files().length, 2)
  const { rows } = await db.query<{ payload: unknown; address: string; reason: string; received_at: Date }>(
    `select payload, payload->'parsed'->'from'->>'address' as address, reason, received_at
     from channels_inbound where raw_file_key is null and account_id is null and status = 'held'`,
  )
  assert.equal(rows.length, 1)
  const row = rows[0]
  assert.ok(row)
  assert.equal(row.reason, 'unknown_sender')
  assert.deepEqual(row.received_at, clock.now())
  assert.match(row.address, /^(one|two)@khachhang\.vn$/)
  assert.deepEqual(row.payload, { parsed: { from: { address: row.address } } })
  assert.equal((await db.query('select address from channels_stranger_replies')).rowCount, 3)

  await signIn(s, row.address)
  const id = row.address.slice(0, row.address.indexOf('@'))
  const held = mail('own').replaceAll('own@khachhang.vn', row.address).replace('dmarc=pass', 'dmarc=fail')
  assert.equal((await sendEmail(s, held)).status, 202)
  assert.equal((await sendEmail(s, mail(id))).status, 202)
  assert.equal(files().length, 4)
  assert.deepEqual((await db.query('select status from channels_inbound where account_id is not null and raw_file_key is not null order by status')).rows, [{ status: 'accepted' }, { status: 'held' }])

  clock.advance(HELD_DAYS * 86_400_000 + 1)
  await deleteOldText(s.platform)
  assert.equal((await sendEmail(s, mail('new'))).status, 202)
  assert.equal((await db.query('select id from channels_inbound where account_id is null and raw_file_key is not null')).rowCount, 1)
})
