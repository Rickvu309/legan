import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { AgentActor } from './actor.ts'
import { createSuggestions, type Place } from './suggestions.ts'
import { setupAgent } from './testing/agent.ts'
import { connect } from './testing/caller.ts'
import { withHandle } from './testing/handle.ts'

const TOO_MANY = { status: 422, code: 'too_many_suggestions' }

async function desk(t: TestContext) {
  const s = await withHandle(t, setupAgent)
  const home: AccountId = s.person.accountId
  const link = await connect(s.platform, home)
  const suggestions = createSuggestions({ platform: s.platform, records: s.records, store: s.store })
  const chat = (session: string): Place => ({ accountId: home, project: 'portal', session, run: `run of ${session}` })
  const inChat = (session: string, n: number) => s.platform.db.tx((tx: Tx) => suggestions.suggestRecord(tx, chat(session), 'requirement', { title: `Chat ${n}`, body: [], criteria: [] }, 'Why', null))
  let asks = 0
  const ask = (by: AgentActor, n: number, more: { project?: string; replaces?: string } = {}) => s.handle.suggest.record(by, { requestId: `ask-${++asks}`, project: 'portal', kind: 'requirement', title: `Agent ${n}`, body: [], why: 'Why', ...more })
  return { ...s, ...link, home, inChat, ask }
}

test('sixty new records may wait for each connection, over all its projects, and for each chat, and none of them counts for another', async t => {
  const s = await desk(t)
  await s.records.mutate<string>(s.home, 'browser', [{ mutationId: 'later', collection: 'projects', id: 'later', op: 'put', data: { name: 'Later', team: null, members: [] } }])
  const made: string[] = []
  for (let n = 0; n < 60; n++) made.push((await s.ask(s.agentOf(), n, n % 2 ? {} : { project: 'later' })).suggestion)
  await assert.rejects(s.ask(s.agentOf(), 60), TOO_MANY)
  await assert.rejects(s.ask(s.agentOf(), 60, { project: 'later' }), TOO_MANY)
  assert.equal((await s.ask(s.agentOf(), 60, { replaces: made[1]! })).suggestion, made[1])
  await s.ask(s.agentOf('two'), 0)
  for (let n = 0; n < 60; n++) await s.inChat('chat', n)
  await assert.rejects(s.inChat('chat', 60), TOO_MANY)
  await s.inChat('other', 0)
  await s.ask(s.agentOf('two'), 1)
  await s.handle.suggest.takeBack(s.agentOf(), made[0]!, { requestId: 'back' })
  await s.ask(s.agentOf(), 60)
})

test('one suggestion changes at most four hundred paragraphs, also over two calls of a connection', async t => {
  const s = await desk(t)
  const body = (from: number, count: number) => Array.from({ length: count }, (_, n) => ({ id: `n${from + n}`, type: 'p' as const, text: `New ${from + n}` }))
  const mark = async () => s.platform.db.tx(async tx => (await s.handle.read.requirement(tx, s.agentOf(), s.requirementId))!.mark)
  const criteria = Array.from({ length: 50 }, (_, n) => `Criterion ${n}`)
  const ask = async (requestId: string, more: object) => s.handle.suggest.text(s.agentOf(), s.requirementId, { requestId, kind: 'requirement', mark: await mark(), why: 'Why', ...more })
  await assert.rejects(ask('many', { body: body(0, 401) }), { status: 422, code: 'too_many_changes' })
  await ask('criteria', { criteria })
  await assert.rejects(ask('body', { body: body(0, 380) }), { status: 422, code: 'too_many_changes' })
  await ask('fits', { body: body(0, 300) })
})

test('the database keeps who made a suggestion as a chat with its run or as a connection, never both and never neither', async t => {
  const s = await desk(t)
  const [{ id: chat }, { suggestion: agent }] = [await s.inChat('chat', 0), await s.ask(s.agentOf(), 0)]
  const { rows } = await s.platform.db.query('select suggestion, session_id, run_id, connection_id from factory_suggestion_owners where account_id = $1', [s.home])
  assert.deepEqual(new Map(rows.map(({ suggestion, ...owner }) => [suggestion, owner])), new Map<string, object>([
    [chat, { session_id: 'chat', run_id: 'run of chat', connection_id: null }],
    [agent, { session_id: null, run_id: null, connection_id: 'one' }],
  ]))
  for (const owner of [[null, null, null], ['chat', null, null], [null, 'run', null], ['chat', 'run', 'one'], ['chat', null, 'one']]) {
    await assert.rejects(s.platform.db.query('insert into factory_suggestion_owners (account_id, suggestion, session_id, run_id, connection_id) values ($1, $2, $3, $4, $5)', [s.home, 'sug_x', ...owner]), /check constraint/, JSON.stringify(owner))
  }
})
