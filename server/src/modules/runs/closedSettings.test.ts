import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MutationResult } from '../workspace/index.ts'
import { bench } from './testing/router.ts'

const PAGE = { 'x-legan-agents': 'claude,codex,grok' }
const TEXT = 'Grok Build isn’t open to you in this workspace yet. Choose another agent.'
const USUAL = { agent: 'claude', source: null, model: null }
const GROK = { agent: 'grok', source: null, model: null }

async function office(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench(options)
  let n = 0
  const send = async (mutations: object[]) => {
    const response = await s.request('POST', '/api/sync/mutations', { headers: { ...s.person.headers, ...PAGE }, body: { mutations } })
    assert.equal(response.status, 200)
    return ((await response.json()) as { results: MutationResult[] }).results
  }
  const change = (collection: string, id: string, data: object, op = 'put') => ({ mutationId: `page-${++n}`, collection, id, op, data })
  const both = (value: object) => [change('settings', 'computer', value), change('storeValues', 'computer', { value })]
  const said = async (mutations: object[]) => (await send(mutations)).map(result => (result.status === 'refused' ? result.reason : result.status))
  const stored = async () => Promise.all([s.records.get(s.person.accountId, 'settings', 'computer'), s.records.get(s.person.accountId, 'storeValues', 'computer')]).then(all => all.map(record => record?.data))
  const written = async () => (await s.platform.db.query('select 1 from workspace_changes')).rowCount
  return { ...s, send, change, both, said, stored, written }
}

test('a default that is not open is refused in both records, and everything else in the page’s batch is saved', async () => {
  const s = await office()
  const usual = { agent: 'claude', models: { claude: 'opus' }, machine: 'desk', routes: { chat: USUAL } }
  assert.deepEqual(await s.said(s.both(usual)), ['applied', 'applied'])
  const before = await s.stored()
  const batch = [s.change('documents', 'doc', { title: 'Plan', body: [{ id: 'a', type: 'text', text: 'Hello' }] }), ...s.both({ ...usual, agent: 'grok' }), s.change('issues', 'LEG-1', { title: 'One' })]
  const results = await s.send(batch)
  assert.deepEqual(results.map(({ status }) => status), ['applied', 'refused', 'refused', 'applied'])
  for (const result of results.slice(1, 3)) assert.ok(result.status === 'refused' && result.reason === 'agent_not_open' && result.message === TEXT)
  assert.deepEqual(await s.stored(), before)

  const count = await s.written()
  const again = await s.send(batch)
  assert.deepEqual(again.map(result => result.status === 'duplicate' && result.first.status), ['applied', 'refused', 'refused', 'applied'])
  assert.ok(again[1]?.status === 'duplicate' && again[1].first.status === 'refused' && again[1].first.reason === 'agent_not_open')
  assert.equal(await s.written(), count)
})

test('a route that newly names an agent that is not open is refused, and one for another agent is saved', async () => {
  const s = await office()
  await s.send(s.both({ agent: 'claude', models: {}, routes: { chat: USUAL } }))
  assert.deepEqual(await s.said(s.both({ agent: 'claude', models: {}, routes: { chat: GROK } })), ['agent_not_open', 'agent_not_open'])
  assert.deepEqual(await s.said([s.change('settings', 'computer', { routes: { chat: USUAL, message: GROK } }, 'patch')]), ['agent_not_open'])
  assert.deepEqual(await s.said(s.both({ agent: 'codex', models: {}, routes: { message: { ...USUAL, agent: 'codex' } } })), ['applied', 'applied'])
})

test('a choice from before the agent closed stays, and what is beside it can be saved', async () => {
  const s = await office({ grokBuild: 'open' })
  const { openAgents } = s.platform.config
  const chosen = { agent: 'grok', models: { grok: 'one' }, machine: 'desk', routes: { chat: GROK } }
  assert.deepEqual(await s.said(s.both(chosen)), ['applied', 'applied'])
  s.platform.config.openAgents = async () => agent => agent !== 'grok'
  assert.deepEqual(await s.said(s.both({ ...chosen, machine: 'laptop', enabled: { grok: true }, agents: { grok: { version: null, state: 'unknown' } } })), ['applied', 'applied'])
  assert.deepEqual(await s.said([s.change('settings', 'computer', { models: { grok: 'two' } }, 'patch')]), ['applied'])
  assert.deepEqual(await s.said(s.both({ ...chosen, agent: 'claude' })), ['applied', 'applied'])
  assert.deepEqual(await s.said(s.both(chosen)), ['agent_not_open', 'agent_not_open'])
  s.platform.config.openAgents = openAgents
  assert.deepEqual(await s.said(s.both(chosen)), ['applied', 'applied'])
})

test('a save that names no agent a person has to choose costs no look at what is open', async () => {
  const s = await office()
  let asked = 0
  const { openAgents } = s.platform.config
  s.platform.config.openAgents = (...about) => (asked++, openAgents(...about))
  await s.send([...s.both({ agent: 'codex', models: {}, routes: { chat: USUAL } }), s.change('storeValues', 'settings', { value: { agent: 'grok' } }), s.change('storeValues', 'workView', { value: { tip: true } })])
  assert.equal(asked, 0)
})
