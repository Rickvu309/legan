import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { Day } from './removing.ts'
import { answered, chat } from './testing/chat.ts'

const HOUR = 60 * 60_000

const seen = ({ zone: shown = '', seen: mark = '' }: Partial<Day>) => `?${new URLSearchParams({ zone: shown, seen: mark })}`

async function days(t: TestContext) {
  const c = await chat(t)
  let zone: string | null = 'Asia/Ho_Chi_Minh'
  c.handle.connect({ needs: { list: async () => [], zone: async () => zone } })
  const call = async (method: 'GET' | 'DELETE', day: string, query = '', headers: Record<string, string> = c.headers) => {
    const res = await c.app.request(`/api/bot/days/${day}${query}`, { method, headers })
    const body = (await res.json()) as Partial<Day> & { error?: { code: string } }
    return { status: res.status, code: body.error?.code, body }
  }
  const remove = async (day: string) => call('DELETE', day, seen((await call('GET', day)).body))
  const to = (time: string) => c.at(Date.parse(time) - c.platform.clock.now().getTime())
  const texts = async () => (await c.history()).map(entry => entry.text)
  const said = async (text: string, belongsTo: string | null, more: object = {}) => c.handle.record(c.db, c.accountId, { key: `said:${text}`, kind: 'message', author: 'legan', origin: 'legan', channel: 'telegram', text, content: { files: [], ...more }, belongsTo, at: c.platform.clock.now() })
  const choose = async (own: string) => assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ zone: own }) })).status, 200)
  const saved = async (query = '') => (await c.app.request(`/api/bot/export${query}`, { headers: c.headers })).text()
  return { ...c, choose, saved, call, remove, to, texts, said, move: (next: string | null) => void (zone = next) }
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

  const NAME = 'Sunday, 20 December 2026, in the time zone Asia/Ho_Chi_Minh'
  const STAYS = 'Work that has already started stays, and so do mails and Telegram messages that were already sent.'
  const shown = await c.call('GET', '2026-12-20')
  const day = { day: '2026-12-20', zone: 'Asia/Ho_Chi_Minh', seen: shown.body.seen, messages: 6, facts: 1, closedFacts: 0, said: `This deletes 6 messages (my replies included) and 1 thing I remember from ${NAME}. ${STAYS}` }
  assert.deepEqual([shown.status, shown.body], [200, day])
  assert.match(day.seen ?? '', /^[\w-]{43}$/)
  assert.deepEqual((await c.remove('2026-12-20')).body, { ...day, said: day.said.replace(', in the time zone Asia/Ho_Chi_Minh', '') })
  assert.deepEqual(await c.texts(), ['The day before', 'The day after'])
  assert.equal((await c.db.query('select 1 from bot_facts')).rowCount, 0)
  const again = await c.remove('2026-12-20')
  assert.deepEqual([again.status, again.body.messages, again.body.said], [200, 0, 'There is nothing to delete on Sunday, 20 December 2026.'])
})

