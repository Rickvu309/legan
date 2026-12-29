import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, WorkKind } from '../../../../shared/index.ts'
import { GROK, saysPlainly } from './testing/grok.ts'
import type { WaitsFor } from './rule.ts'
import { saysWaiting } from './waits.ts'

const STATES: WaitsFor['state'][] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'windows', 'signed_out', 'expired', 'changed', 'disconnected', 'no_repository', 'not_shared', 'choose', 'only_by_choice', 'no_place']
const KINDS: WorkKind[] = ['chat', 'document', 'message']
const said = (agent: AgentId, state: WaitsFor['state'], kind: WorkKind, source: string | null = null) =>
  saysWaiting({ state, computer: 'Desk', version: '1.0.0', name: 'My address', costs: true }, { kind, agent, source, computers: [{ state: 'ready' }] })

test('every reason that names Codex for work with Codex names Grok Build for work with Grok Build, and no other program', () => {
  for (const state of STATES) for (const kind of KINDS) {
    const [codex, grok] = [said('codex', state, kind), said(GROK, state, kind)]
    assert.equal(grok.cause, codex.cause, state)
    if (codex.text.includes('Codex')) assert.match(grok.text, /Grok Build/, state)
    assert.doesNotMatch(grok.text, /undefined|Codex|Claude|codex|claude/, state)
  }
})

test('work for Grok Build that names a hub says that Grok Build can’t use one', () => {
  const { cause, text } = said(GROK, 'no_place', 'chat', `${GROK}/hub/mach_1`)
  assert.equal(cause, 'source_gone')
  saysPlainly(text)
  assert.match(text, /^Grok Build .*hub/)
})
