import assert from 'node:assert/strict'
import test from 'node:test'
import { limitTitle, resetLine } from './planLimit.ts'

const now = new Date(2026, 11, 24, 13, 0)
const at = (day: number, hour: number) => ({ resetsAt: new Date(2026, 11, day, hour, 0).toISOString() })

test('the title names the window when the program gave one Legan knows', () => {
  assert.equal(limitTitle({ window: 'five_hour' }), 'Stopped at your plan’s five-hour limit')
  assert.equal(limitTitle({ window: 'seven_day' }), 'Stopped at your plan’s weekly limit')
  for (const limit of [undefined, {}, { window: '43200_minutes' }, { window: 'monthly' }]) assert.equal(limitTitle(limit), 'Stopped at your plan’s limit')
})

test('the reset is said in the reader’s own time, with the day when it is not today', () => {
  assert.equal(resetLine(at(24, 14), now), 'It resets at 2:00 PM.')
  assert.equal(resetLine(at(25, 9), now), 'It resets tomorrow at 9:00 AM.')
  assert.equal(resetLine(at(28, 9), now), 'It resets on Monday at 9:00 AM.')
  assert.equal(resetLine(at(31, 9), now), 'It resets on Dec 31 at 9:00 AM.')
  assert.equal(resetLine(at(24, 12), now), 'It was due to reset today at 12:00 PM.')
  for (const limit of [undefined, {}, { resetsAt: 'soon' }]) assert.equal(resetLine(limit, now), null)
})

test('a limit of Grok Build without a time says that Legan doesn’t know when it ends', () => {
  for (const limit of [undefined, {}, { resetsAt: 'soon' }]) assert.equal(resetLine(limit, now, 'grok'), 'Legan doesn’t know when it ends.')
  assert.equal(resetLine(at(24, 14), now, 'grok'), 'It resets at 2:00 PM.')
  assert.equal(resetLine({}, now, 'claude'), null)
})
