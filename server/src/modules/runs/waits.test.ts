import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkKind } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import type { WaitsFor } from './rule.ts'
import { saysWaiting } from './waits.ts'

const asked = { kind: 'message' as WorkKind, agent: 'codex' as const, source: 'codex/mark/1', computers: [{ state: 'ready' as const }] }
const NAMED: WaitsFor['state'][] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'windows', 'signed_out', 'expired', 'changed', 'disconnected', 'hub_off', 'hub_limit', 'source_removed', 'source_off', 'key_refused', 'no_repository', 'not_shared']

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
  assert.deepEqual(saysWaiting(choose, { ...asked, source: null }), { cause: 'sign_in', text: 'You have more than one Codex account. Choose your default computer in Router, and the work begins.' })
})

const gone = (page: string) => `The Codex account this work was sent to isn’t on any of your computers now. Sign in to it and connect it in ${page}, or`

test('with no place, the wait says whether a computer, the picked account or a program is missing', () => {
  const wait = { state: 'no_place', computer: null } as const
  assert.equal(saysWaiting(wait, { ...asked, computers: [] }).cause, 'no_computer')
  assert.deepEqual(saysWaiting(wait, asked), { cause: 'source_gone', text: `${gone('Router')} send this to another account.` })
  assert.deepEqual(saysWaiting(wait, { ...asked, kind: 'build' }), { cause: 'source_gone', text: `${gone('Settings, Computers')} choose another account, then build again.` })
  const address = { ...wait, name: 'My gateway' }
  const theirs = { ...asked, source: `${newId('asrc', 0)}/1` }
  const missing = '“My gateway” isn’t on a computer that can do this work now.'
  assert.equal(saysWaiting(address, theirs).text, `${missing} Add it there again, or send this to another account.`)
  assert.equal(saysWaiting(address, { ...theirs, kind: 'build' }).text, `${missing} Choose another AI, then build again.`)
  assert.equal(saysWaiting(wait, { ...asked, source: null }).cause, 'agent_not_ready')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }] }).cause, 'all_offline')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }, { state: 'paused' }] }).cause, 'all_paused')
  for (const kind of ['thread', 'factory_chat'] as const) assert.match(saysWaiting(wait, { ...asked, kind, agent: 'claude', source: null }).text, /^This works with Claude Code only/)
})

const HUB = 'claude/hub/hub-1'

const everyWait = (kind: WorkKind): string[] => [
  ...[...NAMED, 'choose' as const].map(state => saysWaiting({ state, computer: 'Desk' }, { ...asked, kind }).text),
  ...[[], [{ state: 'offline' as const }], [{ state: 'paused' as const }]].map(computers => saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind, source: null, computers }).text),
  saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind }).text,
  saysWaiting({ state: 'offline', computer: 'Desk', hub: 'Studio' }, { ...asked, kind }).text,
  ...(['claude', 'codex'] as const).map(agent => saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind, agent, source: HUB }).text),
  ...(['company_settings', 'only_by_choice'] as const).map(state => saysWaiting({ state, computer: 'Desk', name: 'My gateway', costs: true }, { ...asked, kind }).text),
  saysWaiting({ state: 'no_place', computer: null, name: 'My gateway' }, { ...asked, kind, source: `${newId('asrc', 0)}/1` }).text,
]

test('work of the Task app and the chats is sent to Router, never to Settings, Computers', () => {
  for (const kind of ['chat', 'document', 'message', 'thread'] as const) {
    const texts = everyWait(kind)
    assert.equal(texts.filter(text => text.includes('Router')).length, 11, kind)
    assert.doesNotMatch(texts.join('\n'), /Settings/, kind)
  }
})

test('work of the Factory is sent to its own Settings, Computers, never to Router', () => {
  for (const kind of ['factory_chat', 'build', 'test', 'delivery', 'checks'] as const) {
    const texts = everyWait(kind)
    assert.ok(texts.filter(text => text.includes('Settings, Computers')).length >= 9, kind)
    assert.doesNotMatch(texts.join('\n'), /Router/, kind)
  }
})
