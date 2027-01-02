import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saysLongWait } from './longWait.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const entryOf = async (s: Bench, session: string) => (await s.records.list(s.me, 'inbox')).find(({ data }) => data?.['session'] === session)
const limit = (resetsAt: Date) => ({ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window: 'seven_day', resetsAt: resetsAt.toISOString() } })

async function atLimit(ms: number, timeZone = '') {
  const s = await bench()
  if (timeZone) await s.write('storeValues', 'settings', { value: { workspace: { timeZone } } })
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'Kept.' })
  await s.drain()
  const until = new Date(s.platform.clock.now().getTime() + ms)
  await s.report(await s.works((await f.wakes())[0]!.id), [limit(until)])
  await s.drain()
  return { s, ...f, until, entry: () => entryOf(s, f.session) }
}

test('a limit of 7 days is said at once, with the time, one time, and is over when the chat goes on', async () => {
  const { s, until, entry, wakes } = await atLimit(7 * DAY)
  const said = await entry()
  assert.deepEqual([said?.data?.['line'], said?.data?.['read']], [saysLongWait(until, ''), false])
  for (let i = 0; i < 13; i++) {
    s.platform.clock.advance(DAY / 2)
    await s.drain()
  }
  assert.equal((await entry())?.rev, said?.rev)
  assert.equal((await wakes()).length, 1)
  s.platform.clock.advance(DAY)
  await s.drain()
  assert.equal((await wakes()).length, 2)
  assert.equal((await entry())?.data?.['read'], true)
})

test('it is over when the person writes', async () => {
  const { entry, write } = await atLimit(7 * DAY)
  assert.equal((await entry())?.data?.['read'], false)
  await write()
  assert.equal((await entry())?.data?.['read'], true)
})

for (const minutes of [20, 60]) test(`a limit of ${minutes} minutes is not said`, async () => {
  const { entry } = await atLimit(minutes * MINUTE)
  assert.notEqual((await entry())?.data?.['read'], false)
})

test('a chat whose turn is done while its plan is full for days says when it goes on, and starts nothing before', async () => {
  const s = await bench()
  const { main, specs, session, wakes } = await family(s, 1)
  const until = new Date(s.platform.clock.now().getTime() + 3 * DAY)
  await s.done(main)
  await s.poll(s.desk, { running: [specs[0]!.id], left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt: until.toISOString(), agoMs: 0 }] })
  await s.drain()
  assert.equal((await entryOf(s, session))?.data?.['read'] ?? true, true, 'nothing waits for the limit yet')
  await s.done(specs[0]!)
  await s.drain()
  assert.equal((await wakes()).length, 0)
  assert.equal((await entryOf(s, session))?.data?.['line'], saysLongWait(until, ''))
  s.platform.clock.advance(3 * DAY + 1000)
  await s.drain()
  assert.equal((await wakes()).length, 1)
})

test('a second long wait of the same chat is said again', async () => {
  const { s, entry, wakes } = await atLimit(2 * DAY)
  s.platform.clock.advance(2 * DAY + 1000)
  await s.drain()
  const next = new Date(s.platform.clock.now().getTime() + 4 * DAY)
  await s.report(await s.works((await wakes())[1]!.id), [limit(next)])
  await s.drain()
  assert.deepEqual([(await entry())?.data?.['line'], (await entry())?.data?.['read']], [saysLongWait(next, ''), false])
})

test('a limit that moves to a later day is said again with the new day, and one that moves by less than an hour is not', async () => {
  const { s, session, until, entry, wakes } = await atLimit(3 * DAY)
  const said = await entry()
  const moves = (to: Date) => s.poll(s.desk, { left: [{ agent: 'claude', window: 'seven_day', used: 100, resetsAt: to.toISOString(), agoMs: 0 }] })
  const looks = async (key: string) => {
    await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.subagents', key, { accountId: s.me, sessionId: session }))
    await s.drain()
  }
  await moves(new Date(until.getTime() + 59 * MINUTE))
  s.platform.clock.advance(MINUTE)
  await looks('soon')
  assert.equal((await entry())?.rev, said?.rev)
  s.platform.clock.advance(3 * DAY + 1000)
  await s.drain()
  assert.deepEqual([(await entry())?.rev, (await wakes()).length], [said?.rev, 1])
  const later = new Date(until.getTime() + 4 * DAY)
  await moves(later)
  s.platform.clock.advance(59 * MINUTE)
  await s.drain()
  const again = await entry()
  assert.deepEqual([again?.data?.['line'], again?.data?.['read'], (await wakes()).length], [saysLongWait(later, ''), false, 1])
  s.platform.clock.advance(MINUTE)
  await looks('later')
  assert.equal((await entry())?.rev, again?.rev)
  s.platform.clock.advance(4 * DAY)
  await s.drain()
  assert.equal((await wakes()).length, 2)
})

test('the entry has the time in the time zone that the person chose for the workspace', async () => {
  const { until, entry } = await atLimit(3 * DAY, 'Asia/Ho_Chi_Minh')
  assert.notEqual(saysLongWait(until, 'Asia/Ho_Chi_Minh'), saysLongWait(until, ''))
  assert.equal((await entry())?.data?.['line'], saysLongWait(until, 'Asia/Ho_Chi_Minh'))
})

test('the time is in the time zone of the workspace, or says that it is UTC', async () => {
  const at = new Date('2027-01-07T20:30:00Z')
  assert.equal(saysLongWait(at, 'Asia/Ho_Chi_Minh'), 'Legan is at its plan limit. It goes on by itself on 8 January at 03:30.')
  for (const zone of ['', undefined, 'Nowhere/Else']) assert.equal(saysLongWait(at, zone), 'Legan is at its plan limit. It goes on by itself on 7 January at 20:30 UTC.')
})
