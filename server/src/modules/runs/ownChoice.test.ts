import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { asksFirst, type TakenPick } from './ownChoice.ts'
import { bench } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const CODEX: TakenPick = { agent: 'codex' }
const KEPT: TakenPick = { ...CODEX, kept: true }
const [me, colleague] = [newAccount(), newAccount()]
const unread: Queryable = { query: () => assert.fail('nothing has to be read for this') }
const nothing = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Queryable

function codexByChoice(t: TestContext) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
}

const reasonOf = async (q: Queryable, person: AccountId, settings: unknown, pick: TakenPick | null, agent: AgentId | null = 'codex') =>
  (await asksFirst(q, { accountId: me, person, settings }, agent, pick))?.reason ?? null

test('an agent that nobody has to choose first, and one Legan does not know, are never asked about, and nothing is read', async () => {
  for (const agent of ['claude', 'codex', 'third', null] as (AgentId | null)[]) for (const pick of [KEPT, null]) assert.equal(await reasonOf(unread, colleague, null, pick, agent), null)
})

test('what the person chooses now counts at once, and nothing is read', async t => {
  codexByChoice(t)
  assert.equal(await reasonOf(unread, colleague, null, CODEX), null)
})

test('a kept value, and an agent that comes without a choice, ask a person who never chose it', async t => {
  codexByChoice(t)
  for (const pick of [KEPT, null]) assert.equal(await reasonOf(nothing, me, { agent: 'claude', routes: { chat: { agent: 'claude' } } }, pick), 'agent_not_chosen')
  assert.match((await asksFirst(nothing, { accountId: me, person: me, settings: null }, 'codex', KEPT))?.text ?? '', /^Somebody else chose Codex for this\. .*\.$/)
})

test('the default agent and a saved setting count for the person they belong to, and for no colleague', async t => {
  codexByChoice(t)
  for (const settings of [{ agent: 'codex' }, { agent: 'claude', routes: { document: { agent: 'codex', source: null, model: null } } }]) {
    assert.equal(await reasonOf(unread, me, settings, KEPT), null)
    assert.equal(await reasonOf(nothing, colleague, settings, KEPT), 'agent_not_chosen')
  }
})

test('settings of another shape count as no choice', async t => {
  codexByChoice(t)
  for (const settings of [null, undefined, 'codex', [], { agent: 7 }, { routes: 'codex' }, { routes: { chat: null, build: 'codex' } }]) assert.equal(await reasonOf(nothing, me, settings, KEPT), 'agent_not_chosen')
})

test('earlier work with the agent counts for the person who started it, in that workspace only', async t => {
  codexByChoice(t)
  const s = await bench()
  const { accountId } = s.person
  await s.computer('Desk')
  await s.start({ startedBy: accountId, pick: { agent: 'claude' } })
  const asked = async (workspace: AccountId, person: AccountId) => (await asksFirst(s.platform.db, { accountId: workspace, person, settings: null }, 'codex', KEPT))?.reason ?? null
  assert.equal(await asked(accountId, accountId), 'agent_not_chosen', 'work with another agent is no choice of this one')
  await s.start({ startedBy: accountId, pick: CODEX })
  assert.deepEqual([await asked(accountId, accountId), await asked(accountId, colleague), await asked(colleague, accountId)], [null, 'agent_not_chosen', 'agent_not_chosen'])
})
