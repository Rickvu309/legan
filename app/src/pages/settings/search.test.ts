import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { startStore, update } from '../../lib/store.ts'
import { searchHits } from './search.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location

test('settings search finds Router by the name of every agent the account may use, and by no other', () => {
  const labels = AGENT_IDS.map(id => AGENTS[id].label)
  const found = () => labels.filter(label => searchHits({ id: 'router', label: 'Router' }, text => text === label, true, () => true))
  startStore([{ data: { computers: [] } }])
  assert.deepEqual(found(), ['Claude Code', 'Codex'])
  update(s => ({ session: { ...s.session, openAgents: [...AGENT_IDS] } }))
  assert.deepEqual(found(), labels)
  const mac: Computer = { id: 'mac', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false, agents: [] }
  update({ computers: [mac] })
  assert.deepEqual(found(), labels, 'Router says there that Grok Build needs Linux')
  update(s => ({ session: { ...s.session, openAgents: ['claude', 'codex'] } }))
  assert.deepEqual(found(), ['Claude Code', 'Codex'])
  update({ computers: [{ ...mac, os: 'Debian 13', agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }] })
  assert.deepEqual(found(), labels, 'a computer has it')
})
