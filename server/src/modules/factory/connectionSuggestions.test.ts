import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { AgentActor } from './actor.ts'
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

import { readFileSync } from 'node:fs'
import { untilWaiting } from '../../platform/testing/index.ts'

test('an earlier save completes while adding the columns', async t => {
  const s = await desk(t)
  const sql = readFileSync(new URL('./migrations/025_agent_steps.sql', import.meta.url), 'utf8')
  const { db } = s.platform
  await db.query('alter table factory_revisions drop column agent, drop column text_by, drop column approved; alter table factory_versions drop column agent, drop column text_by, drop column accepted_by')
  await db.query("insert into factory_revisions select account_id, object_id, g, kind, project, key, title, body, criteria, requirements, mark, cause, by, at, outside from factory_revisions cross join generate_series(10,10009) g where n = 1")
  await db.query("insert into factory_versions (account_id, object_id, n, kind, title, body, criteria, mark, bytes, reason, by, opened_at, at) select account_id, object_id, n, kind, title, body, criteria, mark, 100, 'saved', by, at, at from factory_revisions where n >= 10")
  let pending: Promise<unknown> | undefined
  const saved = await db.tx(async tx => {
    await tx.query("set local deadlock_timeout = '150ms'")
    await tx.query('select n from factory_versions where account_id = $1 and object_id = $2 order by n desc limit 1', [s.home, s.requirementId])
    pending = db.tx(async other => {
      await other.query("set local deadlock_timeout = '1s'")
      await other.query(sql)
    })
    pending.catch(() => {})
    await untilWaiting(s.platform, 1)
    await tx.query('select n from factory_revisions where account_id = $1 and object_id = $2 order by n desc limit 1', [s.home, s.requirementId])
    return 'saved'
  }).catch((error: { code: string }) => error.code)
  await pending
  assert.equal(saved, 'saved')
})
