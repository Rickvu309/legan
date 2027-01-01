import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { answersWhen, readiness, toTalk } from './computers.ts'

const until = (guest?: true, state = 'hub_off') => answersWhen({ state, computer: 'Mira', ...(guest && { guest }) }, [], false)?.until

test('a turn that waits for a hub names its computer, or the person whose hub it is', () => {
  assert.equal(until(), 'the hub on Mira answers')
  assert.equal(until(true), 'Mira’s hub answers')
  assert.equal(until(true, 'hub_limit'), 'your limit on Mira’s hub starts again')
})

test('a turn that nothing of the person’s own can take offers another person’s hub', () => {
  assert.equal(answersWhen({ state: 'only_by_choice', computer: 'Mira', guest: true }, [], false)?.until, 'you sign in to Claude Code on one of your computers, or choose Mira’s hub for the conversation in Router')
})

const on = (name: string, ids: string[], more: object = {}) => ({ name, os: 'Ubuntu 24.04', status: 'online' as const, lastSeenAt: null, pausedAt: null, agents: ids.map(id => ({ id, name: id, version: '99.0.0', model: null })), ...more })

const waitsFor = (state: string, computer: string | null = 'Desk') => answersWhen({ agent: 'codex', state, computer }, [], false)?.until
const toConnect = (name: string) => `To talk with me here, connect a computer with ${name}. Until then, each message becomes a piece of work.`

test('the conversation waits for the agent it uses, and names it', () => {
  assert.deepEqual(['agent_not_ready', 'agent_outdated', 'signed_out', 'disconnected', 'only_by_choice'].map(state => waitsFor(state)), ['Codex is ready on Desk', 'Codex is up to date on Desk', 'you sign in to Codex on Desk', 'you connect Codex on Desk in Router', 'Codex is ready on one of your computers'])
  assert.equal(waitsFor('no_place', null), 'a computer with Codex is connected in Router')
  const both = [on('Desk', ['claude', 'codex'], { status: 'offline' }), on('Laptop', ['claude'])]
  assert.deepEqual([readiness(both, false, 'claude').is, readiness(both, false, 'codex')], ['ready', { is: 'off', until: 'Desk is on', since: null }])
})

test('a person without the agent of the conversation reads what to connect, or which agent that is ready to choose', t => {
  const says = (computers: ReturnType<typeof on>[], agent: AgentId = 'claude') => toTalk(readiness(computers, false, agent), agent)
  assert.equal(says([on('Desk', ['codex'])]), toConnect('Claude Code'))
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  assert.equal(says([on('Desk', ['codex'])]), 'Codex is ready on “Desk”. Choose it as your default agent to talk with me here. Until then, each message becomes a piece of work.')
  assert.equal(says([on('Desk', ['codex'], { status: 'offline' })]), toConnect('Claude Code'))
  assert.equal(says([], 'codex'), toConnect('Codex'))
})

test('an agent that a person has to choose is offered for the conversation, and never taken without that choice', t => {
  const only = [on('Desk', ['grok'])]
  assert.deepEqual(readiness(only, false), { is: 'other_only', choose: null })
  t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
  Object.assign(AGENTS.grok.can, { botConversation: true })
  assert.deepEqual(readiness(only, false), { is: 'other_only', choose: { agent: 'grok', computer: 'Desk' } })
  assert.equal(toTalk(readiness(only, false), 'claude'), 'Grok Build is ready on “Desk”. Choose it as your default agent to talk with me here. Until then, each message becomes a piece of work.')
  assert.equal(readiness(only, false, 'grok').is, 'ready')
})

const signInWait = (unnamed?: 'account' | 'key' | 'team' | 'organization' | 'unclear') => answersWhen({ agent: 'grok', state: 'agent_not_ready', computer: 'Desk', ...(unnamed && { unnamed }) }, [], false)

test('a turn that waits because Grok Build isn’t signed in with the person’s own account says to sign in with it, as a message of its own', () => {
  for (const unnamed of ['team', 'organization', 'unclear'] as const) assert.equal(signInWait(unnamed)?.until, 'you sign in to Grok Build on Desk with your own account')
  assert.deepEqual([signInWait('account')?.until, signInWait('key')?.until, signInWait()?.until], ['Grok Build on Desk tells Legan which account it uses. Check the sign-in there', 'you sign in to Grok Build on Desk with a grok.com account', 'Grok Build is ready on Desk'])
  assert.equal(new Set((['account', 'key', 'team', undefined] as const).map(unnamed => signInWait(unnamed)?.about)).size, 4)
  assert.deepEqual([signInWait('organization')?.about, signInWait('unclear')?.about], [signInWait('team')?.about, signInWait('team')?.about])
})

test('an answer that waits for a newer Legan names the computer that updates itself', () => {
  assert.equal(answersWhen({ agent: 'codex', state: 'runner_outdated', computer: 'Laptop' }, [], false)?.until, 'Legan on Laptop has updated itself. It does that when it is idle')
})
