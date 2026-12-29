import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { setPollHold } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { account, bench, MARK } from './testing/router.ts'

const BATCH = 5
const PAUSE = 10_000
const OMITTED = 'Something attached to this work has since been deleted or closed to Legan'
const WAITS = { state: 'queued', agent: 'codex', queuedCause: 'agent_not_ready' }

async function desk(t: TestContext, router: boolean) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
  const s = await bench({ router })
  const mine = await s.computer('Mine', [account('claude', MARK), account('codex', null)])
  let made = 0
  const change = async (collection: string, id: string, data?: Record<string, unknown>) => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `change-${++made}`, collection, id, ...(data ? { op: 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  for (const id of ['doc-a', 'doc-b']) await change('documents', id, { title: id, body: [{ type: 'p', text: 'Draft total' }] })
  const opens = (isOpen: boolean) => {
    s.platform.config.openAgents = async () => agent => agent !== 'codex' || isOpen
  }
  const closesAfterReport = () => {
    let reported = false
    s.platform.config.openAgents = async () => {
      const isOpen = !reported
      reported = true
      return agent => agent !== 'codex' || isOpen
    }
  }
  const oneAtOnce = async () => {
    const { status } = await s.request('PUT', `/api/machines/${mine.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })
    assert.equal(status, 200)
  }
  const send = (agent: AgentId, more: Partial<StartInput> = {}) => s.start({ ...(router ? { pick: { agent, chosen: true } } : { agent }), ...more })
  const prepared: string[] = []
  const failing = new Set<string>()
  s.runs.promptRules(async (_, run) => {
    if (!run.retained) return null
    prepared.push(run.runId)
    if (failing.has(run.runId)) throw new Error('Try later')
    return null
  })
  const taken = async () => (await s.claim(mine)).map(run => run.id)
  const looksAgainIn = async () => {
    const timers = t.mock.method(globalThis, 'setTimeout')
    setPollHold(s.platform, 300)
    try {
      assert.deepEqual(await taken(), [])
      return timers.mock.calls.flatMap(({ arguments: [, ms], stack }) => (/^\s+at \S*onPoll \(.*\/runs\/store\.ts/m.test(stack.stack ?? '') ? [ms] : []))
    } finally {
      timers.mock.restore()
      setPollHold(s.platform, 0)
    }
  }
  return { ...s, mine, change, opens, closesAfterReport, oneAtOnce, send, prepared, failing, taken, looksAgainIn }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: work whose agent closed and work that can’t be prepared yet both stay in line, and the work behind them starts`, async t => {
    const s = await desk(t, router)
    await s.oneAtOnce()
    const closed = [await s.send('codex', { sources: ['doc-b'] })]
    while (closed.length <= BATCH) closed.push(await s.send('codex'))
    const paused = await s.send('claude', { sources: ['doc-a'] })
    s.failing.add(paused.id)
    for (const id of ['doc-a', 'doc-b']) await s.change('documents', id)
    s.closesAfterReport()
    assert.deepEqual(await s.taken(), [])
    assert.deepEqual(s.prepared, [paused.id])

    const free = await s.send('claude')
    s.closesAfterReport()
    const [given, ...more] = await s.claim(s.mine)
    assert.deepEqual([given?.id, more], [free.id, []])
    await s.finish(s.mine, free.id, given!.leaseToken)
    await s.settled()
    for (const { id } of closed) {
      const { state, agent, queuedCause, queuedReason } = await s.run(id)
      assert.deepEqual({ state, agent, queuedCause }, WAITS)
      assert.match(queuedReason ?? '', /^Codex isn’t open to you now\. /)
    }
    assert.deepEqual(await s.looksAgainIn(), [PAUSE - 5_000])
    assert.deepEqual(s.prepared, [paused.id])

    await s.runs.stop(s.person.accountId, paused.id)
    assert.deepEqual(await s.looksAgainIn(), [])
    assert.deepEqual(s.prepared, [paused.id])
    s.opens(true)
    assert.deepEqual(await s.taken(), router ? [] : closed.slice(1, BATCH).map(({ id }) => id))
    assert.deepEqual(s.prepared, [paused.id, closed[0]!.id])
  })

  test(`${how}: work a computer was given but never took goes back in line when its agent closed, and is prepared once the agent opens`, async t => {
    const s = await desk(t, router)
    const { id } = await s.send('codex', { sources: ['doc-b'] })
    assert.deepEqual(await s.taken(), [id])
    await s.change('documents', 'doc-b')
    s.platform.clock.advance(60_000)
    s.closesAfterReport()
    assert.deepEqual(await s.taken(), [])
    assert.deepEqual([(await s.run(id)).state, s.prepared], ['queued', []])
    s.opens(true)
    assert.deepEqual([await s.taken(), s.prepared], [[], [id]])
    const [again] = await s.claim(s.mine)
    assert.equal(again?.id, id)
    assert.ok(again?.prompt.includes(OMITTED))
  })

  for (const [change, state] of [['became private', 'failed'], ['was deleted', 'stopped']] as const) test(`${how}: work a computer was given but never took ends when its private issue ${change}, also when its agent closed`, async t => {
    const s = await desk(t, router)
    await s.change('projects', 'p-1', { name: 'Project' })
    const issue = { title: 'Add it', importedPrivate: true }
    await s.change('issues', 'ONE', { ...issue, project: 'p-1' })
    const { id } = await s.send('codex', { issueId: 'ONE' })
    assert.deepEqual(await s.taken(), [id])
    await s.change('issues', 'ONE', { ...issue, project: null })
    if (change === 'was deleted') await s.change('issues', 'ONE')
    assert.equal((await s.run(id)).state, 'running')
    s.platform.clock.advance(60_000)
    s.closesAfterReport()
    assert.deepEqual(await s.taken(), [])
    assert.equal((await s.run(id)).state, state)
  })
}
