import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { SourceAnswer, SourcePick, WorkKind } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, nameOf } from '../../platform/agents/agentList.ts'
import { settingFor } from './setting.ts'
import { MARK as CLAUDES, SHARED, account, bench, NOT_HELD, CLAUDE_ONLY } from './testing/router.ts'

const REPORTED = AGENT_IDS.map(id => ({ id, name: nameOf(id), version: AGENTS[id].oldestBuilder ?? AGENTS[id].oldest }))
const OTHERS = AGENT_IDS.filter(id => id !== 'claude').map(id => ({ agent: id, name: nameOf(id) }))
const signIn = (agent: (typeof AGENT_IDS)[number]) => account(agent, MARK, { method: AGENTS[agent].planSignIn.method })
const MARK = 'e'.repeat(64)
const KINDS = ['chat', 'document', 'message', 'build'] as const satisfies readonly WorkKind[]
const MODELS = { claude: 'opus' }

async function beside(agent: (typeof AGENT_IDS)[number]) {
  const s = await bench({ grokBuild: 'open' })
  Object.assign(s.person.headers, { 'x-legan-agents': AGENT_IDS.join(',') })
  const desk = await s.pair(s.person.accountId, 'Desk')
  const claim = async () => (await s.poll(desk, [account('claude', CLAUDES), signIn(agent)], [], REPORTED, { version: AGENTS[agent].modesFrom })).flatMap(c => (c.type === 'run' ? [c.run] : []))
  await claim()
  const { source } = await s.keyOf(desk, agent)
  const write = async (collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: randomUUID(), collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  await write('issues', 'OWN', { title: 'Typed here' })
  await write('issues', 'LATER', { title: 'Marked later' })
  await write('issues', 'MAIL', { title: 'From a client', outside: true })
  const set = (data: Record<string, unknown>) => s.set({ machine: desk.machineId, models: MODELS, ...data })
  const ask = async (work: object, pick: SourcePick | null = null) => {
    const res = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'chat', pick, ...work } })
    assert.equal(res.status, 200)
    return (await res.json()) as SourceAnswer
  }
  const begin = async (work: object, pick: SourcePick | null = null) => {
    const { status, body } = await s.post('/api/runs', { sessionId: `ses-${randomUUID()}`, message: 'Do it', ...work, pick })
    assert.equal(status, 200)
    return body.run
  }
  const refused = async (work: object, pick: SourcePick | null = null) => {
    assert.deepEqual((await ask(work, pick)).refused, { reason: NOT_HELD.reason, text: NOT_HELD.error, machine: null, account: null })
    const run = await begin(work, pick)
    assert.deepEqual([run.agent, run.state, run.reason, run.error], [agent, 'failed', NOT_HELD.reason, NOT_HELD.error])
    assert.deepEqual(await claim(), [])
  }
  const talked = async (work: object = {}) => {
    const sessionId = `ses-${randomUUID()}`
    const run = await begin({ sessionId, ...work }, { agent })
    const [spec] = await claim()
    assert.deepEqual([spec?.id, spec?.agent], [run.id, agent])
    return { sessionId, run, spec: spec!, done: () => s.finish(desk, run.id, spec!.leaseToken) }
  }
  return { s, desk, claim, source, write, set, ask, begin, refused, talked }
}

