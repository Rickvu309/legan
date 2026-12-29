import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunSpec } from '../machines/index.ts'
import { toolNames } from './agentTools.ts'
import { setupAgent } from './testing/agent.ts'
import { BOTH, listSays, NEITHER, ONLY_CODEX } from './testing/otherAgent.ts'

type Started = { run?: { id: string; agent: AgentId; queuedReason: string | null }; error?: { code: string; message: string } }

async function bench(runner: Record<string, unknown> = BOTH, options: Parameters<typeof setupAgent>[0] = {}) {
  const s = await setupAgent(options)
  await s.desk.claim([], runner)
  let n = 0
  const send = async (more: Record<string, unknown> = {}) =>
    (await s.call<Started>(s.person, 'POST', '/runs', { requestId: `ask-${++n}`, sessionId: 'chat', message: 'Draft this', projectId: 'portal', factory: { record: s.requirement.id }, ...more })).body
  const byDefault = async (agent: string) =>
    assert.equal((await s.sync(s.person, { mutationId: `default-${agent}`, op: 'put', collection: 'settings', id: 'computer', data: { agent, models: {} } }))?.status, 'applied')
  const claimed = async (): Promise<RunSpec> => {
    const [spec, ...others] = await s.desk.claim([], runner)
    assert.ok(spec && !others.length, 'the computer gets one run')
    return spec
  }
  return { ...s, send, byDefault, claimed }
}

test('a Factory chat with another agent that can answer it gets the Factory’s tools, and they work', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench()
  const { run, error } = await s.send({ pick: { agent: 'codex', chosen: true } })
  assert.deepEqual([run?.agent, error], ['codex', undefined])
  const spec = await s.claimed()
  assert.equal(spec.agent, 'codex')
  assert.ok(spec.tools, 'the run has its tools')
  const read = await s.use(spec, 'read_record', { key: 'REQ-1' })
  assert.equal(read.refused, false)
  assert.match(read.text, /REQ-1/)
  const record = { kind: 'requirement', title: 'Quiet hours', text: 'No reminder at night.', why: 'Missing.' }
  const first = await s.use(spec, 'suggest_record', record)
  assert.deepEqual([first.refused, await s.use(spec, 'suggest_record', record)], [false, first])
  assert.equal((await s.suggestions()).length, 1)
})

test('the tools have the same names for every agent, and none goes to an agent whose version is too old or can’t be read', async t => {
  listSays(t, 'codex', { factoryChat: true })
  const allowed = []
  for (const agent of ['claude', 'codex'] as const) {
    const s = await bench()
    await s.send({ pick: { agent } })
    allowed.push((await s.claimed()).tools?.allow)
  }
  assert.ok(allowed[0]?.every(name => name.startsWith('mcp__legan__')))
  assert.deepEqual(allowed[1], allowed[0])
  for (const [version, given] of [[AGENTS.codex.oldest, [true]], ['0.138.9', []], ['newest', [false]]] as const) {
    const runner = { ...ONLY_CODEX, agents: [{ id: 'codex', name: 'Codex', version }] }
    const s = await bench(runner)
    await s.send({ pick: { agent: 'codex' } })
    assert.deepEqual((await s.desk.claim([], runner)).map(spec => !!spec.tools), given, version)
  }
})

test('a Factory chat goes to the default agent of its starter when that agent can answer it', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench()
  await s.byDefault('codex')
  assert.equal((await s.send()).run?.agent, 'codex')
  assert.equal((await s.claimed()).agent, 'codex')
})

test('a Factory chat goes to Claude Code when the default agent of its starter can’t answer it', async () => {
  const s = await bench()
  await s.byDefault('codex')
  assert.equal((await s.send()).run?.agent, 'claude')
  assert.equal((await s.claimed()).agent, 'claude')
})

test('a Factory chat goes on with the agent that began it', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench()
  await s.send({ pick: { agent: 'codex', chosen: true } })
  const first = await s.claimed()
  await s.desk.report(first, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'done', text: 'Ready.', files: [] }])
  assert.equal((await s.send({ message: 'And now?' })).run?.agent, 'codex')
  const next = await s.claimed()
  assert.deepEqual([next.agent, next.resumeSessionId], ['codex', 'agent-session-1'])
})

async function promptFor(agent: AgentId): Promise<string> {
  const s = await bench()
  await s.send({ pick: { agent } })
  return (await s.claimed()).prompt
}

