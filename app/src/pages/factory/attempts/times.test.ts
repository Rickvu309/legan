import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { clock, span, timeLine, workedMs, workingTime } from './times.ts'

const at = (minute: number, second = 0) => new Date(2027, 0, 13, 2, minute, second).toISOString()
const run = (state: WorkAttempt['state'], from: number | null, to: number | null, lost: number | null = null) => ({ state, claimedAt: from === null ? null : at(from), endedAt: to === null ? null : at(to), lostAt: lost === null ? null : at(lost) })
const target = { machine: 'm1', machineName: 'Studio Mac', accountMachine: 'm2', accountMachineName: 'Workstation', agent: 'claude' } as WorkAttempt['target']

test('time worked counts each run from when a computer took it, and leaves out waiting for an answer', () => {
  const now = Date.parse(at(40))
  assert.equal(workedMs([run('waiting_input', 10, 16), run('running', 30, null)], now), 16 * 60_000)
  assert.equal(workedMs([run('lost', 10, null, 14)], now), 4 * 60_000)
  assert.equal(workedMs([run('queued', null, null)], now), null)
})

test('the line says where it runs, and how long it took once it ended', () => {
  const now = new Date(2027, 0, 13, 9)
  const attempt = { state: 'done' as const, startedAt: at(10), endedAt: at(24), target }
  assert.equal(timeLine(attempt, [run('done', 10, 24)], now), 'Today, 2:10 AM, 14 minutes, Studio Mac, Claude Code on Workstation')
  const resumed = [run('waiting_input', 10, 11), run('done', 22, 24)]
  for (const state of ['queued', 'running', 'stopping', 'waiting_input'] as const) {
    assert.equal(workingTime({ ...attempt, state, endedAt: null }, [run('waiting_input', 10, 11), run(state, 22, null)], now), null)
  }
  assert.equal(workingTime(attempt, resumed, now), '3 minutes')
  assert.equal(timeLine(attempt, resumed, now), 'Today, 2:10 AM, 3 minutes, Studio Mac, Claude Code on Workstation')
  assert.equal(timeLine(attempt, [], now), 'Today, 2:10 AM, 14 minutes, Studio Mac, Claude Code on Workstation')
  assert.equal(timeLine({ ...attempt, state: 'running' }, [run('running', 10, null)], now), 'Studio Mac, Claude Code on Workstation')
  assert.equal(timeLine({ ...attempt, state: 'stopped', target: { ...target, accountMachine: 'm1' } }, [run('stopped', null, 11)], now), 'Today, 2:10 AM, Studio Mac, Claude Code')
})

test('durations are said in whole words and shown as a clock', () => {
  assert.deepEqual([200, 1000, 48_000, 60_000, 840_000, 5_400_000, 7_200_000].map(span), ['1 second', '1 second', '48 seconds', '1 minute', '14 minutes', '1 hour 30 minutes', '2 hours'])
  assert.deepEqual([0, 373_000, 3_725_000].map(clock), ['0:00', '6:13', '1:02:05'])
})
