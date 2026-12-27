import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkHold } from '../../../../../shared/index.ts'
import { heldWords, holdOf, saidOf } from './held.ts'

const hold = (more: Partial<WorkHold> = {}): WorkHold => ({ id: 'hld_1', waits: 'reset', resetsAt: null, ...more })

test('a held build says what it waits for, with the reset in the reader’s own time', () => {
  const soon = new Date(Date.now() + 3_600_000)
  const clock = `${soon.getHours() % 12 || 12}:${String(soon.getMinutes()).padStart(2, '0')}`
  const text = heldWords(hold({ resetsAt: soon.toISOString() }))
  assert.match(text, /^Waiting for your plan\. It resets (today|tomorrow), \d{1,2}:\d\d [AP]M\.$/)
  assert.ok(text.includes(clock), text)
  assert.match(heldWords(hold({ resetsAt: new Date(Date.now() - 60_000).toISOString() })), /It was due to reset /)
  assert.equal(heldWords(hold({ waits: 'trial' })), 'One build goes first, to see if your plan has room again.')
  assert.equal(heldWords(hold({ waits: 'go_on' })), 'Your plan’s limit was reached. The waiting builds start when you select Go on.')
  assert.match(heldWords(hold({ waits: 'go_on', resetsAt: soon.toISOString() })), /^Your plan’s limit was reached\. It resets (today|tomorrow), \d{1,2}:\d\d [AP]M\. The waiting builds start when you select Go on\.$/)
  assert.match(heldWords(hold({ waits: 'go_on', resetsAt: new Date(Date.now() - 60_000).toISOString() })), /reached\. It was due to reset .+\. The waiting builds/)
})

test('a build shows its hold only while its run says it waits for the plan', () => {
  const waiting = { state: 'queued', hold: hold() } as const
  assert.deepEqual(holdOf(waiting, { queuedCause: 'plan_limit' }), hold())
  for (const cause of [null, 'chosen_offline', 'computer_full'] as const) assert.equal(holdOf(waiting, { queuedCause: cause }), null)
  assert.equal(holdOf({ ...waiting, state: 'running' }, { queuedCause: 'plan_limit' }), null)
  assert.equal(holdOf(waiting, undefined), null)
})

test('a build that was let go no longer says what it waited for', () => {
  assert.equal(saidOf({ queuedCause: 'plan_limit', queuedReason: 'Your plan’s limit was reached. The waiting builds start when you select Go on.' }), null)
  assert.equal(saidOf({ queuedCause: 'computer_full', queuedReason: 'Waiting for “Laptop”. This is next.' }), 'Waiting for “Laptop”. This is next.')
  assert.equal(saidOf(undefined), null)
})
