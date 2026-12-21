import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import type { AccountId } from '../../platform/index.ts'
import { defineChannel, NEW_REQUEST, NO_THREAD, placeByNewest, type Descriptor, type Outgoing } from './channel.ts'
import { CHANNELS } from './registry.ts'
import { storeInbound } from './store.ts'
import { runner, setup, signIn, type Setup } from './testing/support.ts'

const MEMO: Descriptor = { label: 'Memo', noun: 'a memo', via: 'by memo' }

type MemoPayload = { box: number; from: string; name: string | null; text: string }
type MemoAddress = { box: number }
type Delivered = { box: number; key: string; outgoing: Outgoing }

const memoBody = z.object({ accountId: z.string(), box: z.number().int().positive(), from: z.string(), name: z.string().nullable(), text: z.string(), id: z.string(), fresh: z.boolean(), item: z.string().nullable() })

function memoChannel(delivered: Delivered[]) {
  return defineChannel<MemoPayload, MemoAddress>({
    descriptor: MEMO,
    adapter: ({ id, platform, kit, newestInChat }) => ({
      confirmsEveryMessage: true,
      read: async claim => ({
        notes: [],
        message: { channel: id, from: claim.payload.from, name: claim.payload.name, text: claim.payload.text, subject: null, at: claim.receivedAt, attachments: [], thread: { box: claim.payload.box } },
      }),
      continues: async (claim, message) => (claim.kind === 'new' ? NEW_REQUEST : placeByNewest(await newestInChat(claim.accountId, id, message.thread.box))),
      columns: a => ({ ...NO_THREAD, chatId: a.box }),
      address: row => ({ box: row.chatId ?? 0 }),
      async send(key, thread, outgoing) {
        const { status } = await kit.intent(key, thread, outgoing)
        if (status === 'sent') return 'sent'
        delivered.push({ box: thread.address.box, key, outgoing })
        await kit.recordSent(thread.accountId, { channel: id, workItemId: thread.workItemId })
        await kit.sent(key)
        return 'sent'
      },
      routes(app) {
        app.post(`/channels/${id}/inbound`, async ctx => {
          const body = memoBody.parse(await ctx.req.json())
          const payload: MemoPayload = { box: body.box, from: body.from, name: body.name, text: body.text }
          const decision = { status: 'accepted' as const, reason: null, accountId: body.accountId as AccountId, kind: body.fresh ? 'new' : 'text', continuesItemId: body.item }
          const stored = await platform.db.tx(tx => storeInbound(tx, { channel: id, sourceId: body.id, rawFileKey: null, payload, receivedAt: platform.clock.now() }, decision))
          return ctx.json({ stored: stored.stored }, 202)
        })
      },
    }),
  })
}

const sendMemo = (s: Setup, accountId: AccountId, id: string, text: string, fresh: boolean, item: string | null = null) =>
  s.app.request('/api/channels/memo/inbound', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId, box: 41, from: 'memo:dana', name: 'Dana', text, id, fresh, item }),
  })

test('a third channel written as one adapter and one descriptor goes through the real pipeline: item, wording, follow-up and reply', async t => {
  const delivered: Delivered[] = []
  const s = await setup(t, { registry: { ...CHANNELS, memo: memoChannel(delivered) } })
  const { accountId } = await signIn(s, 'dana@example.test')
  const computer = await runner(s, accountId)
  await computer.claim()

  assert.equal((await sendMemo(s, accountId, 'm-1', 'Draft the venue checklist', true)).status, 202)
  assert.equal(await s.handle.processNext(), true)
  const [issue] = (await s.records.list(accountId, 'issues')).filter(r => !r.deleted)
  assert.equal(issue?.id, 'ISS-1')
  assert.equal(issue?.data?.['title'], 'Draft the venue checklist')
  const source = issue?.data?.['source'] as Record<string, unknown> | undefined
  assert.deepEqual([source?.['kind'], source?.['from'], source?.['name']], ['memo', 'memo:dana', 'Dana'])
  const created = (await s.records.list<string>(accountId, 'activity')).find(r => r.data?.['issue'] === 'ISS-1')
  assert.equal(created?.data?.['text'], 'created the issue from a memo')
  assert.deepEqual(created?.data?.['source'], { kind: 'memo', from: 'memo:dana', name: 'Dana' })

  await s.platform.outbox.drain()
  assert.equal(delivered.length, 1, 'the memo adapter confirms every message')
  assert.match(delivered[0]?.outgoing.text ?? '', /ISS-1/)
  assert.equal(delivered[0]?.box, 41)

  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Checklist drafted.')
  await s.platform.outbox.drain()
  assert.equal(delivered.at(-1)?.outgoing.text, 'Checklist drafted.')
  assert.equal(delivered.at(-1)?.key, `channels:reply:${first.id}`)

  assert.equal((await sendMemo(s, accountId, 'm-2', 'Add the catering line', false, 'ISS-1')).status, 202)
  assert.equal(await s.handle.processNext(), true)
  assert.deepEqual((await s.records.list(accountId, 'issues')).filter(r => !r.deleted).map(r => r.id), ['ISS-1'], 'the follow-up continues the same item')
  const followUp = (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['issue'] === 'ISS-1' && r.data['kind'] === 'comment' && r.data['source'])
  assert.deepEqual(followUp.map(r => [r.data?.['text'], (r.data?.['source'] as { kind: string } | undefined)?.kind]), [['Add the catering line', 'memo']])

  await s.platform.outbox.drain()
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.finish(second, 'Catering added.')
  await s.platform.outbox.drain()
  assert.equal(delivered.at(-1)?.outgoing.text, 'Catering added.')
  const { rows } = await s.platform.db.query<{ channel: string }>('select channel from channels_outbound where account_id = $1', [accountId])
  assert.ok(rows.length >= 3 && rows.every(r => r.channel === 'memo'), 'every reply is recorded under the memo channel')
  assert.equal(s.platform.mail.sent.filter(m => m.to !== 'dana@example.test').length, 0, 'nothing went out by email')
  assert.equal(s.telegramCalls.length, 0, 'nothing went out on Telegram')
})
