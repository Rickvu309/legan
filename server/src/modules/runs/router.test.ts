import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { StartInput } from './index.ts'
import { REPO, MARK, OTHER, SHARED, account, AGENTS, RUNNER, bench, type Paired } from './testing/router.ts'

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

test('a chosen program never runs as the other one: it waits when no computer has it, and a conversation moves to it', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop', [account('claude', MARK)])
  const onlyClaude = () => s.poll(laptop, undefined, [], [AGENTS[0]])
  await onlyClaude()
  const alone = await s.post('/api/runs', { sessionId: 'alone', message: 'Do it', pick: { agent: 'codex', model: null } })
  assert.deepEqual([alone.body.run.agent, alone.body.run.choice?.reason], ['codex', 'picked'])
  assert.deepEqual(await onlyClaude(), [])
  assert.match(String((await s.run(alone.body.run.id)).queuedReason), /Codex/)
  const talk = await s.start({ sessionId: 'talk' })
  const [command] = await onlyClaude()
  assert.ok(command?.type === 'run' && command.run.id === talk.id)
  await s.finish(laptop, talk.id, command.run.leaseToken)
  const moved = await s.post('/api/runs', { sessionId: 'talk', message: 'Go on', pick: { agent: 'codex', model: null } })
  assert.deepEqual((await s.claim(laptop)).map(r => [r.id, r.agent, r.resumeSessionId]), [[alone.body.run.id, 'codex', undefined], [moved.body.run.id, 'codex', undefined]])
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

for (const [name, mark] of [['has no mark', null], ['reports a mark for the first time', MARK]] as const) {
  test(`work that waits starts after its computer is paired again, when its account ${name}`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk', [account('claude', null)])
    const { source } = await s.keyOf(desk, 'claude')
    s.platform.clock.advance(10 * 60_000)
    const run = await s.start()
    assert.deepEqual([run.choice?.source, run.queuedCause], [source, 'chosen_offline'])
    const { code } = await s.machines.createPairingCode(s.person.accountId)
    const paired = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Desk', os: 'Ubuntu 24.04', previousToken: desk.token } })
    const again = (await paired.json()) as Paired
    assert.notEqual(again.machineId, desk.machineId)
    await waits(s, run.id, 'chosen_offline')
    assert.deepEqual((await s.poll(again, [account('claude', mark)])).map(c => c.type === 'run' && c.run.id), [run.id])
  })
}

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
    assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_offline', '“Desk” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.'])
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
  await t.test('the person chooses a default computer', async () => {
    const s = await bench()
    const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
    const run = await s.start()
    assert.deepEqual([run.queuedCause, run.queuedReason], ['sign_in', 'You have more than one Claude Code account. Choose your default computer in Router, and the work begins.'])
    for (const on of [desk, laptop]) assert.deepEqual(await s.claim(on), [])
    await s.set({ machine: laptop.machineId })
    await waits(s, run.id, null)
    assert.deepEqual([await s.claim(desk), (await s.claim(laptop)).map(r => r.id)], [[], [run.id]])
    assert.equal((await s.run(run.id)).choice?.source, `claude/mark/${OTHER}`)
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

test('work goes to a Mac or a Linux computer with the same account, and waits on Windows until the workspace may try it', async () => {
  const s = await bench()
  const pc = await s.computer('Quan PC', undefined, 'Windows 11 Pro')
  await s.set({ machine: pc.machineId })
  const waiting = await s.start()
  assert.equal(waiting.queuedReason, '“Quan PC” runs Windows, and Legan can’t yet keep work inside its own folder there. Use the same account on a Mac or a Linux computer, and the work begins.')
  assert.deepEqual(await s.claim(pc), [])
  const desk = await s.pair(s.person.accountId, 'Desk')
  assert.deepEqual((await s.claim(desk)).map(r => r.id), [waiting.id])
  const elsewhere = await s.start()
  assert.deepEqual([elsewhere.queuedReason, elsewhere.choice?.computer], [null, 'same_source'])
  assert.deepEqual(await s.claim(pc), [])
  s.platform.mayTryWindows(s.person.accountId)
  assert.deepEqual((await s.claim(pc)).map(r => r.id), [elsewhere.id])
})

for (const router of [true, false]) test(`${router ? 'router on' : 'ROUTER=off'}: work sent to a Windows computer begins on another one only once it is sent again`, async () => {
  const s = await bench({ router })
  const pc = await s.computer('Quan PC', undefined, 'Windows 11 Pro')
  const on = (computer: Paired) => (router ? { pick: { source: SHARED, machine: computer.machineId } } : { machineId: computer.machineId })
  const waiting = await s.start(on(pc))
  assert.equal(waiting.queuedReason, '“Quan PC” runs Windows, and Legan can’t yet keep work inside its own folder there. Choose a Mac or a Linux computer, then send this again.')
  const desk = await s.computer('Desk')
  for (const computer of [desk, pc]) assert.deepEqual(await s.claim(computer), [])
  await s.settled()
  assert.equal((await s.run(waiting.id)).state, 'queued')
  const again = await s.start(on(desk))
  assert.deepEqual((await s.claim(desk)).map(run => run.id), [again.id])
})

test('work that names no computer waits on Windows, and begins by itself only where the same account is', async () => {
  const s = await bench()
  await s.computer('Quan PC', undefined, 'Windows 11 Pro')
  const waiting = await s.start()
  assert.equal(waiting.queuedReason, '“Quan PC” runs Windows, and Legan can’t yet keep work inside its own folder there. Use the same account on a Mac or a Linux computer, and the work begins.')
  const other = await s.pair(s.person.accountId, 'Other')
  assert.deepEqual((await s.poll(other, [account('claude', OTHER)])).filter(command => command.type === 'run'), [])
  const desk = await s.pair(s.person.accountId, 'Desk')
  assert.deepEqual((await s.claim(desk)).map(run => run.id), [waiting.id])
})

test('ROUTER=off: work that names no computer waits on Windows, and begins on any Mac or Linux computer', async () => {
  const s = await bench({ router: false })
  await s.computer('Quan PC', undefined, 'Windows 11 Pro')
  const waiting = await s.start()
  assert.equal(waiting.queuedReason, 'Your computer runs Windows, and Legan can’t yet keep work inside its own folder there. Use a Mac or a Linux computer, and the work begins.')
  const other = await s.pair(s.person.accountId, 'Other')
  assert.deepEqual((await s.poll(other, [account('claude', OTHER)])).flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [waiting.id])
})

test('a chat turn goes to a computer whose Legan knows chats, and an older one says so while other work still runs there', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: desk.machineId })
  const claimed = async (on: Paired, version: string, running: string[] = []) => (await s.poll(on, undefined, running, AGENTS, { version })).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  const [older, newer] = ['0.2.39', '1.0.0']
  await claimed(desk, older)
  await claimed(laptop, newer)
  const turn = await s.start({ mode: 'chat' })
  assert.deepEqual([turn.queuedReason, turn.choice?.computer], [null, 'same_source'])
  const there = { source: SHARED, machine: desk.machineId }
  const asked = await s.runs.resolve(s.person.accountId, { kind: 'thread', pick: there }, { person: s.person.accountId })
  assert.deepEqual([asked.chosen?.source, asked.waiting?.text], [SHARED, 'Legan on “Desk” is too old. It updates itself when it is idle, and the work begins.'])
  await assert.rejects(s.start({ mode: 'chat', pick: there }), { code: 'computer_too_old' })
  const other = await s.start({ kind: 'thread' })
  assert.deepEqual(await claimed(desk, older), [other.id])
  s.platform.clock.advance(10 * 60_000)
  await claimed(desk, older, [other.id])
  await s.settled()
  assert.equal((await s.run(turn.id)).queuedReason, asked.waiting?.text)
  assert.deepEqual(await claimed(laptop, newer), [turn.id])
})

