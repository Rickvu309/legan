import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { chat, CLAUDE } from './testing/chat.ts'

const GROK = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const TOOLS = ['find_work', 'read_work', 'find_messages', 'start_work', 'continue_work', 'save_fact']

for (const agent of ['claude', 'grok'] as const) for (const reads of [true, false]) test(`the Bot grants ${AGENTS[agent].name} its tools with reading ${reads ? 'on' : 'off'}`, async t => {
  const { toolsFrom } = AGENTS.grok
  t.after(() => { Object.assign(AGENTS.grok.can, { botConversation: false }); Object.assign(AGENTS.grok, { toolsFrom }) })
  Object.assign(AGENTS.grok.can, { botConversation: true })
  Object.assign(AGENTS.grok, { toolsFrom: { agent: GROK.version, legan: AGENTS.grok.runsFrom, systems: ['Linux'] } })
  const c = await chat(t, { ownRuns: true, grokBuild: 'open' })
  const desk = await c.computer('Desk', agent === 'claude' ? [CLAUDE] : [GROK], AGENTS.grok.runsFrom, 'Ubuntu 24.04', c.accountId, agent === 'claude' ? undefined : [
    { agent: 'grok', method: 'grok.com', plan: null, label: null, fingerprint: 'b'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null },
  ])
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'choose', op: 'put', collection: 'settings', id: 'computer', data: { agent, models: {} } }])
  if (!reads) await c.db.query('insert into bot_people (account_id, may_read) values ($1, false) on conflict (account_id) do update set may_read = false', [c.accountId])
  await c.write('What is new?')
  c.at(1000)
  await c.handle.look()
  const [run] = await desk.poll()
  assert.equal(run?.agent, agent)
  assert.ok(run?.tools)
  assert.equal(run.read, undefined)
  const names = reads ? TOOLS : TOOLS.slice(3)
  assert.deepEqual(run.tools.allow, names.map(name => `mcp__legan__${name}`))
  const search = run.prompt.match(/Search for (legan__) once with limit set to (\d+)/)
  if (agent === 'grok') {
    assert.ok(search)
    assert.ok(Number(search[2]) >= run.tools.allow.length)
    assert.ok(run.prompt.includes(`such as legan__${names[0]}.`))
  } else assert.equal(search, null)
  for (const name of run.tools.allow) assert.match(name, /^mcp__legan__[a-z_]+$/)
})