test('an agent that finds its tools through a search is told so after the rules of a Factory chat, and no other agent is', async t => {
  listSays(t, 'codex', { factoryChat: true })
  const { searchesTools, toolPrefix } = AGENTS.codex
  t.after(() => void Object.assign(AGENTS.codex, { searchesTools, toolPrefix }))
  for (const agent of ['claude', 'codex'] as const) assert.doesNotMatch(await promptFor(agent), /tool search/)
  Object.assign(AGENTS.codex, { searchesTools: true, toolPrefix: 'legan__' })
  const prompt = await promptFor('codex')
  assert.match(prompt, /such as legan__read_record\. Search for legan__ once before you decide that you don’t have them\./)
  assert.ok(prompt.indexOf('tool search') > prompt.indexOf('you can’t suggest in this run'))
  assert.doesNotMatch(await promptFor('claude'), /tool search/)
})

test('one search with five results finds every tool of a Factory chat', () => {
  assert.ok(toolNames.length <= 5, `the rule for an agent that searches needs a limit for ${toolNames.length} tools`)
})

test('with ROUTER=off a Factory chat goes on with the agent that began it, as long as that agent can answer it, and a person can name another', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench(BOTH, { router: false })
  const answer = async (more: Record<string, unknown> = {}) => {
    const { run, error } = await s.send(more)
    assert.equal(error, undefined)
    const spec = await s.claimed()
    assert.equal(spec.agent, run?.agent)
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: `agent-session-${spec.id}` }, { seq: 2, type: 'done', text: 'Ready.', files: [] }])
    return run?.agent
  }
  assert.deepEqual([await answer({ agent: 'codex' }), await answer()], ['codex', 'codex'])
  await s.byDefault('codex')
  assert.deepEqual([await answer({ sessionId: 'second', agent: 'claude' }), await answer({ sessionId: 'second' })], ['claude', 'claude'])
  assert.deepEqual([await answer({ sessionId: 'second', agent: 'codex' }), await answer({ sessionId: 'second' })], ['codex', 'codex'])
  Object.assign(AGENTS.codex.can, { factoryChat: false })
  assert.equal(await answer(), 'claude')
})

test('with ROUTER=off a Factory chat asks whether the agent that began it is open to the person, and not whether their default agent is', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench(BOTH, { router: false })
  const { openAgents } = s.platform.config
  const isOpen = (codex: boolean) => void Object.assign(s.platform.config, { openAgents: codex ? openAgents : async () => (agent: string) => agent !== 'codex' })
  const answer = async (agent: AgentId) => {
    await s.send({ sessionId: agent, agent })
    const spec = await s.claimed()
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: `agent-session-${agent}` }, { seq: 2, type: 'done', text: 'Ready.', files: [] }])
  }
  isOpen(true)
  await answer('claude')
  await answer('codex')
  await s.byDefault('codex')
  isOpen(false)
  assert.equal((await s.send({ sessionId: 'codex' })).error?.code, 'agent_not_open')
  assert.deepEqual(await s.desk.claim([], BOTH), [])
  const { run, error } = await s.send({ sessionId: 'claude' })
  assert.deepEqual([run?.agent, error], ['claude', undefined])
})

test('a Factory chat never goes to an agent that a person has to choose when nobody chose it', async t => {
  listSays(t, 'codex', { factoryChat: true, byChoice: true })
  const s = await bench(ONLY_CODEX)
  const { run } = await s.send()
  assert.equal(run?.agent, 'claude')
  assert.deepEqual(await s.desk.claim([], ONLY_CODEX), [])
})

test('a refusal names the agents that can answer a Factory chat, and no other', async t => {
  const s = await bench()
  const only = (await s.send({ pick: { agent: 'codex' } })).error
  assert.deepEqual([only?.code, only?.message], ['needs_claude', 'This works with Claude Code only. Choose Claude Code, then send it again.'])
  listSays(t, 'codex', { factoryChat: true })
  listSays(t, 'claude', { factoryChat: false })
  const { error } = await s.send({ pick: { agent: 'claude' } })
  assert.match(error?.message ?? '', /Codex/)
  assert.doesNotMatch(error?.message ?? '', /Claude Code only|Choose Claude Code/)
})

test('a Factory chat that waits says what its own agent needs, also when another agent could answer it', async t => {
  listSays(t, 'codex', { factoryChat: true })
  const s = await bench(NEITHER)
  assert.match((await s.send()).run?.queuedReason ?? '', /^Claude Code is signed out on “Desk”\./)
})

test('the rules of a Factory chat say which agents can suggest', async t => {
  const s = await bench()
  await s.send()
  assert.match((await s.claimed()).prompt, /suggestions need Claude Code on their computer, in its newest version\./)
  listSays(t, 'codex', { factoryChat: true })
  await s.send({ sessionId: 'another' })
  const [other] = await s.desk.claim([], BOTH)
  assert.match(other?.prompt ?? '', /suggestions need the newest version of Claude Code or Codex on their computer\./)
})
