import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { answerTools, tool, type Module, type RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { subagents } from './index.ts'
import { AT_ONCE, PER_REQUEST } from './limits.ts'
import { bench, type Bench } from './testing/bench.ts'

const ROUNDS = 10

const starter: Module = {
  name: 'starter',
  migrations: NO_MIGRATIONS,
  start(_platform, needs) {
    const path = '/starter/tools'
    const handle = needs(subagents)
    const held = new Map<string, Parameters<typeof handle.start>>()
    const start = (token: string) => tool('start_part', 'Start a part.', {
      reads: false,
      input: z.strictObject({ key: z.string() }),
      async use({ key }) {
        const [person, ask] = held.get(token)!
        const answer = await handle.start(person, { ...ask, key })
        return answer.ok ? 'started' : answer.reason
      },
    })
    needs(runs).tools(async (_tx, run) => {
      const token = `part_${run.runId.replaceAll('-', '')}`
      held.set(token, [run.accountId, { run: run.runId, key: '', title: 'Part', task: 'Read it' }])
      return { path: `/api${path}`, token, allow: ['mcp__legan__start_part'] }
    }, { path: `/api${path}`, tools: [start('').listed] })
    return {
      routes: app => void app.all(path, async c => {
        const reply = await answerTools(await c.req.text(), [start(c.req.header('authorization')!.slice('Bearer '.length))])
        return reply ? c.json(reply) : c.body(null, 202)
      }),
    }
  },
}

async function use(s: Bench, { tools }: RunSpec, name: string, input: object): Promise<string> {
  assert.equal(tools?.path, '/api/runs/tools')
  const res = await s.call(tools.path, tools.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } })
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { result: { content: [{ text: string }] } }).result.content[0].text
}

for (const agent of ['codex', 'grok'] as const) {
  for (const { name, limit, reason } of [{ name: 'three at once', limit: AT_ONCE, reason: 'too_many_now' }, { name: 'ten for one request', limit: PER_REQUEST, reason: 'too_many_for_request' }]) test(`two calls of ${agent} at one moment with the key of one work never pass the limit of ${name}`, async () => {
    const s = await bench({ modules: [starter] })
    for (let round = 0; round < ROUNDS; round++) {
      const main = await s.main({ pick: { agent, chosen: true } })
      assert.equal(main.agent, agent)
      if (limit === PER_REQUEST) await s.platform.db.query(
        `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
         select $1, 'earlier', $2 || n, $1, $2, $2, 'sub-' || n, $2 || n, 'Part', false, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, limit - 1])
      else for (let i = 1; i < limit; i++) assert.equal(await use(s, main, 'start_part', { key: `before-${i}` }), 'started')
      const answers = await Promise.all(['one', 'two'].map(key => use(s, main, 'start_part', { key })))
      assert.deepEqual(answers.toSorted(), ['started', reason].toSorted())
      assert.equal((await s.platform.db.query('select 1 from subagents_starts where main_run = $1', [main.id])).rows.length, limit)
      for (const id of await s.going()) await s.runs.stop(s.me, id as RunId)
      await s.runs.stop(s.me, main.id)
      await s.report(main, [{ type: 'stopped' }])
    }
  })

  test(`two chats that ${agent} reads at one moment are both kept with the one work that read them`, async () => {
    const s = await bench({ modules: [starter] })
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