test('an account that was refused once still takes a chat, and a build goes to another computer with it', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  await s.set({ machine: desk.machineId })
  await s.poll(desk, [account('claude', MARK, { expiresAt: s.platform.clock.now().toISOString(), refused: true })])
  const at = async (kind: 'chat' | 'build') => (await s.runs.resolve(s.person.accountId, { kind, ...(kind === 'build' && { repository: REPO }) }, { person: s.person.accountId })).chosen?.machine
  assert.deepEqual([await at('chat'), await at('build')], [desk.machineId, laptop.machineId])
})

test('when only another computer has the repository, a build nobody picked names that computer and asks for the account', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const laptop = await s.pair(s.person.accountId, 'Laptop')
  await s.poll(laptop, [account('claude', OTHER)], [], AGENTS, { repos: [] })
  await s.set({ machine: laptop.machineId })
  const asked = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO }, { person: s.person.accountId })
  assert.deepEqual([asked.chosen, asked.refused?.machine, asked.refused?.account], [null, desk.machineId, null])
  const { source } = await s.keyOf(laptop, 'claude')
  const picked = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO, pick: { source, machine: laptop.machineId } }, { person: s.person.accountId })
  assert.equal(picked.refused?.machine, laptop.machineId)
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
  const answered = await s.runs.answer(s.person.accountId, build.id, { startedBy: s.person.accountId, text: 'This' })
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

