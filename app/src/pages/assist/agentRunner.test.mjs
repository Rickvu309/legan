import assert from 'node:assert/strict'
import test from 'node:test'
import { createSession } from '../../lib/agent/agentSession.js'
import { STOP_FAILED, createRunner } from './agentRunner.js'

const transport = ({ stop }) => ({
  async start() { return 'run-1' },
  subscribe() { return () => {} },
  stop,
})

const setup = stop => {
  const box = { sessions: [createSession({ id: 'ses-1', prompt: 'Draft the memo' })], failed: [], settled: [] }
  box.runner = createRunner({
    transport: transport({ stop }),
    read: () => box.sessions,
    write: fn => { box.sessions = fn(box.sessions) },
    settled: (id, runId) => box.settled.push(runId),
    stopFailed: (id, runId) => box.failed.push(runId),
  })
  return box
}
const stateOf = box => box.sessions[0].runs.at(-1).state

test('a stop the computer refuses keeps the run working and says so', async () => {
  const box = setup(async () => { throw new Error('offline') })
  await box.runner.start('ses-1')
  const before = stateOf(box)
  await box.runner.stop('ses-1')
  assert.equal(stateOf(box), before)
  assert.notEqual(stateOf(box), 'stopped')
  assert.deepEqual(box.failed, ['run-1'])
  assert.deepEqual(box.settled, [])
})

test('a stop the computer takes leaves the end to its events', async () => {
  const stops = []
  const box = setup(async runId => { stops.push(runId) })
  await box.runner.start('ses-1')
  const before = stateOf(box)
  await box.runner.stop('ses-1')
  assert.deepEqual(stops, ['run-1'])
  assert.equal(stateOf(box), before)
  assert.deepEqual(box.failed, [])
})

test('the failure line is the one the plan names', () => {
  assert.equal(STOP_FAILED, 'Legan couldn’t stop this run. Try again.')
})