for (const { agent, name } of OTHERS) {
  test(`${name} as the default agent leaves work with text from someone else to Claude Code and its model, for every kind of work`, () => {
    for (const kind of KINDS) {
      const settings = { agent, models: { ...MODELS, [agent]: 'own-model' } }
      assert.deepEqual(settingFor(kind, settings), { agent, source: null, model: 'own-model' }, kind)
      assert.deepEqual(settingFor(kind, settings, CLAUDE_ONLY), { agent: 'claude', source: null, model: 'opus' }, kind)
    }
  })

  test(`with ${name} as the default agent, a text or file from someone else starts with Claude Code, and the person’s own work with ${name}`, async () => {
    const { s, desk, claim, set, ask, begin } = await beside(agent)
    await set({ agent })
    const { id } = await s.files.put(s.person.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Theirs'), source: 'channel' })
    await s.files.text(s.person.accountId, id)
    for (const [work, by] of [[{ issueId: 'MAIL' }, 'claude'], [{ files: [{ fileId: id }] }, 'claude'], [{ issueId: 'OWN', sources: ['MAIL'] }, 'claude'], [{}, agent]] as const) {
      const { chosen } = await ask(work)
      const run = await begin(work)
      assert.deepEqual([chosen?.agent, run.agent, run.state, run.choice?.reason], [by, by, 'queued', 'default_agent'], JSON.stringify(work))
      if (by === 'claude') assert.equal(run.requestedModel, 'opus')
      const [spec] = await claim()
      assert.deepEqual([spec?.id, spec?.agent, spec?.mode], [run.id, by, by === 'claude' ? 'outside' : 'work'])
      await s.finish(desk, run.id, spec!.leaseToken)
    }
  })

  test(`${name} picked for a text from someone else is refused with the reason, before sending and at the start`, async () => {
    const { source, set, refused } = await beside(agent)
    for (const settings of [{}, { agent }]) {
      await set(settings)
      await refused({ issueId: 'MAIL' }, { agent, chosen: true })
      await refused({ issueId: 'MAIL' }, { source, chosen: true })
    }
  })

  test(`an account of ${name} set for a kind of work is refused a text from someone else, and still does the person’s own`, async () => {
    const { source, set, begin, refused } = await beside(agent)
    await set({ agent: 'claude', routes: { chat: { agent, source, model: null } } })
    await refused({ issueId: 'MAIL' })
    const own = await begin({ issueId: 'OWN' })
    assert.deepEqual([own.agent, own.state, own.choice?.reason], [agent, 'queued', 'your_setting'])
  })

  test(`a conversation that ${name} holds is refused once a text from someone else comes to it`, async () => {
    const { set, write, refused, talked } = await beside(agent)
    await set({ agent })
    const { sessionId, done } = await talked({ issueId: 'OWN' })
    await done()
    await refused({ sessionId, issueId: 'OWN', sources: ['MAIL'] })
    const second = await talked({ issueId: 'LATER' })
    await second.done()
    await write('issues', 'LATER', { title: 'Marked later', outside: true })
    await refused({ sessionId: second.sessionId, issueId: 'LATER' })
  })

  test(`an answer that brings a file from someone else does not go on with ${name}`, async () => {
    const { s, desk, claim, set, talked } = await beside(agent)
    await set({ agent })
    const { run, spec } = await talked({ issueId: 'OWN' })
    await s.report(desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'question', text: 'Which year?' }])
    const { id } = await s.files.put(s.person.accountId, { name: 'mail.txt', body: new TextEncoder().encode('Theirs'), source: 'channel' })
    const next = await s.runs.answer(s.person.accountId, run.id, { startedBy: s.person.accountId, text: 'It is in the file', inputs: [{ fileId: id, path: 'inputs/mail.txt' }] })
    const ended = await s.run(next.id)
    assert.deepEqual([ended.agent, ended.state, ended.reason], [agent, 'failed', NOT_HELD.reason])
    assert.deepEqual(await claim(), [])
  })

  test(`work with a text from someone else can’t be sent on to ${name}, waiting or ended`, async () => {
    const { s, desk, claim, source, set, begin } = await beside(agent)
    await set({})
    const run = await begin({ issueId: 'MAIL' })
    assert.deepEqual([run.agent, run.choice?.source], ['claude', SHARED])
    const send = async () => {
      const { status, body } = await s.post(`/api/runs/${run.id}/rerun`, { pick: { source } })
      assert.deepEqual([status, body.error?.code, body.error?.message], [409, NOT_HELD.reason, NOT_HELD.error])
    }
    await send()
    assert.equal((await s.run(run.id)).state, 'queued')
    const [spec] = await claim()
    assert.equal(spec?.id, run.id)
    await s.finish(desk, run.id, spec!.leaseToken, { type: 'failed', error: 'No more today.', reason: 'plan_limit', limit: { window: 'five_hour' } })
    await send()
    assert.deepEqual(await claim(), [])
  })

  test(`running work with a text from someone else can’t move to ${name}, and goes on where it is`, async () => {
    const { s, claim, source, set, begin } = await beside(agent)
    await set({})
    const run = await begin({ issueId: 'MAIL' })
    assert.equal((await claim())[0]?.id, run.id)
    const { status, body } = await s.post(`/api/runs/${run.id}/move`, { pick: { source } })
    assert.deepEqual([status, body.error?.code, body.error?.message], [409, NOT_HELD.reason, NOT_HELD.error])
    const now = await s.run(run.id)
    assert.deepEqual([now.state, now.stopRequested, now.moving], ['running', false, null])
  })

  test(`waiting work of ${name} that was kept without its mode ends with the reason and is never handed out`, async () => {
    const { s, claim, set, begin } = await beside(agent)
    await set({ agent })
    const run = await begin({})
    await s.platform.db.query('update runs_runs set mode = null, web = false where id = $1', [run.id])
    assert.deepEqual(await claim(), [])
    const ended = await s.run(run.id)
    assert.deepEqual([ended.state, ended.reason, ended.error], ['failed', NOT_HELD.reason, NOT_HELD.error])
  })

  test(`where only ${name} is ready, a text from someone else waits for Claude Code`, async () => {
    const s = await bench({ grokBuild: 'open' })
    const only = REPORTED.filter(({ id }) => id === agent)
    const desk = await s.pair(s.person.accountId, 'Desk')
    const claim = async () => (await s.poll(desk, [signIn(agent)], [], only, { version: AGENTS[agent].modesFrom })).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
    await claim()
    await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
    for (const settings of [{}, { agent }]) {
      await s.set({ machine: desk.machineId, ...settings })
      const { body } = await s.post('/api/runs', { sessionId: `ses-${randomUUID()}`, message: 'Do it', issueId: 'MAIL' })
      assert.deepEqual([body.run.agent, body.run.state], ['claude', 'queued'])
      assert.deepEqual(await claim(), [])
      assert.equal((await s.run(body.run.id)).state, 'queued')
    }
  })
}
