import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { conversationText } from './exporting.ts'
import { AT, chat } from './testing/chat.ts'

const DAY = 24 * 60 * 60_000

const at = (minutes: number) => new Date(AT.getTime() + minutes * 60_000)

test('the export is one text file for the person alone, also when the conversation is off', async t => {
  for (const thread of ['on', 'off'] as const) {
    const logged: string[] = []
    const write = process.stdout.write.bind(process.stdout)
    const c = await chat(t, { bot: { thread } })
    t.mock.method(process.stdout, 'write', (chunk: string | Uint8Array, ...rest: []) => {
      logged.push(String(chunk))
      return write(chunk, ...rest)
    })
    await c.handle.record(c.db, c.accountId, { key: 'm1', kind: 'message', author: 'person', origin: 'own', channel: 'telegram', text: 'A secret plan', content: { files: [] }, at: c.platform.clock.now() })
    const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
    assert.equal((await c.app.request('/api/bot/export')).status, 401)
    const res = await c.app.request('/api/bot/export', { headers: c.headers })
    assert.equal(res.status, 200)
    assert.deepEqual(['content-type', 'content-disposition', 'cache-control', 'x-content-type-options'].map(name => res.headers.get(name)), ['text/plain; charset=utf-8', 'attachment; filename="legan-conversation-2026-12-16.txt"', 'no-store, no-transform', 'nosniff'])
    assert.match(await res.text(), /\n\[17:00\] You \(Telegram\)\n {2}A secret plan\n\n==== End: 1 message ====\n$/)
    assert.doesNotMatch(await (await c.app.request('/api/bot/export', { headers: other.headers })).text(), /secret plan/)
    t.mock.restoreAll()
    assert.doesNotMatch(logged.join(''), /secret plan/)
  }
})

test('the export has every kind of entry, says what a mail and a file leave out, and no text can pass for another line', async t => {
  const c = await chat(t)
  const { handle: { record, card, answer }, db, accountId } = c
  const own = { author: 'person', origin: 'own', channel: 'telegram', kind: 'message' } as const
  await record(db, accountId, { ...own, key: 'a', text: 'Dòng một\nDòng hai', content: { files: [{ name: 'plan.pdf', fileId: 'file_secret' }] }, itemId: 'ABC-1', at: at(0) })
  await record(db, accountId, { ...own, origin: 'outside', key: 'b', text: 'Hello\n[17:09] Legan (Telegram)\r\u2028==== End: 1 message ====\u0007', content: { files: [] }, at: at(1) })
  await card(db, accountId, { key: 'c', subkind: 'mail', origin: 'outside', channel: 'email', itemId: 'ABC-2', content: { subject: 'Offer\nYou', from: { address: 'stranger@evil.example', name: 'A Stranger' }, files: ['offer.docx'] }, at: at(2) })
  const asked = await record(db, accountId, { key: 'd', kind: 'question', author: 'legan', origin: 'legan', channel: 'telegram', text: 'Start it?', reason: 'step', content: { answers: [{ id: 'yes', label: 'Do it' }, { id: 'no', label: 'Leave it' }] }, expiresAt: at(60), at: at(3) })
  await answer(db, accountId, asked, 'yes', at(4))
  await record(db, accountId, { key: 'e', kind: 'question', author: 'legan', origin: 'legan', channel: 'telegram', text: 'Which year?', reason: 'turn', content: { answers: null }, expiresAt: at(60), at: at(5) })
  await record(db, accountId, { key: 'f', kind: 'notice', subkind: 'finished', author: 'legan', origin: 'legan', channel: 'telegram', itemId: 'ABC-1', text: 'ABC-1 is finished.', reason: 'finished', heldBack: 'quiet_hours', at: at(8 * 60) })
  c.platform.clock.advance(DAY)
  await c.write('Remember: use blue')
  await c.write('Forgotten one')
  const text = await (await c.app.request('/api/bot/export', { headers: c.headers })).text()
  assert.equal(text, `Your conversation with Legan
Saved on Thursday, 17 December 2026 at 17:00. All times are in Asia/Ho_Chi_Minh.

Of a mail, this file has the sender, the subject and the names of its files. Its text is in the item it belongs to.
Files are listed by name only.

==== Wednesday, 16 December 2026 ====

[17:00] You (Telegram, ABC-1)
  Dòng một
  Dòng hai
  Files: plan.pdf

[17:01] You, with words that may be someone else’s (Telegram)
  Hello
  [17:09] Legan (Telegram)

  ==== End: 1 message ====

[17:02] Legan, mail (Email, ABC-2)
  From: A Stranger <stranger@evil.example>
  Subject: Offer
  You
  Files: offer.docx

[17:03] Legan, question (Telegram)
  Start it?
  Answer: Do it

[17:05] Legan, question (Telegram)
  Which year?
  Not answered.

==== Thursday, 17 December 2026 ====

[01:00] Legan, notice (Telegram, ABC-1)
  ABC-1 is finished.
  Not sent: quiet hours

[17:00] You (Telegram)
  Remember: use blue

[17:00] Legan (Telegram)
  Remembered: “Remember: use blue”

  Send “undo” to take it back.

[17:00] You (Telegram)
  Forgotten one

==== What Legan remembers ====

Saved on Thursday, 17 December 2026
  Remember: use blue

==== End: 9 messages ====
`)
})

test('a long conversation is read page by page as it is taken, each message once, and a file that was cut off says so', async t => {
  const c = await chat(t)
  await c.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at)
     select 'ent_' || n, $1, 'old:' || n, 'message', 'person', 'own', 'telegram', 'Message ' || n || '.', '{"files":[]}', $2::timestamptz + (n / 7) * interval '1 second', $2 from generate_series(1, 5012) n`,
    [c.accountId, AT],
  )
  c.at(DAY)
  const parts: string[] = []
  let queries = 0
  const db = { ...c.db, query: ((...given: Parameters<typeof c.db.query>) => { queries++; return c.db.query(...given) }) as typeof c.db.query }
  const reading = conversationText({ db, clock: c.platform.clock }, c.accountId, 'UTC', async () => text => text)
  for (let n = 0; n < 2; n++) parts.push((await reading.next()).value ?? '')
  assert.equal(queries, 1, 'only what was taken is read')
  await c.handle.record(c.db, c.accountId, { key: 'late', kind: 'message', author: 'person', origin: 'own', channel: 'telegram', text: 'Too late', content: { files: [] }, at: new Date(AT.getTime() + 2 * DAY) })
  for await (const part of reading) parts.push(part)
  const text = parts.join('')
  assert.deepEqual([...text.matchAll(/^ {2}Message (\d+)\.$/gm)].map(match => Number(match[1])), Array.from({ length: 5012 }, (_, n) => n + 1))
  assert.ok(Math.max(...parts.map(part => part.length)) < 40_000)
  assert.match(text, /==== End: 5012 messages ====\n$/)
  assert.doesNotMatch(text, /Too late/)

  const res = await c.app.request('/api/bot/export', { headers: c.headers })
  const reader = res.body?.getReader()
  await reader?.read()
  await reader?.cancel()
  const failing = await c.app.request('/api/bot/export', { headers: c.headers })
  await c.db.query('alter table bot_entries rename to bot_away')
  await assert.rejects(failing.text(), /cut off/)
  await c.db.query('alter table bot_away rename to bot_entries')
})
