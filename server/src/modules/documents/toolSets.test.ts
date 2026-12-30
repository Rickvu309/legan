import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { z } from 'zod'
import { answerTools, tool, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import { runs } from '../runs/index.ts'
import { ended, s, setup, toolsOf } from './testing/deckRuns.ts'

const SLIDES = ['airdesign_execute', 'airdesign_read_skill', 'airdesign_get_app_state', 'airdesign_stop_run', 'airdesign_undo_run']
const ALLOWED = SLIDES.map(name => `mcp__legan__${name}`)

const chats: Module = {
  name: 'chats',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    const set = { path: '/api/chats/tools', names: ['mcp__legan__find_chats'] }
    use(runs).tools(async () => ({ path: set.path, token: 'chats_key', allow: [...set.names] }), set)
    const find = tool('find_chats', 'Finds chats.', { reads: true, input: z.strictObject({}), use: async () => 'One chat.' })
    return { routes: app => void app.post('/chats/tools', async c => c.json(await answerTools(await c.req.text(), [find]))) }
  },
}

const both = await setup({}, [chats])
after(() => both.close())

const ask = async (token: string, method: string, params: object = {}) => {
  const res = await both.app.request('/api/runs/tools', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const text = await res.text()
  return { status: res.status, text, reply: JSON.parse(text.startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '{}')) as { result: { instructions?: string; tools: { name: string }[]; content: { text: string }[]; isError?: boolean } } }
}

test('a chat that makes slides and has no other tools gets the slide tools at their own address, with their own key', async () => {
  await s.start('Make slides')
  const spec = await s.claim()
  const { token, ...rest } = toolsOf(spec)
  assert.deepEqual(rest, { path: '/api/decks/tools', allow: ALLOWED })
  assert.match(token, /^deck_[\w-]{43}$/)
  await ended(spec)
})

test('a chat that makes slides uses the tools of another module in the same run, and the slides are made as before', async () => {
  const run = await both.start('Make slides')
  const spec = await both.claim()
  const { path, token, allow } = toolsOf(spec)
  assert.deepEqual([path, allow], ['/api/runs/tools', [...ALLOWED, 'mcp__legan__find_chats']])
  assert.match((await ask(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).reply.result.instructions ?? '', /airdesign_get_app_state/)
  assert.deepEqual((await ask(token, 'tools/list')).reply.result.tools.map(({ name }) => name).toSorted(), [...SLIDES, 'find_chats'].toSorted())
  assert.equal((await ask(token, 'tools/call', { name: 'find_chats', arguments: {} })).reply.result.content[0]?.text, 'One chat.')
  const state = await ask(token, 'tools/call', { name: 'airdesign_get_app_state', arguments: {} })
  const deck = /"deck":\s*"([^"]+)"/.exec(state.reply.result.content[0]?.text ?? '')?.[1]
  const edited = await ask(token, 'tools/call', { name: 'airdesign_execute', arguments: { deck, script: 'update({ target: "s:4", text: "Nine" })' } })
  assert.deepEqual([edited.status, edited.reply.result.isError ?? false], [200, false], edited.text)
  assert.match(JSON.stringify(await both.painted(`/api/decks/runs/${run.id}`)), /Nine/)
  const large = await ask(token, 'tools/call', { name: 'airdesign_execute', arguments: { deck, script: 'x'.repeat(4_000_000) } })
  assert.equal(large.status, 413)
  assert.match(large.text, /This change to the deck is too large\. Make it in smaller steps\./)
  await both.finish(spec)
  assert.equal((await ask(token, 'tools/call', { name: 'find_chats', arguments: {} })).status, 401)
})
