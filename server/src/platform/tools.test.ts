import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { answerTools, HttpError, tool, ToolRefused } from './index.ts'

const add = tool('add', 'Add two numbers.', { reads: true, input: z.strictObject({ a: z.number(), b: z.number().default(1) }), use: async ({ a, b }) => String(a + b) })
const failing = (error: Error) => tool('fail', 'Fail.', { reads: false, input: z.strictObject({}), use: async () => { throw error } })
const ask = (method: string, params?: unknown, tools = [add]) => answerTools(JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }), tools)
const said = (text: string, isError = false) => ({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text }], ...(isError && { isError }) } })

test('the tools of this request are listed with what they take, and only those can be called', async () => {
  const { result } = (await ask('tools/list')) as { result: { tools: { name: string; annotations: object; inputSchema: { required: string[] } }[] } }
  assert.deepEqual(result.tools.map(one => [one.name, one.inputSchema.required]), [['add', ['a']]])
  assert.deepEqual(result.tools[0]?.annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false })
  assert.deepEqual(await ask('tools/call', { name: 'add', arguments: { a: 2 } }), said('3'))
  assert.deepEqual(await ask('tools/call', { name: 'add', arguments: { a: 2 } }, []), said('There is no such tool.', true))
})

test('a refusal is a result the agent can read, and a message that is not understood is a protocol error', async () => {
  const fail = (error: Error) => ask('tools/call', { name: 'fail' }, [failing(error)])
  assert.deepEqual(await fail(new ToolRefused('ISS-9 is not here.')), said('ISS-9 is not here.', true))
  assert.deepEqual(await fail(new HttpError(409, 'taken', 'Someone was first.')), said('Someone was first.', true))
  assert.match(JSON.stringify(await ask('tools/call', { name: 'add', arguments: { a: 'x' } })), /"text":"a: .*"isError":true/)
  await assert.rejects(fail(new HttpError(401, 'closed', 'Closed.')), /Closed/)
  await assert.rejects(fail(new Error('The database is away.')), /database/)
  for (const body of ['{', '[]', 'null', '{"id":1}']) assert.deepEqual(await answerTools(body, [add]), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not a JSON-RPC message.' } })
  assert.deepEqual(await ask('resources/list'), { jsonrpc: '2.0', id: 7, error: { code: -32601, message: 'resources/list is not available here.' } })
})

test('a call with a field that a tool does not have is told which one to leave out, and which fields there are at that place', async () => {
  const start = tool('start', 'Start.', { reads: false, input: z.strictObject({ parts: z.array(z.strictObject({ key: z.string(), task: z.string().optional() })).min(1) }), use: async () => 'Started.' })
  const fails = async (given: object, one = start) => ((await ask('tools/call', { name: one.name, arguments: given }, [one])) as ReturnType<typeof said>).result
  assert.deepEqual(await fails({ parts: [{ key: 'a', parts: [], agents: 1 }] }), said('parts.0: Leave out “parts”, “agents”. The only fields here are key, task.', true).result)
  assert.deepEqual(await fails({ parts: [{ key: 'a' }], each: true }), said('input: Leave out “each”. The only fields here are parts.', true).result)
  assert.deepEqual(await fails({ why: 'x' }, failing(new Error('never'))), said('input: Leave out “why”. There are no fields here.', true).result)
  assert.equal((await fails({ parts: [{ key: 'a', ['x'.repeat(5000)]: 1 }] })).content[0]!.text.length < 200, true)
})

test('fields sent beside a missing list are shown inside it, in the form to send, without their text', async () => {
  const part = z.strictObject({ key: z.string(), title: z.string(), task: z.string(), agent: z.string().optional(), files: z.array(z.string()).optional(), web: z.boolean().optional() })
  const start = tool('start', 'Start.', { reads: false, input: z.strictObject({ parts: z.array(part).min(1), way: z.enum(['one', 'all']).optional(), to: z.string().optional() }), use: async () => 'Started.' })
  const text = async (given: object) => ((await ask('tools/call', { name: 'start', arguments: given }, [start])) as ReturnType<typeof said>).result.content[0]!.text
  const whole = '{"parts":[{"key":"…","title":"…","task":"…"}]}'
  assert.equal(await text({ key: 'a', title: 'A', task: 'x'.repeat(5000) }), `input: “parts” is a list, and “key”, “title” and “task” belong inside it. Send it in this form: ${whole}`)
  assert.equal(await text({ task: 'x' }), `input: “parts” is a list, and “task” belongs inside it. Send it in this form: ${whole}`)
  assert.equal(await text({ key: 'a', title: 'A', task: 'x', agent: '', files: '[]' }), `input: “parts” is a list, and “key”, “title” and “task” belong inside it. Send it in this form: ${whole}`)
  assert.equal(await text({ task: 'x', files: ['F'], web: true, why: 1, way: 'no' }), 'input: “parts” is a list, and “task”, “files” and “web” belong inside it. Send it in this form: {"parts":[{"key":"…","title":"…","task":"…","files":["…"],"web":true}]}\nway: Invalid option: expected one of "one"|"all"\ninput: Leave out “why”. The only fields here are parts, way, to.')
  assert.equal(await text({ parts: [{ key: 'a', title: 'A', task: 'x' }], task: 'x' }), 'input: Leave out “task”. The only fields here are parts, way, to.')
})

test('a call without a field that a tool needs is told which ones to add, and where', async () => {
  const part = z.strictObject({ key: z.string(), title: z.string(), task: z.string(), kind: z.enum(['a', 'b']).default('a') })
  const start = tool('start', 'Start.', { reads: false, input: z.strictObject({ parts: z.array(part).min(1), way: z.enum(['one', 'all']) }), use: async () => 'Started.' })
  const text = async (given: object) => ((await ask('tools/call', { name: 'start', arguments: given }, [start])) as ReturnType<typeof said>).result.content[0]!.text
  assert.equal(await text({ parts: [{ task: 'x' }], way: 'one' }), 'parts.0: Add “key” and “title”.')
  assert.equal(await text({ parts: [{}, { key: 'b', title: 'B' }] }), 'parts.0: Add “key”, “title” and “task”.\nparts.1: Add “task”.\ninput: Add “way”.')
  assert.equal(await text({ why: 'a', way: 'one' }), 'input: Add “parts”.\ninput: Leave out “why”. The only fields here are parts, way.')
  assert.match(await text({ parts: [{ key: 'a', title: null, task: 'x' }], way: 'one' }), /^parts\.0\.title: Invalid input: expected string, received null$/)
  assert.match(await text({ parts: [{ key: 'a', title: 'A', task: 'x' }], way: 'two' }), /^way: Invalid option/)
})

test('the greeting takes a version both know, and a notification gets no answer', async () => {
  const version = async (protocolVersion: string) => ((await ask('initialize', { protocolVersion })) as { result: { protocolVersion: string } }).result.protocolVersion
  assert.deepEqual([await version('2025-06-18'), await version('1999-01-01')], ['2025-06-18', '2025-11-25'])
  assert.equal(await answerTools('{"jsonrpc":"2.0","method":"notifications/initialized"}', [add]), null)
  assert.deepEqual(await ask('ping'), { jsonrpc: '2.0', id: 7, result: {} })
})
