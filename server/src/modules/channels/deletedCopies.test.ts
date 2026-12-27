import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { history, onTelegram, settleAll } from './testing/chatting.ts'
import { setup, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const LONG = 'More of it. '.repeat(700)
const TELEGRAM_NAMES = { 'the daily note': 'note:ACCOUNT:2026-12-16:480', 'the gathered notices': 'notices:ACCOUNT:2026-12-16:morning', 'the question about the time zone': 'zone:ACCOUNT:1797415200000', 'an ordinary answer': 'turn:turn_1:answer' }

async function told(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { db, outbox, clock } = s.platform
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const say = async (key: string, text: string, isDrawn = false) => {
    await db.tx(async tx => {
      await s.conversation.record(tx, accountId, { key, channel: 'telegram', text, author: 'legan', origin: 'outside', kind: 'message', itemId: null, content: { files: [] }, at: clock.now() })
      await outbox.add(tx, 'bot.say', key, { accountId, key, ...(isDrawn && { markdown: true }) })
    })
    await settleAll(s)
  }
  const forget = async (what: 'its entry' | 'its day', text: string) => {
    const entry = (await history(s, headers)).find(one => one.text === text)
    assert.ok(entry)
    const path = what === 'its entry' ? `entries/${entry.id}` : `days/${clock.now().toISOString().slice(0, 10)}?zone=UTC`
    assert.ok((await s.app.request(`/api/bot/${path}`, { method: 'DELETE', headers })).ok)
  }
  const copies = async (name: string) => (await db.query<{ text: string | null }>("select payload->>'text' as text from channels_sends where starts_with(key, $1) order by key", [name])).rows.map(row => row.text)
  const byOlderServer = () => db.query('update channels_sends set said = null')
  return { s, accountId, say, forget, copies, byOlderServer }
}

for (const [what, name] of Object.entries(TELEGRAM_NAMES)) for (const gone of ['its entry', 'its day'] as const) for (const isOld of [false, true]) test(`the copy of ${what} on Telegram loses its text with ${gone}${isOld ? ', also when an older server stored it' : ''}`, async t => {
  const c = await told(t)
  const key = name.replace('ACCOUNT', c.accountId)
  const text = `It is nine. ${LONG}`.trim()
  await c.say(key, text)
  assert.ok((await c.copies(key)).length > 1)
  assert.ok((await c.copies(key)).every(Boolean))
  if (isOld) await c.byOlderServer()
  await c.forget(gone, text)
  assert.ok((await c.copies(key)).every(copy => copy === null))
})

test('a stored part has at most two numbers after the name of its message, and is found with and without that name', async t => {
  for (const isOld of [false, true]) {
    const c = await told(t)
    const key = 'turn:turn_1:answer'
    const text = `# The report\n\n${LONG}`.trim()
    c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } } : null) as never
    await c.say(key, text, true)
    const { rows } = await c.s.platform.db.query<{ numbers: number }>("select cardinality(string_to_array(substr(key, length($1) + 2), ':')) as numbers from channels_sends where starts_with(key, $1 || ':')", [key])
    assert.ok(rows.length > 1)
    assert.equal(Math.max(...rows.map(row => row.numbers)), 2)
    if (isOld) await c.byOlderServer()
    await c.forget('its entry', text)
    assert.ok((await c.copies(key)).every(copy => copy === null))
  }
})

test('deleting a message leaves the copy of one whose name begins with its name, and another person’s copies', async t => {
  const c = await told(t)
  await c.say('turn:turn_1', 'The first answer.')
  await c.say('turn:turn_1:480', 'The second answer.')
  const { accountId: other } = await signIn(c.s, 'binh@khachhang.vn')
  await c.s.platform.db.query("insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at, recorded, said) select 'turn:turn_1:7', $1, null, 'telegram', 'sent', payload, created_at, true, said from channels_sends where key = 'turn:turn_1:0'", [other])
  await c.forget('its entry', 'The first answer.')
  assert.deepEqual([await c.copies('turn:turn_1:0'), await c.copies('turn:turn_1:480'), await c.copies('turn:turn_1:7')], [[null], ['The second answer.'], ['The first answer.']])
})

test('a message whose name ends in a number sends nothing more when it went out in full', async t => {
  const c = await told(t)
  const key = `note:${c.accountId}:2026-12-16:480`
  await c.say(key, `It is nine. ${LONG}`.trim())
  const sent = c.s.telegramCalls.length
  await c.s.platform.db.query("update channels_sends set payload = payload - 'more' where key = $1", [`${key}:0`])
  await c.s.platform.db.query('delete from channels_sends where key = $1', [`${key}:1`])
  await c.s.platform.db.tx(tx => c.s.platform.outbox.add(tx, 'bot.say', `${key}:again`, { accountId: c.accountId, key }))
  await settleAll(c.s)
  assert.equal(c.s.telegramCalls.length, sent)
})

test('the daily note that Legan sent loses its copy when the person deletes it', async t => {
  const { s, accountId, headers, at, patch } = await atWork(t)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  assert.equal((await patch({ note: '08:00' })).status, 200)
  await at('2026-12-17T08:00:00Z')
  const note = (await history(s, headers)).find(one => one.text?.startsWith('Legan: your daily note.'))
  assert.ok(note)
  const copies = async () => (await s.platform.db.query<{ text: string | null }>("select payload->>'text' as text from channels_sends where starts_with(key, 'note:')")).rows.map(row => row.text)
  assert.match((await copies()).join(), /Send the bill/)
  assert.ok((await s.app.request(`/api/bot/entries/${note.id}`, { method: 'DELETE', headers })).ok)
  assert.deepEqual(await copies(), [null])
})
