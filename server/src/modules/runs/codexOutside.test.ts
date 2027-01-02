import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { saysGap } from './gaps.ts'
import { gapAt, holdersBeside, holdsByList } from '../../platform/holders/holders.ts'
import { whoMay } from './reach.ts'
import { AGENTS as REPORTED, account, bench, MARK, NOT_HELD, OTHER } from './testing/router.ts'

const FROM = { agent: '0.180.0', legan: '0.2.215', systems: ['Linux', 'macOS'] } as const
const LINUX = { os: 'Ubuntu 24.04', runnerVersion: '0.2.215', version: '0.180.0' }
const NEW = REPORTED.map(agent => (agent.id === 'codex' ? { ...agent, version: '0.180.0' } : agent))
const { outsideFrom } = AGENTS.codex

before(() => { Object.assign(AGENTS.codex, { outsideFrom: FROM }) })
after(() => { Object.assign(AGENTS.codex, { outsideFrom }) })

async function desk({ router = true, open = true, os = 'Ubuntu 24.04', version = '0.2.215', agents = NEW as unknown[] } = {}) {
  const s = await bench({ router, ...(open && { codexOutside: 'open' as const }) })
  const on = await s.pair(s.person.accountId, 'Desk', os)
  const at = { version }
  const claim = async (seen = agents, newer = at) => (await s.poll(on, [account('claude', MARK), account('codex', OTHER)], [], seen, newer)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await claim()
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
  const begin = async (more: object = {}) => {
    const { status, body } = await s.post('/api/runs', { sessionId: `ses-${randomUUID()}`, message: 'Do it', issueId: 'MAIL', ...more })
    assert.equal(status, 200)
    return body.run
  }
  const ask = async (more: object = {}) => (await (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'chat', issueId: 'MAIL', pick: null, ...more } })).json()) as SourceAnswer
  return { s, on, claim, begin, ask }
}

test('a computer may give an agent a text from someone else from the proved system, Legan and version on', () => {
  assert.equal(gapAt('claude', { os: null, version: null }), null)
  assert.equal(gapAt('codex', LINUX), null)
  assert.equal(gapAt('codex', { os: 'macOS 26.1', runnerVersion: '0.3.0', version: '1.0.0' }), null)
  assert.deepEqual(gapAt('codex', { ...LINUX, version: '0.179.9' }), { needs: 'agent', version: '0.180.0', has: '0.179.9' })
  for (const version of [null, 'dev', '0.181.0-alpha.1']) assert.equal(gapAt('codex', { ...LINUX, version })?.needs, 'agent', String(version))
  for (const runnerVersion of [null, '0.2.214']) assert.deepEqual(gapAt('codex', { ...LINUX, runnerVersion }), { needs: 'legan', version: '0.2.215' })
  for (const os of ['Windows 11 Pro', 'Microsoft Windows 11', null]) assert.equal(gapAt('codex', { ...LINUX, os })?.needs, 'system', String(os))
})

test('where no system has passed, no computer gives the agent such work', t => {
  t.after(() => Object.assign(AGENTS.codex, { outsideFrom: FROM }))
  Object.assign(AGENTS.codex, { outsideFrom: { ...FROM, systems: [] } })
  for (const os of ['Ubuntu 24.04', 'macOS 26.1', 'Windows 11']) assert.equal(gapAt('codex', { ...LINUX, os })?.needs, 'system')
  assert.equal(saysGap(gapAt('codex', LINUX)!, 'codex', '“Desk”'), '“Desk” runs Linux, and Codex can’t do work with a file or text from someone else there yet. Send this again with another agent.')
})

test('the sentence names every agent that may do such work', () => {
  assert.deepEqual(['claude', 'codex', null].map(agent => holdersBeside(agent, holdsByList)), Array(3).fill('Claude Code or Codex'))
  assert.equal(holdersBeside('claude', agent => agent === 'claude'), 'Claude Code')
  assert.deepEqual(whoMay('grok', agent => agent === 'claude'), { why: 'Grok Build can’t do this work now, because it includes a file or text from someone else. Stop this work, then send it again with Claude Code.', step: null })
})

