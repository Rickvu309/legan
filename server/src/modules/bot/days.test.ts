import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import type { Day } from './removing.ts'
import { answered, chat } from './testing/chat.ts'

const HOUR = 60 * 60_000

async function days(t: TestContext) {
  const c = await chat(t)
  let zone: string | null = 'Asia/Ho_Chi_Minh'
  c.handle.connect({ needs: { list: async () => [], zone: async () => zone } })
  const call = async (method: 'GET' | 'DELETE', day: string, query = '', headers: Record<string, string> = c.headers) => {
    const res = await c.app.request(`/api/bot/days/${day}${query}`, { method, headers })
    const body = (await res.json()) as Partial<Day> & { error?: { code: string } }
    return { status: res.status, code: body.error?.code, body }
  }
  const remove = async (day: string) => call('DELETE', day, `?zone=${encodeURIComponent((await call('GET', day)).body.zone ?? '')}`)
  const to = (time: string) => c.at(Date.parse(time) - c.platform.clock.now().getTime())
  const texts = async () => (await c.history()).map(entry => entry.text)
  const said = async (text: string, belongsTo: string | null, more: object = {}) => c.handle.record(c.db, c.accountId, { key: `said:${text}`, kind: 'message', author: 'legan', origin: 'legan', channel: 'telegram', text, content: { files: [], ...more }, belongsTo, at: c.platform.clock.now() })
  return { ...c, call, remove, to, texts, said, move: (next: string | null) => void (zone = next) }
}

test('a day runs from midnight to midnight in the person’s zone, and Legan’s later answers to it go too', async t => {
  const c = await days(t)
  c.to('2026-12-19T16:59:59.999Z')
  await c.write('The day before')
  c.to('2026-12-19T17:00:00.000Z')
  const first = await c.write('Remember: use blue')
  await c.write('Lunch at noon')
  c.to('2026-12-20T16:59:59.999Z')
  const last = await c.write('Late question')
  c.to('2026-12-20T17:00:00.000Z')
  await c.said('About the late question', last)
  await c.said('About both', null, { replies: ['ent_x', first] })
  await c.write('The day after')

  const NAME = 'Sunday, 20 December 2026'
  const STAYS = 'Work that has already started stays, and so do mails and Telegram messages that were already sent.'
  const shown = await c.call('GET', '2026-12-20')
  const day = { day: '2026-12-20', zone: 'Asia/Ho_Chi_Minh', messages: 6, facts: 1, closedFacts: 0, said: `6 messages and 1 remembered thing from ${NAME} will be deleted for good. ${STAYS}` }
  assert.deepEqual([shown.status, shown.body], [200, day])
  assert.deepEqual((await c.remove('2026-12-20')).body, day)
  assert.deepEqual(await c.texts(), ['The day before', 'The day after'])
  assert.equal((await c.db.query('select 1 from bot_facts')).rowCount, 0)
  const again = await c.remove('2026-12-20')
  assert.deepEqual([again.status, again.body.messages, again.body.said], [200, 0, `There is nothing to delete on ${NAME}.`])
})

test('a day with a change of the clocks is as long as it is there', async t => {
  const c = await days(t)
  c.move('Europe/Berlin')
  for (const [at, text] of [['2026-10-24T22:00:00Z', 'first'], ['2026-10-25T22:59:59Z', 'last'], ['2026-10-25T23:00:00Z', 'next']] as const) {
    c.to(at)
    await c.write(text)
  }
  const shown = await c.call('GET', '2026-10-25')
  assert.deepEqual([shown.status, shown.body.messages], [200, 2])
  assert.equal((await c.remove('2026-10-25')).body.messages, 2)
  assert.deepEqual(await c.texts(), ['next'])
})

test('nothing goes when the zone has changed since, for a wrong day, or for another person', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.write('Lunch at noon')
  const shown = await c.call('GET', '2026-12-20')
  c.move('Pacific/Auckland')
  const query = `?zone=${encodeURIComponent(shown.body.zone ?? '')}`
  const refused = await c.call('DELETE', '2026-12-20', query)
  assert.deepEqual([refused.status, refused.code], [409, 'zone_changed'])
  const missing = await c.call('DELETE', '2026-12-20')
  assert.deepEqual([missing.status, missing.code], [400, 'zone_missing'])
  c.move(null)
  assert.equal((await c.call('GET', '2026-12-20')).body.zone, 'UTC')
  for (const day of ['2026-02-30', '2026-13-01', '20-12-2026', 'today', '0000-01-01']) for (const method of ['GET', 'DELETE'] as const) assert.deepEqual([(await c.call(method, day, '?zone=UTC')).code], ['invalid_day'], day)
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.equal((await c.call('DELETE', '2026-12-20', '?zone=UTC', other.headers)).body.messages, 0)
  for (const method of ['GET', 'DELETE'] as const) assert.equal((await c.call(method, '2026-12-20', '?zone=UTC', {})).status, 401)
  assert.deepEqual(await c.texts(), ['Lunch at noon'])
})

