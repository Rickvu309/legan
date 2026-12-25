import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { STATES, transition } from '../run-machine.mjs'

const go = (state, ...inputs) => inputs.reduce((s, input) => {
  const next = transition(s.state, input)
  assert.ok(next, `${input.type} does not apply in ${s.state}`)
  return { state: next.state, effects: [...s.effects, ...next.effects] }
}, { state, effects: [] })

test('a run goes from claimed to ended, uploading before it sends done', () => {
  const done = { type: 'done', text: 'ok', files: ['fil_1'] }
  const path = go('claimed', { type: 'prepare' }, { type: 'spawned' }, { type: 'finished' }, { type: 'uploaded', event: done }, { type: 'acked' })
  assert.equal(path.state, 'ended')
  assert.deepEqual(path.effects, ['start', 'upload', { send: done }])
})

test('stop ends the agent first, and stopped is sent only when the agent has closed', () => {
  const asked = transition('running', { type: 'stop' })
  assert.deepEqual(asked, { state: 'stopping', effects: ['kill'] })
  assert.equal(transition('stopping', { type: 'stop' }), null)
  assert.equal(transition('stopping', { type: 'ended', event: { type: 'done' } }), null)
  assert.deepEqual(transition('stopping', { type: 'closed' }), { state: 'settling', effects: [{ send: { type: 'stopped' } }] })
  for (const state of ['claimed', 'preparing', 'uploading']) {
    assert.deepEqual(transition(state, { type: 'stop' }), { state: 'settling', effects: ['abort', { send: { type: 'stopped' } }] })
  }
  for (const state of ['settling', 'ended', 'lost']) assert.equal(transition(state, { type: 'stop' }), null)
})

test('a stop while a build is being prepared or checked waits until that work has ended', () => {
  for (const state of ['preparing', 'uploading']) {
    assert.deepEqual(transition(state, { type: 'stop', working: true }), { state: 'stopping', effects: ['abort'] })
  }
})

test('a lost lease or a revoked token ends the agent and drops what was not sent', () => {
  assert.deepEqual(transition('running', { type: 'leaseLost' }), { state: 'lost', effects: ['kill', 'abort', 'drop'] })
  assert.deepEqual(transition('settling', { type: 'revoked' }), { state: 'lost', effects: ['abort', 'drop'] })
  for (const input of ['prepare', 'spawned', 'stop', 'acked', 'restarted']) assert.equal(transition('lost', { type: input }), null)
})

test('a run the runner was working on when it died is reported, never run again', () => {
  for (const state of ['claimed', 'preparing', 'running', 'uploading']) {
    const { state: to, effects } = transition(state, { type: 'restarted' })
    assert.equal(to, 'settling')
    assert.deepEqual(effects.at(-1).send.reason, 'runner_restarted')
    assert.equal(effects.at(-1).send.error, 'The computer restarted while Legan was working, so this did not finish.')
    assert.ok(!effects.includes('start'))
  }
  assert.deepEqual(transition('stopping', { type: 'restarted' }).effects.at(-1), { send: { type: 'stopped' } })
  assert.equal(transition('settling', { type: 'restarted' }), null)
})

test('every state is reachable and only ended and lost are final', () => {
  const inputs = ['prepare', 'spawned', 'finished', 'uploaded', 'ended', 'stop', 'closed', 'fail', 'leaseLost', 'revoked', 'restarted', 'acked']
  const seen = new Set(['claimed'])
  for (let grew = true; grew;) {
    grew = false
    for (const state of [...seen]) for (const type of inputs) {
      const next = transition(state, { type, event: { type: 'done' } })
      if (next && !seen.has(next.state)) { seen.add(next.state); grew = true }
    }
  }
  assert.deepEqual([...seen].sort(), [...STATES].sort())
  const final = STATES.filter(s => inputs.every(type => !transition(s, { type })))
  assert.deepEqual(final, ['ended', 'lost'])
})
