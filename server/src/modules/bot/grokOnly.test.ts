import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { readiness } from './computers.ts'
import { chat, CLAUDE, CODEX } from './testing/chat.ts'

const GROK_BUILD = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const DAY = 24 * 60 * 60_000
const seen = (agents: (typeof CODEX & { problem?: string })[], over: object = {}) =>
  ({ name: 'Office Mac', os: 'Ubuntu 24.04', status: 'online' as const, lastSeenAt: '2026-12-16T10:00:00.000Z', pausedAt: null, agents, ...over })
const is = (...computers: ReturnType<typeof seen>[]): string => readiness(computers, false).is

test('any ready program but Claude Code makes a person one who has only another program', () => {
  for (const agents of [[CODEX], [GROK_BUILD], [CODEX, GROK_BUILD], [{ ...CODEX, problem: 'signed_out' }, GROK_BUILD]]) assert.equal(is(seen(agents)), 'other_only', agents.map(({ id }) => id).join())
})

test('a program that isn’t ready, or that stands beside Claude Code, doesn’t count as another program', () => {
  assert.equal(is(seen([{ ...GROK_BUILD, problem: 'signed_out' }])), 'off')
  assert.equal(is(seen([{ ...CLAUDE, model: null }, GROK_BUILD])), 'ready')
  assert.equal(is(seen([{ ...CLAUDE, model: null, problem: 'signed_out' }, GROK_BUILD])), 'off')
  assert.equal(is(), 'off')
})

test('with Grok Build only a message becomes work, and Legan says once a day what the conversation needs', async t => {
  const c = await chat(t, { grokBuild: 'open' })
  await c.computer('Office Mac', [GROK_BUILD])
  assert.equal(await c.handle.route(c.accountId, 'Hello'), 'needs_claude')
  await c.write('Hello')
  await c.write('Hello again')
  assert.deepEqual(await c.states(), [])
  const said = await c.said()
  assert.equal(said.length, 1)
  assert.match(said[0] ?? '', /Claude Code/)
  c.at(DAY)
  await c.write('Good morning')
  assert.deepEqual(await c.said(), said)
})

test('a person with only Grok Build is asked for Claude Code even when a colleague has it online', async t => {
  const c = await chat(t, { ownRuns: true, router: false, grokBuild: 'open' })
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  await c.computer('Home', [GROK_BUILD])
  await c.computer('Office', undefined, undefined, 'Ubuntu 24.04', other.accountId)
  assert.equal(await c.handle.route(c.accountId, 'Hello'), 'needs_claude')
})
