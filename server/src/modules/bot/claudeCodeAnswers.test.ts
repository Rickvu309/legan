import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashOf } from './pages.ts'
import { answersWhen, readiness } from './computers.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347' }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3' }
const on = (agents: unknown[], more: object = {}) => ({ name: 'Desk', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: null, pausedAt: null, agents, ...more }) as never

const until = (state: string, computer: string | null = 'Desk', guest?: true) => answersWhen({ state, computer, ...(guest && { guest }) }, [], false)?.until
const is = (...computers: never[]) => { const seen = readiness(computers, false); return seen.is === 'off' ? seen.until : seen.is }

test('the conversation tells a person with Claude Code when it answers, in the same words for each wait', () => {
  assert.deepEqual(['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'signed_out', 'expired', 'changed', 'disconnected', 'choose'].map(state => until(state)), [
    'Desk is on',
    'Desk is no longer paused',
    'Claude Code is ready on Desk',
    'Claude Code is ready on Desk',
    'Claude Code is up to date on Desk',
    'Legan on Desk has updated itself. It does that when it is idle',
    'you sign in to Claude Code on Desk',
    'you sign in to Claude Code again on Desk',
    'you connect Claude Code on Desk in Router',
    'you connect Claude Code on Desk in Router',
    'you choose your default computer in Router',
  ])
  assert.equal(until('windows'), 'Claude Code is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows')
  assert.equal(until('only_by_choice'), 'Claude Code is ready on one of your computers')
  assert.equal(until('only_by_choice', 'Mira', true), 'you sign in to Claude Code on one of your computers, or choose Mira’s hub for the conversation in Router')
  assert.equal(until('no_place', null), 'a computer with Claude Code is connected in Router')
})

test('a computer with Claude Code is ready, off or paused, whatever else is on it', () => {
  assert.equal(is(on([CODEX])), 'other_only')
  for (const others of [[], [CODEX]]) {
    assert.equal(is(on([CLAUDE, ...others])), 'ready')
    assert.equal(is(on([{ ...CLAUDE, problem: 'signed_out' }, ...others])), 'Claude Code is ready on Desk')
    assert.equal(is(on([CLAUDE, ...others], { pausedAt: '2026-12-16T10:00:00.000Z' })), 'Desk is no longer paused')
    assert.equal(is(on([CLAUDE, ...others], { status: 'offline' })), 'Desk is on')
  }
  assert.equal(is(on([CLAUDE], { status: 'offline', name: 'Home' }), on([CODEX])), 'Home is on')
  assert.equal(is(on([CLAUDE], { os: 'Windows 11' })), 'Claude Code is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows')
})

const wait = (state: string, needsCommand?: true) => answersWhen({ state, computer: 'Desk', ...(needsCommand && { needsCommand }) }, [], false)

test('the wait for an update that needs a command is another one, and every other wait keeps the key it had', () => {
  const key = `waits:runner_outdated:${hashOf('Desk')}`
  assert.equal(wait('runner_outdated')?.about, key)
  assert.deepEqual([wait('runner_outdated', true)?.about, wait('runner_outdated', true)?.until], [`${key}:command`, 'Legan on Desk is updated. The computer’s page in Legan shows the command for it'])
  assert.equal(wait('offline', true)?.about, `waits:offline:${hashOf('Desk')}`)
})
