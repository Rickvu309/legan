import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import type { AgentActor } from './actor.ts'
import { markOf } from './revisions.ts'
import { createSuggestions, type Place } from './suggestions.ts'
import { setupAgent } from './testing/agent.ts'
import { connect } from './testing/caller.ts'
import { withHandle } from './testing/handle.ts'

const TOO_MANY = { status: 422, code: 'too_many_suggestions' }

const body = (from: number, count: number) => Array.from({ length: count }, (_, n) => ({ id: `n${from + n}`, type: 'p' as const, text: `New ${from + n}` }))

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

test('sixty new records may wait for each connection in each project and for each chat, and none of them counts for another', async t => {
  const s = await desk(t)
  await s.records.mutate<string>(s.home, 'browser', [{ mutationId: 'later', collection: 'projects', id: 'later', op: 'put', data: { name: 'Later', team: null, members: [] } }])
  const made: string[] = []
  for (let n = 0; n < 60; n++) made.push((await s.ask(s.agentOf(), n)).suggestion)
  await assert.rejects(s.ask(s.agentOf(), 60), TOO_MANY)
  await s.ask(s.agentOf(), 60, { project: 'later' })
  assert.equal((await s.ask(s.agentOf(), 60, { replaces: made[1]! })).suggestion, made[1])
  await s.ask(s.agentOf('two'), 0)
  for (let n = 0; n < 60; n++) await s.inChat('chat', n)
  await assert.rejects(s.inChat('chat', 60), TOO_MANY)
  await s.inChat('other', 0)
  await s.ask(s.agentOf('two'), 1)
  await s.handle.suggest.takeBack(s.agentOf(), made[0]!, { requestId: 'back' })
  await s.ask(s.agentOf(), 61)
})

test('one suggestion changes at most four hundred paragraphs, also over two calls of a connection', async t => {
  const s = await desk(t)
  const mark = async () => s.platform.db.tx(async tx => (await s.handle.read.requirement(tx, s.agentOf(), s.requirementId))!.mark)
  const criteria = Array.from({ length: 50 }, (_, n) => `Criterion ${n}`)
  const ask = async (requestId: string, more: object) => s.handle.suggest.text(s.agentOf(), s.requirementId, { requestId, kind: 'requirement', mark: await mark(), why: 'Why', ...more })
  await assert.rejects(ask('many', { body: body(0, 401) }), { status: 422, code: 'too_many_changes' })
  await ask('criteria', { criteria })
  await assert.rejects(ask('body', { body: body(0, 380) }), { status: 422, code: 'too_many_changes' })
  await ask('fits', { body: body(0, 300) })
})

test('the list of owners holds the suggestions of connections, and none of a chat', async t => {
  const s = await desk(t)
  await s.inChat('chat', 0)
  const { suggestion } = await s.ask(s.agentOf(), 0)
  const { rows } = await s.platform.db.query('select * from factory_suggestion_owners')
  assert.deepEqual(rows, [{ account_id: s.home, suggestion, connection_id: 'one' }])
})

test('a text that a person saves while an agent suggests is read first, so the agent is told to read it again', async t => {
  for (const kind of ['blueprint', 'workOrder'] as const) {
    const s = await desk(t)
    const id = s.blueprintId
    const mark = markOf(await s.readBlueprint())
    const { suggest } = s.handle
    const words = { requestId: 'ask', title: 'Send reminders in the morning', why: 'People read mail then.' }
    const asked = await s.platform.db.tx(async tx => {
      const [typed] = await s.records.mutate(s.page, 'browser', [{ mutationId: 'typing', collection: 'blueprints', id, op: 'patch', data: { title: 'Typed just now' } }], { tx })
      assert.equal(typed?.status, 'applied')
      const answer = Promise.allSettled([kind === 'blueprint' ? suggest.text(s.agentOf(), id, { ...words, kind, mark }) : suggest.record(s.agentOf(), { ...words, kind, blueprint: id, project: 'portal', body: [] })])
      await untilWaiting(s.platform, 1)
      return { answer }
    })
    const [answer] = await asked.answer
    assert.deepEqual([answer.status, answer.status === 'rejected' && (answer.reason as { code?: string }).code], ['rejected', kind === 'blueprint' ? 'record_changed' : 'blueprint_edited'])
    t.mock.restoreAll()
  }
})
