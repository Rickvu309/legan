import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkHold } from '../../../../../shared/index.ts'
import { heldWords, holdOf, saidOf } from './held.ts'

const hold = (more: Partial<WorkHold> = {}): WorkHold => ({ id: 'hld_1', waits: 'reset', resetsAt: null, ...more })

test('a held build says what it waits for, with the reset in the reader’s own time', () => {
  const soon = new Date(Date.now() + 3_600_000)
  const clock = `${soon.getHours() % 12 || 12}:${String(soon.getMinutes()).padStart(2, '0')}`
  const text = heldWords(hold({ resetsAt: soon.toISOString() }))
  assert.match(text, /^Waiting for the AI account\. Its limit resets (today|tomorrow), \d{1,2}:\d\d [AP]M\.$/)
  assert.ok(text.includes(clock), text)
  assert.match(heldWords(hold({ resetsAt: new Date(Date.now() - 60_000).toISOString() })), /^Waiting for the AI account\. Its limit was due to reset (today|yesterday), /)
  assert.equal(heldWords(hold({ waits: 'trial' })), 'One build goes first, to see if the account has room again.')
  assert.equal(heldWords(hold({ waits: 'go_on' })), 'The account’s limit was reached, and Legan doesn’t know when it ends. Select Go on to start.')
  assert.equal(heldWords(hold({ waits: 'go_on' }), true), 'The account’s limit was reached. Select Go on to start.')
  assert.match(heldWords(hold({ waits: 'go_on', resetsAt: soon.toISOString() })), /^The account’s limit resets (today|tomorrow), \d{1,2}:\d\d [AP]M\. Select Go on to start\.$/)
  assert.match(heldWords(hold({ waits: 'go_on', resetsAt: new Date(Date.now() - 60_000).toISOString() })), /^The account’s limit was due to reset (today|yesterday), \d{1,2}:\d\d [AP]M\. Select Go on to start\.$/)
})

test('a build shows its hold only while its run says it waits for the plan', () => {
  const waiting = { state: 'queued', hold: hold() } as const
  assert.deepEqual(holdOf(waiting, { queuedCause: 'plan_limit' }), hold())
  for (const cause of [null, 'chosen_offline', 'computer_full'] as const) assert.equal(holdOf(waiting, { queuedCause: cause }), null)
  assert.equal(holdOf({ ...waiting, state: 'running' }, { queuedCause: 'plan_limit' }), null)
  assert.equal(holdOf(waiting, undefined), null)
})

test('a build that was let go no longer says what it waited for', () => {
  assert.equal(saidOf({ queuedCause: 'plan_limit', queuedReason: 'The account’s limit was reached. The waiting builds start when you select Go on.' }), null)
  assert.equal(saidOf({ queuedCause: 'computer_full', queuedReason: 'Waiting for “Laptop”. This is next.' }), 'Waiting for “Laptop”. This is next.')
  assert.equal(saidOf(undefined), null)
})

test('a build that waits because its accounts are at their limit says so, and names the model it was asked for', () => {
  const until = new Date(Date.now() + 3_600_000).toISOString()
  const run = (order: object) => ({ queuedCause: 'plan_limit', queuedReason: 'The work waits.', agent: 'codex', work: { action: 'build', order: 'o', key: 'WO-1', attempt: 1 }, choice: { order: { skipped: [], until, ...order } } }) as unknown as Parameters<typeof saidOf>[0]
  assert.match(saidOf(run({ without: 'GPT-6 Luna' }))!, /^No other account has GPT-6 Luna\. The work begins when this account is back from its limit, .+\. To use another model, stop this work, choose the model, then start it again\.$/)
  assert.match(saidOf(run({}))!, /^Every account in your order for Codex has reached its limit\./)
})
