import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHANGES_TURN, HOLDS_WORKSPACE, TAKES_TURNS } from '../runs/testing/turns.ts'
import { oldChat } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { nowScene } from './testing/nowToSub.ts'
import { beside, deadlocksIn, meetAtWrite, settle, type Other } from './testing/sideBySide.ts'
import { TO } from './testing/work.ts'

const json = (value: object) => ({ method: 'POST', body: JSON.stringify(value) })
const ACTS = ['its turn is done', 'its turn is stopped', 'the person writes there', 'it is deleted'] as const

for (const [kind, what] of [['work', 'work for'], ['ask', 'a question to']] as const) for (const act of ACTS) for (const first of ['the Yes', 'the other'] as const) test(`the person says Yes to ${what} another chat while ${act}, and nobody gets an error when ${first} comes first`, async t => {
  const a = await agreeing()
  const { s } = a
  const other = await beside(s)
  t.after(() => other.platform.close())
  await a.use(a.main, kind)
  const wish = (await a.open())[0]!
  const { id } = await s.runs.start(s.me, { sessionId: TO, requestId: 'busy', message: 'Go', startedBy: s.me, pick: { agent: 'claude', chosen: true } })
  const spec = await s.works(id)
  const locks = deadlocksIn(s, other)
  const headers = s.person.headers
  const yes = async (on: Pick<Other, 'app'>) => (await on.app.request(`/api/subagents/chats/${a.main.sessionId}/wishes/${wish.id}/yes`, { headers, ...json(wish.shows ? { shows: wish.shows } : {}) })).status
  const does: Record<(typeof ACTS)[number], (on: Pick<Other, 'app'>) => Response | Promise<Response>> = {
    'its turn is done': on => on.app.request(`/api/runner/runs/${spec.id}/events`, { headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, ...json({ leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'x1' }, { seq: 2, type: 'done', text: 'So.' }] }) }),
    'its turn is stopped': on => on.app.request(`/api/runs/${spec.id}/stop`, { headers, ...json({}) }),
    'the person writes there': on => on.app.request('/api/runs', { headers, ...json({ sessionId: TO, requestId: 'more', message: 'And', waits: true }) }),
    'it is deleted': on => on.app.request('/api/sync/mutations', { headers, ...json({ mutations: [{ mutationId: 'gone', collection: 'agentSessions', id: TO, op: 'delete' }] }) }),
  }
  const acts = async (on: Pick<Other, 'app'>) => (await does[act](on)).status
  const got = first === 'the Yes'
    ? await meetAtWrite(s, HOLDS_WORKSPACE, () => yes(s), () => acts(other))
    : await meetAtWrite(s, act === 'it is deleted' ? HOLDS_WORKSPACE : TAKES_TURNS, () => acts(s), () => yes(other))
  await settle(s, other)
  assert.deepEqual([locks, got.filter(status => status >= 500)], [[], []])
})

for (const first of ['the agent', 'the person'] as const) test(`an agent asks to read a closed chat while the person stops all, and nobody gets an error when ${first} comes first`, async t => {
  const c = await nowScene({ before: async s => {
    await oldChat(s, 'ses-prices00', [['How much is it?', 'It costs 700.']])
    await s.settings({}, { otherChats: 'ask' })
  } })
  const { s, main } = c
  const other = await beside(s)
  t.after(() => other.platform.close())
  const locks = deadlocksIn(s, other)
  const reads = async (on: Pick<Other, 'app'>) => (await on.app.request(main.tools!.path, { headers: { 'content-type': 'application/json', authorization: `Bearer ${main.tools!.token}` }, ...json({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_chat', arguments: { chat: 'chat-prices00' } } }) })).status
  const stops = async (on: Pick<Other, 'app'>) => (await on.app.request(`/api/subagents/chats/${main.sessionId}/stop-all`, { headers: s.person.headers, ...json({}) })).status
  const got = first === 'the agent'
    ? await meetAtWrite(s, CHANGES_TURN, () => reads(s), () => stops(other))
    : await meetAtWrite(s, /'subagents:' \|\|/, () => stops(s), () => reads(other))
  await settle(s, other)
  assert.deepEqual([locks, got.filter(status => status >= 500)], [[], []])
})
