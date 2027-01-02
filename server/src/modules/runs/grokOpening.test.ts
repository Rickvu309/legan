import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError, loadConfig, type AccountId } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import { testSignIn, type TestSignIn } from '../identity/index.ts'
import type { MutationResult } from '../workspace/index.ts'
import { agentsStored, asGrok, beatWithGrok, choosing, GROK, grokAccount, grokBench, WITH_GROK } from './testing/grok.ts'
import { account, AGENTS, MARK } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof grokBench>>

const ADDRESS = { id: 'src-grok', agent: GROK, name: 'My gateway', kind: 'key', host: 'ai.example.net', model: null, rev: 1, problem: null }

const rule = (s: Bench, env: Record<string, string>) => {
  s.platform.config.openAgents = loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN, ...env }).openAgents
}
const listing = (s: Bench, workspace: AccountId) => rule(s, { GROK_BUILD: 'list', GROK_BUILD_ACCOUNTS: workspace })
const closing = (s: Bench, workspace: AccountId) => rule(s, { GROK_BUILD: 'off', GROK_BUILD_ACCOUNTS: workspace })

const closed = (error: unknown): boolean => {
  assert.ok(error instanceof HttpError)
  assert.deepEqual([error.status, error.code, error.message], [409, 'agent_not_open', 'Grok Build isn’t open to you yet. Choose another agent.'])
  return true
}

let sent = 0
const sending = (s: Bench, workspace: AccountId, person: AccountId) =>
  s.runs.start(workspace, { sessionId: `opening-${++sent}`, requestId: `opening-${sent}`, message: 'Do it', startedBy: person, ...choosing(true) })

test('a sign-in, an address and a default saved while Grok Build was open are still there after it closed and opened again, and waiting work begins', async t => {
  t.mock.property(LIST.grok.can, 'addresses', true)
  const s = await grokBench()
  const owner = s.person.accountId
  closing(s, owner)
  const desk = await s.computer('Desk')
  const beat = async (agents: unknown[] = WITH_GROK) => {
    const named = agents === WITH_GROK
    const commands = await s.poll(desk, [account('claude', MARK), ...(named ? [grokAccount()] : [])], [], agents, { sources: named ? [ADDRESS] : [] })
    return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const save = async (): Promise<string> => {
    const mutation = { mutationId: `default-${++sent}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: GROK, models: {} } }
    const response = await s.request('POST', '/api/sync/mutations', { headers: { ...s.person.headers, 'x-legan-agents': `claude,codex,${GROK}` }, body: { mutations: [mutation] } })
    const { results: [result] } = (await response.json()) as { results: MutationResult[] }
    return result?.status === 'refused' ? result.reason : String(result?.status)
  }
  const kept = async () => (await s.records.snapshot(owner)).records.flatMap(({ collection, id, data }) => (data?.['agent'] === GROK && ['agentAccounts', 'aiSources', 'settings'].includes(collection) ? [{ collection, id, data }] : []))
    .toSorted((a, b) => a.collection.localeCompare(b.collection))

  await beat()
  assert.equal(await save(), 'agent_not_open')
  assert.deepEqual(await kept(), [])

  listing(s, owner)
  await beat()
  assert.equal(await save(), 'applied')
  const first = await s.start()
  const [spec] = await beat()
  assert.deepEqual([spec?.id, spec?.agent], [first.id, GROK])
  assert.ok(spec)
  await s.finish(desk, first.id, spec.leaseToken)
  const waiting = await s.start()
  const before = await kept()
  assert.deepEqual(before.map(({ collection }) => collection), ['agentAccounts', 'aiSources', 'settings'])

  closing(s, owner)
  for (const agents of [WITH_GROK, AGENTS]) {
    assert.deepEqual(await beat(agents), [])
    assert.deepEqual(await kept(), before)
  }
  const held = await s.run(waiting.id)
  assert.deepEqual([held.state, held.agent], ['queued', GROK])

  listing(s, owner)
  assert.deepEqual((await beat()).map(({ id, agent }) => [id, agent]), [[waiting.id, GROK]])
  assert.deepEqual(await kept(), before)
})

test('a member uses Grok Build in a workspace that has opened it', async () => {
  const s = await grokBench()
  const host = s.person.accountId
  const { accountId: member } = await testSignIn(s.app, s.platform)
  listing(s, host)
  await membersFor(s.platform.db, host).allowSeveral()
  await fixtureMember(s.platform.db, host, member)
  const there = await s.pair(host, 'Laptop there', undefined, member)
  const own = await s.pair(member, 'Laptop')
  for (const on of [there, own]) assert.deepEqual(await beatWithGrok(s, on), [])
  const shown = async (workspace: AccountId) => (await s.machines.list(workspace)).map(({ agents }) => agents.some(({ id }) => id === GROK))
  assert.deepEqual([await shown(host), await shown(member)], [[true], [false]])

  await assert.rejects(sending(s, member, member), closed)
  assert.deepEqual(await agentsStored(s.platform.db), [])
  const { id } = await sending(s, host, member)
  assert.deepEqual(await beatWithGrok(s, own), [])
  assert.deepEqual((await beatWithGrok(s, there)).map(run => [run.id, run.agent]), [[id, GROK]])
})

test('from the opening time on, work with Grok Build is refused for an earlier person in a new workspace and for a new person in an earlier one', async () => {
  const s = await grokBench()
  const create = async ({ accountId, headers }: TestSignIn) => {
    const response = await s.request('POST', '/api/auth/workspace', { headers, body: { name: `Office ${accountId.slice(-6)}` } })
    assert.ok(response.ok, `the workspace answered ${response.status}`)
  }
  const earlier = await testSignIn(s.app, s.platform)
  await create(earlier)
  s.platform.clock.advance(1)
  rule(s, { GROK_BUILD: 'on', GROK_BUILD_OPENS: s.platform.clock.now().toISOString() })
  const later = await testSignIn(s.app, s.platform)
  await create(s.person)
  await create(later)
  const members = membersFor(s.platform.db, earlier.accountId)
  await members.allowSeveral()
  await members.join(later.accountId, 'Member')

  await assert.rejects(sending(s, s.person.accountId, s.person.accountId), closed, 'an earlier person in a new workspace')
  await assert.rejects(sending(s, earlier.accountId, later.accountId), closed, 'a new person in an earlier workspace')
  assert.deepEqual(await agentsStored(s.platform.db), [])
  assert.equal((await sending(s, later.accountId, later.accountId)).agent, GROK)
})

for (const router of [true, false]) test(`${router ? 'router on' : 'ROUTER=off'}: a waiting turn of the Bot’s conversation reaches no computer with Grok Build once it is closed`, async () => {
  const s = await grokBench({ router })
  const owner = s.person.accountId
  listing(s, owner)
  const desk = await s.computer('Desk')
  assert.deepEqual(await beatWithGrok(s, desk), [])
  const turn = await s.start({ mode: 'chat' })
  assert.equal(turn.mode, 'chat')
  await asGrok(s.platform.db, turn.id)
  closing(s, owner)
  for (let poll = 0; poll < 2; poll++) {
    assert.deepEqual(await beatWithGrok(s, desk), [])
    await s.settled()
  }
  const { state, agent } = await s.run(turn.id)
  assert.ok(['queued', 'failed'].includes(state), `the turn is ${state}`)
  assert.equal(agent, GROK)
})