for (const router of [true, false]) {
  const way = router ? 'with the choice of accounts' : 'without the choice of accounts'

  test(`Codex as the default agent does the work with a text from someone else, ${way}`, async () => {
    const { s, claim, begin } = await desk({ router })
    await s.set({ agent: 'codex' })
    const run = await begin(router ? {} : { agent: 'codex' })
    assert.deepEqual([run.agent, run.state, run.queuedReason], ['codex', 'queued', null])
    const [spec] = await claim()
    assert.deepEqual([spec?.id, spec?.agent, spec?.mode, spec?.web], [run.id, 'codex', 'outside', false])
  })

  for (const [what, at, newer, says] of [
    ['an older Codex', { agents: REPORTED }, [NEW, { version: '0.2.215' }], 'Codex 0.177.3 on “Desk” is too old for work with a file or text from someone else. It needs Codex 0.180.0 or newer. Run npm install -g @openai/codex@latest there, and the work begins.'],
    ['an older Legan', { version: '0.2.214' }, [NEW, { version: '0.2.215' }], 'Legan on “Desk” is too old to give Codex work with a file or text from someone else. It needs Legan 0.2.215 or newer. It updates itself when it is idle, and the work begins.'],
  ] as const) test(`${what} waits, says which version it needs, and begins after the update, ${way}`, async () => {
    const { s, claim, begin } = await desk({ router, ...at } as Parameters<typeof desk>[0])
    await s.set({ agent: 'codex' })
    const run = await begin(router ? {} : { agent: 'codex' })
    assert.deepEqual([run.agent, run.state, run.queuedReason], ['codex', 'queued', says])
    assert.deepEqual(await claim(), [])
    const typed = await begin({ issueId: undefined, ...(!router && { agent: 'codex' }) })
    assert.deepEqual((await claim()).map(spec => [spec.id, spec.mode]), [[typed.id, 'work']])
    assert.deepEqual((await claim(newer[0] as unknown[], newer[1])).map(spec => spec.id), [run.id])
  })

  test(`a system without the proof gets no such work and says so, ${way}`, async () => {
    const { s, claim, begin } = await desk({ router, os: 'Windows 11' })
    s.platform.mayTryWindows(s.person.accountId)
    await s.set({ agent: 'codex' })
    const run = await begin(router ? {} : { agent: 'codex' })
    assert.equal(run.queuedReason, '“Desk” runs Windows, and Codex can’t do work with a file or text from someone else there yet. Use Codex on a computer with Linux or macOS, or send this again with another agent.')
    assert.deepEqual(await claim(), [])
  })
}

test('an account of Codex set for a kind of work gets a text from someone else too', async () => {
  const { s, on, claim, begin, ask } = await desk()
  const { source } = await s.keyOf(on, 'codex')
  await s.set({ routes: { chat: { agent: 'codex', source, model: null } } })
  const { chosen } = await ask()
  const run = await begin()
  assert.deepEqual([chosen?.agent, chosen?.source, run.agent, run.choice?.reason], ['codex', source, 'codex', 'your_setting'])
  assert.deepEqual((await claim()).map(spec => [spec.id, spec.mode]), [[run.id, 'outside']])
})

test('a conversation that Codex holds goes on with a text from someone else', async () => {
  const { s, on, claim, begin } = await desk()
  await s.set({ agent: 'codex' })
  const sessionId = 'ses-goes-on'
  const first = await begin({ sessionId, issueId: undefined })
  const [spec] = await claim()
  await s.finish(on, first.id, spec!.leaseToken)
  const second = await begin({ sessionId, issueId: undefined, sources: ['MAIL'] })
  const [next] = await claim()
  assert.deepEqual([next?.id, next?.agent, next?.mode, next?.resumeSessionId], [second.id, 'codex', 'outside', 'agent-session-1'])
})

