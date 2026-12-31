import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { account, AGENTS, bench, joined, MARK } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const BOTH = [account('claude', MARK), account('codex', null)]
const ONLY_CODEX = AGENTS.filter(({ id }) => id === 'codex')
const BY_HAND: Partial<StartInput> = { agent: 'claude', pick: { agent: 'claude' } }

function codexByChoice(t: TestContext) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
}

async function desk(router = true) {
  const s = await bench({ router })
  const on = await s.computer('Desk', BOTH)
  const owner = s.person.accountId
  type Id = Parameters<typeof s.runs.rerun>[1]
  const again = (id: Id, more: Partial<Parameters<typeof s.runs.rerun>[2]> = {}) => s.runs.rerun(owner, id, { startedBy: owner, ...more })
  const stopped = async (more: Partial<StartInput> = {}) => {
    const { id } = await s.start(more)
    await s.runs.stop(owner, id)
    return id
  }
  const stopAgain = async (id: Id) => {
    const next = await again(id)
    await s.runs.stop(owner, next.id)
    return next.id
  }
  const works = async (id: Id, last?: object) => {
    const [spec] = await s.claim(on)
    assert.equal(spec?.id, id)
    await s.finish(on, id, spec!.leaseToken, last)
  }
  const issue = async (id: string, more: object = {}) => {
    await s.records.mutate(owner, 'browser', [{ mutationId: `issue-${id}`, op: 'put', collection: 'issues', id, data: { title: 'Fix it', description: 'Do it', project: null, ...more } as never }])
    return id
  }
  return { ...s, on, owner, again, stopped, stopAgain, works, issue }
}

