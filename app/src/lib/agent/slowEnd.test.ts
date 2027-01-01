import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentId, Computer } from '../../../../shared/index.ts'
import { slowEnd } from './slowEnd.ts'

type Seen = Parameters<typeof slowEnd>[0]
const on = (version: string, more: Partial<Seen> = {}, id: AgentId = 'codex'): Seen => ({ os: 'Ubuntu 24.04', runnerVersion: '0.3.0', agents: [{ id, name: id, version, model: null }], ...more })
const shows = (computer: Seen, id: AgentId = 'codex', toolsOn = true) => slowEnd(computer, id, toolsOn)?.version ?? null

test('the versions of Codex that end slowly on Linux are named, and no other', () => {
  for (const version of ['0.173.0', '0.176.1', '0.177.3', '0.177.4']) assert.equal(shows(on(version)), version)
  for (const version of ['0.139.0', '0.172.9', '0.178.0', '0.180.0', '1.0.0', 'unknown']) assert.equal(shows(on(version)), null, version)
  assert.deepEqual(slowEnd(on('0.177.3'), 'codex', true), { version: '0.177.3', seconds: 2, fixed: '0.178.0' })
})

test('nothing is said where Codex gets none of Legan’s tools', () => {
  assert.equal(shows(on('0.177.3'), 'codex', false), null)
  for (const os of ['macOS 16.2', 'Windows 11', 'Darwin 25.1', 'FreeBSD 15', '']) assert.equal(shows(on('0.177.3', { os })), null, os)
  assert.equal(shows(on('0.177.3', { runnerVersion: '0.2.220' })), null)
  assert.equal(shows(on('0.177.3', { runnerVersion: '0.2.221' })), '0.177.3')
  assert.equal(shows(on('0.177.3', { runnerVersion: null })), null)
})

test('nothing is said when Codex can’t work there, isn’t there, or for another agent', () => {
  const agents: Computer['agents'] = [{ id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' }]
  assert.equal(shows(on('0.177.3', { agents })), null)
  assert.equal(shows(on('0.177.3', { agents: [] })), null)
  assert.equal(shows(on('2.1.347', {}, 'claude'), 'claude'), null)
})
