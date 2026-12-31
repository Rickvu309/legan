import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, SourcePick } from '../../../../shared/index.ts'
import { AGENTS as AGENT_LIST } from '../../platform/agents/agentList.ts'
import { newId, type AccountId } from '../../platform/index.ts'
import { HUB_GUESTS_FROM } from '../machines/testing/install.ts'
import { grokAccount, GROK, WITH_GROK, grokBench } from './testing/grok.ts'
import { account, AGENTS, bench, MARK, OTHER, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof bench>>

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const CODEX = 'e'.repeat(64)
const BOTH = [account('claude', MARK), account('codex', CODEX)]
const MODELS = AGENTS.map(agent => (agent.id === 'codex' ? { ...agent, models: ['gpt-one', 'gpt-two'] } : agent))
const MIRA = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }

const openAddresses = (s: Bench) => { s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() } }
const listed = (s: Bench, outside = false, person: AccountId = s.person.accountId) => s.runs.choices(s.person.accountId, person, outside)
const states = async (s: Bench, outside = false) => (await listed(s, outside)).map(({ name, state, agents }) => [name, state, ...agents.map(({ agent, kind, state: at }) => `${agent} ${kind} ${at}`)])

test('a computer comes with its places, its jobs and what each agent on it runs, and the default computer comes first', async () => {
  const s = await bench()
  await s.computer('Desk')
  const lab = await s.pair(s.person.accountId, 'Lab')
  await s.poll(lab, BOTH, [], MODELS)
  await s.set({ machine: lab.machineId })
  for (let i = 0; i < 4; i++) await s.start({ pick: { agent: 'codex', source: `codex/mark/${CODEX}`, machine: lab.machineId } })
  assert.deepEqual((await listed(s)).map(({ name, places, load }) => [name, places, load]), [['Lab', 2, { taken: 2, waiting: 2 }], ['Desk', 2, { taken: 0, waiting: 0 }]], 'work that is about to start takes a place too')
  const given = (await s.poll(lab, BOTH, [], MODELS)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  assert.equal(given.length, 2)
  const [first] = await listed(s)
  assert.deepEqual(first?.load, { taken: 2, waiting: 2 })
  const { id } = await s.keyOf(lab, 'codex')
  assert.deepEqual(first?.agents.find(({ agent }) => agent === 'codex'), { agent: 'codex', source: `codex/mark/${CODEX}`, own: `${id}/1`, kind: 'account', name: null, costs: false, models: ['gpt-one', 'gpt-two'], state: 'ready', windows: [], fullUntil: null })
})

test('each account and address is ready exactly when the page would start work there at once', async () => {
  const s = await bench()
  openAddresses(s)
  const { accountId } = s.person
  const ways: Record<string, (on: Paired) => Promise<unknown>> = {
    Ready: on => s.poll(on, BOTH, [], AGENTS, { sources: [KEY] }),
    Outdated: on => s.poll(on, BOTH, [], [{ ...AGENTS[0], version: '2.0.0', problem: 'outdated' }, AGENTS[1]], { sources: [KEY] }),
    'Signed out': async on => { await s.poll(on, BOTH, [], AGENTS); await s.poll(on, [], [], AGENTS.map(agent => ({ ...agent, problem: 'signed_out' })), { sources: [KEY] }) },
    'Another account': async on => { await s.poll(on, BOTH, [], AGENTS); await s.poll(on, [account('claude', OTHER, { fingerprint: 'b'.repeat(64) }), account('codex', CODEX)], [], AGENTS) },
    Expired: on => s.poll(on, [account('claude', MARK, { expiresAt: '2020-01-01T00:00:00.000Z' })], [], AGENTS),
    'Turned off': async on => {
      await s.poll(on, BOTH, [], AGENTS, { sources: [KEY] })
      const { id } = await s.keyOf(on, 'codex')
      assert.equal((await s.request('DELETE', `/api/machines/${on.machineId}/accounts/${id}`, { headers: s.person.headers })).status, 204)
      const address = (await s.records.snapshot(accountId)).records.find(r => r.collection === 'aiSources' && r.data?.['machine'] === on.machineId)
      assert.equal((await s.request('PUT', `/api/machines/${on.machineId}/sources/${address?.id}`, { headers: s.person.headers, body: { on: false } })).status, 204)
    },
    'Company settings': on => s.poll(on, BOTH, [], AGENTS, { sources: [{ ...KEY, problem: 'company_settings' }] }),
    'Old Legan': on => s.poll(on, BOTH, [], AGENTS, { version: '0.2.20', sources: [KEY] }),
    Paused: async on => { await s.poll(on, BOTH, [], AGENTS, { sources: [KEY] }); await s.machines.setPaused(accountId, on.machineId, true) },
  }
  const all: [string, Paired][] = []
  for (const name of Object.keys(ways)) all.push([name, await s.pair(accountId, name)])
  const asleep = await s.pair(accountId, 'Asleep')
  await s.poll(asleep, BOTH, [], AGENTS, { sources: [KEY] })
  s.platform.clock.advance(10 * 60_000)
  for (const [name, on] of all) await ways[name]?.(on)

  const seen = new Set<string>()
  let compared = 0
  for (const outside of [false, true]) for (const computer of await listed(s, outside)) for (const choice of computer.agents) {
    if (choice.source === null) continue
    const pick: SourcePick = { source: choice.source, machine: computer.id }
    const page = await s.runs.resolve(accountId, { kind: 'chat', pick, ...(outside && { inputs: [{ fileId: newId('file'), path: 'letter.pdf' }] }) }, { person: accountId })
    assert.equal(choice.state === 'ready', !!page.chosen && !page.waiting, `${computer.name}, ${choice.agent}, ${choice.kind}, ${choice.state}: ${JSON.stringify(page)}`)
    seen.add(choice.state)
    compared++
  }
  assert.ok(compared > 30, String(compared))
  assert.deepEqual([...seen].toSorted(), ['agent_outdated', 'changed', 'company_settings', 'disconnected', 'offline', 'outside_text', 'paused', 'ready', 'runner_outdated', 'signed_out', 'source_off'])
})

test('a computer of another person is not listed, and neither is anything on it', async () => {
  const s = await bench()
  const other = newAccount()
  await s.computer('Desk')
  await s.computer('Anna’s Mac', [account('claude', OTHER)], undefined, other)
  assert.deepEqual((await listed(s)).map(({ name }) => name), ['Desk'])
  const theirs = await listed(s, false, other)
  assert.deepEqual(theirs.map(({ name }) => name), ['Anna’s Mac'])
  assert.ok(!JSON.stringify(theirs).includes(MARK))
})

test('an agent that is not there says if it is signed out or not installed', async () => {
  const s = await bench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [], [], [{ ...AGENTS[0], problem: 'signed_out' }])
  assert.deepEqual(await states(s), [['Desk', 'ready', 'claude account signed_out', 'codex account agent_missing']])
})

