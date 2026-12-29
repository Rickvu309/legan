import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { NOT_HELD } from './reach.ts'
import { account, AGENTS, bench } from './testing/router.ts'

const GROK_BUILD = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const signIn = account('grok', null, { method: 'grok.com', fingerprint: 'b'.repeat(64) })

for (const router of [true, false]) test(`${router ? 'with the rule on' : 'with ROUTER=off'} Grok Build gets a person’s own work, and never work with text from someone else`, async () => {
  const s = await bench({ router, grokBuild: 'open' })
  await s.platform.db.query('alter table runs_runs drop constraint if exists runs_runs_agent_check')
  const desk = await s.computer('Desk')
  const beat = async (running: string[] = []) => (await s.poll(desk, [signIn], running, [...AGENTS, GROK_BUILD], { version: LIST.grok.runsFrom })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await beat()
  const withGrok = router ? { pick: { agent: 'grok' as const, chosen: true as const } } : { agent: 'grok' as const }
  const collection: string = 'issues'
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', op: 'put', collection, id: 'MAIL', data: { title: 'From a client', outside: true } }])

  const own = await s.start(withGrok)
  assert.deepEqual((await beat()).map(run => [run.id, run.agent]), [[own.id, 'grok']], 'this computer can run Grok Build')

  const sent = await s.start({ ...withGrok, issueId: 'MAIL' })
  const ended = await s.run(sent.id)
  assert.deepEqual([ended.agent, ended.mode, ended.state, ended.reason], ['grok', 'outside', 'failed', NOT_HELD.reason])

  const waiting = await s.start({ issueId: 'MAIL' })
  await s.platform.db.query("update runs_runs set agent = 'grok', source = null, bound = case when bound is null then null else bound || jsonb_build_object('agent', 'grok', 'source', null) end where id = $1", [waiting.id])
  assert.deepEqual(await beat([own.id]), [])
  const kept = await s.run(waiting.id)
  assert.deepEqual([kept.agent, kept.state, kept.reason], ['grok', 'failed', NOT_HELD.reason])
})
