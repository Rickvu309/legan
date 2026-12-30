import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { LATEST_RUNNER_VERSION, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { CLAUDE } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const repository = 'github.com/Kestrel/client-portal'

async function factoryComputer(c: Awaited<ReturnType<typeof talking>>) {
  c.s.runs.buildGate(async () => null)
  c.s.machines.buildGate(async () => null)
  const poll = async (): Promise<RunSpec[]> => {
    const res = await c.app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${c.computer.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, commands: true, closes: true, repos: [{ key: repository, name: 'app', defaultBranch: 'main', host: 'github' }], accounts: [{ agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }] }) })
    const { commands } = (await res.json()) as { commands: RunnerCommand[] }
    return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  await poll()
  return poll
}

async function waitingChat(c: Awaited<ReturnType<typeof talking>>) {
  const poll = await factoryComputer(c)
  const run = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-gate', title: 'Violet Gates', agent: 'claude', message: 'Check the gate', factory: { record: null }, projectId: 'portal' })
  const [spec] = await poll()
  assert.ok(spec, String(run.queuedReason))
  assert.equal(spec.id, run.id)
  const read = { repository, commit: 'a'.repeat(40) }
  assert.equal((await c.computer.events(spec, [{ seq: 1, type: 'started', read }, { seq: 2, type: 'question', text: 'Which gate?' }])).status, 200)
  const view = await c.runs.get(c.accountId, run.id)
  assert.deepEqual([view?.state, view?.read?.commit], ['waiting_input', read.commit])
}

async function waiting(t: TestContext, kind: string) {
  const c = await talking(t)
  const put = async (collection: string, id: string, data: object) => {
    const own = collection === 'storeValues' || collection === 'projects'
    const [result] = await c.records.mutate<string>(c.accountId, own ? 'browser' : 'server:factory', [{ mutationId: own ? id : `factory:${id}`, op: 'put', collection, id, data: { ...data } }])
    assert.equal(result?.status, 'applied')
  }
  await put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await put('projects', 'portal', { name: 'Lilac Workshop', repository })
  const at = c.platform.clock.now().toISOString()
  const project = 'portal'
  if (kind === 'a Factory chat') await waitingChat(c)
  else if (kind === 'a build to review') {
    const poll = await factoryComputer(c)
    const { machineId } = c.computer
    const [signedIn] = await c.machines.signIns(c.platform.db, c.accountId, machineId)
    assert.ok(signedIn)
    const session = 'wo-wor_1'
    const work = { action: 'build' as const, order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Violet Gates', repository, from: null, account: signedIn.id, proxy: null }
    const run = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: session, requestId: 'attempt:wor_1:1', projectId: project, title: work.title, message: 'Attempt 1', prompt: 'Build the gate.', agent: 'claude', model: 'haiku', machineId, work })
    await put('workAttempts', 'wor_1:1', { id: 'wor_1:1', order: work.order, project, n: 1, run: run.id, session, state: 'queued', title: work.title, criteria: [], checks: [], repository, target: { machine: machineId, machineName: 'Desk', agent: 'claude', model: 'haiku', account: signedIn.id }, startedAt: at })
    await put('workOrders', work.order, { id: work.order, ready: true, readyAt: at, project, key: work.key, title: work.title, stage: 'queued', latestAttempt: 'wor_1:1', attempts: 1, blockedBy: [], createdAt: at, updatedAt: at })
    const [spec] = await poll()
    assert.ok(spec)
    const evidence = { repository, base: 'a'.repeat(40), head: 'b'.repeat(40), branch: 'legan/wo-1-attempt-1', files: [{ path: 'gate.ts', change: 'added', added: 1, removed: 0 }], patch: null, patchTruncated: false, redacted: false, checks: [] }
    assert.equal((await c.computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Built.', files: [], evidence }])).status, 200)
    await c.settle()
    assert.equal((await c.records.get(c.accountId, 'workOrders', work.order))?.data?.stage, 'review')
  } else if (kind === 'a suggestion') {
    await put('factorySuggestions', 'idea', { project, kind: 'blueprint', of: null, state: 'open', at, updatedAt: at, record: { title: 'Violet Gates' } })
  } else {
    const body = [{ id: 'b1', type: 'p', text: 'Add the gate.' }]
    await put('requirements', 'gate', { project, key: 'REQ-1', title: 'Entry', body, criteria: [{ id: 'c1', text: 'It opens.' }], createdAt: at })
    const read = { repository, commit: 'a'.repeat(40), files: [{ path: 'gate.ts', mark: 'there' }] }
    await put('blueprints', 'plan', { project, key: 'BP-3', title: 'Violet Gates', body, requirements: ['gate'], createdAt: at, ...(kind === 'a blueprint from a chat' && { read }) })
  }
  return c
}

for (const kind of ['a blueprint from a chat', 'a blueprint the person wrote', 'a suggestion', 'a Factory chat', 'a build to review', 'the blueprint in the question']) test(`a yes starts the proposed work while ${kind} waits`, async t => {
  const c = await waiting(t, kind)
  const subject = kind === 'the blueprint in the question' ? 'BP-3' : 'a picnic'
  await c.write(`Suggest a task about ${subject} and ask me first.`)
  const turn = await c.turn()
  const steps = new Map([['a suggestion', 'Accept or reject'], ['a Factory chat', 'Answer Legan'], ['a build to review', 'WO-1, name left out: Review the attempt']])
  assert.ok(turn.run.prompt.includes(steps.get(kind) ?? 'BP-3'))
  const question = `Shall I write a checklist for ${subject}?`
  await turn.done(`LEGAN_ASKS: ${question}`)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Yes')
  const yes = await c.turn()
  assert.match(await yes.use('start_work', { messages: yes.ids.slice(-1) }), /what you proposed goes with it/)
  await yes.done()
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.ok(run.prompt.includes(question))
  for (const prompt of [turn.run.prompt, yes.run.prompt, run.prompt]) assert.doesNotMatch(prompt, /Lilac Workshop|Violet Gates/)
})
