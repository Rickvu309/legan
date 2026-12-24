import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkKind } from '../../../../shared/index.ts'
import type { WaitsFor } from './rule.ts'
import { saysWaiting } from './waits.ts'

const asked = { kind: 'message' as WorkKind, agent: 'codex' as const, source: 'codex/mark/1', computers: [{ state: 'ready' as const }] }
const NAMED: WaitsFor['state'][] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'windows', 'signed_out', 'expired', 'changed', 'disconnected', 'hub_off', 'no_repository', 'not_shared']

test('every wait on a computer names the computer and ends with what makes the work begin', () => {
  for (const state of NAMED) {
    const { text } = saysWaiting({ state, computer: 'Desk' }, asked)
    assert.match(text, /“Desk”/, state)
    assert.match(text, state === 'changed' ? /waits for the one it was sent to/ : /the work begins\.$/, state)
    assert.doesNotMatch(saysWaiting({ state, computer: null }, asked).text, /null|undefined|“”/, state)
  }
  assert.equal(new Set(NAMED.map(state => saysWaiting({ state, computer: 'Desk' }, asked).text)).size, NAMED.length)
})

test('with more than one account and nothing that names one, a build asks on the work order and other work asks for a default computer', () => {
  const choose = { state: 'choose', computer: null } as const
  assert.deepEqual(saysWaiting(choose, { ...asked, kind: 'build', source: null }), { cause: 'sign_in', text: 'You have more than one Codex account. Choose the one for this build on the work order, then build again.' })
  assert.deepEqual(saysWaiting(choose, { ...asked, source: null }), { cause: 'sign_in', text: 'You have more than one Codex account. Choose your default computer in Settings, Computers, and the work begins.' })
})

test('with no place, the wait says whether a computer, the picked account or a program is missing', () => {
  const wait = { state: 'no_place', computer: null } as const
  assert.equal(saysWaiting(wait, { ...asked, computers: [] }).cause, 'no_computer')
  const gone = 'The Codex account this work was sent to isn’t on any of your computers now. Sign in to it and connect it in Router, or choose another account, then'
  assert.deepEqual(saysWaiting(wait, asked), { cause: 'source_gone', text: `${gone} send this again.` })
  assert.deepEqual(saysWaiting(wait, { ...asked, kind: 'build' }), { cause: 'source_gone', text: `${gone} build again.` })
  assert.equal(saysWaiting(wait, { ...asked, source: null }).cause, 'agent_not_ready')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }] }).cause, 'all_offline')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }, { state: 'paused' }] }).cause, 'all_paused')
  for (const kind of ['thread', 'factory_chat'] as const) assert.match(saysWaiting(wait, { ...asked, kind, agent: 'claude', source: null }).text, /^This works with Claude Code only/)
})
