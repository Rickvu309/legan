import assert from 'node:assert/strict'
import { test } from 'node:test'
import { holdBack } from '../../platform/testing/index.ts'
import { lookAtQuiet } from './late.ts'
import { an, onTelegram } from './testing/chatting.ts'
import { setup, signIn } from './testing/support.ts'

const MESSAGES = 20_000
const FORWARDS = 300
const ROW = 'insert into channels_inbound (id, channel, source_id, account_id, status, kind, work_item_id, payload, received_at, processed_at, recorded, outcome, waits_for, wordless)'

for (const items of [1, FORWARDS]) test(`the look for ${FORWARDS} waiting forwards on ${items} work ${items === 1 ? 'item' : 'items'} takes under a second among ${MESSAGES} messages`, async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const { db, outbox } = s.platform
  await db.query(
    `${ROW} select 'words-' || i, 'telegram', 'words-' || i, $1, 'processed', 'step', 'ISS-0', jsonb_build_object('chatId', $2::bigint, 'sentAt', 1700000000 + i * 60, 'message', jsonb_build_object('text', 'Summarise this')), now(), now(), true, '{}', null, false
     from generate_series(1, $3::int) i`,
    [accountId, an.id, MESSAGES],
  )
  await db.query(
    `${ROW} select 'forward-' || i, 'telegram', 'forward-' || i, $1, 'processed', 'step', item, jsonb_build_object('chatId', $2::bigint, 'sentAt', 1700000001 + i * 3600, 'bare', true, 'message', jsonb_build_object('text', 'Their words')), now(), now(), true,
       jsonb_build_object('accountId', $1::text, 'inboundId', 'forward-' || i, 'workItemId', item, 'runId', null, 'busy', false, 'created', false, 'bare', true, 'quiet', true), item, true
     from generate_series(1, $3::int) i cross join lateral (select 'ISS-' || i % $4::int as item) as of`,
    [accountId, an.id, FORWARDS, items],
  )
  const { tx } = db
  const askedNow = async () => (await db.query("select 1 from channels_inbound where outcome->>'quiet' = 'false'")).rowCount
  const times: number[] = []
  while (times.length < 3) {
    await holdBack(s.platform, 'channels.quiet', '')
    await tx(at => lookAtQuiet(s.platform, at, accountId))
    db.tx = (async (...args: Parameters<typeof tx>) => {
      db.tx = tx
      const from = performance.now()
      const done = await tx(...args)
      times.push(performance.now() - from)
      return done
    }) as typeof tx
    await outbox.drain()
    assert.equal(await askedNow(), items)
    await db.query(`update channels_inbound set outcome = outcome || '{"quiet": true}' where waits_for is not null`)
    await holdBack(s.platform, 'channels.notice', '')
  }
  t.diagnostic(times.map(Math.round).join(', '))
  assert.ok(Math.min(...times) < 1000, `the look took ${times.map(Math.round).join(', ')} ms`)
})

test('a look that has to wait for its own account holds up nobody else, and is done later', async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const { db, outbox, clock } = s.platform
  await db.query(
    `${ROW} values ('forward-1', 'telegram', 'forward-1', $1, 'processed', 'step', 'ISS-1', jsonb_build_object('chatId', $2::bigint, 'sentAt', 1700000001, 'bare', true), now(), now(), true,
       jsonb_build_object('accountId', $1::text, 'inboundId', 'forward-1', 'workItemId', 'ISS-1', 'runId', null, 'busy', false, 'created', false, 'bare', true, 'quiet', true), 'ISS-1', true)`,
    [accountId, an.id],
  )
  const asked = async () => (await db.query("select 1 from channels_inbound where outcome->>'quiet' = 'false'")).rowCount
  const sent: number[] = []
  outbox.on('test.send', async () => { sent.push(performance.now()) })
  for (let tries = 1; tries <= 12; tries++) {
    await db.tx(async holding => {
      await holding.query("select 1 from channels_inbound where id = 'forward-1' for update")
      if (tries === 1) await db.tx(tx => lookAtQuiet(s.platform, tx, accountId))
      const from = performance.now()
      await db.tx(tx => outbox.add(tx, 'test.send', `send-${tries}`, { order: 'none' }))
      await outbox.drain()
      assert.equal(sent.length, tries)
      assert.ok(sent.at(-1)! - from < 1000, `the send took ${Math.round(sent.at(-1)! - from)} ms`)
    })
    assert.equal(await asked(), 0)
    clock.advance(11 * 60_000)
  }
  await outbox.drain()
  assert.equal(await asked(), 1)
})

const waitsOn = (id: string, more: { wordless?: boolean; outcome?: object; cleaned?: boolean } = {}) => ({ id, wordless: true, outcome: { bare: true, quiet: true }, cleaned: false, ...more })
type Row = ReturnType<typeof waitsOn>

for (const [what, first, then, asks] of [
  ['one forward', [waitsOn('forward-1')], null, ['forward-1']],
  ['two forwards', [waitsOn('forward-1'), waitsOn('forward-2')], null, ['forward-2']],
  ['a forward whose text is gone', [waitsOn('forward-1', { cleaned: true })], null, []],
  ['a forward and words that wait', [waitsOn('forward-1'), waitsOn('words-1', { wordless: false })], null, []],
  ['a forward and one that was asked about', [waitsOn('forward-1'), waitsOn('forward-2', { outcome: { bare: true, quiet: false } })], null, ['forward-2']],
  ['a forward, and words that are saved while the look waits its turn', [waitsOn('forward-1')], waitsOn('words-1', { wordless: false }), []],
  ['a forward, and one asked about while the look waits its turn', [waitsOn('forward-1')], waitsOn('forward-2', { outcome: { bare: true, quiet: false } }), ['forward-2']],
] as [string, Row[], Row | null, string[]][]) test(`one question at most for an issue: ${what}`, async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const { db, outbox } = s.platform
  const save = ({ id, wordless, outcome, cleaned }: Row) => db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, work_item_id, payload, received_at, processed_at, recorded, outcome, waits_for, wordless, text_deleted_at)
     values ($1, 'telegram', $1, $2, 'processed', 'step', 'ISS-1', jsonb_build_object('chatId', $3::bigint, 'sentAt', 1700000001 + 60 * right($1, 1)::int, 'bare', $4::boolean), now(), now(), true,
       jsonb_build_object('accountId', $2::text, 'inboundId', $1::text, 'workItemId', 'ISS-1', 'runId', null, 'busy', false, 'created', false) || $5::jsonb, 'ISS-1', $4, case when $6 then now() end)`,
    [id, accountId, an.id, wordless, JSON.stringify(outcome), cleaned],
  )
  for (const row of first) await save(row)
  let looked: Promise<unknown> = Promise.resolve()
  await db.tx(async holding => {
    await holding.query("select 1 from channels_inbound where id = 'forward-1' for update")
    await db.tx(tx => lookAtQuiet(s.platform, tx, accountId))
    if (!then) return
    looked = outbox.drain()
    for (let tries = 0; tries < 100; tries++) {
      const { rowCount } = await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%channels_inbound%'")
      if (rowCount) break
    }
    await save(then)
  })
  await looked
  await outbox.drain()
  assert.deepEqual((await db.query<{ id: string }>("select id from channels_inbound where outcome->>'quiet' = 'false' order by id")).rows.map(row => row.id), asks)
})