test('the page learns which computer may give Codex such work', async () => {
  for (const [at, outside] of [[{}, true], [{ agents: REPORTED }, undefined], [{ open: false }, undefined], [{ os: 'Windows 11' }, undefined]] as const) {
    const { s, claim } = await desk(at as Parameters<typeof desk>[0])
    const computer = async () => (await s.records.snapshot(s.person.accountId)).records.find(record => record.collection === 'computers')
    const saved = await computer()
    await claim((at as { agents?: unknown[] }).agents)
    assert.deepEqual(await computer(), saved)
    const agents = saved?.data?.['agents'] as { id: string; outside?: true }[]
    assert.deepEqual(agents.map(agent => [agent.id, agent.outside]), [['claude', undefined], ['codex', outside]], JSON.stringify(at))
  }
})

test('while the switch is off, the default goes to Claude Code, a pick of Codex is refused, and waiting work of Codex ends with the reason', async () => {
  const { s, claim, begin, ask } = await desk({ open: false, agents: REPORTED })
  await s.set({ agent: 'codex' })
  assert.deepEqual([(await ask()).chosen?.agent, (await begin()).agent], ['claude', 'claude'])
  assert.deepEqual((await ask({ pick: { agent: 'codex', chosen: true } })).refused, { reason: NOT_HELD.reason, text: NOT_HELD.error, machine: null, account: null })
  const refused = await begin({ pick: { agent: 'codex', chosen: true } })
  assert.deepEqual([refused.agent, refused.state, refused.error], ['codex', 'failed', NOT_HELD.error])
  await claim()
  const waiting = await begin({ issueId: undefined })
  await s.platform.db.query("update runs_runs set mode = 'outside', web = false where id = $1", [waiting.id])
  assert.deepEqual(await claim(), [])
  assert.deepEqual([(await s.run(waiting.id)).state, (await s.run(waiting.id)).error], ['failed', NOT_HELD.error])
})

const TOO_OLD = 'Codex 0.177.3 on “Desk” is too old for work with a file or text from someone else. It needs Codex 0.180.0 or newer. Run npm install -g @openai/codex@latest there, and the work begins.'

test('jobs that wait for a newer Codex hold up no other work', async () => {
  const { s, claim, begin } = await desk({ agents: REPORTED })
  await s.set({ agent: 'codex' })
  const waiting = []
  for (let n = 0; n < 5; n++) waiting.push(await begin())
  assert.deepEqual(waiting.map(run => run.queuedReason), Array(5).fill(TOO_OLD))
  const typed = await begin({ issueId: undefined })
  assert.equal(typed.queuedReason, null)
  assert.deepEqual((await claim()).map(spec => spec.id), [typed.id])
})

for (const router of [true, false]) test(`work that waits for a newer Codex says so when Codex is no longer on the computer, ${router ? 'with' : 'without'} the choice of accounts`, async () => {
  const { s, claim, begin } = await desk({ router, agents: REPORTED })
  await s.set({ agent: 'codex' })
  const run = await begin(router ? {} : { agent: 'codex' })
  assert.equal(run.queuedReason, TOO_OLD)
  await claim(REPORTED.filter(agent => agent.id !== 'codex'))
  s.platform.clock.advance(5_000)
  for (let look = 0; look < 5; look++) await s.runs.sweep()
  assert.equal((await s.run(run.id)).queuedReason, router ? 'Codex isn’t installed on “Desk”. Install it there, and the work begins.' : 'No online computer has Codex ready. Only Claude Code or Codex may do this work for now, because it includes a file or text from someone else. Set up Codex on one, and the work begins.')
})

test('work of Codex that waits while Legan closes such work to it says which agent can do it', async () => {
  const { s, claim, begin } = await desk({ router: false })
  await claim(NEW.filter(agent => agent.id !== 'codex'))
  const run = await begin({ agent: 'codex' })
  assert.match(run.queuedReason ?? '', /Only Claude Code or Codex may do this work for now/)
  s.platform.config.outsideTextFor = () => agent => agent !== 'codex'
  s.platform.clock.advance(5_000)
  for (let look = 0; look < 5; look++) await s.runs.sweep()
  assert.equal((await s.run(run.id)).queuedReason, 'No online computer has Codex ready. Codex can’t do this work now, because it includes a file or text from someone else. Stop this work, then send it again with Claude Code.')
})
