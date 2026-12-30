import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentRun, Computer } from '../../../../shared/index.ts'
import { otherComputers } from './elsewhere.ts'

const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'Linux', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '1', model: null }], ...more,
})
const signIn = (machine: string, more: Partial<AgentAccount> = {}): AgentAccount => ({
  id: machine, machine, agent: 'claude', label: 'Plan', method: 'claude.ai', source: 'claude/mark/one', plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more,
})
const waits = { state: 'queued', requestedMachine: 'studio', work: null } as unknown as AgentRun
const studio = computer('studio', 'Studio Mac', { status: 'offline' })
const office = computer('office', 'Máy của Ánh')
const names = (computers: Computer[], agentAccounts: AgentAccount[], run = waits, source: string | null = 'claude/mark/one', answered: string | null = null) => otherComputers(run, source, { computers, agentAccounts, answered }).map(({ name }) => name)

test('waiting work can go to each other computer that has its account ready', () => {
  assert.deepEqual(names([studio, office], [signIn('studio'), signIn('office')]), ['Máy của Ánh'])
  assert.deepEqual(names([{ ...studio, status: 'online' }, office], [signIn('studio'), signIn('office')]), ['Máy của Ánh'])
})

test('a computer that can’t take the work is not offered for it', () => {
  const accounts = [signIn('studio'), signIn('office')]
  for (const more of [{ status: 'offline' }, { pausedAt: '2027-01-05T09:00:00.000Z' }, { os: 'Windows 11' }, { agents: [{ id: 'claude', name: 'Claude Code', version: '1', model: null, problem: 'outdated' }] }] as Partial<Computer>[]) {
    assert.deepEqual(names([studio, { ...office, ...more }], accounts), [], JSON.stringify(more))
  }
  assert.deepEqual(names([studio, office], [signIn('studio'), signIn('office', { state: 'signed_out' })]), [])
  assert.deepEqual(names([studio, office], [signIn('studio'), signIn('office', { source: 'claude/mark/two' })]), [])
})

test('work that waits in line without a computer of its own is not offered the one it waits for', () => {
  const both = [{ ...studio, status: 'online' as const }, office]
  const accounts = [signIn('studio'), signIn('office')]
  const line = { ...waits, requestedMachine: null }
  assert.deepEqual(names(both, accounts, line, 'claude/mark/one', 'office'), ['Studio Mac'])
  assert.deepEqual(names(both, accounts, line, 'claude/mark/one', null), [])
  assert.deepEqual(names(both, accounts, waits, 'claude/mark/one', 'office'), ['Máy của Ánh'])
})

test('a build, work that already runs and work without an account get no other computer', () => {
  const accounts = [signIn('studio'), signIn('office')]
  assert.deepEqual(names([studio, office], accounts, { ...waits, work: { action: 'build' } } as unknown as AgentRun), [])
  assert.deepEqual(names([studio, office], accounts, { ...waits, state: 'running' }), [])
  assert.deepEqual(names([studio, office], accounts, waits, null), [])
})

test('two computers with the same name are told apart', () => {
  const twins = [computer('a', 'Office'), computer('b', 'Office')]
  assert.equal(new Set(names([studio, ...twins], ['studio', 'a', 'b'].map(id => signIn(id)))).size, 2)
})
