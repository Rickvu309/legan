import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourcePick } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import type { Door } from './closedAgent.ts'
import { asksFirst } from './ownChoice.ts'
import { bench } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const TAKEN: SourcePick = { agent: 'codex' }
const CLICKED: SourcePick = { ...TAKEN, chosen: true }
const [me, colleague] = [newAccount(), newAccount()]
const unread: Queryable = { query: () => assert.fail('nothing has to be read for this') }
const door: Door = { openAgents: async () => () => true, agentClosed: () => assert.fail('nothing is closed here') }
const nothing = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Queryable

function codexByChoice(t: TestContext) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
}

const reasonOf = async (q: Queryable, person: AccountId, settings: unknown, pick: SourcePick | null, agent: AgentId | null = 'codex') =>
  (await asksFirst(q, { accountId: me, person, settings, door }, agent, pick))?.reason ?? null

test('an agent that nobody has to choose first, and one Legan does not know, are never asked about, and nothing is read', async () => {
  for (const agent of ['claude', 'codex', 'third', null] as (AgentId | null)[]) for (const pick of [TAKEN, null]) assert.equal(await reasonOf(unread, colleague, null, pick, agent), null)
})

test('what the person chooses now counts at once, and nothing is read', async t => {
  codexByChoice(t)
  assert.equal(await reasonOf(unread, colleague, null, CLICKED), null)
})

test('a value nobody marks as chosen now, and an agent that comes without a pick, ask a person who never chose it', async t => {
  codexByChoice(t)
  for (const pick of [TAKEN, null]) assert.equal(await reasonOf(nothing, me, { agent: 'claude', routes: { chat: { agent: 'claude' } } }, pick), 'agent_not_chosen')
  assert.equal((await asksFirst(nothing, { accountId: me, person: me, settings: null, door }, 'codex', TAKEN))?.text, 'Codex works only for people who chose it themselves. Choose Codex to use it here, or choose another agent.')
})

test('the default agent and a saved setting count for the person they belong to, and for no colleague', async t => {
  codexByChoice(t)
  for (const settings of [{ agent: 'codex' }, { agent: 'claude', routes: { document: { agent: 'codex', source: null, model: null } } }]) {
    assert.equal(await reasonOf(unread, me, settings, TAKEN), null)
    assert.equal(await reasonOf(nothing, colleague, settings, TAKEN), 'agent_not_chosen')
  }
})

test('the default for sub-agents counts for exactly what a row of Router counts for', async t => {
  codexByChoice(t)
  const closed: Door = { openAgents: async () => () => false, agentClosed: () => ({ reason: 'agent_not_open', error: 'Not open.' }) as unknown as ReturnType<Door['agentClosed']> }
  const values: unknown[] = [{ agent: 'codex' }, { agent: 'codex', source: 'codex/mark/written' }, { agent: 'claude' }, { source: 'codex/mark/written' }, { agent: 7 }, { on: true, not: ['codex'] }, 'codex', null, []]
  const seen = new Set<string | null>()
  for (const value of values) for (const person of [me, colleague]) for (const at of [door, closed]) {
    const reason = async (settings: object): Promise<string | null> => (await asksFirst(nothing, { accountId: me, person, settings: { agent: 'claude', ...settings }, door: at }, 'codex', TAKEN))?.reason ?? null
    const inRouter = await reason({ routes: { chat: value } })
    assert.equal(await reason({ subagents: value }), inRouter, JSON.stringify([value, person === me, at === door]))
    seen.add(inRouter)
  }
  assert.deepEqual([...seen].toSorted(), ['agent_not_chosen', 'agent_not_open', null])
})

test('settings of another shape count as no choice', async t => {
  codexByChoice(t)
  for (const settings of [null, undefined, 'codex', [], { agent: 7 }, { routes: 'codex' }, { routes: { chat: null, build: 'codex' } }]) assert.equal(await reasonOf(nothing, me, settings, TAKEN), 'agent_not_chosen')
})

test('earlier work with the agent counts for the person who started it, in that workspace only', async t => {
  codexByChoice(t)
  const s = await bench()
  const { accountId } = s.person
  await s.computer('Desk')
  await s.start({ startedBy: accountId, pick: { agent: 'claude' } })
  const asked = async (workspace: AccountId, person: AccountId) => (await asksFirst(s.platform.db, { accountId: workspace, person, settings: null, door }, 'codex', TAKEN))?.reason ?? null
  assert.equal(await asked(accountId, accountId), 'agent_not_chosen', 'work with another agent is no choice of this one')
  await s.start({ startedBy: accountId, pick: CLICKED })
  assert.deepEqual([await asked(accountId, accountId), await asked(accountId, colleague), await asked(colleague, accountId)], [null, 'agent_not_chosen', 'agent_not_chosen'])
})
