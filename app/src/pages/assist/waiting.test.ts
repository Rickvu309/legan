import assert from 'node:assert/strict'
import test from 'node:test'
import { checkingOn, computerList, runFacts, runLine, waitingForComputer, waitingOf } from './waiting.ts'

const listState = (fields: object) => fields as Parameters<typeof computerList>[0]

test('the computer list keeps its reference until the computers change', () => {
  const computers = [{ id: 'm-quay', name: 'Máy quầy', status: 'online' }]
  const state = { computers, computer: null, agentRuns: [] }
  const first = computerList(listState(state))
  assert.equal(computerList(listState({ ...state, agentRuns: [{ id: 'r' }], rerunning: {} })), first)
  const moved = computerList(listState({ ...state, computers: [{ ...computers[0], status: 'offline' }] }))
  assert.notEqual(moved, first)
  assert.equal(moved[0]?.status, 'offline')
  const local = { computer: { name: 'Bàn làm việc', status: 'online' } }
  const mine = computerList(listState(local))
  assert.equal(computerList(listState({ ...local, agentRuns: [] })), mine)
  assert.notEqual(computerList(listState({ computer: { ...local.computer, status: 'offline' } })), mine)
})

test('a running try checks on its own computer, and on the only one when it has none', () => {
  const run = { id: 'r', state: 'running' }
  const away = [{ id: 'm-quay', name: 'Máy quầy', status: 'offline' }]
  assert.equal(checkingOn(run, [{ id: 'r', machine: 'm-quay' }], away), 'Máy quầy')
  assert.equal(checkingOn(run, [{ id: 'r', machine: 'm-quay' }], [{ ...away[0]!, status: 'online' }]), null)
  assert.equal(checkingOn(run, [], away), 'Máy quầy')
  assert.equal(checkingOn(run, [], [...away, { id: 'b', name: 'B', status: 'offline' }]), 'its computer')
  assert.equal(checkingOn({ ...run, state: 'queued' }, [{ id: 'r', machine: 'm-quay' }], away), null)
  assert.equal(checkingOn(run, [], []), null)
})

test('a running try whose computer is away waits for it to come back, by name or as its computer', () => {
  assert.equal(waitingForComputer('Máy quầy'), 'Waiting for Máy quầy to come back…')
  assert.equal(waitingForComputer('its computer'), 'Waiting for its computer to come back…')
})

test('a Work row says only whom it waits for, so the row reads whole', () => {
  assert.equal(waitingForComputer('Máy quầy', { short: true }), 'Waiting for Máy quầy')
  assert.equal(waitingForComputer('its computer', { short: true }), 'Waiting for its computer')
})

test('the run facts keep their reference while a run only counts events, and change with each field a row or thread reads', () => {
  const run = { id: 'r', machine: 'm-quay', requestedMachine: 'm-quay', queuedCause: null, queuedReason: null, events: 1 }
  const other = { ...run, id: 'other' }
  const first = runFacts({ agentRuns: [run, other] })
  assert.equal(runFacts({ agentRuns: [{ ...run, events: 2 }, other] }), first)
  const changes = [{ machine: 'b' }, { requestedMachine: 'b' }, { queuedCause: 'all_offline' as const }, { queuedReason: 'No computer is online.' }, { unconfirmed: true as const }, { id: 'r2' }]
  for (const change of changes) {
    const was = runFacts({ agentRuns: [run, other] })
    const now = runFacts({ agentRuns: [{ ...run, ...change }, other] })
    assert.notEqual(now, was)
    assert.deepEqual({ ...now[0] }, { id: 'r', machine: 'm-quay', requestedMachine: 'm-quay', queuedCause: null, queuedReason: null, ...change })
  }
  assert.notEqual(runFacts({ agentRuns: [run, other] }), runFacts({ agentRuns: [run] }))
})

test('the line about the step going on names it in plain words, without JSON beside it', () => {
  const now = (label: string, detail: string) => runLine({ state: 'running' }, { tool: 'Write', label, detail, state: 'active' }, null, null)
  assert.deepEqual(now('Writing checks.json', '12 lines'), { text: 'Writing the points to check', detail: null, moving: true })
  assert.deepEqual(now('Ran a command', 'echo \'{ "checks": [] }\' > checks.json'), { text: 'Ran a command', detail: null, moving: true })
  assert.deepEqual(now('Writing brief.md', '12 lines'), { text: 'Writing brief.md', detail: '12 lines', moving: true })
})

test('work that waits at a limit on a teammate’s hub says what it waits for', () => {
  const reason = 'Your limit on Mira’s hub is reached.'
  assert.deepEqual(waitingOf({ id: 'r', state: 'queued', agent: 'claude' }, [{ id: 'r', queuedCause: 'hub_limit', queuedReason: reason }]), { cause: 'hub_limit', label: 'Waiting for your limit to start again', reason })
})
