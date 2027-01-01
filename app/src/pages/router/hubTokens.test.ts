import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubUsageWeek } from '../../../../shared/index.ts'
import { HUB_WORDS, OWN_GROUPINGS, beganText, countText, figure, noneText, requestCount, thisWeek, tokenTable, weekLine, weekText, weeksSince, type Grouping } from './hubTokens.ts'

type Row = HubUsageWeek['rows'][number]
const row = (more: Partial<Row> = {}): Row => ({ day: '2026-12-22', caller: 'laptop', account: 'key', model: 'claude-sonnet-5', kind: 'document', fresh: 100, cached: 1000, written: 10, output: 50, requests: 2, notCounted: 0, ...more })
const lost = { fresh: 0, cached: 0, written: 0, output: 0, requests: 1, notCounted: 1 }
const week = (rows: Row[], more: Partial<HubUsageWeek> = {}): HubUsageWeek => ({
  from: '2026-12-21', first: '2026-12-01', rows,
  callers: [{ id: 'laptop', machine: 'laptop', name: 'Laptop' }, { id: 'gone', machine: 'gone', name: 'Old laptop' }, { id: 'c-1', machine: null, name: null }],
  accounts: [{ id: 'key', name: 'Studio key' }, { id: 'removed', name: 'Last year’s key' }], ...more,
})
const read = (rows: Row[], by: Grouping) => tokenTable(week(rows), by).rows.map(({ name, numbers }) => [name, numbers && Object.values(numbers).join(' ')])

test('a week adds up in each grouping, with the total first and the four numbers apart', () => {
  const rows = [row({ day: '2026-12-23' }), row({ kind: null, output: 5 }), row({ caller: 'gone', account: 'removed', model: 'gpt-5', written: 0, fresh: 5000 })]
  assert.deepEqual(read(rows, 'day'), [['Tue, Dec 22', '7165 5100 2000 10 55'], ['Wed, Dec 23', '1160 100 1000 10 50']])
  assert.deepEqual(read(rows, 'computer'), [['Old laptop', '6050 5000 1000 0 50'], ['Laptop', '2275 200 2000 20 55']])
  assert.deepEqual(read(rows, 'account'), [['Last year’s key', '6050 5000 1000 0 50'], ['Studio key', '2275 200 2000 20 55']])
  assert.deepEqual(read(rows, 'model'), [['gpt-5', '6050 5000 1000 0 50'], ['claude-sonnet-5', '2275 200 2000 20 55']])
  assert.deepEqual(read(rows, 'tool'), [['Legan’s jobs', '7210 5100 2000 10 100'], ['Your own tools', '1115 100 1000 10 5']])
  const table = tokenTable(week(rows), 'day')
  assert.deepEqual([table.week.requests, table.week.numbers, table.ownTools], [6, { total: 8325, fresh: 5200, cached: 3000, written: 20, output: 105 }, 2])
})

test('a request that was not counted is never a zero', () => {
  assert.deepEqual(read([row({ ...lost, caller: 'gone' }), row()], 'computer'), [['Laptop', '1160 100 1000 10 50'], ['Old laptop', null]])
  const only = tokenTable(week([row(lost)]), 'model')
  assert.deepEqual([only.week.numbers, only.week.notCounted, only.week.requests], [null, 1, 1])
  const mixed = tokenTable(week([row(lost), row()]), 'model')
  assert.deepEqual([mixed.rows[0]!.numbers?.fresh, mixed.rows[0]!.notCounted], [100, 1])
  assert.equal(tokenTable(week([row({ fresh: 0, cached: 0, written: 0, output: 0, requests: 1 })]), 'day').rows[0]!.numbers?.output, 0)
})

test('two accounts with one name stay two rows, and a missing name or a rest is said', () => {
  const two = week([row(), row({ account: 'removed', output: 1 })], { accounts: [{ id: 'key', name: 'Key' }, { id: 'removed', name: 'Key' }] })
  assert.deepEqual(tokenTable(two, 'account').rows.map(({ id, name }) => [id, name]), [['key', 'Key'], ['removed', 'Key']])
  assert.deepEqual(read([row({ caller: 'c-1' })], 'computer'), [['Unnamed computer', '1160 100 1000 10 50']])
  assert.deepEqual(read([row({ account: 'unknown' })], 'account'), [['Unnamed account', '1160 100 1000 10 50']])
  const rest = week([row({ caller: 'other', account: 'other', model: 'other' })], { callers: [{ id: 'other', machine: null, name: null }], accounts: [{ id: 'other', name: null }] })
  assert.deepEqual((['computer', 'account', 'model'] as const).map(by => tokenTable(rest, by).rows[0]!.name), ['Other computers', 'Other accounts', 'Other models'])
})

