import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotNews } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { chat } from './testing/chat.ts'

function reader(res: Response) {
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream/)
  const from = (res.body as ReadableStream<Uint8Array>).pipeThrough(new TextDecoderStream()).getReader()
  const events: Array<{ event: string; data: string }> = []
  let ended = false
  const pump = (async () => {
    let buffer = ''
    for (;;) {
      const { value, done } = await from.read()
      if (done) break
      const blocks = (buffer + value).split('\n\n')
      buffer = blocks.pop() ?? ''
      for (const block of blocks) events.push({ event: /^event: (.*)$/m.exec(block)?.[1] ?? '', data: /^data: (.*)$/m.exec(block)?.[1] ?? '' })
    }
    ended = true
  })()
  const until = async (check: () => boolean) => {
    const end = Date.now() + 5000
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(events)}`)
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  const count = (event: string) => events.filter(e => e.event === event).length
  return {
    until,
    count,
    changes: () => events.flatMap(e => (e.event === 'news' ? (JSON.parse(e.data) as BotNews).changes : [])),
    ended: () => ended,
    close: async () => { await from.cancel(); await pump },
  }
}

test('an open page hears a new message, a changed card far up and a deleted message, and nothing of another account', async t => {
  const s = await chat(t)
  const card = (state: string) => s.handle.card(s.db, s.accountId, { key: 'mail:1', subkind: 'mail', origin: 'outside', channel: 'email', content: { subject: state, files: [] }, at: s.platform.clock.now() })
  const { id: old } = await card('Invoice')
  const page = reader(await s.app.request('/api/bot/stream', { headers: s.headers }))
  await page.until(() => page.count('read') === 1)

  const id = await s.write('Compare the two quotes')
  await page.until(() => page.changes().length === 1)
  assert.deepEqual([page.changes()[0]?.id, page.changes()[0]?.entry?.text], [id, 'Compare the two quotes'])

  await card('Invoice, corrected')
  await page.until(() => page.changes().length === 2)
  assert.deepEqual([page.changes()[1]?.id, page.changes()[1]?.entry?.content['subject']], [old, 'Invoice, corrected'])

  const other = await testSignIn(s.app, s.platform, 'other@khachhang.vn')
  await s.write('Not yours', { account: other.accountId })
  assert.equal((await s.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: s.headers })).status, 200)
  await page.until(() => page.changes().length === 3)
  assert.deepEqual(page.changes()[2], { id, entry: null })
  await page.close()
})

test('a change to many entries at once tells the page one time to read again', async t => {
  const s = await chat(t)
  await s.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, at, changed_at)
     select 'e' || n, $1, 'm' || n, 'message', 'person', 'own', 'telegram', 'Message', $2, $2 from generate_series(1, 5000) n`,
    [s.accountId, s.platform.clock.now()],
  )
  const page = reader(await s.app.request('/api/bot/stream', { headers: s.headers }))
  await page.until(() => page.count('read') === 1)
  await s.db.query('delete from bot_entries where account_id = $1', [s.accountId])
  await page.until(() => page.count('read') === 2)
  await s.write('After it')
  await page.until(() => page.changes().length === 1)
  assert.equal(page.count('read'), 2)
  await page.close()
})

test('every open page is served by one database connection, and leaves nothing behind', async t => {
  const s = await chat(t)
  const listens: string[] = []
  const { listen } = s.db
  s.db.listen = (channel, hear) => { listens.push(channel); return listen(channel, hear) }
  const pages = await Promise.all([1, 2, 3].map(async () => reader(await s.app.request('/api/bot/stream', { headers: s.headers }))))
  await Promise.all(pages.map(page => page.until(() => page.count('read') === 1)))
  assert.deepEqual(listens.filter(channel => channel === 'bot_entries'), ['bot_entries'])
  await s.platform.close()
  await Promise.all(pages.map(page => page.until(page.ended)))
})

test('a page of one account opens no stream under another session', async t => {
  const s = await chat(t)
  const other = await testSignIn(s.app, s.platform, 'other@khachhang.vn')
  assert.equal((await s.app.request(`/api/bot/stream?account=${s.accountId}`, { headers: other.headers })).status, 401)
  assert.equal((await s.app.request('/api/bot/stream')).status, 401)
})

test('the state says if the conversation is on and what an answer waits for', async t => {
  const s = await chat(t)
  const state = async () => (await s.app.request('/api/bot/state', { headers: s.headers })).json()
  assert.deepEqual(await state(), { account: s.accountId, on: true, until: 'a computer with Claude Code is connected in Router', answering: null, linesUp: true })
  const office = await s.computer('Office Mac', undefined, '1.0.0')
  assert.deepEqual(await state(), { account: s.accountId, on: true, until: null, answering: null, linesUp: true })
  s.at(60 * 60_000)
  assert.deepEqual(await state(), { account: s.accountId, on: true, until: 'Office Mac is on', answering: null, linesUp: true })
  await office.beat()
  const off = await chat(t, { bot: { thread: 'off' } })
  assert.deepEqual(await (await off.app.request('/api/bot/state', { headers: off.headers })).json(), { account: off.accountId, on: false, until: null, answering: null, linesUp: true })
})

test('the state says that a workspace has sub-agents only where they and Router are on', async t => {
  const s = await chat(t)
  const { config } = s.platform
  const told = async () => ((await (await s.app.request('/api/bot/state', { headers: s.headers })).json()) as { subagents?: boolean }).subagents
  assert.equal(await told(), undefined)
  config.subagents = { ...config.subagents, on: id => id === s.accountId }
  const before = config.router
  t.after(() => { config.router = before })
  config.router = true
  assert.equal(await told(), true)
  config.router = false
  assert.equal(await told(), undefined)
})

test('an open page hears a line of Legan without the ids of documents', async t => {
  const s = await chat(t)
  await s.records.mutate(s.accountId, 'browser', [{ mutationId: 'd', op: 'put', collection: 'documents', id: 'doc-adss7zcu88o0n4', data: { title: 'Office rules', issue: null, owner: null, body: [] } }])
  const page = reader(await s.app.request('/api/bot/stream', { headers: s.headers }))
  await page.until(() => page.count('read') === 1)
  await s.handle.record(s.db, s.accountId, { key: 'l', kind: 'message', author: 'legan', origin: 'legan', channel: 'app', text: 'I would cut Rule 3 in doc-adss7zcu88o0n4.', content: { files: [] }, at: s.platform.clock.now() })
  await page.until(() => page.changes().length === 1)
  assert.equal(page.changes()[0]?.entry?.text, 'I would cut Rule 3 in Office rules.')
  await page.close()
})

test('a new answer on the open page shows only the name of a file nothing holds', async t => {
  const s = await chat(t)
  const page = reader(await s.app.request('/api/bot/stream', { headers: s.headers }))
  t.after(page.close)
  await page.until(() => page.count('read') === 1)
  await s.handle.record(s.db, s.accountId, {
    key: 'report', channel: 'app', kind: 'message', author: 'legan', origin: 'legan', itemId: 'ISS-1',
    text: 'Report', content: { files: [{ name: 'Report.pdf', fileId: 'file_report' }] }, at: s.platform.clock.now(),
  })
  await page.until(() => page.changes().length === 1)
  assert.deepEqual(page.changes()[0]?.entry?.content['files'], [{ name: 'Report.pdf' }])
})