test('a running answer to another day starts again without the deleted day, and says nothing about it', async t => {
  const c = await days(t)
  await c.computer('Office Mac')
  c.to('2026-12-20T10:00:00Z')
  const mac = await c.computer('Home Mac')
  await c.write('My code word is apples')
  c.at(1000)
  const first = await c.next()
  await c.end(first?.id ?? '', answered('Noted, apples.'))
  c.at(24 * HOUR)
  await mac.beat()
  await c.write('What is waiting?')
  c.at(1000)
  const running = await c.next()
  assert.match(running?.prompt ?? '', /apples/)
  assert.equal((await c.remove('2026-12-20')).body.messages, 2)
  assert.deepEqual(c.stops, [running?.id])
  assert.equal(await c.end(running?.id ?? '', answered('Apples are waiting.')), false)
  const next = await c.next()
  assert.match(next?.prompt ?? '', /What is waiting\?/)
  assert.doesNotMatch(next?.prompt ?? '', /apples/i)
  await c.end(next?.id ?? '', answered('Nothing is waiting.'))
  assert.deepEqual(await c.texts(), ['What is waiting?', 'Nothing is waiting.'])
})

test('a waiting answer goes on with the messages of other days, and one with none left ends without a word', async t => {
  const c = await days(t)
  c.to('2026-12-20T16:59:59.000Z')
  await c.write('Before midnight')
  c.to('2026-12-20T17:00:00.500Z')
  const mac = await c.computer('Office Mac')
  await c.write('After midnight')
  await c.remove('2026-12-20')
  c.at(1000)
  await mac.beat()
  const turn = await c.next()
  assert.match(turn?.prompt ?? '', /After midnight/)
  assert.doesNotMatch(turn?.prompt ?? '', /Before midnight/)
  await c.end(turn?.id ?? '', answered('Done.'))
  await c.write('Alone')
  await c.remove('2026-12-21')
  c.at(1000)
  await mac.beat()
  assert.equal(await c.next(), null)
  assert.deepEqual(await c.texts(), [])
})

test('an open question goes with its day, and the next message is no answer to it', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  const mac = await c.computer('Office Mac')
  await c.write('Check the lease')
  c.at(1000)
  const turn = await c.next()
  await c.end(turn?.id ?? '', { state: 'asked', text: 'Which lease?' })
  assert.deepEqual((await c.history()).map(entry => entry.kind), ['message', 'question'])
  await c.remove('2026-12-20')
  assert.deepEqual(await c.texts(), [])
  await c.write('The second one')
  c.at(1000)
  await mac.beat()
  assert.doesNotMatch((await c.next())?.prompt ?? 'lease', /lease/i)
})

test('a long day goes completely, also when the first try is cut off', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.write('Remember: use blue')
  const { facts } = (await (await c.app.request('/api/bot/facts', { headers: c.headers })).json()) as { facts: { id: string }[] }
  await c.app.request(`/api/bot/facts/${facts[0]?.id}/correct`, { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'page-0001', text: 'Use green' }) })
  await c.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at)
     select 'ent_' || n, $1, 'old:' || n, 'message', 'person', 'own', 'telegram', 'Message ' || n, '{"files":[]}', $2, $2 from generate_series(1, 250) n`,
    [c.accountId, c.platform.clock.now()],
  )
  const day = { said: '', ...(await c.call('GET', '2026-12-20')).body }
  assert.deepEqual([day.messages, day.facts, day.closedFacts], [254, 1, 1])
  assert.match(day.said, /^254 messages and 1 remembered thing from /)
  c.handle.connect({ forget: async (_tx, _accountId, keys) => { if (keys.includes('old:50')) throw new Error('cut off') } })
  assert.equal((await c.remove('2026-12-20')).status, 500)
  const left = (await c.call('GET', '2026-12-20')).body.messages ?? 0
  assert.ok(left === 54 || left === 154, `${left} left: a batch goes whole or not at all`)
  c.handle.connect({ forget: async () => {} })
  assert.equal((await c.remove('2026-12-20')).body.messages, left)
  assert.deepEqual([await c.texts(), (await c.db.query('select 1 from bot_facts')).rowCount], [[], 0])
})
