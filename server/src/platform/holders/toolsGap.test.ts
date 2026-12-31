import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS } from '../agents/agentList.ts'
import { toolsGapAt } from './toolsGap.ts'

const LINUX = { os: 'Ubuntu 24.04', runnerVersion: '99.0.0', version: '99.0.0' }

test('every agent on the list says from which versions and systems it gets Legan’s tools, or that it gets none', () => {
  for (const agent of AGENT_IDS) {
    const from = AGENTS[agent].toolsFrom
    if (!from) {
      assert.deepEqual(toolsGapAt(agent, LINUX), { needs: 'other_agent' }, agent)
      continue
    }
    assert.equal(toolsGapAt(agent, { ...LINUX, runnerVersion: from.legan, version: from.agent }), null, agent)
    assert.deepEqual(toolsGapAt(agent, { ...LINUX, runnerVersion: '0.2.1' }), { needs: 'legan', version: from.legan }, agent)
    for (const version of ['0.0.1', null]) assert.deepEqual(toolsGapAt(agent, { ...LINUX, version }), { needs: 'agent', version: from.agent, has: version }, agent)
    assert.notEqual(AGENTS[agent].toolPrefix, null, agent)
  }
})

test('on macOS an agent needs the oldest version that Legan starts there', () => {
  const mac = { ...LINUX, os: 'macOS 15.2' }
  assert.deepEqual(toolsGapAt('codex', { ...mac, version: '0.140.0' }), { needs: 'agent', version: '0.156.0', has: '0.140.0' })
  assert.equal(toolsGapAt('codex', { ...mac, version: '0.156.0' }), null)
  assert.equal(toolsGapAt('codex', { ...LINUX, version: '0.140.0' }), null)
})

test('a system that Legan does not know gets no tools, and every Linux by its own name is known', () => {
  for (const agent of ['claude', 'codex']) {
    for (const os of [null, '', ' ', 'freebsd', 'FreeBSD 14', 'openbsd', 'sunos', 'aix', 'android']) assert.equal(toolsGapAt(agent, { ...LINUX, os })?.needs, 'system', `${agent} ${os}`)
    for (const os of ['Linux', 'Arch Linux', 'Debian GNU/Linux 12 (bookworm)', 'NixOS 24.05 (Uakari)', 'Pop!_OS 22.04 LTS', 'Void']) assert.equal(toolsGapAt(agent, { ...LINUX, os }), null, `${agent} ${os}`)
  }
})

test('Codex gets no tools on Windows, and an unknown computer or agent gets none', () => {
  assert.deepEqual(toolsGapAt('codex', { ...LINUX, os: 'Windows 11' }), { needs: 'system', has: 'Windows', systems: ['Linux', 'macOS'] })
  assert.equal(toolsGapAt('claude', { ...LINUX, os: 'Windows 11' }), null)
  assert.equal(toolsGapAt('claude', { ...LINUX, os: null })?.needs, 'system')
  assert.deepEqual(toolsGapAt('someone', LINUX), { needs: 'other_agent' })
})
