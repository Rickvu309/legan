import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { dueText, messageText } from './noticeWords.ts'

const need = (key: string, since: string): Need => ({ id: `due:${key}`, since, reason: 'due', product: 'office', title: 'Send the lease', key, project: null, path: `/issue/${key}`, step: 'Due', count: 1, issue: key, session: null, run: null })

const said = (since: string, now: string, zone = 'UTC') => dueText(need('ISS-1', since), new Date(now), zone)

test('a notice about a due date names its year when that is not the current one', () => {
  assert.equal(said('2026-12-28T00:00:00Z', '2026-12-31T08:00:00Z'), 'ISS-1 Send the lease was due on 28 December and is still open.')
  assert.equal(said('2026-12-30T00:00:00Z', '2027-01-01T08:00:00Z'), 'ISS-1 Send the lease was due on 30 December 2026 and is still open.')
  assert.equal(said('2026-12-30T00:00:00Z', '2027-01-02T08:00:00Z'), 'ISS-1 Send the lease was due on 30 December 2026 and is still open.')
  assert.equal(said('2026-12-31T00:00:00Z', '2027-01-01T08:00:00Z'), 'ISS-1 Send the lease was due yesterday and is still open.')
  assert.equal(said('2027-01-05T00:00:00Z', '2027-01-08T08:00:00Z'), 'ISS-1 Send the lease was due on 5 January and is still open.')
})

test('the current year of a notice is the year where the person is, minutes after midnight on 1 January too', () => {
  const now = '2026-12-31T17:05:00Z'
  assert.equal(said('2026-12-28T17:00:00Z', now, 'Asia/Ho_Chi_Minh'), 'ISS-1 Send the lease was due on 29 December 2026 and is still open.')
  assert.equal(said('2026-12-30T17:00:00Z', now, 'Asia/Ho_Chi_Minh'), 'ISS-1 Send the lease was due yesterday and is still open.')
  assert.equal(said('2026-12-29T05:00:00Z', now, 'America/New_York'), 'ISS-1 Send the lease was due on 29 December and is still open.')
})

test('the daily message names the year over due dates of another year, the newest day first', () => {
  const told = ['2026-12-29', '2026-12-31', '2027-01-01', '2026-12-30'].map((day, i) => ({ kind: 'due' as const, hidden: false, need: need(`ISS-${i + 1}`, `${day}T00:00:00Z`) }))
  const headings = messageText('morning', told, new Date('2027-01-02T08:00:00Z'), 'UTC').split('\n').filter(line => line.startsWith('Due '))
  assert.deepEqual(headings, ['Due yesterday', 'Due 31 December 2026', 'Due 30 December 2026', 'Due 29 December 2026'])
})
