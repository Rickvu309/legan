import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkKind } from '../../../../shared/index.ts'
import type { WaitsFor } from './rule.ts'
import { saysWaiting } from './waits.ts'

const asked = { kind: 'message' as WorkKind, agent: 'codex' as const, source: 'codex/mark/1', computers: [{ state: 'ready' as const }] }
const NAMED: WaitsFor['state'][] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'signed_out', 'expired', 'changed', 'disconnected', 'hub_off', 'no_repository', 'not_shared']

test('every wait on a computer names the computer and ends with what makes the work begin', () => {
  for (const state of NAMED) {
    const { text } = saysWaiting({ state, computer: 'Desk' }, asked)
    assert.match(text, /“Desk”/, state)
    assert.match(text, state === 'changed' ? /waits for the one it was sent to/ : /the work begins\.$/, state)
    assert.doesNotMatch(saysWaiting({ state, computer: null }, asked).text, /null|undefined|“”/, state)
  }
  assert.equal(new Set(NAMED.map(state => saysWaiting({ state, computer: 'Desk' }, asked).text)).size, NAMED.length)
})

test('with no place, the wait says whether a computer, the picked account or a program is missing', () => {
  const wait = { state: 'no_place', computer: null } as const
  assert.equal(saysWaiting(wait, { ...asked, computers: [] }).cause, 'no_computer')
  assert.equal(saysWaiting(wait, asked).cause, 'source_gone')
  assert.equal(saysWaiting(wait, { ...asked, source: null }).cause, 'agent_not_ready')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }] }).cause, 'all_offline')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }, { state: 'paused' }] }).cause, 'all_paused')
  for (const kind of ['thread', 'factory_chat'] as const) assert.match(saysWaiting(wait, { ...asked, kind, agent: 'claude', source: null }).text, /^This works with Claude Code only/)
})
