import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { StartInput } from './index.ts'
import { REPO, MARK, OTHER, SHARED, account, AGENTS, bench, type Paired } from './testing/router.ts'

const KINDS: Record<'chat' | 'document' | 'message' | 'factory_chat', Partial<StartInput>> = { chat: {}, document: { documentId: 'doc-1' }, message: { kind: 'message', issueId: 'iss-1' }, factory_chat: { factory: { record: null } } }

for (const [kind, input] of Object.entries(KINDS)) {
  test(`${kind}: goes to the default computer, and to another one with the same account when that is off`, async () => {
    const s = await bench()
    const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
    await s.set({ machine: laptop.machineId })
    const first = await s.start(input)
    assert.deepEqual(first.choice, { kind, source: SHARED, label: 'm•••@e•••.com', reason: 'default_agent', computer: 'your_default' })
    assert.deepEqual(await s.claim(desk), [])
    assert.deepEqual((await s.claim(laptop)).map(r => r.id), [first.id])
    s.platform.clock.advance(10 * 60_000)
    await s.poll(desk)
    const second = await s.start(input)
    assert.equal(second.choice?.computer, 'same_source')
    assert.deepEqual((await s.claim(desk)).map(r => r.id), [second.id])
  })
}

test('the setting of a kind sends it to its own account with its own model, and Factory drafting stays on Claude Code', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const { source } = await s.keyOf(desk, 'codex')
  const route = { agent: 'codex', source, model: 'gpt-6.3-astra' }
  await s.set({ routes: { document: route, factory_chat: route } })
  const [document, chat, drafting] = [await s.start(KINDS.document), await s.start(), await s.start(KINDS.factory_chat)]
  assert.deepEqual([document.agent, document.requestedModel, document.choice?.reason], ['codex', 'gpt-6.3-astra', 'your_setting'])
  assert.deepEqual([chat.agent, drafting.agent], ['claude', 'claude'])
})

test('POST /runs: an old page’s agent, model and computer do not count, and only a pick does', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: laptop.machineId, models: { claude: 'opus' } })
  const old = await s.post('/api/runs', { sessionId: 'old', message: 'Do it', agent: 'codex', model: 'gpt-6-luna', machineId: desk.machineId })
  assert.deepEqual([old.body.run.agent, old.body.run.requestedModel, old.body.run.requestedMachineId, old.body.run.choice?.computer], ['claude', 'opus', null, 'your_default'])
  const { source } = await s.keyOf(desk, 'codex')
  const picked = await s.post('/api/runs', { sessionId: 'new', message: 'Do it', pick: { source, model: 'gpt-6-luna', machine: desk.machineId } })
  assert.deepEqual([picked.body.run.agent, picked.body.run.requestedModel, picked.body.run.choice?.reason], ['codex', 'gpt-6-luna', 'picked'])
  assert.deepEqual((await s.claim(laptop)).map(r => r.id), [old.body.run.id])
  assert.deepEqual((await s.claim(desk)).map(r => r.id), [picked.body.run.id])
  const stranger = await s.post('/api/runs', { sessionId: 'x', message: 'Do it', pick: { source: 'claude/mark/someone' } })
  assert.deepEqual([stranger.status, stranger.body.error?.code], [422, 'source_unknown'])
  const drafting = await s.post('/api/runs', { sessionId: 'y', message: 'Do it', factory: { record: null }, pick: { source } })
  assert.deepEqual([drafting.status, drafting.body.error?.code], [422, 'needs_claude'])
})

test('an answer, Try again and a follow-up stay with the account and computer of the conversation after the settings change', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: desk.machineId, models: { claude: 'opus' } })
  const asked = await s.start({ sessionId: 'talk' })
  const [spec] = await s.claim(desk)
  await s.finish(desk, asked.id, spec!.leaseToken, { type: 'question', text: 'Which one?' })
  await s.set({ agent: 'codex', machine: laptop.machineId })
  let last = asked.id
  for (const [path, body, end] of [[() => `/api/runs/${last}/answer`, { text: 'The first' }, { type: 'failed', error: 'No.' }], [() => `/api/runs/${last}/rerun`, {}, { type: 'done', text: 'Done.' }], [() => '/api/runs', { sessionId: 'talk', message: 'And now?' }, { type: 'done', text: 'Done.' }]] as const) {
    const { body: { run } } = await s.post(path(), body)
    assert.deepEqual([run.agent, run.requestedModel, run.choice], ['claude', 'opus', { kind: 'chat', source: SHARED, label: 'm•••@e•••.com', reason: 'continues', computer: 'holds_conversation' }], path())
    assert.deepEqual(await s.claim(laptop), [])
    const [next] = await s.claim(desk)
    assert.equal(next?.id, run.id)
    await s.finish(desk, run.id, next!.leaseToken, end)
    last = run.id
  }
})

