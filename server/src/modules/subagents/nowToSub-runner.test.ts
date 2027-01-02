import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import type { RunView } from '../runs/index.ts'
import { NETWORK_MS, realRunner, until } from '../runs/testing/realRunner.ts'
import { subagents } from './index.ts'

const SOON_MS = 2_000
const TASK = 'Count the rooms'
const TEXT = 'Count them in the north wing only'

const AGENT = `
const { url, headers } = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.legan
const use = async (name, input) => {
  const from = Date.now()
  const res = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) })
  note({ who: 'main', from, answer: (await res.json()).result.content[0].text })
}
let count = 0
let who
hears(async (text, read) => {
  who ??= text.trimEnd().endsWith(${JSON.stringify(TASK)}) ? 'sub' : 'main'
  note({ who, text })
  if (!count) begin(who === 'sub' ? 'b5a0c2d4-0000-4000-8000-000000000002' : 'b5a0c2d4-0000-4000-8000-000000000001')
  read()
  const first = !count++
  say('I read message ' + count + '.')
  if (who === 'sub') { if (!first) end('There are 12 rooms.'); return }
  if (text.includes('12 rooms')) { end('The person knows it.'); return }
  if (first) await use('start_subagent', { subagents: [{ key: 'k1', title: 'Rooms', task: ${JSON.stringify(TASK)} }] })
  else { await use('message_chat', { messages: [{ chat: 'A1', message: ${JSON.stringify(TEXT)} }] }); end('I wait for it.') }
})`

type Line = { who: 'main' | 'sub'; text?: string; from?: number; answer?: string }

test('with the real runner a main agent writes to its sub-agent, which reads it in the same turn, and the result comes back once', async t => {
  const { app, platform, me, headers, post, lines, said, records, machine } = await realRunner<Line>(t, { script: AGENT, more: [decks, documents, factory, subagents], options: { router: true, subagents: { mode: 'on' } } })
  const size = await app.request(`/api/machines/${machine}/at-once`, { method: 'PUT', headers, body: JSON.stringify({ atOnce: 4 }) })
  assert.ok(size.ok, `${size.status}`)
  await records.mutate(me, 'browser', [{ mutationId: 'settings', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'claude', models: {}, subagents: { on: true } } }])
  const sends = (message: string, n: number) => post<{ run?: RunView; waiting?: WaitingAnswer }>('/api/runs', { sessionId: 'ses-main', requestId: `now-${n}`, message, waits: true, now: true })
  const takes = (id: string) => until(async () => (await records.get(me, 'agentRuns', id))?.data?.['takesMessages'], said(`turn ${id} to take messages`))
  const heardBy = (who: Line['who']) => lines().filter(line => line.who === who && line.text !== undefined)
  const answers = () => lines().filter(line => line.answer !== undefined)

  const { run } = await sends('Find out how many rooms there are', 0)
  await until(() => answers()[0], said('the main agent to start its sub-agent'))
  assert.match(answers()[0]!.answer!, /^Started 1 of 1/)
  await until(() => heardBy('sub')[0], said('the sub-agent to begin'))
  const sub = await until(async () => (await records.list(me, 'agentRuns')).find(({ id }) => id !== run!.id), said('the turn of the sub-agent'))
  await Promise.all([takes(run!.id), takes(sub.id)])
  const { waiting } = await sends('Tell it to look at the north wing only', 1)
  assert.equal(waiting?.state, 'handed', JSON.stringify(waiting))
  const { from, answer } = await until(() => answers()[1], said('the main agent to write to its sub-agent'))
  assert.match(answer!, /has your message and reads it at its next step/)
  const heard = await until(() => heardBy('sub')[1], said('the sub-agent to hear it'))
  assert.match(heard.text!, new RegExp(`^A message that was written while you work:\\n\\nAnother AI agent wrote this message[^]*\\n\\n${TEXT}$`))
  const told = await until(() => heardBy('main')[2], said('the main agent to get the result'))
  assert.match(told.text!, /There are 12 rooms\./)

  const chats = async () => (await records.list(me, 'agentSessions')).map(({ id, data }) => [id, data as unknown as AgentSession] as const)
  await until(async () => (await chats()).find(([id]) => id === 'ses-main')![1].activities.filter(({ type }) => type === 'response').length === 2, said('the main chat to end'))
  await platform.outbox.drain()
  const [[, itsChat]] = (await chats()).filter(([id]) => id !== 'ses-main') as [[string, AgentSession]]
  assert.deepEqual(itsChat.activities.filter(({ type }) => type === 'prompt').map(({ body, inside, by }) => [body, !!inside, by?.by]), [[TASK, false, 'agent'], [TEXT, true, 'agent']])
  assert.deepEqual([itsChat.activities.filter(({ type }) => type === 'response').length, (await records.list(me, 'agentRuns')).length, heardBy('sub').length, heardBy('main').length], [1, 3, 2, 3])
  const ms = heard.at - from!
  t.diagnostic(`Measured: from the main agent to its sub-agent with ${NETWORK_MS} ms of network: ${ms} ms.`)
  assert.ok(ms < SOON_MS, `${ms} ms`)
})