test('what came in after the person looked stays until they look again, and the zone they looked in is the zone that counts', async t => {
  const c = await days(t)
  c.move('Pacific/Auckland')
  c.to('2026-12-20T16:59:59.999Z')
  await c.write('Before midnight')
  c.to('2026-12-20T17:00:00.000Z')
  await c.write('After midnight')
  const look = async () => (await c.call('GET', '2026-12-20', '?zone=Asia/Ho_Chi_Minh')).body
  const first = await look()
  assert.deepEqual([first.zone, first.messages], ['Asia/Ho_Chi_Minh', 1])
  assert.deepEqual(await look(), first)
  await c.db.query("insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at) values ('ent_late', $1, 'late', 'message', 'person', 'own', 'telegram', 'Came in late', '{\"files\":[]}', $2, $2)", [c.accountId, new Date('2026-12-20T16:00:00Z')])
  const late = await c.call('DELETE', '2026-12-20', seen(first))
  assert.deepEqual([late.status, late.code], [409, 'day_changed'])
  assert.deepEqual(await c.texts(), ['Came in late', 'Before midnight', 'After midnight'])
  const second = await look()
  assert.equal(second.messages, 2)
  await c.db.query("delete from bot_entries where id = 'ent_late'")
  await c.db.query("insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at) values ('ent_other', $1, 'other', 'message', 'person', 'own', 'telegram', 'One for another', '{\"files\":[]}', $2, $2)", [c.accountId, new Date('2026-12-20T16:00:00Z')])
  assert.equal((await c.call('DELETE', '2026-12-20', seen(second))).status, 409, 'the same number is not the same messages')
  const third = await c.call('DELETE', '2026-12-20', seen(await look()))
  assert.deepEqual([third.status, third.body.messages], [200, 2])
  assert.deepEqual(await c.texts(), ['After midnight'])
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

test('the day the person saw is the day that goes, and nothing goes for a wrong day, a wrong zone or another person', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.write('Lunch at noon')
  const shown = await c.call('GET', '2026-12-20')
  c.move('Pacific/Auckland')
  assert.equal(shown.body.zone, 'Asia/Ho_Chi_Minh')
  assert.equal((await c.call('GET', '2026-12-20', '?zone=Asia/Ho_Chi_Minh')).body.messages, 1)
  for (const zone of ['Nowhere/Town', '%2B07:00', '']) for (const method of ['GET', 'DELETE'] as const) assert.equal((await c.call(method, '2026-12-20', `?zone=${zone}`)).status, 400, zone)
  const missing = await c.call('DELETE', '2026-12-20')
  assert.deepEqual([missing.status, missing.code], [400, 'zone_missing'])
  c.move(null)
  assert.equal((await c.call('GET', '2026-12-20')).body.zone, 'UTC')
  for (const day of ['2026-02-30', '2026-13-01', '20-12-2026', 'today', '0000-01-01']) for (const method of ['GET', 'DELETE'] as const) assert.deepEqual([(await c.call(method, day, '?zone=UTC')).code], ['invalid_day'], day)
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.equal((await c.call('DELETE', '2026-12-20', '?zone=UTC', other.headers)).body.messages, 0)
  for (const method of ['GET', 'DELETE'] as const) assert.equal((await c.call(method, '2026-12-20', '?zone=UTC', {})).status, 401)
  assert.deepEqual(await c.texts(), ['Lunch at noon'])
  c.move('Pacific/Auckland')
  assert.equal((await c.call('DELETE', '2026-12-20', '?zone=Asia/Ho_Chi_Minh')).body.messages, 1)
  assert.deepEqual(await c.texts(), [])
})

test('the zone chosen for Bot decides where a day begins, before the zone of the workspace', async t => {
  const c = await days(t)
  c.move(null)
  await c.choose('Asia/Ho_Chi_Minh')
  c.to('2026-12-19T18:00:00Z')
  await c.write('One in the morning')
  c.to('2026-12-20T18:00:00Z')
  await c.write('The next morning')
  for (const workspace of [null, 'Pacific/Auckland']) {
    c.move(workspace)
    const shown = await c.call('GET', '2026-12-20')
    assert.deepEqual([shown.body.zone, shown.body.messages], ['Asia/Ho_Chi_Minh', 1])
    assert.match(await c.saved(), /All times are in Asia\/Ho_Chi_Minh\.[\s\S]*==== Sunday, 20 December 2026 ====\n\n\[01:00\]/)
  }
  assert.match(await c.saved('?zone=UTC'), /All times are in UTC\.[\s\S]*==== Saturday, 19 December 2026 ====\n\n\[18:00\]/)
  await c.remove('2026-12-20')
  assert.deepEqual(await c.texts(), ['The next morning'])
})

test('the edges of a day are those of the clock the person sees, also in zones the database reads another way', async t => {
  const c = await days(t)
  for (const [zone, day, start] of [['CET', '2026-07-01', '2026-06-30T22:00:00.000Z'], ['America/Havana', '2026-11-01', '2026-11-01T04:00:00.000Z']] as const) {
    c.move(zone)
    const first = Date.parse(start)
    c.to(new Date(first - 1).toISOString())
    await c.write(`${zone} before`)
    c.at(1)
    await c.write(`${zone} first`)
    assert.equal((await c.call('GET', day)).body.messages, 1)
    assert.equal((await c.remove(day)).body.messages, 1)
    assert.equal((await c.texts()).at(-1), `${zone} before`)
  }
})

test('an answer that begins while a day is being deleted starts again without that day', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  const mac = await c.computer('Office Mac')
  await c.write('My code word is apples')
  c.at(1000)
  await c.end((await c.next())?.id ?? '', answered('Noted, apples.'))
  c.at(24 * HOUR)
  await mac.beat()
  await c.write('What is waiting?')
  c.at(1000)
  c.queued.length = 0
  await c.handle.look()
  const turn = c.queued[0] ?? ''
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  const began = Promise.withResolvers<string>()
  const beginning = c.db.tx(async tx => {
    began.resolve((await c.handle.begin(tx, c.accountId, turn)) ?? '')
    await waitFor('the day deletion to release the turn', held.promise)
  })
  assert.match(await waitFor('the turn to begin before its day is deleted', began.promise, { during: beginning, seen: () => `${c.queued.length} queued` }), /apples/)
  const removed = c.call('DELETE', '2026-12-20', '?zone=UTC')
  for (let tries = 0; tries < 200 && !(await c.db.query("select 1 from pg_locks where not granted")).rowCount; tries++) await new Promise(go => { setTimeout(go, 10) })
  held.resolve()
  await beginning
  assert.equal((await removed).body.messages, 2)
  assert.deepEqual(c.stops, [turn])
  const next = await c.next()
  assert.match(next?.prompt ?? '', /What is waiting\?/)
  assert.doesNotMatch(next?.prompt ?? '', /apples/)
})

