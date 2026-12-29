import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { chat, CLAUDE } from './testing/chat.ts'

const GROK = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const TOOLS = ['find_work', 'read_work', 'find_messages', 'start_work', 'continue_work', 'save_fact']

for (const agent of ['claude', 'grok'] as const) test(`the Bot grants the same six tools to the runner for ${AGENTS[agent].name}`, async t => {
  t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
  Object.assign(AGENTS.grok.can, { botConversation: true })
  const c = await chat(t, { ownRuns: true, grokBuild: 'open' })
  const desk = await c.computer('Desk', agent === 'claude' ? [CLAUDE] : [GROK], AGENTS.grok.runsFrom, 'Ubuntu 24.04', c.accountId, agent === 'claude' ? undefined : [
    { agent: 'grok', method: 'grok.com', plan: null, label: null, fingerprint: 'b'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null },
  ])
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'choose', op: 'put', collection: 'settings', id: 'computer', data: { agent, models: {} } }])
  await c.write('What is new?')
  c.at(1000)
  await c.handle.look()
  const [run] = await desk.poll()
  assert.equal(run?.agent, agent)
  assert.ok(run?.tools)
  assert.deepEqual(run.tools.allow, TOOLS.map(name => `mcp__legan__${name}`))
  for (const name of run.tools.allow) assert.match(name, /^mcp__legan__[a-z_]+$/)
})
