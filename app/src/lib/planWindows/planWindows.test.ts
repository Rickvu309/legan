import assert from 'node:assert/strict'
import test from 'node:test'
import { windowRows } from './planWindows.ts'

const now = new Date(2026, 11, 18, 13, 31)
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()

test('each limit is a row with what is left, when it resets and when that was reported', () => {
  const rows = windowRows([
    { window: 'seven_day', used: 29, resetsAt: null, reportedAt: at(18, 13, 20) }, { window: 'five_hour', used: 38, resetsAt: at(18, 16), reportedAt: at(18, 13, 20) },
  ], now)
  assert.deepEqual(rows.map(({ id, left, says, asOf }) => [id, left, says, asOf]), [
    ['five_hour', 62, 'Resets at 4:00 PM', 'at 1:20 PM'], ['seven_day', 71, 'No reset time reported', 'at 1:20 PM'],
  ])
  for (const { name } of rows) assert.match(name, /^[A-Z]/)
})

test('a limit that has reset since says no number of its own', () => {
  const [row] = windowRows([{ window: 'five_hour', used: 95, resetsAt: at(18, 12), reportedAt: at(18, 11) }], now)
  assert.deepEqual([row!.left, row!.says], [null, 'Has reset since the last report. It had 5% left.'])
})