test('an agent that a person has to choose is ready after they chose it, and one that is closed to them is left out where it isn’t', async () => {
  const s = await grokBench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [account('claude', MARK), grokAccount()], [], WITH_GROK)
  const grok = async () => (await listed(s))[0]?.agents.find(({ agent }) => agent === GROK)?.state
  assert.equal(await grok(), 'agent_not_chosen')
  await s.set({ agent: GROK as AgentId })
  assert.equal(await grok(), 'ready')
  const closed = await bench()
  await closed.computer('Desk')
  assert.deepEqual((await listed(closed))[0]?.agents.map(({ agent }) => agent), ['claude', 'codex'])
})

test('text from someone else leaves only the agents that may have it', async () => {
  const s = await bench()
  await s.computer('Desk', BOTH)
  assert.deepEqual(await states(s, true), [['Desk', 'ready', 'claude account ready', 'codex account outside_text']])
})

const programs = (version: string) => AGENTS.map(agent => (agent.id === 'codex' ? { ...agent, version } : agent))

test('where Legan has opened such text for Codex, each computer says whether its Codex and its Legan are new enough', async () => {
  const s = await bench({ codexOutside: 'open' })
  const { outsideFrom } = AGENT_LIST.codex
  assert.ok(outsideFrom)
  const desk = await s.computer('Desk', BOTH)
  const said = async (version: string, legan: string) => {
    await s.poll(desk, BOTH, [], programs(version), { version: legan })
    return (await listed(s, true))[0]?.agents.find(({ agent }) => agent === 'codex')?.state
  }
  assert.equal(await said(outsideFrom.agent, outsideFrom.legan), 'ready')
  assert.equal(await said('0.170.0', outsideFrom.legan), 'agent_outdated')
  assert.equal(await said(`${outsideFrom.agent}-alpha.2`, outsideFrom.legan), 'agent_outdated')
  assert.equal(await said(outsideFrom.agent, '0.2.200'), 'runner_outdated')
})

test('a hub of another person is there without a name, and a plan comes with what is used of it', async () => {
  const s = await bench({ hub: { mode: 'on', accounts: new Set() } })
  const desk = await s.pair(s.person.accountId, 'Desk')
  const resetsAt = '2030-01-01T00:00:00.000Z'
  await s.poll(desk, BOTH, [], AGENTS, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses: MIRA }, left: [{ agent: 'claude', window: 'five_hour', used: 62, resetsAt, agoMs: 0 }] })
  const all = await listed(s)
  assert.deepEqual(all[0]?.agents.map(({ kind, name, state }) => [kind, name, state]), [['account', null, 'ready'], ['guest_hub', null, 'ready'], ['account', null, 'ready']])
  assert.deepEqual(all[0]?.agents.map(({ windows }) => windows.map(({ window, used }) => [window, used])), [[['five_hour', 62]], [], []])
  assert.ok(!JSON.stringify(all).includes('Mira'))
})

test('a key, a hub of another person and a sign-in without a plan cost money, and an address without a key does not', async () => {
  const s = await bench({ hub: { mode: 'on', accounts: new Set() } })
  openAddresses(s)
  const desk = await s.pair(s.person.accountId, 'Desk')
  const paid = account('codex', null, { method: 'api_key', fingerprint: null })
  await s.poll(desk, [account('claude', MARK), paid], [], AGENTS, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses: MIRA }, sources: [KEY, { ...KEY, id: 'src-two', name: 'Desk model', kind: 'local' }] })
  assert.deepEqual((await listed(s))[0]?.agents.map(({ agent, kind, costs }) => `${agent} ${kind} ${costs}`).toSorted(), ['claude account false', 'claude guest_hub true', 'claude key true', 'claude local false', 'codex account true'])
})

test('a Legan that is too old to say the models of an agent is too old to run that agent', async () => {
  const s = await bench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, BOTH, [], AGENTS, { version: '0.2.12' })
  assert.deepEqual((await listed(s))[0]?.agents.map(({ agent, models, state }) => [agent, models, state]), [['claude', [], 'runner_outdated'], ['codex', [], 'runner_outdated']])
})
