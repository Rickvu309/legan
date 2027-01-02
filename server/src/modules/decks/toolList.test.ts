import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './engine.ts'
import toolList from './toolList.json' with { type: 'json' }

test('the list of slide tools that a run gets at once is the one the slide engine gives', async t => {
  const engine = createEngine({ working: 1, awake: 1, memoryMb: 700, togetherMb: 700 }, { info() {}, warn() {} })
  t.after(() => engine.end())
  const said = async (method: string, params: object) => {
    const { body } = await engine.request({
      account: 'a', runId: 'run', rev: 0, deck: start => start('Deck'), open: async () => true,
      request: { url: 'https://legan.app/tools', method: 'POST', headers: [['content-type', 'application/json'], ['accept', 'application/json, text/event-stream']], body: new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })) },
    })
    return (JSON.parse(/^data: (.*)$/m.exec(new TextDecoder().decode(body))?.[1] ?? '{}') as { result: { instructions: string; tools: { name: string }[] } }).result
  }
  const { instructions } = await said('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  const { tools } = await said('tools/list', {})
  const given = new Set(toolList.tools.map(({ name }) => name))
  assert.deepEqual(toolList, { instructions, tools: tools.filter(({ name }) => given.has(name)) }, 'The slide engine says something else now. Copy its instructions and these tools into toolList.json.')
})
