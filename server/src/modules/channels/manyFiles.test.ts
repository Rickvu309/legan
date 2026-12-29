import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { newId } from '../../platform/index.ts'
import type { Channels } from './channel.ts'
import { createSent } from './forget.ts'
import { lockRawFile, RAW_FILE_TOPIC, RAW_MAIL_FOLDER } from './store.ts'
import { fixture, sendEmail, setup } from './testing/support.ts'

const NO_CHANNELS: Channels = { all: () => [], of: () => assert.fail('no channel is asked') }
const MAILS = 6000

const dir = mkdtempSync(join(tmpdir(), 'legan-pg-few-'))
const postgres = new EmbeddedPostgres({
  databaseDir: dir,
  port: 5432,
  user: 'legan',
  password: 'legan',
  persistent: false,
  postgresFlags: ['-c', 'listen_addresses=', '-c', `unix_socket_directories=${dir}`, '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'max_connections=30', '-c', 'max_locks_per_transaction=32'],
  onLog: () => {},
})
after(async () => {
  await postgres.stop()
  rmSync(dir, { recursive: true, force: true })
})
await postgres.initialise()
await postgres.start()
delete process.env['LEGAN_TEST_PG_SUITE']
delete process.env['LEGAN_TEST_PG_URL']
process.env['LEGAN_TEST_PG_HOST'] = dir

test('a conversation with more files than the database has room for locks is cleared whole, and another request is served meanwhile', async t => {
  const s = await setup(t)
  const { db, files, clock } = s.platform
  const mine = newId('acct')
  await assert.rejects(db.tx(tx => tx.query("select count(pg_advisory_xact_lock(hashtextextended('file' || i, 0))) from generate_series(1, $1::int) i", [MAILS])), /shared memory/)
  await db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, recorded, raw_file_key)
     select 'inb_' || i, 'email', i::text, $1, 'processed', 'new', '{"text": "Words"}', $2, true, $3 || '/f' || i || '.eml' from generate_series(1, $4::int) i`,
    [mine, clock.now(), RAW_MAIL_FOLDER, MAILS],
  )
  await files.put(`${RAW_MAIL_FOLDER}/f1.eml`, new Uint8Array(1))
  await files.put(`${RAW_MAIL_FOLDER}/f${MAILS}.eml`, new Uint8Array(1))
  const sent = createSent(s.platform, NO_CHANNELS)
  await db.tx(async tx => {
    await sent.forget(tx, mine, 'all', [])
    assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
    await db.tx(async other => {
      for (let i = 1; i <= 100; i++) await lockRawFile(other, `${RAW_MAIL_FOLDER}/f${i}.eml`)
    })
  })
  const { rows } = await db.query<{ left: number }>('select count(*)::int as left from channels_inbound where account_id = $1 and (text_deleted_at is null or raw_file_key is not null)', [mine])
  assert.deepEqual(rows, [{ left: 0 }])
  assert.equal((await s.platform.outbox.waiting([RAW_FILE_TOPIC])).length, MAILS)
  await s.platform.outbox.drain()
  assert.equal(readdirSync(join(s.platform.config.filesDir, RAW_MAIL_FOLDER)).length, 1)
})
