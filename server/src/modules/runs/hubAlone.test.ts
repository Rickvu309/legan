import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newWorkOf, type Known } from './hubAlone.ts'

const known = (settings: object = {}): Known => ({ settings, features: undefined, talks: false, waiting: [] })
const EVERY = ['chat', 'document', 'message']

test('no kind of work goes to an agent that a person has to choose, until the person chose it', t => {
  const { claude, codex } = structuredClone(AGENTS)
  t.after(() => Object.assign(AGENTS, { claude, codex }))
  Object.assign(AGENTS, { claude: { ...claude, byChoice: true }, codex: { ...codex, can: { ...codex.can, outsideText: true, hub: true } } })
  assert.deepEqual([newWorkOf(known({ agent: 'codex' }), 'claude'), newWorkOf(known({ agent: 'codex' }), 'codex')], [[], EVERY])
  assert.deepEqual(newWorkOf(known({ agent: 'claude' }), 'claude'), EVERY)
  assert.deepEqual(newWorkOf(known({ agent: 'codex', routes: { document: { agent: 'claude', source: null, model: null } } }), 'claude'), ['document'])
  assert.deepEqual(newWorkOf({ ...known({ agent: 'codex' }), waiting: [{ agent: 'claude', kind: 'document' }] }, 'claude'), ['document'])
})