test('a run put back in line is looked at again and goes to another computer with the same account', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: desk.machineId })
  const run = await s.start()
  assert.equal((await s.claim(desk)).length, 1)
  s.platform.clock.advance(10 * 60_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'queued')
  assert.deepEqual((await s.claim(laptop)).map(r => r.id), [run.id])
  assert.equal((await s.run(run.id)).choice?.computer, 'same_source')
})

test('a run marked lost is never given to another computer and takes a late finish from its own', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: desk.machineId })
  const run = await s.start()
  const [spec] = await s.claim(desk)
  await s.report(desk.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'started' }])
  s.platform.clock.advance(10 * 60_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'lost')
  assert.deepEqual(await s.claim(laptop), [])
  assert.equal((await s.report(desk.token, run.id, spec!.leaseToken, [{ seq: 2, type: 'done', text: 'Late.' }])).status, 200)
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).text], ['done', 'Late.'])
})

test('after a computer’s update its account gets a mark, the counter stays, and work queued before finds its place', async () => {
  const s = await bench()
  const token = { agent: 'claude', method: 'oauth_token', plan: null, label: 'Token set on this computer', fingerprint: null, expiresAt: null }
  const desk = await s.computer('Desk', [token])
  const { id, source } = await s.keyOf(desk, 'claude')
  assert.equal(source, `${id}/1`)
  const run = await s.start()
  assert.equal(run.choice?.source, source)
  assert.deepEqual((await s.poll(desk, [{ ...token, label: 'Custom address', mark: MARK, address: { host: 'ai.example.net', custom: true } }])).map(c => c.type === 'run' && c.run.id), [run.id])
  assert.equal((await s.keyOf(desk, 'claude')).source, SHARED)
  const ran = await s.run(run.id)
  assert.deepEqual([ran.choice?.source, ran.choice?.label], [SHARED, 'Custom address'])
  const now = (await s.machines.signIns(s.platform.db, s.person.accountId, desk.machineId)).find(a => a.agent === 'claude')
  assert.deepEqual([now?.id, now?.version, now?.refusal], [id, 1, null])
})

const pause = (s: Awaited<ReturnType<typeof bench>>, on: Paired, paused: boolean) => s.request('PUT', `/api/machines/${on.machineId}/paused`, { headers: s.person.headers, body: { paused } })
const waits = async (s: Awaited<ReturnType<typeof bench>>, id: Parameters<typeof s.run>[0], cause: string | null) => {
  await s.settled()
  assert.equal((await s.run(id)).queuedCause, cause)
}

test('work that waits is looked at again when what it waits for changes', async t => {
  await t.test('a computer goes off and comes back', async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    s.platform.clock.advance(10 * 60_000)
    const run = await s.start()
    assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_offline', '“Desk” is offline. Wake it up, or run the command from Settings, Computers on it again, and the work begins.'])
    assert.deepEqual((await s.claim(desk)).map(r => r.id), [run.id])
  })
  await t.test('paused, then resumed', async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    assert.equal((await pause(s, desk, true)).status, 200)
    const run = await s.start()
    assert.equal(run.queuedCause, 'chosen_paused')
    assert.deepEqual(await s.claim(desk), [])
    await pause(s, desk, false)
    await waits(s, run.id, null)
    assert.equal((await s.claim(desk)).length, 1)
  })
  await t.test('a computer is removed: work goes to another one with the account, and waits when none has it', async () => {
    const s = await bench()
    const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
    const { source } = await s.keyOf(desk, 'codex')
    const [shared, own] = [await s.start({ pick: { source: SHARED, machine: desk.machineId } }), await s.start({ pick: { source } })]
    assert.equal((await s.request('DELETE', `/api/machines/${desk.machineId}`, { headers: s.person.headers })).status, 204)
    await waits(s, own.id, 'source_gone')
    assert.deepEqual((await s.claim(laptop)).map(r => r.id), [shared.id])
  })
  await t.test('an account signs out and in, and another one takes its place', async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    await s.poll(desk, [], [], [{ ...AGENTS[0], problem: 'signed_out' }])
    const run = await s.start()
    assert.equal(run.queuedCause, 'sign_in')
    await s.poll(desk, [account('claude', OTHER, { fingerprint: 'b'.repeat(64) })])
    await waits(s, run.id, 'sign_in')
    assert.match((await s.run(run.id)).queuedReason ?? '', /^Another account is signed in/)
    assert.deepEqual((await s.poll(desk, [account('claude', MARK)])).map(c => c.type === 'run' && c.run.id), [run.id])
  })
  await t.test('the first computer is paired', async () => {
    const s = await bench()
    const run = await s.start()
    assert.deepEqual([run.queuedCause, run.choice?.source], ['no_computer', null])
    const desk = await s.pair(s.person.accountId, 'Desk')
    assert.deepEqual((await s.poll(desk)).map(c => c.type === 'run' && c.run.id), [run.id])
    assert.equal((await s.run(run.id)).choice?.source, SHARED)
  })
})

