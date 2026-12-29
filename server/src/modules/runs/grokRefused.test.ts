import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, HubReport } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunView } from './index.ts'
import { agentsStored, asGrok, beatWithGrok, buildWith, choosing, CLICKED, GROK, grokAccount, grokBench, outcomeOf, putIssue, saysPlainly, WITH_GROK } from './testing/grok.ts'
import { account, MARK, SHARED, type Paired } from './testing/router.ts'

const HUB_REPORT: HubReport = { address: '100.64.0.9:47820', version: '0.2.40', accounts: ['anthropic', 'responses'].map(form => ({ id: `acc-${form}`, label: 'Work key', kind: 'key', form, on: true })), callers: [] } as HubReport

async function joinedBench(router: boolean) {
  const open = new Set<string>()
  const s = await grokBench({ router, hub: { mode: 'list', accounts: open } })
  open.add(s.person.accountId)
  const desk = await s.pair(s.person.accountId, 'Desktop')
  const laptop = await s.pair(s.person.accountId, 'Laptop')
  const beat = async (on: Paired) => (await s.poll(on, [], [], WITH_GROK, { hub: { rev: null, state: on === desk ? HUB_REPORT : null } })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  for (const on of [desk, laptop]) await beat(on)
  const ok = async (method: string, path: string, init: object) => {
    const res = await s.request(method, path, init)
    assert.ok(res.ok, `${path} ${res.status}`)
    return res.status === 204 ? null : res.json()
  }
  const { join: { id } } = await ok('PUT', `/api/machines/${laptop.machineId}/hub`, { headers: s.person.headers, body: { hub: desk.machineId } }) as { join: { id: string } }
  await ok('POST', '/api/runner/hub/offer', { token: laptop.token, body: { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' } })
  await ok('POST', '/api/runner/hub/answer', { token: desk.token, body: { join: id, joined: true } })
  await beat(desk)
  return { s, laptop, beat, hub: `${GROK}/hub/${desk.machineId}`, claudeHub: `claude/hub/${desk.machineId}` }
}

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: work with text from someone else is refused for Grok Build when it is sent, and Claude Code doesn’t get it`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    await beatWithGrok(s, desk)
    await putIssue(s, 'MKT-1', { outside: true })
    const response = await s.request('POST', '/api/runs', { headers: { ...s.person.headers, 'x-legan-agents': `claude,codex,${GROK}` }, body: { requestId: 'http-outside', sessionId: 'ses-new', issueId: 'MKT-1', message: 'Go on', ...choosing(router) } })
    const answer = (await response.json()) as { run?: RunView; error?: { code: string; message: string } }
    const ended = answer.run && await s.run(answer.run.id)
    if (ended) assert.equal(ended.state, 'failed')
    const code = answer.error?.code ?? ended?.reason
    assert.equal(code, 'not_held')
    saysPlainly(answer.error?.message ?? ended?.error ?? null)
    assert.ok((await agentsStored(s.platform.db)).every(agent => agent === GROK))
  })

  test(`${name}: waiting work with text from someone else ends with a sentence when a computer with Grok Build asks for work`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    await putIssue(s, 'MKT-1', { outside: true })
    const run = await s.start({ issueId: 'MKT-1' })
    assert.equal(run.mode, 'outside')
    await asGrok(s.platform.db, run.id)
    assert.deepEqual(await beatWithGrok(s, desk), [])
    const { state, reason, error, agent } = await s.run(run.id)
    assert.deepEqual([state, reason, agent], ['failed', 'not_held', GROK])
    saysPlainly(error)
  })

  test(`${name}: the Bot’s conversation is refused for Grok Build when it is sent, and Claude Code doesn’t get it`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    await beatWithGrok(s, desk)
    const { state, sentence } = await outcomeOf(s, s.start({ mode: 'chat', ...choosing(router) }))
    assert.ok(['refused', 'failed'].includes(state), `the turn is ${state}`)
    saysPlainly(sentence)
    assert.match(sentence, /Grok Build/)
    assert.ok((await agentsStored(s.platform.db)).every(agent => agent === GROK))
  })

  test(`${name}: a waiting turn of the Bot’s conversation ends with a sentence when a computer with Grok Build asks for work`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    const run = await s.start({ mode: 'chat' })
    assert.equal(run.mode, 'chat')
    await asGrok(s.platform.db, run.id)
    assert.deepEqual(await beatWithGrok(s, desk), [])
    const { state, error, agent } = await s.run(run.id)
    assert.deepEqual([state, agent], ['failed', GROK])
    saysPlainly(error)
    assert.match(error, /Grok Build/)
  })

  test(`${name}: a hub is refused for Grok Build when work is sent there, and the hub’s Claude Code doesn’t get it`, async () => {
    const { s, laptop, beat, hub } = await joinedBench(router)
    const { state, sentence } = await outcomeOf(s, s.start({ pick: { source: hub, machine: laptop.machineId, ...CLICKED } }))
    assert.ok(['refused', 'failed'].includes(state), `the work is ${state}`)
    saysPlainly(sentence)
    assert.match(sentence, /Grok Build/)
    assert.match(sentence, /hub/)
    assert.deepEqual(await beat(laptop), [])
    assert.ok((await agentsStored(s.platform.db)).every(agent => agent === GROK))
  })

  test(`${name}: work that waits for a hub with Grok Build ends with a sentence when its computer asks for work`, async () => {
    const { s, laptop, beat, hub, claudeHub } = await joinedBench(router)
    const run = await s.start({ pick: { source: claudeHub, machine: laptop.machineId } })
    assert.equal(run.state, 'queued')
    await asGrok(s.platform.db, run.id, hub)
    assert.deepEqual(await beat(laptop), [])
    const { state, error, agent } = await s.run(run.id)
    assert.deepEqual([state, agent], ['failed', GROK])
    saysPlainly(error)
    assert.match(error, /Grok Build/)
    assert.match(error, /hub/)
  })

  test(`${name}: a build with a lent account that waits for Grok Build ends with a sentence, and no computer gets it`, async t => {
    t.mock.property(AGENTS.grok.can, 'builds', true)
    const s = await grokBench({ router })
    const proxy = { proxy: { address: '100.64.0.9:47810', name: null } }
    const studio = await s.computer('Studio')
    const lend = () => s.poll(studio, [account('claude', MARK), grokAccount()], [], WITH_GROK, proxy)
    await lend()
    const laptop = await s.pair(s.person.accountId, 'Laptop')
    await beatWithGrok(s, laptop)
    const { id: signIn } = await s.keyOf(studio, 'claude')
    const lent = (n: number) => s.start({ ...buildWith(signIn, n), machineId: laptop.machineId, ...(router ? { pick: { source: SHARED, machine: laptop.machineId } } : { agent: 'claude' as const }) })
    const usual = await lent(1)
    await lend()
    assert.deepEqual((await beatWithGrok(s, laptop)).map(({ id, work }) => [id, work && 'proxy' in work && work.proxy?.machine]), [[usual.id, studio.machineId]], 'the same build is lent an account for Claude Code')
    const run = await lent(2)
    await asGrok(s.platform.db, run.id)
    await s.platform.db.query("update runs_runs set work = work || jsonb_build_object('account', $2::text) where id = $1", [run.id, (await s.keyOf(studio, GROK)).id])
    await lend()
    assert.deepEqual((await beatWithGrok(s, laptop, [usual.id])).map(({ id, agent }) => [id, agent]), [])
    const { state, error, agent, queuedReason } = await s.run(run.id)
    assert.deepEqual([state, agent], ['failed', GROK], `it waits: ${queuedReason}`)
    saysPlainly(error)
    assert.match(error, /Grok Build/)
    assert.doesNotMatch(error, /too old|proxy on/, 'nothing the person does there would help')
  })
}

test('a build that is to use Grok Build’s account on another computer ends with a sentence when its computer asks for work, and no computer gets it', async () => {
  const s = await grokBench()
  const [studio, laptop] = [await s.computer('Studio'), await s.computer('Laptop')]
  const lend = () => beatWithGrok(s, studio, [], { proxy: { address: '100.64.0.9:47810', name: null } })
  await lend()
  const { id, source } = await s.keyOf(studio, GROK)
  const build = await s.start({ ...buildWith(id), machineId: laptop.machineId, pick: { source, machine: laptop.machineId, ...CLICKED } })
  assert.deepEqual(await beatWithGrok(s, laptop), [])
  assert.deepEqual(await lend(), [])
  const { state, error: sentence } = await s.run(build.id)
  assert.equal(state, 'failed')
  saysPlainly(sentence)
  assert.match(sentence, /Grok Build/)
  assert.doesNotMatch(sentence, /too old|proxy on/, 'nothing the person does there would help')
  assert.ok((await agentsStored(s.platform.db)).every(agent => agent === GROK))
})

for (const [what, settings] of [
  ['the default agent', (agent: AgentId) => ({ agent })],
  ['the setting for this kind of work', (agent: AgentId) => ({ agent: 'claude', routes: { chat: { agent, source: null, model: null } } })],
] as const) {
  test(`when ${what} is Grok Build, work goes to Grok Build and never to Claude Code`, async () => {
    const s = await grokBench()
    const desk = await s.computer('Desk')
    await beatWithGrok(s, desk)
    await s.set(settings(GROK))
    assert.equal((await s.start()).agent, GROK)
    assert.deepEqual((await beatWithGrok(s, desk)).map(({ agent }) => agent), [GROK])
  })

  test(`when ${what} is Grok Build, work with text from someone else goes to Claude Code, as it does for Codex`, async () => {
    for (const agent of ['codex', GROK] as const) {
      const s = await grokBench()
      const desk = await s.computer('Desk')
      const beat = async () => (await s.poll(desk, [account('claude', MARK), account('codex', null), grokAccount()], [], WITH_GROK)).flatMap(command => (command.type === 'run' ? [command.run] : []))
      await beat()
      await putIssue(s, 'MKT-1', { outside: true })
      await s.set(settings(agent))
      assert.equal((await s.start()).agent, agent, 'the setting holds for work without such text')
      const { id } = await s.start({ issueId: 'MKT-1' })
      assert.equal((await s.run(id)).agent, 'claude')
      assert.equal((await beat()).find(run => run.id === id)?.agent, 'claude')
    }
  })
}
