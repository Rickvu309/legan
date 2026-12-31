import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { AT_ONCE, PER_REQUEST } from './limits.ts'
import { bench, type Bench } from './testing/bench.ts'

const ROUNDS = 10

async function use(s: Bench, { tools }: RunSpec, name: string, input: object): Promise<string> {
  assert.ok(tools)
  const res = await s.call(tools.path, tools.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } })
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { result: { content: [{ text: string }] } }).result.content[0].text
}
const start = (s: Bench, main: RunSpec, key: string) => use(s, main, 'start_subagent', { subagents: [{ key, title: 'Part', task: 'Read it' }] })
const STARTED = /^Started 1 of 1/

for (const agent of ['codex', 'grok'] as const) {
  for (const { name, limit, refusal } of [{ name: 'three at once', limit: AT_ONCE, refusal: /already has 3 sub-agents at work/ }, { name: 'ten for one request', limit: PER_REQUEST, refusal: /already started 10 sub-agents/ }]) test(`two calls of ${agent} at one moment with the key of one work never pass the limit of ${name}`, async t => {
    const all = AGENTS[agent].can
    t.after(() => Object.assign(AGENTS[agent], { can: all }))
    Object.assign(AGENTS[agent], { can: { ...all, runsSubagents: true } })
    const s = await bench()
    for (let round = 0; round < ROUNDS; round++) {
      const main = await s.main({ pick: { agent, chosen: true } })
      assert.equal(main.agent, agent)
      if (limit === PER_REQUEST) await s.platform.db.query(
        `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
         select $1, 'earlier', $2 || n, $1, $2, $2, 'sub-' || n, $2 || n, 'Part', false, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, limit - 1])
      else for (let i = 1; i < limit; i++) assert.match(await start(s, main, `before-${i}`), STARTED)
      const answers = await Promise.all(['one', 'two'].map(key => start(s, main, key)))
      assert.deepEqual([STARTED, refusal].map(said => answers.filter(answer => said.test(answer)).length), [1, 1], answers.join('\n'))
      assert.equal((await s.platform.db.query('select 1 from subagents_starts where main_run = $1', [main.id])).rows.length, limit)
      for (const id of await s.going()) await s.runs.stop(s.me, id as RunId)
      await s.runs.stop(s.me, main.id)
      await s.report(main, [{ type: 'stopped' }])
    }
  })

  test(`two chats that ${agent} reads at one moment are both kept with the one work that read them`, async () => {
    const s = await bench()
    const read: string[] = []
    for (const words of ['prices', 'lunch']) {
      const spec = await s.main({ message: `Tell me about ${words}` })
      await s.done(spec, { text: `The answer about ${words}.` })
      read.push(spec.sessionId)
    }
    const main = await s.main({ pick: { agent, chosen: true } })
    const answers = await Promise.all(read.map(session => use(s, main, 'read_chat', { chat: s.runs.search.nameOf(session) })))
    for (const [i, words] of ['prices', 'lunch'].entries()) assert.match(answers[i]!, new RegExp(`The answer about ${words}\\.`))
    const kept = (await s.records.get(s.me, 'agentSessions', main.sessionId))?.data?.['runs'] as { chats?: string[] }[]
    assert.deepEqual(kept.at(-1)?.chats?.toSorted(), read.toSorted())
  })
}
