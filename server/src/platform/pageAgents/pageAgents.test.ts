import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageAgents, withKnownAgents } from './pageAgents.ts'

const page = (header?: string, query?: string) => pageAgents({ req: { header: name => (name === 'x-legan-agents' ? header : undefined), query: name => (name === 'agents' ? query : undefined) } })
const TRIED = ['claude', 'codex', 'madeup', 'other']
const known = (header?: string, query?: string) => TRIED.filter(agent => page(header, query).knows(agent))

test('a page that names no agent knows Claude Code and Codex', () => {
  for (const none of [undefined, '', ' , ', 'A B', '<b>,"x"', 'm'.repeat(33), `madeup,${'claude,'.repeat(60)}`]) {
    assert.deepEqual(known(none), ['claude', 'codex'])
    assert.deepEqual(known(undefined, none), ['claude', 'codex'])
  }
})

test('a page knows exactly the agents it names, in its header or in its address', () => {
  assert.deepEqual(known('claude, madeup,No Agent'), ['claude', 'madeup'])
  assert.deepEqual(known(undefined, 'claude,madeup'), ['claude', 'madeup'])
  assert.deepEqual(known('codex'), ['codex'])
  assert.deepEqual(known('claude', 'madeup'), ['claude'])
})

test('pages that know the same agents share one key, and the usual two have none', () => {
  for (const usual of [undefined, 'claude,codex', 'codex,claude,codex']) assert.equal(page(usual).key, null)
  assert.equal(page('madeup,codex,claude').key, page('claude,codex,madeup,madeup').key)
  assert.equal(new Set(['claude', 'codex', 'claude,codex', 'claude,codex,madeup', 'claude,codex,other'].map(said => page(said).key)).size, 5)
})

test('a computer goes out with the agents the page knows', () => {
  const computer = { name: 'Desk', agents: [{ id: 'claude' }, { id: 'madeup' }] }
  assert.deepEqual(withKnownAgents(computer, page()), { name: 'Desk', agents: [{ id: 'claude' }] })
  assert.deepEqual(withKnownAgents(computer, page('claude,codex,madeup')), computer)
  const bare: { name: string; agents?: unknown } = { name: 'Bare' }
  assert.deepEqual(withKnownAgents(bare, page()), { name: 'Bare' })
})

test('an agent without a version is for a page that names it', () => {
  const agents = [{ id: 'claude', version: '1.0.0' }, { id: 'codex', version: '' }, { id: 'madeup', version: '' }]
  const drawn = (header?: string, query?: string) => withKnownAgents({ agents }, page(header, query)).agents.map(({ id }) => id)
  for (const none of [undefined, '', '!!']) assert.deepEqual(drawn(none, none), ['claude'])
  assert.deepEqual(drawn('claude,codex'), ['claude', 'codex'])
  assert.deepEqual(drawn(undefined, 'claude,codex'), ['claude', 'codex'])
  assert.deepEqual(drawn('claude,madeup'), ['claude', 'madeup'])
})

test('a page that names Claude Code and Codex has another key than one that names nothing', () => {
  assert.equal(page().key, null)
  assert.equal(page('!!').key, null)
  assert.equal(page('codex,claude').key, page(undefined, 'claude,codex').key)
  assert.notEqual(page('codex,claude').key, null)
})
