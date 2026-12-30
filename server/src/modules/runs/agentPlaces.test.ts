import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, SourceComputer, SourcePlace, WorkKind } from '../../../../shared/index.ts'
import type { Computer } from '../machines/index.ts'
import { holdsByList } from './holders.ts'
import { refusesOutside } from './reach.ts'
import { readElsewhere } from './read.ts'
import { decide } from './rule.ts'
import { settingFor } from './setting.ts'
import { bench } from './testing/router.ts'
import { ownTokens } from './tokens.ts'
import { readyForTurn } from './turn.ts'
import { saysWaiting } from './waits.ts'

const ASKED = ['claude', 'codex', undefined, 'third'] as unknown as readonly AgentId[]
const answers = <T>(place: (agent: AgentId) => T): T[] => ASKED.map(place)
const total = (fresh: number, model = 'one') => ({ [model]: { fresh, cached: 0, written: 0, output: 1 } })
const outside = (agent: AgentId) => settingFor('chat', { agent }, holdsByList).agent
const told = (decision: ReturnType<typeof decide>) => ('refused' in decision ? decision.refused : decision.reason)
const ONE_AGENT_ONLY: readonly WorkKind[] = ['thread', 'factory_chat', 'test']

const ME = 'acct_me'
const REPO = 'github.com/example/shop'
const computers: SourceComputer[] = [{ id: 'laptop', name: 'Laptop', owner: ME, state: 'ready', repositories: [REPO] }]
const place = (agent: AgentId): SourcePlace => ({ source: `${agent}/mark/one`, own: 'agac_1/1', agent, label: 'm•••@e•••.com', machine: 'laptop', machineName: 'Laptop', owner: ME, state: 'ready', on: true, shares: false })
const said = (agent: AgentId) => saysWaiting({ state: 'no_place', computer: null }, { kind: 'chat', agent, source: 'claude/hub/one', computers }).text

test('the Bot’s conversation, a Factory chat and a test take a setting, an earlier run or a pick of Claude Code only', () => {
  for (const kind of ONE_AGENT_ONLY) {
    const at = kind === 'test' ? 'build' : kind
    assert.deepEqual(answers(agent => settingFor(kind, { agent: 'codex', routes: { [at]: { agent, source: `${agent}/mark/one`, model: null } } }).source), ['claude/mark/one', null, null, null], kind)
    assert.deepEqual(answers(agent => settingFor(kind, { agent }).agent), ['claude', 'claude', 'claude', 'claude'], kind)
    const setting = { agent: 'claude', source: null, model: null } as const
    const facts = { places: [place('claude'), place('codex'), place('third' as AgentId)], computers, home: 'laptop', starter: ME }
    assert.deepEqual(answers(agent => told(decide({ kind, setting, earlier: { agent, source: `${agent}/mark/one`, model: null, machine: 'laptop' } }, facts))), ['continues', 'default_agent', 'default_agent', 'default_agent'], kind)
    assert.deepEqual(answers(agent => told(decide({ kind, setting, pick: { agent } }, facts))), ['picked', 'needs_claude', 'source_unknown', 'agent_unknown'], kind)
  }
})

test('work with a file or text from someone else goes to Claude Code only', () => {
  assert.deepEqual(answers(agent => refusesOutside({ work: null, mode: 'outside', agent }, holdsByList)), [false, true, true, true])
  assert.deepEqual(answers(agent => refusesOutside({ work: null, mode: 'work', agent }, holdsByList)), [false, false, false, false])
  assert.deepEqual(answers(outside), ['claude', 'claude', 'claude', 'third'], 'work for an agent that is not listed waits, and is not given to another')
})

test('a computer answers the Bot’s conversation when Claude Code is ready there', () => {
  assert.deepEqual(answers(id => readyForTurn({ status: 'online', pausedAt: null, agents: [{ id, name: id, version: '99.0.0' }] } as unknown as Computer, 'claude')), [true, false, false, false])
})

test('a repository for a Factory chat is read where the agent of the chat is ready', () => {
  assert.deepEqual(answers(agent => readElsewhere(REPO, { computers, places: [place(agent)] }, ME, 'claude').reason), ['elsewhere', 'computer_not_ready', 'computer_not_ready', 'computer_not_ready'])
  assert.deepEqual(answers(agent => readElsewhere(REPO, { computers, places: [place(agent)] }, ME, 'codex').reason), ['computer_not_ready', 'elsewhere', 'computer_not_ready', 'computer_not_ready'])
})

test('the tokens of a conversation that goes on are counted the way its agent tells them, and not at all for an agent that is not listed', () => {
  const before = [{ began: true, finished: true, cost: null, total: { ...total(100), ...total(50, 'two') } }]
  const fresh = (agent: AgentId, reported: ReturnType<typeof total>) => {
    const own = ownTokens({ total: reported }, { agent, resumed: true, before })
    return own && Object.values(own)[0]?.fresh
  }
  assert.deepEqual(answers(agent => fresh(agent, { ...total(400), one: { fresh: 400, cached: 0, written: 0, output: 9 } })), [400, 250, null, null])
})

test('a run that waits for a hub says that its agent can’t use one', () => {
  assert.deepEqual([said('claude'), said('codex'), said('third' as AgentId)], [
    'The hub this work was sent to can’t be used for Claude Code now. Choose where it runs, then send it again.',
    'Codex can’t use a hub yet. Choose another account for it, then send this again.',
    'third can’t use a hub yet. Choose another account for it, then send this again.',
  ])
})

test('the API starts a run for a listed agent only', async () => {
  const s = await bench()
  await s.computer('Laptop')
  const started = (agent: string | undefined, more: object = agent ? { pick: { agent } } : {}) => s.post('/api/runs', { sessionId: `ses-${agent}`, message: 'Do it', agent, ...more })
  const [claude, codex, missing, third] = [await started('claude'), await started('codex'), await started(undefined), await started('third')]
  assert.deepEqual([claude, codex, missing].map(({ status, body }) => [status, body.run.agent]), [[200, 'claude'], [200, 'codex'], [200, 'claude']])
  assert.deepEqual([third.status, (await started('third', {})).status, (await started(undefined, { pick: { agent: 'third' } })).status], [400, 400, 400])
})