test('send again: a person whose only ready agent has to be chosen makes it the default, stops the waiting work, and gets it by sending again', async t => {
  codexByChoice(t)
  const s = await bench({ router: true })
  const on = await s.pair(s.person.accountId, 'Desk')
  await s.poll(on, [account('codex', null)], [], ONLY_CODEX)
  const { id } = await s.start()
  await s.settled()
  const waits = await s.run(id)
  assert.deepEqual([waits.agent, waits.state, waits.queuedCause], ['claude', 'queued', 'agent_not_ready'])
  await s.set({ agent: 'codex', models: { codex: 'gpt-5.5' } })
  const early = await s.post(`/api/runs/${id}/rerun`, {})
  assert.deepEqual([early.status, early.body.error?.code], [409, 'session_busy'])
  await s.runs.stop(s.person.accountId, id)
  const { status, body } = await s.post(`/api/runs/${id}/rerun`, {})
  assert.deepEqual([status, body.run.agent, body.run.requestedModel], [200, 'codex', 'gpt-5.5'])
  const given = (await s.poll(on, [account('codex', null)], [], ONLY_CODEX)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.deepEqual(given.map(run => [run.id, run.agent]), [[body.run.id, 'codex']])
})

test('send again: work that was sent again twice and never started takes the new default, and keeps it after that', async t => {
  codexByChoice(t)
  const { stopped, stopAgain, again, set, runs, owner } = await desk()
  const third = await stopAgain(await stopAgain(await stopped()))
  await set({ agent: 'codex' })
  const taken = await again(third)
  assert.equal(taken.agent, 'codex')
  await runs.stop(owner, taken.id)
  await set({ agent: 'claude' })
  assert.equal((await again(taken.id)).agent, 'codex')
})

test('send again: an agent picked by hand stays, also after two repeats', async t => {
  codexByChoice(t)
  const { stopped, stopAgain, again, set } = await desk()
  const once = await stopped(BY_HAND)
  const twice = await stopAgain(await stopAgain(await stopped(BY_HAND)))
  await set({ agent: 'codex' })
  assert.equal((await again(once)).agent, 'claude')
  assert.equal((await again(twice)).agent, 'claude')
})

test('send again: waiting work that a person sent to an agent by hand stays with it', async t => {
  codexByChoice(t)
  const { start, again, set, runs, owner } = await desk()
  const { id } = await start()
  await again(id, { pick: { agent: 'claude' } })
  await runs.stop(owner, id)
  await set({ agent: 'codex' })
  assert.equal((await again(id)).agent, 'claude')
})

test('send again: work that had started stays with its agent, also when its repeats never started', async t => {
  codexByChoice(t)
  const { start, works, stopAgain, again, set } = await desk()
  const { id } = await start()
  await works(id, { type: 'failed', error: 'It broke.' })
  const last = await stopAgain(await stopAgain(id))
  await set({ agent: 'codex' })
  assert.equal((await again(last)).agent, 'claude')
})

test('send again: a message that never started takes the new default, unless its conversation began with an agent picked by hand', async t => {
  codexByChoice(t)
  const { start, works, stopped, again, set } = await desk()
  const waits = async (sessionId: string, first: Partial<StartInput>) => {
    const { id } = await start({ sessionId, ...first })
    await works(id)
    return stopped({ sessionId })
  }
  const [usual, byHand] = [await waits('ses-usual', {}), await waits('ses-by-hand', BY_HAND)]
  await set({ agent: 'codex' })
  assert.equal((await again(usual)).agent, 'codex')
  assert.equal((await again(byHand)).agent, 'claude')
})

test('send again: an agent or a model named with it wins over the new default', async t => {
  codexByChoice(t)
  const { stopped, again, set } = await desk()
  const [agent, model, pick] = [await stopped(), await stopped(), await stopped()]
  await set({ agent: 'codex' })
  assert.equal((await again(agent, { agent: 'claude' })).agent, 'claude')
  assert.equal((await again(model, { model: 'opus' })).agent, 'claude')
  assert.equal((await again(pick, { pick: { agent: 'claude' } })).agent, 'claude')
})

test('send again: a saved setting for this kind of work, and text from someone else, keep the agent that new work would get', async t => {
  codexByChoice(t)
  const { stopped, again, set, issue } = await desk()
  const [saved, outside] = [await stopped(), await stopped({ issueId: await issue('MAIL-1', { outside: true }) })]
  await set({ agent: 'codex' })
  const next = await again(outside)
  assert.deepEqual([next.agent, next.mode], ['claude', 'outside'])
  await set({ agent: 'codex', routes: { chat: { agent: 'claude', source: null, model: null } } })
  assert.equal((await again(saved)).agent, 'claude')
})

test('send again: a colleague is asked before the default agent of somebody else is used for them', async t => {
  codexByChoice(t)
  const s = await desk()
  const { stopped, again, set, issue, computer, records, owner } = s
  const colleague = await joined(s)
  await computer('Theirs', BOTH, undefined, colleague)
  await records.mutate(owner, 'browser', [{ mutationId: 'team', op: 'put', collection: 'teams' as string, id: 'all', data: { name: 'All', access: 'open', members: [] } }])
  const id = await stopped({ issueId: await issue('LEG-1', { team: 'all' }) })
  await set({ agent: 'codex' })
  await assert.rejects(again(id, { startedBy: colleague }), error => error instanceof HttpError && error.code === 'agent_not_chosen')
})

test('send again: a colleague’s own work stays with its agent when the owner makes another agent the default', async t => {
  codexByChoice(t)
  const { start, again, set, runs, owner, computer } = await desk()
  const colleague = newAccount()
  await computer('Theirs', BOTH, undefined, colleague)
  const { id } = await start({ startedBy: colleague })
  await runs.stop(owner, id)
  await set({ agent: 'codex' })
  assert.equal((await again(id, { startedBy: colleague })).agent, 'claude')
})

test('send again: with Codex as a new default that nobody has to choose first, the agent stays', async () => {
  const { stopped, again, set } = await desk()
  const id = await stopped()
  await set({ agent: 'codex' })
  assert.equal((await again(id)).agent, 'claude')
})

test('send again, with ROUTER=off: the agent stays', async t => {
  codexByChoice(t)
  const { stopped, again, set } = await desk(false)
  const [usual, byHand] = [await stopped(), await stopped({ agent: 'claude' })]
  await set({ agent: 'codex' })
  assert.equal((await again(usual)).agent, 'claude')
  assert.equal((await again(byHand)).agent, 'claude')
})
