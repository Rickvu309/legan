import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { update } from '../../lib/store.ts'
import { searchHits } from './search.ts'

test('settings search finds Router by the name of every agent the account may use, and by no other', () => {
  const labels = AGENT_IDS.map(id => AGENTS[id].label)
  const found = () => labels.filter(label => searchHits({ id: 'router', label: 'Router' }, text => text === label, true, () => true))
  update({ computers: [] })
  assert.deepEqual(found(), ['Claude Code', 'Codex'])
  update(s => ({ session: { ...s.session, openAgents: [...AGENT_IDS] } }))
  assert.deepEqual(found(), labels)
})