test('teammates whose name was removed are one line, and nobody is put there because of how they are named', () => {
  const former = (id: string) => ({ id, machine: null, name: null, former: true as const })
  const named = (id: string, name: string) => ({ id, machine: null, name })
  const by = (callers: HubUsageWeek['callers'], ...ids: string[]) =>
    tokenTable(week(ids.map((caller, i) => row({ caller, output: 50 + i })), { callers }), 'computer').rows.map(({ name, requests, numbers }) => [name, requests, numbers?.output])
  assert.deepEqual(by([former('guest_a')], 'guest_a', 'guest_a'), [['A former teammate', 4, 101]])
  assert.deepEqual(by([former('guest_a'), former('guest_b')], 'guest_a', 'guest_b'), [['Former teammates', 4, 101]])
  assert.deepEqual(by([former('guest_a'), former('guest_b')], 'guest_a'), [['A former teammate', 2, 50]])
  assert.deepEqual(by([former('guest_a'), named('guest_b', 'A former teammate'), named('guest_c', 'A former teammate')], 'guest_a', 'guest_b', 'guest_c').toSorted((a, b) => Number(a[2]) - Number(b[2])), [
    ['A former teammate', 2, 50], ['A former teammate', 2, 51], ['A former teammate', 2, 52],
  ])
  assert.deepEqual(by([former('guest_a'), { id: 'former', machine: null, name: null }], 'guest_a', 'former').toSorted(), [['A former teammate', 2, 50], ['Unnamed computer', 2, 51]])
  assert.deepEqual(tokenTable(week([row({ caller: 'guest_a' }), row({ caller: 'guest_b' })], { callers: [former('guest_a'), former('guest_b')] }), 'model').rows.length, 1)
})

test('weeks start on Monday and switch back to the first count', () => {
  assert.equal(thisWeek(new Date(2026, 11, 24, 23, 50)), '2026-12-21')
  assert.equal(thisWeek(new Date(2026, 11, 27, 0, 5)), '2026-12-21')
  assert.equal(thisWeek(new Date(2026, 11, 28, 0, 5)), '2026-12-28')
  assert.deepEqual(weeksSince(null, '2026-12-21'), ['2026-12-21'])
  assert.deepEqual(weeksSince('2026-12-09', '2026-12-21'), ['2026-12-21', '2026-12-14', '2026-12-07'])
  assert.deepEqual(weeksSince('2026-12-30', '2026-12-21'), ['2026-12-21'])
  assert.equal(weekText('2026-12-21', '2026-12-21'), 'Dec 21–27')
  assert.equal(weekText('2026-11-30', '2026-12-21'), 'Nov 30 – Dec 6')
  assert.equal(weekText('2025-12-22', '2026-12-21'), 'Dec 22–28, 2025')
})

test('the hub’s line counts every request of the week', () => {
  assert.equal(weekLine(week([])), 'No requests this week.')
  assert.equal(weekLine(week([], { first: null })), '')
  assert.equal(weekLine(week([row(lost)])), '1 request this week.')
  assert.equal(weekLine(week([row({ requests: 1200 }), row(lost)])), '1,201 requests this week.')
  assert.equal(requestCount(1), '1 request')
  assert.equal(figure(12345678), '12,345,678')
})

test('an empty week names itself, and only the week the counting began says so', () => {
  assert.equal(noneText('job', '2026-12-21', '2026-12-21'), 'No jobs this week')
  assert.equal(noneText('request', '2026-12-14', '2026-12-21'), 'No requests in the week of Dec 14')
  assert.equal(beganText({ from: '2026-12-21', first: '2026-12-27' }), 'Counting started Dec 27')
  assert.equal(beganText({ from: '2026-12-28', first: '2026-12-27' }), null)
  assert.equal(beganText({ from: '2026-12-21', first: null }), null)
  assert.deepEqual([countText(1, 'job'), countText(1200, 'job'), HUB_WORDS.unit], ['1 job', '1,200 jobs', 'request'])
})

test('the tokens that a computer sent through other people’s hubs have no account and no other person in them', () => {
  const { caller: _caller, account: _account, ...sent } = row()
  const used = { from: '2026-12-21', first: '2026-12-01', hubs: [{ id: 'guest_1', name: 'Mira' }, { id: 'guest_2', name: null }], rows: [{ ...sent, hub: 'guest_1' }, { ...sent, hub: 'guest_2', output: 5 }] }
  assert.deepEqual(OWN_GROUPINGS.map(({ label }) => label), ['By day', 'By model', 'By tool', 'By hub'])
  assert.deepEqual(tokenTable(used, 'hub').rows.map(({ name, numbers }) => [name, numbers?.output]), [['Mira’s hub', 50], ['Another person’s hub', 5]])
  assert.equal(weekLine(used), '4 requests this week.')
})