test('an answer that ends while its day is being deleted goes too', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.computer('Office Mac')
  await c.write('My code word is apples')
  c.at(1000)
  const running = await c.next()
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  const ending = c.db.tx(async tx => {
    await tx.query("select 1 from bot_turns where account_id = $1 for update", [c.accountId])
    await waitFor('the day deletion to release the turn', held.promise)
    await tx.query("update bot_turns set state = 'done', ended_at = $2, now = null, now_at = null where id = $1", [running?.id, c.platform.clock.now()])
    await c.handle.record(tx, c.accountId, { key: `turn:${running?.id}:said`, kind: 'message', author: 'legan', origin: 'legan', channel: 'telegram', text: 'Noted, apples.', content: { files: [] }, at: c.platform.clock.now() })
  })
  const removed = c.call('DELETE', '2026-12-20', '?zone=UTC')
  for (let tries = 0; tries < 200 && !(await c.db.query("select 1 from pg_locks where not granted")).rowCount; tries++) await new Promise(go => { setTimeout(go, 10) })
  held.resolve()
  await ending
  assert.equal((await removed).body.messages, 2)
  assert.deepEqual(await c.texts(), [])
})

test('a waiting message is deleted at the moment the running answer is lost, and both take place', async t => {
  const c = await days(t)
  await c.computer('Office Mac')
  await c.write('What is waiting?')
  c.at(1000)
  const running = await c.next()
  const later = await c.write('And what is due?')
  const waiting = async (jobs: number) => {
    for (let tries = 0; tries < 500; tries++) {
      if ((await c.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount >= jobs) return
      await new Promise(go => { setTimeout(go, 10) })
    }
    assert.fail(`${jobs} did not wait`)
  }
  const jobs: Promise<unknown>[] = []
  await c.db.tx(async tx => {
    await tx.query("select 1 from bot_turns where account_id = $1 and state = 'waiting' for update", [c.accountId])
    jobs.push((async () => (await c.app.request(`/api/bot/entries/${later}`, { method: 'DELETE', headers: c.headers })).status)())
    await waiting(1)
    jobs.push(c.end(running?.id ?? '', { state: 'lost' }))
    await waiting(2)
  })
  assert.equal((await Promise.all(jobs))[0], 200)
  assert.deepEqual(await c.texts(), ['What is waiting?'])
})

test('a message that lands while its day is being deleted keeps the whole day', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.write('Lunch at noon')
  const looked = (await c.call('GET', '2026-12-20')).body
  let landed = false
  c.handle.connect({ sent: { lock: async () => {}, about: async () => [], forget: async () => {
    if (landed) return
    landed = true
    await c.db.query("insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at) values ('ent_late', $1, 'late', 'message', 'person', 'own', 'telegram', 'Came in late', '{\"files\":[]}', $2, $2)", [c.accountId, new Date('2026-12-20T09:00:00Z')])
  } } })
  const refused = await c.call('DELETE', '2026-12-20', seen(looked))
  assert.deepEqual([landed, refused.status, refused.code], [true, 409, 'day_changed'])
  assert.deepEqual(await c.texts(), ['Came in late', 'Lunch at noon'])
})

