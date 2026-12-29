import assert from 'node:assert/strict'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import { startModules, type AccountId, type InboundId } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import { MODULES, sendEmail, setup, signIn } from './testing/support.ts'

const FROM = 'la@khachhang.vn'
const mail = (id: string) => ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn', `From: ${FROM}`, 'Subject: The lease', `Message-ID: <${id}@mail.khachhang.vn>`, '', 'Write the lease, please.', ''].join('\r\n')
const SAME = mail('same')

for (const rows of ['before', 'after'] as const) {
  for (const first of ['removal', 'mail'] as const) test(`a mail with the same body in another account keeps its file (${(rows === 'before' ? 1 : 3) + (first === 'mail' ? 1 : 0)})`, async t => {
    const s = await setup(t)
    const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
    const second = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: s.platform.config.channels })
    t.after(() => second.close())
    const { files } = s.platform
    const platform = { ...second, files }
    const handles = startModules(MODULES, platform)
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
    const arrive = async () => {
      arriving = Promise.resolve(sendEmail(s, SAME, { from: FROM }))
      await Promise.race([first === 'mail' ? storing.promise : untilWaiting(s.platform, 1), arriving.then(() => assert.fail('The mail did not wait'))])
    }
    let removals = 0
    const remove = async (key: string) => {
      if (key === held.raw_file_key && first === 'removal' && ++removals === (rows === 'before' ? 1 : 2)) {
        await arrive()
        order.push('removal')
      }
      await files.remove(key)
    }
    const { tx } = platform.db
    const db: typeof platform.db = {
      ...platform.db,
      async tx(work, limits) {
        let deletes = false
        const done = await tx(inside => work({
          ...inside,
          query(sql, params) {
            deletes ||= sql.includes('delete from channels_inbound')
            return inside.query(sql, params)
          },
        }), limits)
        if (deletes && first === 'mail' && rows === 'after' && !arriving) await arrive()
        return done
      },
    }
    const stop = async () => {
      if (first === 'mail' && rows === 'before') await arrive()
    }
    await eraseAccount({ db, log: platform.log, files: { ...files, remove } }, [{ erase: { stop } }, ...handles], an.accountId, { settleMs: 0, stopMs: 0 })

    assert.ok(arriving)
    assert.equal((await arriving).status, 202)
    assert.deepEqual(order, first === 'mail' ? ['mail'] : ['removal', 'mail'])
    const kept = await row()
    assert.ok(kept)
    assert.deepEqual([kept.account_id, kept.status, kept.raw_file_key], [binh.accountId, 'accepted', held.raw_file_key])
    assert.equal(kept.id === held.id, rows === 'before')
    assert.equal(await text(await s.handle.openRawEmail(binh.accountId, kept.id)), SAME)
    assert.deepEqual(await countAccount(platform, handles, an.accountId), { rows: {}, rawMails: 0 })
  })
}