test('a page can ask where work would run, and nothing starts', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const ask = async (body: object) => (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body })).json()
  const answer = await ask({ kind: 'document' }) as { chosen: Record<string, unknown>; waiting: unknown; refused: unknown }
  assert.deepEqual([answer.chosen['agent'], answer.chosen['source'], answer.chosen['machine'], answer.chosen['reason'], answer.waiting, answer.refused], ['claude', SHARED, desk.machineId, 'default_agent', null, null])
  const build = await ask({ kind: 'build', repository: 'github.com/acme/other' }) as typeof answer
  assert.deepEqual([build.chosen, build.refused], [null, { reason: 'cannot_start', text: '“Desk” doesn’t have this repository. Add it there, and the work begins.', machine: desk.machineId, account: (await s.keyOf(desk, 'claude')).id }])
  assert.deepEqual(await s.claim(desk), [])
})

test('a build stores why it runs there, its answer stays there, and a delivery uses no AI', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: laptop.machineId })
  const { id: signIn } = await s.keyOf(desk, 'claude')
  const base = { order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null }
  const build = await s.start({ sessionId: 'wo', prompt: 'Build it.', pick: { source: SHARED, machine: desk.machineId }, machineId: desk.machineId, work: { action: 'build', ...base, account: signIn, proxy: null } as WorkSpec })
  assert.deepEqual([build.choice?.kind, build.choice?.reason, build.choice?.computer], ['build', 'picked', 'picked'])
  assert.deepEqual(await s.claim(laptop), [])
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, build.id)
  await s.finish(desk, build.id, spec!.leaseToken, { type: 'question', text: 'Which?' })
  s.platform.clock.advance(10 * 60_000)
  await s.machines.sweep()
  const answered = await s.runs.answer(s.person.accountId, build.id, { text: 'This' })
  assert.deepEqual([answered.choice?.reason, answered.requestedMachineId, answered.queuedCause], ['continues', desk.machineId, 'chosen_offline'])
  const [next] = await s.claim(desk)
  await s.finish(desk, answered.id, next!.leaseToken, { type: 'failed', error: 'No.' })
  const delivery = await s.start({ sessionId: 'wo', machineId: desk.machineId, work: { action: 'deliver', ...base, base: 'main', head: 'b'.repeat(40), body: '', pullRequest: null } as unknown as WorkSpec })
  assert.deepEqual(delivery.choice, { kind: 'delivery', source: null, label: null, reason: 'built_here', computer: 'built_here' })
  assert.deepEqual(await s.claim(laptop), [])
  assert.deepEqual((await s.claim(desk)).map(r => r.id), [delivery.id])
})

for (const [kind, input] of Object.entries(KINDS)) {
  test(`${kind}: with ROUTER=off the request’s own agent, model and computer count again, and work that has a target keeps it`, async () => {
    const s = await bench({ router: false })
    const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
    await s.set({ machine: laptop.machineId, models: { claude: 'opus' } })
    const named = await s.start({ ...input, agent: 'claude', model: 'haiku', machineId: desk.machineId })
    assert.deepEqual([named.requestedModel, named.requestedMachineId, named.choice?.reason ?? null], ['haiku', desk.machineId, null])
    const free = await s.start(input)
    assert.deepEqual([free.agent, free.requestedModel], ['claude', kind === 'factory_chat' ? null : 'opus'])
    await s.platform.db.query(`update runs_runs set bound = $2 where id = $1`, [free.id, JSON.stringify({ agent: 'claude', source: SHARED, only: null, prefer: null, repository: null, lent: false })])
    assert.deepEqual((await s.claim(desk)).map(r => r.id), [named.id])
    assert.deepEqual((await s.claim(laptop)).map(r => r.id), [free.id])
  })
}

test('a build that names only the program never uses an account that is off or waits for a yes, and never moves to another account by itself', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
  await s.set({ machine: desk.machineId })
  const ask = async (pick: object | null) => {
    const { chosen, refused } = await (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'build', repository: REPO, pick } })).json() as { chosen: { machine: string } | null; refused: { text: string } | null }
    return chosen?.machine ?? refused?.text
  }
  const each = async () => [await ask(null), await ask({ agent: 'claude' }), await ask({ agent: 'claude', machine: desk.machineId })]
  const every = (what: string) => [what, what, what]
  assert.deepEqual(await each(), every(desk.machineId))
  await s.poll(desk, [account('claude', 'f'.repeat(64), { fingerprint: 'f'.repeat(64) })])
  const asks = await each()
  assert.match(String(asks[0]), /another|changed|different/i)
  assert.deepEqual(asks, every(String(asks[0])))
  await s.poll(desk, [account('claude', MARK)])
  assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: desk.token })).status, 204)
  assert.deepEqual(await each(), every('Claude Code on “Desk” is disconnected in Legan. Connect it in Settings, Computers, and the work begins.'))
  assert.equal(await ask({ agent: 'claude', machine: laptop.machineId }), laptop.machineId)
})
