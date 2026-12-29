import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageAgents, withKnownAgents } from './pageAgents.ts'

const page = (header?: string, query?: string) => pageAgents({ req: { header: name => (name === 'x-legan-agents' ? header : undefined), query: name => (name === 'agents' ? query : undefined) } })
const TRIED = ['claude', 'codex', 'madeup', 'other']
const known = (header?: string, query?: string) => TRIED.filter(agent => page(header, query).knows(agent))
const same = (agents?: string, copy?: string) => pageAgents({ req: { header: name => new Map([['x-legan-agents', agents], ['x-legan-copy-agents', copy]]).get(name), query: () => undefined } }).sameCopy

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

test('pages that name the same agents share one key, and a page that names nothing has none', () => {
  for (const none of [undefined, '', '!!']) assert.equal(page(none).key, null)
  assert.equal(page('claude,codex').key, page('codex,claude,codex').key)
  assert.equal(page('madeup,codex,claude').key, page('claude,codex,madeup,madeup').key)
  assert.equal(new Set(['claude', 'codex', 'claude,codex', 'claude,codex,madeup', 'claude,codex,other'].map(said => page(said).key)).size, 5)
})

test('a copy is the same when it was made with the agents the page names', () => {
  assert.ok(same('claude,madeup', 'madeup, claude,claude'))
  for (const copy of [undefined, '', '!!', 'claude', 'claude,codex,madeup']) assert.ok(!same('claude,madeup', copy))
  for (const none of [undefined, '', '!!']) for (const copy of [undefined, '', 'claude,codex']) assert.ok(!same(none, copy))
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

test('work of an agent a page does not know goes out without the agent, its model and why it was chosen', () => {
  const work = { id: 'run', agent: 'madeup', model: 'one', requestedModel: 'one', choice: { source: 'madeup/mark/x' }, machine: 'desk', text: 'Done' }
  assert.deepEqual(page().work(work), { id: 'run', machine: 'desk', text: 'Done' })
  assert.equal(page('madeup').work(work), work)
  assert.deepEqual(page().run(work), { id: 'run', machine: null, text: 'Done' })
  assert.deepEqual(page().run({ agent: 'madeup', machineId: 'desk' }), { machineId: null })
  assert.equal(page('madeup').run(work), work)
  for (const own of [{ ...work, agent: 'codex' }, { id: 'none', model: 'one' }, { agent: null, model: 'one' }]) assert.equal(page().work(own), own)
})
