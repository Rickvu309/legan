import assert from 'node:assert/strict'
import test from 'node:test'
import { checkingOn, computerList, doing, runMachineNames, runLine, waitingForComputer } from './waiting.ts'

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

test('the line about the step going on names it in plain words, without JSON beside it', () => {
  const now = (label: string, detail: string) => runLine({ state: 'running' }, { tool: 'Write', label, detail, state: 'active' }, null)
  assert.deepEqual(now('Writing checks.json', '12 lines'), { text: 'Writing the points to check', detail: null, moving: true })
  assert.deepEqual(now('Ran a command', 'echo \'{ "checks": [] }\' > checks.json'), { text: 'Ran a command', detail: null, moving: true })
  assert.deepEqual(now('Writing brief.md', '12 lines'), { text: 'Writing brief.md', detail: '12 lines', moving: true })
})

test('the live line of a build says what the agent does now', () => {
  const now = (tool: string, label: string) => runLine({ state: 'running' }, doing({ tool, label, detail: '', state: 'done' }), null).text
  assert.deepEqual([now('Read', 'Read tidewater/index.html'), now('Edit', 'Edited hero.css'), now('Write', 'Writing report.md'), now('Grep', 'Searched files for “hero”'), now('Bash', 'Used Bash'), now('command_execution', 'Ran a command'), now('Other', 'Used Other'), now('Legan', 'Getting github.com/k/p ready')],
    ['Reads index.html', 'Edits hero.css', 'Writes the document', 'Searches files for “hero”', 'Runs a command', 'Runs a command', 'Takes a step', 'Getting github.com/k/p ready'])
})

test('a run that was sent says only that it was sent, whether or not its computer has confirmed it', () => {
  assert.deepEqual(runLine({ state: 'queued', requestId: 'req' }, undefined, null), { text: 'Sent' })
  assert.deepEqual(runLine({ state: 'running', requestId: 'req', unconfirmed: true }, undefined, null), { text: 'Sent' })
  assert.deepEqual(runLine({ state: 'running', requestId: 'req' }, undefined, 'Máy quầy'), { text: 'Waiting for Máy quầy to come back…' })
})

test('a queued run without a request says that it is starting', () => {
  assert.deepEqual(runLine({ state: 'queued' }, undefined, null), { text: 'Starting…', state: true })
})

test('retry labels use the assigned computer or the requested one before assignment', () => {
  const computers = [{ id: 'a', name: 'Máy A' }, { id: 'a', name: 'Other' }, { id: 'b', name: 'Máy B' }]
  const runs = [
    { id: 'first', machine: 'a', requestedMachine: 'b' },
    { id: 'next', requestedMachine: 'b' },
    { id: 'gone', machine: 'missing', requestedMachine: 'a' },
    { id: 'unknown' },
  ]
  assert.deepEqual([...runMachineNames(runs, computers)], [['first', 'Máy A'], ['next', 'Máy B']])
  assert.deepEqual([...runMachineNames(runs, [{ id: 'b', name: 'Renamed' }])], [['next', 'Renamed']])
  assert.equal(runMachineNames(runs, []).size, 0)
})
