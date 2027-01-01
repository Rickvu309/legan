import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import { startModules, type AccountId, type InboundId, type Platform, type Row } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import { MODULES, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const FROM = 'la@khachhang.vn'
const mail = (id: string) => ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn', `From: ${FROM}`, 'Subject: The lease', `Message-ID: <${id}@mail.khachhang.vn>`, '', 'Write the lease, please.', ''].join('\r\n')
const SAME = mail('same')
const onDisk = (s: Setup, key: string) => existsSync(join(s.platform.config.filesDir, key))

for (const rows of ['before', 'after'] as const) {
  for (const first of ['removal', 'mail'] as const) test(`a mail with the same body in another account keeps its file (${(rows === 'before' ? 1 : 3) + (first === 'mail' ? 1 : 0)})`, async t => {
    const s = await setup(t)
    const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
    const second = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: s.platform.config.channels })
    t.after(() => second.close())
    const { files } = s.platform
    const row = async () => (await s.platform.db.query<{ id: InboundId; account_id: AccountId; status: string; raw_file_key: string }>('select id, account_id, status, raw_file_key from channels_inbound where source_id = $1', ['<same@mail.khachhang.vn>'])).rows[0]

    assert.equal((await sendEmail(s, SAME, { from: FROM, to: await s.handle.replyAddress(an.accountId, 'ISS-1') })).status, 202)
    const held = await row()
    assert.ok(held)
    assert.deepEqual([held.account_id, held.status], [an.accountId, 'held'])
    const { verifyAddress } = await s.handle.addSender(binh.accountId, FROM)
    assert.ok(verifyAddress)
    assert.equal((await sendEmail(s, mail('verify'), { from: FROM, to: verifyAddress })).status, 202)

    let arriving: Promise<Response> | undefined
    const order: string[] = []
    const storing = Promise.withResolvers<void>()
    const { put } = files
    t.mock.method(files, 'put', async (...[key, body]: Parameters<typeof put>) => {
      storing.resolve()
      if (first === 'mail') await untilWaiting(s.platform, 1)
      const stored = await put(key, body)
      order.push('mail')
      return stored
    })
    const removing = Promise.withResolvers<void>()
    const receive = s.platform.db.tx
    const watched: Platform['db']['tx'] = (work, limits) => receive(inside => work({
      ...inside,
      async query(sql, params) {
        if (rows === 'before' && first === 'removal' && sql.includes('pg_advisory_xact_lock(hashtextextended($1') && params?.[0] === held.raw_file_key) await removing.promise
        return inside.query(sql, params)
      },
    }), limits)
    t.mock.method(s.platform.db, 'tx', watched)
    const arrive = async () => {
      arriving = Promise.resolve(sendEmail(s, SAME, { from: FROM }))
      await Promise.race([first === 'mail' ? storing.promise : untilWaiting(s.platform, 1), arriving.then(() => assert.fail('The mail did not wait'))])
    }
    const disk: boolean[] = []
    const remove = async (key: string) => {
      if (key === held.raw_file_key) {
        if (!arriving) await arrive()
        removing.resolve()
        await untilWaiting(s.platform, 1)
        order.push('removal')
        disk.push(onDisk(s, key))
      }
      await files.remove(key)
      if (key === held.raw_file_key) disk.push(onDisk(s, key))
    }
    const platform = { ...second, files: { ...files, remove } }
    const handles = startModules(MODULES, platform)
    const { tx } = platform.db
    const db: typeof platform.db = {
      ...platform.db,
      async tx(work, limits) {
        let deletes = false
        const done = await tx(inside => work({
          ...inside,
          async query<R extends Row>(sql: string, params?: readonly unknown[]) {
            const result = await inside.query<R>(sql, params)
            if (!sql.includes('delete from channels_inbound')) return result
            deletes = true
            if (first === 'removal' && rows === 'before' && !arriving) {
              assert.equal((await row())?.id, held.id)
              await arrive()
            }
            return result
          },
        }), limits)
        if (deletes && first === 'mail' && rows === 'after' && !arriving) await arrive()
        return done
      },
    }
    const stop = async () => {
      if (first === 'mail' && rows === 'before') await arrive()
    }
    await eraseAccount({ db, log: platform.log, files: platform.files }, [{ erase: { stop } }, ...handles], an.accountId, { settleMs: 0, stopMs: 0 })

    assert.ok(arriving)
    assert.equal((await arriving).status, 202)
    assert.deepEqual(order, first === 'mail' ? ['mail'] : ['removal', 'mail'])
    assert.deepEqual(disk, first === 'mail' ? [] : [true, false])
    const kept = await row()
    assert.ok(kept)
    assert.deepEqual([kept.account_id, kept.status, kept.raw_file_key], [binh.accountId, 'accepted', held.raw_file_key])
    assert.equal(kept.id === held.id, rows === 'before' && first === 'mail')
    assert.equal(await text(await s.handle.openRawEmail(binh.accountId, kept.id)), SAME)
    assert.deepEqual(await countAccount(platform, handles, an.accountId), { rows: {}, rawMails: 0 })
  })
}

test('a held mail’s file goes with its account when no other account has the body', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  assert.equal((await sendEmail(s, SAME, { from: FROM, to: await s.handle.replyAddress(an.accountId, 'ISS-1') })).status, 202)
  const [held] = (await s.platform.db.query<{ account_id: AccountId; status: string; raw_file_key: string }>('select account_id, status, raw_file_key from channels_inbound')).rows
  assert.ok(held)
  assert.deepEqual([held.account_id, held.status, onDisk(s, held.raw_file_key)], [an.accountId, 'held', true])
  const second = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: s.platform.config.channels })
  t.after(() => second.close())
  const platform = { ...second, files: s.platform.files }
  const handles = startModules(MODULES, platform)
  await eraseAccount(platform, handles, an.accountId, { settleMs: 0, stopMs: 0 })
  assert.equal(onDisk(s, held.raw_file_key), false)
  assert.deepEqual(await countAccount(platform, handles, an.accountId), { rows: {}, rawMails: 0 })
})