test('with ROUTER=off a build and a Factory chat that wait for an offline computer say how to start Legan there, also when they are looked at again', async () => {
  const s = await bench({ router: false })
  const desk = await s.computer('Desk')
  const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: (await s.keyOf(desk, 'claude')).id, proxy: null } as WorkSpec
  s.platform.clock.advance(10 * 60_000)
  await s.machines.sweep()
  for (const input of [{ prompt: 'Build it.', work }, KINDS.factory_chat]) {
    const run = await s.start({ ...input, machineId: desk.machineId })
    const text = '“Desk” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.'
    assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_offline', text])
    await s.settled()
    assert.equal((await s.run(run.id)).queuedReason, text)
  }
})

test('a build that names only the program never uses an account that is off or waits for a yes, and a new one goes to the only account left', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
  const ask = async (pick: object | null) => {
    const { chosen, refused } = await (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'build', repository: REPO, pick } })).json() as { chosen: { machine: string } | null; refused: { text: string } | null }
    return chosen?.machine ?? refused?.text
  }
  const open = async () => [await ask(null), await ask({ agent: 'claude' })]
  const onDesk = { agent: 'claude', machine: desk.machineId }
  const choose = 'You have more than one Claude Code account. Choose the one for this build on the work order, then build again.'
  assert.deepEqual(await open(), [choose, choose])
  assert.equal(await ask(onDesk), desk.machineId)
  await s.set({ machine: desk.machineId })
  assert.deepEqual(await open(), [desk.machineId, desk.machineId])
  await s.poll(desk, [account('claude', 'f'.repeat(64), { fingerprint: 'f'.repeat(64) })])
  assert.deepEqual(await open(), [laptop.machineId, laptop.machineId])
  assert.match(String(await ask(onDesk)), /^Another account is signed in to Claude Code on “Desk” now/)
  await s.poll(desk, [account('claude', MARK)])
  assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: desk.token })).status, 204)
  assert.deepEqual(await open(), [laptop.machineId, laptop.machineId])
  assert.match(String(await ask(onDesk)), /^Claude Code on “Desk” is disconnected in Legan/)
})

