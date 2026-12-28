import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { history, settleAll } from './testing/chatting.ts'
import type { Setup } from './testing/support.ts'
import { talking } from './testing/talking.ts'
import { atWork } from './testing/working.ts'

const BUSY = { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
const WORDS = Array.from({ length: 500 }, (_, i) => `word${i}`)
const LONG = `${WORDS.join(' and ')}.`

const wordsIn = (text: string): string[] => text.match(/word\d+/g) ?? []

function watched(s: Setup) {
  const arrived: string[] = []
  let nth = 0
  const answers = (isBusy: (nth: number) => boolean) => {
    nth = 0
    s.telegramAnswer.next = call => {
      if (!call.method.startsWith('send') || call.method === 'sendChatAction') return null
      if (isBusy(++nth)) return BUSY
      arrived.push(JSON.stringify(call.body))
      return null
    }
  }
  const keepsRest = async () => (await s.platform.db.query("select 1 from channels_sends where payload ? 'whole'")).rowCount > 0
  const later = async (ms = 60_000) => {
    s.platform.clock.advance(ms)
    await settleAll(s)
  }
  return { arrived, answers, keepsRest, later, tried: () => nth }
}

async function telling(t: TestContext) {
  const work = await atWork(t)
  const { s, accountId, headers, patch, at } = work
  const { db, outbox, clock } = s.platform
  const about = [{ issues: ['ABC-12'], documents: [] }]
  const record = (key: string) => db.tx(tx => s.conversation.record(tx, accountId, { key, channel: 'telegram', text: LONG, author: 'legan', origin: 'outside', kind: 'message', itemId: null, content: { files: [] }, at: clock.now() }))
  const tell = {
    async 'a gathered notice'() {
      const key = `notices:${accountId}:2026-12-17:morning`
      await record(key)
      await db.tx(tx => outbox.add(tx, 'bot.say', key, { accountId, key, unasked: true, told: [{ kind: 'finished', needId: 'need-1', entryId: null, about: about[0] }] }))
    },
    async 'a daily note'() {
      const key = `note:${accountId}:2026-12-17:480`
      assert.equal((await patch({ note: '08:00' })).status, 200)
      await record(key)
      await db.tx(tx => outbox.add(tx, 'bot.note', key, { accountId, key, day: '2026-12-17', at: 480, due: [], about }))
    },
  }
  const shut = () => s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ABC-12', data: { importedPrivate: true } }])
  const silence = () => {
    s.platform.config.bot.notices = false
  }
  const heldBack = async () => (await history(s, headers)).find(entry => entry.text === LONG)?.heldBack
  await at('2026-12-17T08:00:00Z')
  return { ...watched(s), s, tell, shut, silence, heldBack }
}

for (const what of ['a gathered notice', 'a daily note'] as const) {
  for (const [why, heldBack] of [['its issue is made private', 'not_readable'], ['notices are switched off', null]] as const) {
    test(`${what} of which one part has arrived leaves no rest behind when ${why} before the next try`, async t => {
      const c = await telling(t)
      c.answers(nth => nth === 2)
      await c.tell[what]()
      await settleAll(c.s)
      assert.deepEqual([c.arrived.length, await c.keepsRest()], [1, true])
      if (why === 'its issue is made private') await c.shut()
      else c.silence()
      c.answers(() => false)
      await c.later()
      assert.deepEqual([c.arrived.length, await c.keepsRest(), await c.heldBack()], [1, false, heldBack])
    })
  }

  test(`${what} that Telegram asks to send later many times keeps its rest until it has arrived in full`, async t => {
    const c = await telling(t)
    c.answers(nth => nth === 2)
    await c.tell[what]()
    await settleAll(c.s)
    for (let tries = 0; tries < 25; tries++) {
      c.answers(() => true)
      await c.later(2000)
      assert.deepEqual([c.tried(), c.arrived.length, await c.keepsRest()], [1, 1, true])
    }
    c.answers(() => false)
    await c.later(2000)
    assert.deepEqual([wordsIn(c.arrived.join('\n')), await c.keepsRest()], [WORDS, false])
  })
}

test('a result of work of which one part has arrived leaves no rest behind when its work is gone before the next try', async t => {
  const c = await talking(t)
  const w = watched(c.s)
  await c.asked('Cut Rule 4')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  w.answers(nth => nth === 2)
  await c.computer.finish(run, LONG)
  await settleAll(c.s)
  assert.deepEqual([w.arrived.length, await w.keepsRest()], [1, true])
  const gone = t.mock.method(c.s.runs, 'get', async () => null)
  w.answers(() => false)
  await w.later()
  assert.ok(gone.mock.callCount() > 0)
  assert.deepEqual([w.arrived.length, await w.keepsRest()], [1, false])
})
