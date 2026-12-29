import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { chat, CODEX } from './testing/chat.ts'

const HOUR = 60 * 60_000

async function together(t: TestContext, codexOnly = false) {
  const c = await chat(t, { ownRuns: true, router: false })
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  await c.computer('Home', codexOnly ? [CODEX] : undefined)
  c.at(5 * 60_000)
  await c.computer('Office', undefined, undefined, 'Ubuntu 24.04', other.accountId)
  const computers = await c.computers.list(c.accountId)
  assert.deepEqual(new Set(computers.map(one => one.owner)), new Set([c.accountId, other.accountId]))
  return c
}

test('a person with only Codex is asked for Claude even when a colleague has it online', async t => {
  const c = await together(t, true)
  assert.equal(await c.handle.route(c.accountId, 'Hello'), 'needs_claude')
})

test('the conversation state names the person’s own computer when a colleague was online later', async t => {
  const c = await together(t)
  c.at(HOUR)
  const state = await c.app.request('/api/bot/state', { headers: c.headers })
  assert.equal(state.status, 200)
  assert.deepEqual(await state.json(), { account: c.accountId, on: true, until: 'Home is on', answering: null })
})

test('a waiting turn gives the name and last connection time of the person’s own computer', async t => {
  const c = await together(t)
  c.at(60_000)
  await c.write('Hello')
  c.at(1000)
  await c.handle.look()
  const first = await c.said()
  c.at(HOUR)
  await c.handle.look()
  assert.deepEqual([...first, ...await c.said()], ['I’ll answer when Home is on.', 'Still off since 17:00.'])
})

test('a person with only Grok Build hears how to connect Claude Code and has no turn waiting', async t => {
  const c = await chat(t, { ownRuns: true })
  const desk = await c.computer('Desk', [{ id: 'grok', name: 'Grok Build', version: '1.0.121' }], AGENTS.grok.runsFrom)
  await c.write('Hello')
  c.at(1000)
  await c.handle.look()
  assert.deepEqual(await c.said(), ['To talk with me here, connect a computer with Claude Code. Until then, each message becomes a piece of work.'])
  assert.deepEqual(await c.states(), [])
  assert.deepEqual(await desk.poll(), [])
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a saved conversation names Router when another agent is ready`, async t => {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const c = await chat(t, { ownRuns: true, router })
  const data = { agent: 'codex', models: {}, routes: { thread: { agent: 'claude', source: null, model: null } } } as const
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'route', op: 'put', collection: 'settings', id: 'computer', data }])
  await c.computer('Desk', [CODEX], '1.0.0')
  await c.write('Hello')
  assert.deepEqual(await c.said(), ['Codex is ready on “Desk”. To talk with me here, choose it in Router for “The conversation with Legan”. Until then, each message becomes a piece of work.'])
  assert.deepEqual(await c.states(), [])
})