test('thread: a turn takes the account and the Claude model of the setting, keeps why, and waits by name without a run', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  for (const computer of [desk, laptop]) await s.poll(computer)
  await s.set({ agent: 'codex', models: { claude: 'opus' }, machine: laptop.machineId })
  assert.equal(await turns.waits(s.person.accountId), null)
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.deepEqual(await s.poll(desk), [])
  const [run] = (await s.poll(laptop)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  assert.deepEqual([run?.sessionId, run?.agent, run?.model], ['turn_1', 'claude', 'opus'])
  const rows = async () => (await s.platform.db.query("select kind, model, source, source_reason, computer_reason, machine_id, sign_in is not null as signed, bound->>'agent' as agent from runs_runs where turn is not null")).rows
  assert.deepEqual(await rows(), [{ kind: 'thread', model: 'opus', source: SHARED, source_reason: 'default_agent', computer_reason: 'your_default', machine_id: null, signed: true, agent: 'claude' }])
  for (const [{ token }, running] of [[desk, []], [laptop, [run!.id]]] as const) {
    assert.equal((await s.request('POST', '/api/runner/poll', { token, body: { ...RUNNER, version: '0.2.30', agents: AGENTS, running, accounts: [account('claude', MARK)] } })).status, 200)
  }
  assert.deepEqual([await turns.waits(s.person.accountId), await turns.queue(s.person.accountId, 'turn_2')], Array.from({ length: 2 }, () => ({ agent: 'claude', state: 'runner_outdated', computer: 'Laptop' })))
  assert.equal((await rows()).length, 1)
})

for (const router of [true, false]) test(`thread: with ${router ? 'the rule on' : 'ROUTER=off'} a turn gets no run while Claude Code is disconnected on the only computer`, async () => {
  const s = await bench({ router })
  const desk = await s.computer('Desk')
  await s.poll(desk)
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: desk.token })).status, 204)
  await s.platform.outbox.drain()
  assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), { agent: 'claude', state: 'disconnected', computer: 'Desk' })
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 0)
})
test('thread: every turn is new work: it follows the setting, and waits for that computer instead of going to another account', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  await s.set({ machine: desk.machineId })
  for (const turn of ['turn_1', 'turn_2']) {
    for (const computer of [desk, laptop]) await s.poll(computer)
    assert.equal(await turns.queue(s.person.accountId, turn), null)
    assert.deepEqual(await s.poll(laptop), [])
    const [run] = (await s.poll(desk)).flatMap(c => (c.type === 'run' ? [c.run] : []))
    assert.equal(run?.sessionId, turn)
    assert.equal((await s.report(desk.token, run!.id, run!.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Yes.', files: [] }])).status, 200)
  }
  const { rows } = await s.platform.db.query('select kind, source, computer_reason from runs_runs where turn is not null')
  assert.deepEqual(rows, Array.from({ length: 2 }, () => ({ kind: 'thread', source: SHARED, computer_reason: 'your_default' })))
  s.platform.clock.advance(5 * 60_000)
  await s.poll(laptop)
  assert.deepEqual(await turns.queue(s.person.accountId, 'turn_3'), { agent: 'claude', state: 'offline', computer: 'Desk' })
})

test('thread: a turn waits when the setting names an account that is disconnected, also while another one is ready', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  await s.set({ routes: { thread: { agent: 'claude', source: SHARED, model: null } } })
  assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: desk.token })).status, 204)
  for (const computer of [desk, laptop]) await s.poll(computer)
  assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), { agent: 'claude', state: 'disconnected', computer: 'Desk' })
  assert.deepEqual(await s.poll(laptop), [])
})

test('thread: a turn that waits in line for a computer that was removed goes to the account that fits now, and a running one is left alone', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop', [account('claude', OTHER)])]
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  await s.set({ machine: desk.machineId })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.deepEqual(await s.poll(laptop), [])
  assert.equal((await s.request('DELETE', `/api/machines/${desk.machineId}`, { headers: s.person.headers })).status, 204)
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.deepEqual((await s.poll(laptop)).flatMap(c => (c.type === 'run' ? [c.run.sessionId] : [])), ['turn_1'])
  const row = async () => (await s.platform.db.query("select state, source, source_reason, claimed_by, bound->>'source' as bound from runs_runs where turn is not null")).rows
  const running = await row()
  assert.deepEqual(running, [{ state: 'running', source: `claude/mark/${OTHER}`, source_reason: 'default_agent', claimed_by: laptop.machineId, bound: `claude/mark/${OTHER}` }])
  const again = await s.computer('Desk')
  await s.set({ machine: again.machineId })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.deepEqual(await row(), running)
})
