import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineId } from '../../platform/index.ts'
import { createNewestPoll } from './newestPoll.ts'
import { pollBody } from './poll.ts'

const DESK = 'mach_desk' as MachineId
const LAPTOP = 'mach_laptop' as MachineId
const senderOf = (sender: unknown) => pollBody(false).parse({ agents: [], running: [], sender }).sender

test('a request ends the earlier ones of its computer and its process, and no other', () => {
  const polls = createNewestPoll()
  const begin = (machine: MachineId, process: string, number: number) => polls.begin(machine, { process, number })
  const [one, other, laptop] = [begin(DESK, 'a', 1)!, begin(DESK, 'b', 1)!, begin(LAPTOP, 'a', 1)!]
  const two = begin(DESK, 'a', 2)!
  const again = begin(DESK, 'a', 2)!
  assert.deepEqual([one, two, again, other, laptop].map(({ replaced }) => replaced.aborted), [true, true, false, false, false])
  assert.equal(begin(DESK, 'a', 1), null)
  assert.equal(again.replaced.aborted, false)
})

test('a computer is forgotten a minute after its last request ended, and not while one is open', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const polls = createNewestPoll()
  const one = polls.begin(DESK, { process: 'a', number: 1 })!
  const two = polls.begin(DESK, { process: 'a', number: 2 })!
  one.end()
  t.mock.timers.tick(120_000)
  assert.equal(polls.size(), 1)
  two.end()
  two.end()
  t.mock.timers.tick(59_000)
  const three = polls.begin(DESK, { process: 'a', number: 3 })!
  t.mock.timers.tick(59_000)
  assert.equal(polls.begin(DESK, { process: 'a', number: 1 }), null)
  three.end()
  t.mock.timers.tick(60_000)
  assert.equal(polls.size(), 0)
})

test('a computer that names many processes is remembered for the last four', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const polls = createNewestPoll()
  const all = Array.from({ length: 50 }, (_, i) => polls.begin(DESK, { process: `p${i}`, number: 1 })!)
  assert.equal(polls.size(), 4)
  assert.ok(all.every(({ replaced }) => !replaced.aborted))
  for (const one of all) one.end()
  t.mock.timers.tick(60_000)
  assert.equal(polls.size(), 0)
})

test('only a short mark and a whole number from one say the order of a request', () => {
  const fine = { process: 'f'.repeat(64), number: 1 }
  assert.deepEqual(senderOf({ ...fine, more: 'x' }), fine)
  for (const sender of [undefined, null, 'x', {}, { process: 'a' }, { ...fine, process: 'f'.repeat(65) }, { ...fine, process: 'a b' }, ...[0, -1, 1.5, 2 ** 53, '1'].map(number => ({ ...fine, number }))]) assert.equal(senderOf(sender), undefined)
})
