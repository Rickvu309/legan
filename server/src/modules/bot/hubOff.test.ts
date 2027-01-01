import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hubOffText } from './hubOff.ts'

test('the message names the computer, the time where the person lives and the number of jobs, and nothing else', () => {
  const now = new Date('2026-12-31T01:00:00Z')
  const text = (since: string, jobs: number, zone: string | null, computerIsOn = false) => hubOffText({ name: 'Desktop', since, habit: null, computerIsOn }, jobs, now, zone)
  assert.equal(text('2026-12-30T19:10:00Z', 2, 'Asia/Ho_Chi_Minh'), 'Your hub on Desktop has been off since 02:10. 2 jobs wait for it.')
  assert.equal(text('2026-12-30T19:10:00Z', 1, null), 'Your hub on Desktop has been off since yesterday at 19:10 UTC. 1 job waits for it.')
  assert.equal(text('2026-12-29T19:10:00Z', 0, 'UTC'), 'Your hub on Desktop has been off since 29 December at 19:10.')
  assert.equal(text('2026-12-30T19:10:00Z', 2, 'Asia/Ho_Chi_Minh', true), 'Your hub on Desktop has been off since 02:10. The computer is on, but the hub isn’t running. 2 jobs wait for it.')
  assert.equal(hubOffText({ name: 'Desktop', since: '2026-12-30T19:10:00Z', habit: 'off', computerIsOn: true }, 0, now, 'Asia/Ho_Chi_Minh'), 'Your hub on Desktop has been off since 02:10. It is off at night. Open its page to fix that. Legan writes about this again only after a day without it.')
})