test('an answer that is running over two days does not count as a change of the day', async t => {
  const c = await days(t)
  c.to('2026-12-20T16:00:00Z')
  const mac = await c.computer('Office Mac')
  c.to('2026-12-20T16:59:59.000Z')
  await c.write('Late question')
  c.to('2026-12-20T17:00:00.500Z')
  await c.write('Early question')
  c.at(1000)
  assert.equal(await c.next(), null)
  await mac.beat()
  c.at(5000)
  const running = await c.next()
  assert.match(running?.prompt ?? '', /Late question[^]*Early question/)
  const looked = (await c.call('GET', '2026-12-20')).body
  assert.equal(looked.messages, 2, 'the question and the word that the computer is off')
  const gone = await c.call('DELETE', '2026-12-20', seen(looked))
  assert.deepEqual([gone.status, gone.body.messages], [200, 2])
  assert.deepEqual(c.stops, [running?.id])
  assert.deepEqual(await c.texts(), ['Early question'])
  const next = await c.next()
  assert.match(next?.prompt ?? '', /Early question/)
  assert.doesNotMatch(next?.prompt ?? '', /Late question/)
})

test('a thing Legan remembers that was corrected after the look keeps the day', async t => {
  const c = await days(t)
  c.to('2026-12-20T10:00:00Z')
  await c.write('Remember: use blue')
  const looked = (await c.call('GET', '2026-12-20')).body
  assert.deepEqual([looked.facts, looked.closedFacts], [1, 0])
  await c.db.query('update bot_facts set closed_at = $1', [c.platform.clock.now()])
  const refused = await c.call('DELETE', '2026-12-20', seen(looked))
  assert.deepEqual([refused.status, refused.code], [409, 'day_changed'])
  assert.equal((await c.db.query('select 1 from bot_facts')).rowCount, 1)
  assert.equal((await c.remove('2026-12-20')).body.closedFacts, 1)
  assert.equal((await c.db.query('select 1 from bot_facts')).rowCount, 0)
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
  const day = { said: '', ...(await c.call('GET', '2026-12-20', '?zone=UTC')).body }
  assert.deepEqual([day.messages, day.facts, day.closedFacts], [254, 1, 1])
  assert.match(day.said, /^This deletes 254 messages \(my replies included\), 1 thing I remember and 1 thing I remembered before you corrected it from Sunday, 20 December 2026\. /)
  c.handle.connect({ sent: { lock: async () => {}, about: async () => [], forget: async (_tx, _accountId, keys) => { if (keys.includes('old:50')) throw new Error('cut off') } } })
  assert.equal((await c.remove('2026-12-20')).status, 500)
  assert.equal((await c.call('GET', '2026-12-20')).body.messages, 254, 'the day goes whole or not at all')
  c.handle.connect({ sent: { lock: async () => {}, about: async () => [], forget: async () => {} } })
  assert.equal((await c.remove('2026-12-20')).body.messages, 254)
  assert.deepEqual([await c.texts(), (await c.db.query('select 1 from bot_facts')).rowCount], [[], 0])
})
