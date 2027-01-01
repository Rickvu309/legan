import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubReport, RunChoice, WorkFailure, WorkSpec, WorkTargets } from '../../../../shared/index.ts'
import { AGENTS as KNOWN } from '../../platform/agents/agentList.ts'
import type { RunId, Tx } from '../../platform/index.ts'
import { CHECKS_BUILDS_FROM, HUB_CODEX_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, oneBefore, ownedBy } from '../machines/testing/install.ts'
import type { StartInput } from './index.ts'
import { LATE_OPEN } from './late.ts'
import { turnWait } from './turn.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { HUB_MOVED_TOPIC, WAITING_TOPICS, type HubMoved, type RunWaiting } from './store.ts'
import { account, AGENTS, bench, MARK, NOT_HELD, OTHER, REPO, SHARED, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const HASH = 'a'.repeat(64)
const HUB_AT = '100.64.0.9:47820'
const REPORT: HubReport = { address: HUB_AT, version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
const BOTH: HubReport = { ...REPORT, accounts: [...REPORT.accounts, { id: 'acc-2', label: 'Other key', kind: 'key', form: 'responses', on: true }] }
const DOCUMENT: Partial<StartInput> = { documentId: 'doc-1' }
const SIGNED_OUT = { accounts: [] as object[], agents: AGENTS.map(agent => ({ ...agent, problem: 'signed_out' })) as object[] }
const SIGNED_IN = { accounts: [account('claude', MARK)] as object[], agents: AGENTS as object[] }
type Side = typeof SIGNED_OUT

async function hubBench({ router = true, laptop: own = SIGNED_OUT, open = new Set<string>(), report = REPORT, os, codexOutside }: { router?: boolean; laptop?: Side; open?: Set<string>; report?: HubReport; os?: string; codexOutside?: 'open' } = {}) {
  const s = await bench({ router, hub: { mode: 'list', accounts: open }, ...(codexOutside && { codexOutside }) })
  open.add(s.person.accountId)
  const now = new Map<string, Side>()
  let state: HubReport | null = report
  const beat = async (on: Paired, { running = [] as string[], version = HUB_JOBS_FROM } = {}) => {
    const { accounts, agents } = now.get(on.machineId) ?? SIGNED_OUT
    const given = await s.poll(on, accounts, running, agents, { version, hub: { rev: null, state: on === desktop ? state : null } })
    return given.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  let desktop = await s.pair(s.person.accountId, 'Desktop')
  const laptop = await s.pair(s.person.accountId, 'Laptop', os)
  now.set(laptop.machineId, own)
  for (const on of [desktop, laptop]) await beat(on)
  const ok = async (method: string, path: string, init: object) => {
    const res = await s.request(method, path, init)
    assert.ok(res.ok, `${path} ${res.status}`)
    return res.status === 204 ? null : res.json()
  }
  const join = async (caller: Paired = laptop) => {
    const owner = await ownedBy(s.platform.db, caller.machineId, s.person.accountId)
    if (owner !== s.person.accountId) await beat(caller)
    const { join: { id } } = await ok('PUT', `/api/machines/${caller.machineId}/hub`, { headers: s.person.headers, body: { hub: desktop.machineId } }) as { join: { id: string } }
    await ok('POST', '/api/runner/hub/offer', { token: caller.token, body: { join: id, hash: HASH, address: '100.64.0.7' } })
    await ok('POST', '/api/runner/hub/answer', { token: desktop.token, body: { join: id, joined: true } })
    await ownedBy(s.platform.db, caller.machineId, owner)
    return id
  }
  const ask = (caller: Paired = laptop) => ok('PUT', `/api/machines/${caller.machineId}/hub`, { headers: s.person.headers, body: { hub: desktop.machineId } })
  const leave = (caller: Paired = laptop) => ok('DELETE', `/api/machines/${caller.machineId}/hub`, { headers: s.person.headers })
  const reconnect = async (accountId = s.person.accountId, owner = accountId, moves = true) => {
    s.platform.clock.advance(1)
    const { code } = await s.machines.createPairingCode(accountId, owner)
    desktop = await ok('POST', '/api/runner/pair', { body: { code, name: 'Desktop', os: 'Ubuntu 24.04', previousToken: desktop.token } }) as Paired
    if (moves) await s.platform.outbox.drain()
    return { desktop, HUB: `claude/hub/${desktop.machineId}` }
  }
  const turn = async (on: boolean) => {
    state = on ? report : null
    await beat(desktop)
  }
  const side = async (on: Paired, next: Side) => {
    now.set(on.machineId, next)
    return beat(on)
  }
  const why = async (id: Parameters<typeof s.run>[0]) => {
    await s.settled()
    const { state: at, queuedCause, queuedReason } = await s.run(id)
    return [at, queuedCause, queuedReason]
  }
  const HUB = `claude/hub/${desktop.machineId}`
  const stored = async (id: string) => (await s.platform.db.query<{ sign_in: string | null; source: string | null }>('select sign_in, source from runs_runs where id = $1', [id])).rows[0]
  return { ...s, desktop, laptop, beat, ask, join, leave, reconnect, turn, side, why, HUB, stored, open }
}

const OFF = 'The hub on “Desktop” doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.'
const GONE = 'The hub this work was sent to can’t be used for Claude Code now. Choose where it runs, then send it again.'
const TAKEN_GONE = 'Legan chose a hub for this work, but that hub can’t be used for Claude Code now. Choose where it runs, then send it again.'

for (const router of [true, false]) for (const [what, stop] of [
  ['sleeps', async () => {}],
  ['sleeps, and has left the hub', s => s.leave()],
] as Array<[string, (s: Awaited<ReturnType<typeof hubBench>>) => Promise<unknown>]>) test(`${router ? 'router on' : 'ROUTER=off'}: a build through a hub on a computer that ${what} doesn’t say that Legan is too old, but what any build there says`, async () => {
  const s = await hubBench({ router, laptop: SIGNED_IN })
  await s.join()
  const plain = 'github.com/acme/plain'
  const repos = [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Links', command: 'npm run links', online: true }] }, { key: plain, name: 'plain', defaultBranch: 'main', host: 'github' }]
  const build = (repository: string) => s.start({
    sessionId: repository, prompt: 'Build it.', machineId: s.laptop.machineId, ...(router && { pick: { source: s.HUB, machine: s.laptop.machineId } }),
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository, branch: 'legan/wo-1', from: null, account: s.HUB, proxy: null } as WorkSpec,
  })
  const beat = (version: string) => s.poll(s.laptop, SIGNED_IN.accounts, [], SIGNED_IN.agents, { version, repos, hub: { rev: null, state: null } })
  await beat(CHECKS_BUILDS_FROM)
  const [held, other] = [await build(REPO), await build(plain)]
  await beat(HUB_JOBS_FROM)
  assert.match(String((await s.why(held.id))[2]), /^Legan on “Laptop” is too old to build\./)
  await stop(s)
  s.platform.clock.advance(10 * 60_000)
  await s.beat(s.desktop)
  const now = await s.why(held.id)
  assert.equal(now[0], 'queued')
  assert.ok(now[2])
  assert.doesNotMatch(String(now[2]), /too old/)
  assert.deepEqual(now, await s.why(other.id))
})

test('a hub makes up for a program that is signed out, and for nothing else that a build needs', async () => {
  const s = await hubBench()
  await s.join()
  const repos = [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Links', command: 'npm run links', online: true }] }]
  const blocked = async (version: string, repository = REPO) => {
    await s.poll(s.laptop, SIGNED_OUT.accounts, [], SIGNED_OUT.agents, { version, repos, hub: { rev: null, state: null } })
    const answer = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.laptop.machineId, account: s.HUB, repository, model: null }))
    return answer.target === null ? answer.block : null
  }
  assert.equal(await blocked(CHECKS_BUILDS_FROM), null)
  assert.equal((await blocked(CHECKS_BUILDS_FROM, 'github.com/acme/other'))?.reason, 'repo_missing')
  assert.match((await blocked(HUB_JOBS_FROM))?.text ?? '', /too old to build a repository with an online check/)
})

for (const router of [true, false]) {
  const name = router ? 'with the router on' : 'with ROUTER=off'

  test(`${name}: a signed-out computer gets a document once it has joined, through the hub, and only what the runner needs goes with it`, async () => {
    const s = await hubBench({ router })
    const run = await s.start(DOCUMENT)
    assert.ok(run.queuedCause)
    assert.deepEqual(await s.beat(s.laptop), [])
    await s.ask()
    assert.deepEqual(await s.beat(s.laptop), [])
    const id = await s.join()
    assert.deepEqual(await s.beat(s.laptop, { version: '0.2.36' }), [])
    await s.beat(s.desktop)
    const [spec] = await s.beat(s.laptop)
    assert.deepEqual([spec?.id, spec?.hub], [run.id, { join: id, name: 'Desktop', kind: 'document' }])
    for (const secret of [HASH, HUB_AT, '100.64.0.7']) assert.equal(JSON.stringify(spec).includes(secret), false)
    const { choice } = await s.run(run.id)
    assert.deepEqual([choice?.source, choice?.label, choice?.hubBecause], [s.HUB, 'the hub on Desktop', 'no_sign_in'])
    assert.deepEqual(await s.stored(run.id), { sign_in: null, source: s.HUB })
  })

  test(`${name}: a computer with its own sign-in keeps using it after it joined`, async () => {
    const s = await hubBench({ router, laptop: SIGNED_IN })
    await s.join()
    const run = await s.start(DOCUMENT)
    const [spec] = await s.beat(s.laptop)
    assert.deepEqual([spec?.id, spec?.hub], [run.id, undefined])
    assert.ok((await s.stored(run.id))?.sign_in)
  })

  test(`${name}: work for a hub that is off waits, says why, and starts when the hub is on again`, async () => {
    const s = await hubBench({ router })
    await s.join()
    await s.turn(false)
    const run = await s.start(DOCUMENT)
    assert.deepEqual([run.queuedCause, run.queuedReason], ['hub_off', OFF])
    assert.deepEqual(await s.beat(s.laptop), [])
    assert.deepEqual(await s.why(run.id), ['queued', 'hub_off', OFF])
    await s.turn(true)
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
  })

  test(`${name}: a job that was given out through the hub and comes back in line stays with the hub`, async () => {
    const s = await hubBench({ router })
    await s.join()
    const run = await s.start(DOCUMENT)
    assert.equal((await s.beat(s.laptop)).length, 1)
    s.platform.clock.advance(10 * 60_000)
    await s.runs.sweep()
    assert.equal((await s.run(run.id)).state, 'queued')
    const studio = await s.pair(s.person.accountId, 'Studio')
    assert.deepEqual(await s.side(studio, SIGNED_IN), [])
    await s.beat(s.desktop)
    assert.deepEqual((await s.side(s.laptop, SIGNED_IN)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
  })

  test(`${name}: a job that never arrived is not sent again once the join was stopped`, async () => {
    const s = await hubBench({ router })
    const id = await s.join()
    const run = await s.start(DOCUMENT)
    assert.equal((await s.beat(s.laptop)).length, 1)
    s.platform.clock.advance(5_000)
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub]), [[run.id, { join: id, name: 'Desktop', kind: 'document' }]])
    await s.leave()
    s.platform.clock.advance(5_000)
    assert.deepEqual(await s.beat(s.laptop), [])
    const { state, reason, error } = await s.run(run.id)
    assert.deepEqual([state, reason, error], ['failed', 'hub_left', '“Laptop” no longer uses the hub on Desktop, so this work did not start. Choose where it runs, then send it again.'])
  })

  test(`${name}: a build through a hub runs on the computer with the repository, with no permission of a sign-in, and not once the join was stopped`, async () => {
    const s = await hubBench({ router })
    const id = await s.join()
    const ask = { machine: s.laptop.machineId, account: s.HUB, repository: REPO, model: null }
    if (router) {
      const { chosen } = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO }, { person: s.person.accountId })
      assert.deepEqual([chosen?.machine, chosen?.account], [ask.machine, s.HUB])
    }
    const { target } = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, ask))
    assert.equal(target?.account, s.HUB)
    const build = (n: number) => s.start({
      sessionId: `wo-${n}`, prompt: 'Build it.', machineId: s.laptop.machineId, ...(router && { pick: { source: s.HUB, machine: s.laptop.machineId } }),
      work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: s.HUB, proxy: null } as WorkSpec,
    })
    const first = await build(1)
    assert.deepEqual([first.queuedCause, first.choice?.source, first.choice?.label], [null, s.HUB, 'the hub on Desktop'])
    assert.deepEqual(await s.beat(s.desktop), [])
    const [spec] = await s.beat(s.laptop)
    assert.deepEqual([spec?.id, spec?.hub, spec?.work?.action === 'build' && spec.work.proxy], [first.id, { join: id, name: 'Desktop', kind: 'build' }, null])
    assert.equal((await s.stored(first.id))?.sign_in, null)

    await s.finish(s.laptop, first.id, spec!.leaseToken, { type: 'question', text: 'Which?' })
    const second = await build(2)
    await s.leave()
    await s.side(s.laptop, SIGNED_IN)
    assert.deepEqual(await s.beat(s.laptop), [])
    assert.deepEqual(await s.why(second.id), ['queued', 'source_gone', GONE])
    const answered = await s.runs.answer(s.person.accountId, first.id, { startedBy: s.person.accountId, text: 'This' })
    assert.equal(answered.queuedCause, 'source_gone')
    assert.deepEqual(await s.beat(s.laptop), [])
    await s.join()
    assert.deepEqual((await s.beat(s.laptop)).map(each => each.id).toSorted(), [second.id, answered.id].toSorted())
  })
}

for (const router of [true, false]) test(`${router ? 'router on' : 'ROUTER=off'}: a build through a hub that needs a newer Legan for its online check says why it waits, and other work goes on`, async () => {
  const s = await hubBench({ router, laptop: SIGNED_IN })
  await s.join()
  const repos = [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Links', command: 'npm run links', online: true }] }]
  const beat = async (version: string) => (await s.poll(s.laptop, SIGNED_IN.accounts, [], SIGNED_IN.agents, { version, repos, hub: { rev: null, state: null } })).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  await beat(CHECKS_BUILDS_FROM)
  assert.equal((await s.request('PUT', `/api/machines/${s.laptop.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })).status, 200)
  const build = await s.start({
    sessionId: 'wo-1', prompt: 'Build it.', machineId: s.laptop.machineId, ...(router && { pick: { source: s.HUB, machine: s.laptop.machineId } }),
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: s.HUB, proxy: null } as WorkSpec,
  })
  const other = await s.start({ sessionId: 'other', machineId: s.laptop.machineId })
  assert.deepEqual(await beat(HUB_JOBS_FROM), [other.id])
  assert.deepEqual(await s.why(build.id), ['queued', 'chosen_not_ready', 'Legan on “Laptop” is too old to build. It updates itself when it is idle, or you can update it there, and the work begins.'])
  const [mine] = await s.poll(s.laptop, SIGNED_IN.accounts, [other.id], SIGNED_IN.agents, { version: HUB_JOBS_FROM, repos, hub: { rev: null, state: null } })
  assert.equal(mine, undefined)
  await s.runs.stop(s.person.accountId, other.id)
  s.platform.clock.advance(10 * 60_000)
  await s.runs.sweep()
  await s.beat(s.desktop)
  assert.deepEqual(await beat(CHECKS_BUILDS_FROM), [build.id])
  s.platform.clock.advance(5_000)
  assert.deepEqual(await beat(HUB_JOBS_FROM), [], 'nor when the first hand-out got no answer')
  assert.equal((await s.run(build.id)).state, 'queued')
})

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: Codex work goes through a hub with an OpenAI key, a document and a build`, async () => {
    const s = await hubBench({ router, report: BOTH })
    const id = await s.join()
    if (router) await s.set({ agent: 'codex' })
    const run = await s.start({ ...DOCUMENT, agent: 'codex' })
    const beat = (running: string[] = []) => s.beat(s.laptop, { running, version: HUB_CODEX_FROM })
    assert.deepEqual((await beat()).map(spec => [spec.id, spec.agent, spec.hub]), [[run.id, 'codex', { join: id, name: 'Desktop', kind: 'document' }]])
    const codex = `codex/hub/${s.desktop.machineId}`
    assert.deepEqual(await s.stored(run.id), { sign_in: null, source: codex })
    const build = await s.start({
      sessionId: 'wo-1', prompt: 'Build it.', agent: 'codex', machineId: s.laptop.machineId, ...(router && { pick: { source: codex, machine: s.laptop.machineId } }),
      work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: codex, proxy: null } as WorkSpec,
    })
    assert.deepEqual((await beat([run.id])).map(spec => [spec.id, spec.agent, spec.hub]), [[build.id, 'codex', { join: id, name: 'Desktop', kind: 'build' }]])
  })

  test(`${name}: Codex work for a hub that is off waits with the same words as Claude Code work, and goes on when the hub is on`, async () => {
    const s = await hubBench({ router, report: BOTH })
    await s.join()
    if (router) await s.set({ agent: 'codex' })
    await s.beat(s.laptop, { version: HUB_CODEX_FROM })
    await s.turn(false)
    const run = await s.start({ ...DOCUMENT, agent: 'codex' })
    assert.deepEqual(await s.beat(s.laptop, { version: HUB_CODEX_FROM }), [])
    assert.deepEqual(await s.why(run.id), ['queued', 'hub_off', OFF])
    await s.turn(true)
    assert.deepEqual((await s.beat(s.laptop, { version: HUB_CODEX_FROM })).map(spec => spec.id), [run.id])
  })

  test(`${name}: Codex work waits for a newer Legan on a computer whose Legan can send only Claude Code work through a hub`, async () => {
    const s = await hubBench({ router, report: BOTH })
    await s.join()
    if (router) await s.set({ agent: 'codex' })
    const older = { version: oneBefore(HUB_CODEX_FROM) }
    await s.beat(s.laptop, older)
    const run = await s.start({ ...DOCUMENT, agent: 'codex' })
    assert.deepEqual(await s.beat(s.laptop, older), [])
    assert.deepEqual(await s.why(run.id), ['queued', 'chosen_not_ready', 'Legan on “Laptop” is too old to use a hub with Codex. It updates itself when it is idle, and the work begins.'])
    assert.deepEqual((await s.beat(s.laptop, { version: HUB_CODEX_FROM })).map(spec => spec.id), [run.id])
  })

  test(`${name}: a hub without an OpenAI key is nothing for Codex, and the reason names no hub`, async () => {
    const s = await hubBench({ router })
    await s.join()
    if (router) await s.set({ agent: 'codex' })
    const run = await s.start({ ...DOCUMENT, agent: 'codex' })
    assert.deepEqual(await s.beat(s.laptop, { version: HUB_CODEX_FROM }), [])
    const [state, cause, text] = await s.why(run.id)
    assert.deepEqual([state, cause], ['queued', 'agent_not_ready'])
    assert.doesNotMatch(String(text), /hub/i)
  })

  test(`${name}: a Windows computer that may try work gets none through a hub, and says what is not ready there`, async () => {
    const s = await hubBench({ router, os: 'Windows 11 Pro' })
    s.platform.mayTryWindows(s.person.accountId)
    await s.join()
    const run = await s.start(DOCUMENT)
    assert.deepEqual(await s.beat(s.laptop), [])
    const [state, cause, text] = await s.why(run.id)
    assert.deepEqual([state, cause], ['queued', 'agent_not_ready'])
    assert.doesNotMatch(String(text), /hub/i)
  })
}

const CODEX = KNOWN.codex
const FROM_OTHERS = { mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } } as never

async function outsideBench({ router, open = true, laptop = SIGNED_OUT, joins = true }: { router: boolean; open?: boolean; laptop?: Side; joins?: boolean }) {
  const s = await hubBench({ router, report: BOTH, laptop, ...(open && { codexOutside: 'open' as const }) })
  const id = joins ? await s.join() : null
  await s.set({ agent: 'codex' })
  await s.records.mutate(s.person.accountId, 'browser', [FROM_OTHERS])
  const claim = (version = HUB_CODEX_FROM, running: string[] = []) => s.beat(s.laptop, { version, running })
  await claim()
  const begin = (more: Partial<StartInput> = {}) => s.start({ sessionId: 'ses-mail', issueId: 'MAIL', ...(!router && { agent: 'codex' }), ...more })
  return { ...s, id, claim, begin, codex: `codex/hub/${s.desktop.machineId}` }
}

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: Codex work with a text from someone else gets the same through a hub as without one, and only the hub’s account`, async () => {
    const sent = async (s: Awaited<ReturnType<typeof outsideBench>>) => {
      const run = await s.begin()
      const [spec, ...more] = await s.claim()
      assert.deepEqual([spec?.id, spec?.agent, spec?.mode, spec?.web, more], [run.id, 'codex', 'outside', false, []])
      const { leaseToken, hub, signIn, source, ...rest } = JSON.parse(JSON.stringify(spec).replaceAll(run.id, 'run').replaceAll(/(TEXT_FROM_OUTSIDE id=\\")\w+/g, '$1mark'))
      assert.ok(leaseToken)
      return { rest, uses: { hub, signIn, source }, stored: await s.stored(run.id) }
    }
    const s = await outsideBench({ router })
    const through = await sent(s)
    assert.deepEqual(through.uses, { hub: { join: s.id, name: 'Desktop', kind: 'chat' }, signIn: undefined, source: undefined })
    assert.deepEqual(through.stored, { sign_in: null, source: s.codex })
    const beside = await sent(await outsideBench({ router, joins: false, laptop: { accounts: [account('codex', OTHER)], agents: AGENTS } }))
    assert.equal(beside.uses.hub, undefined)
    assert.ok(beside.uses.signIn)
    assert.deepEqual(through.rest, beside.rest)
  })

  test(`${name}: Codex work with a text from someone else waits for the version of Codex or Legan it needs, also through a hub, and other work goes on`, async t => {
    const { outsideFrom } = CODEX
    t.after(() => Object.assign(CODEX, { outsideFrom }))
    const later = `${HUB_CODEX_FROM.slice(0, HUB_CODEX_FROM.lastIndexOf('.'))}.999`
    Object.assign(CODEX, { outsideFrom: { ...outsideFrom, agent: '0.180.0' } })
    const s = await outsideBench({ router })
    const run = await s.begin()
    const typed = await s.begin({ sessionId: 'ses-typed', issueId: undefined })
    assert.deepEqual((await s.claim()).map(spec => [spec.id, spec.mode, spec.hub?.name]), [[typed.id, 'work', 'Desktop']])
    assert.equal((await s.why(run.id))[2], 'Codex 0.177.3 on “Laptop” is too old for work with a file or text from someone else. It needs Codex 0.180.0 or newer. Run npm install -g @openai/codex@latest there, and the work begins.')
    Object.assign(CODEX, { outsideFrom: { ...outsideFrom, legan: later } })
    s.platform.clock.advance(5_000)
    assert.deepEqual(await s.claim(HUB_CODEX_FROM, [typed.id]), [])
    assert.equal((await s.why(run.id))[2], `Legan on “Laptop” is too old to give Codex work with a file or text from someone else. It needs Legan ${later} or newer. It updates itself when it is idle, and the work begins.`)
    assert.deepEqual((await s.claim(later, [typed.id])).map(spec => [spec.id, spec.mode, spec.hub?.name]), [[run.id, 'outside', 'Desktop']])
  })

  test(`${name}: while Codex may not get a text from someone else, a hub gives it none either`, async () => {
    const s = await outsideBench({ router, open: false })
    const typed = await s.begin({ issueId: undefined })
    await s.platform.db.query("update runs_runs set mode = 'outside', web = false where id = $1", [typed.id])
    assert.deepEqual(await s.claim(), [])
    const ended = await s.run(typed.id)
    assert.deepEqual([ended.state, ended.error], ['failed', NOT_HELD.error])
    const { body } = await s.post('/api/runs', { sessionId: 'ses-asked', message: 'Do it', issueId: 'MAIL', ...(router ? { pick: { source: s.codex, chosen: true } } : { agent: 'codex' }) })
    assert.ok(!body.run || body.run.state === 'failed' || body.run.agent === 'claude', JSON.stringify(body))
    assert.deepEqual((await s.claim()).filter(spec => spec.agent === 'codex'), [])
  })
}

test('a setting or a pick that names a hub for Codex starts there, and waits once the hub has no account for it', async () => {
  const s = await hubBench({ report: BOTH })
  await s.join()
  await s.beat(s.laptop, { version: HUB_CODEX_FROM })
  const codex = `codex/hub/${s.desktop.machineId}`
  const picked = await s.post('/api/runs', { sessionId: 'ses-pick', message: 'Do it', pick: { source: codex } })
  assert.ok(picked.status < 300, JSON.stringify(picked.body))
  await s.set({ agent: 'claude', routes: { document: { agent: 'codex', source: codex, model: null } } })
  const run = await s.start(DOCUMENT)
  assert.deepEqual((await s.beat(s.laptop, { version: HUB_CODEX_FROM })).map(spec => [spec.agent, spec.hub?.name]), [['codex', 'Desktop'], ['codex', 'Desktop']])
  assert.equal((await s.stored(run.id))?.source, codex)
  const target = () => s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.laptop.machineId, account: codex, repository: REPO, model: null }))
  assert.equal((await target()).target?.agent, 'codex')
  await s.leave()
  const left = await target()
  assert.equal('block' in left && left.block.reason, 'hub_left')
})

test('a hub that has only an Anthropic key can’t be picked for Codex, and a build there says that it has no account', async () => {
  const s = await hubBench()
  await s.join()
  const codex = `codex/hub/${s.desktop.machineId}`
  const picked = await s.post('/api/runs', { sessionId: 'ses-pick', message: 'Do it', pick: { source: codex } })
  assert.deepEqual([picked.status, picked.body.error?.code], [422, 'source_unknown'])
  const { target, ...rest } = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.laptop.machineId, account: codex, repository: REPO, model: null }))
  assert.deepEqual([target, 'block' in rest && rest.block.reason], [null, 'hub_no_account'])
})

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'
  const named = (s: Awaited<ReturnType<typeof hubBench>>): Partial<StartInput> => (router ? { pick: { agent: 'claude', machine: s.laptop.machineId } } : { agent: 'claude', machineId: s.laptop.machineId })
  const shownOf = async (s: Awaited<ReturnType<typeof hubBench>>, id: string) =>
    (await s.records.snapshot(s.person.accountId)).records.find(record => record.collection === 'agentRuns' && record.id === id)?.data?.['choice'] as RunChoice | undefined

  test(`${name}: a job that took a hub nobody named says why, and one that uses a sign-in says nothing of it`, async () => {
    const s = await hubBench({ router })
    await s.join()
    const free = await s.start(DOCUMENT)
    assert.equal((await s.beat(s.laptop)).length, 1)
    const studio = await s.pair(s.person.accountId, 'Studio')
    await s.side(studio, SIGNED_IN)
    const there = await s.start(named(s))
    assert.deepEqual((await s.beat(s.laptop, { running: [free.id] })).map(spec => [spec.id, spec.hub?.name]), [[there.id, 'Desktop']])
    const own = await s.start({ documentId: 'doc-2' })
    assert.deepEqual((await s.beat(studio)).map(spec => [spec.id, spec.hub]), [[own.id, undefined]])
    const why = async (id: Parameters<typeof s.run>[0]) => (await s.run(id)).choice?.hubBecause
    assert.deepEqual([await why(free.id), await why(there.id), await why(own.id)], ['no_sign_in', 'no_sign_in_there', undefined])
    assert.deepEqual([(await shownOf(s, free.id))?.hubBecause, (await shownOf(s, there.id))?.hubBecause], ['no_sign_in', 'no_sign_in_there'])
  })

  test(`${name}: work that names no computer goes to a signed-in computer first, and through the hub only when no sign-in is on`, async () => {
    const s = await hubBench({ router })
    const studio = await s.pair(s.person.accountId, 'Studio')
    await s.side(studio, SIGNED_IN)
    await s.join()
    const first = await s.start(DOCUMENT)
    assert.deepEqual(await s.beat(s.laptop), [])
    assert.deepEqual((await s.beat(studio)).map(spec => [spec.id, spec.hub]), [[first.id, undefined]])
    const signIn = (await s.keyOf(studio, 'claude')).id
    assert.equal((await s.request('DELETE', `/api/machines/${studio.machineId}/accounts/${signIn}`, { headers: s.person.headers })).status, 204)
    const second = await s.start({ documentId: 'doc-2' })
    assert.deepEqual(await s.beat(studio, { running: [first.id] }), [])
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[second.id, 'Desktop']])
  })

  test(`${name}: when hubs are closed for the workspace, a job that never arrived goes back in line and starts once they are open`, async () => {
    const s = await hubBench({ router })
    await s.join()
    const run = await s.start(DOCUMENT)
    assert.equal((await s.beat(s.laptop)).length, 1)
    s.open.clear()
    s.platform.clock.advance(5_000)
    assert.deepEqual(await s.beat(s.laptop), [])
    assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', TAKEN_GONE])
    s.open.add(s.person.accountId)
    await s.beat(s.desktop)
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
  })

  test(`${name}: the build targets hold a hub only when the person’s own computer joined it, and name no colleague’s computer for it`, async () => {
    const s = await hubBench({ router })
    const theirs = await s.pair(s.person.accountId, 'Theirs', undefined, newAccount())
    await s.beat(theirs)
    await s.join(theirs)
    const targets = async () => (await (await s.request('GET', `/api/machines/targets?repository=${encodeURIComponent(REPO)}`, { headers: s.person.headers })).json()) as WorkTargets
    assert.equal((await targets()).accounts[s.HUB], undefined)
    s.platform.clock.advance(10 * 60_000)
    await s.beat(s.desktop)
    await s.beat(s.laptop)
    assert.equal((await targets()).accounts[s.HUB], undefined)
    await s.join()
    await s.beat(s.laptop)
    const { block } = (await targets()).accounts[s.HUB]!
    assert.equal(block, null)
  })
}

const buildThrough = (source: string, on: Paired, router: boolean): Partial<StartInput> => ({
  sessionId: 'wo-1', prompt: 'Build it.', machineId: on.machineId, ...(router && { pick: { source, machine: on.machineId } }),
  work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: source, proxy: null } as WorkSpec,
})

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'
  const withColleague = async () => {
    const s = await hubBench({ router })
    const colleague = newAccount()
    await membersFor(s.platform.db, s.person.accountId).allowSeveral()
    await fixtureMember(s.platform.db, s.person.accountId, colleague)
    const theirs = await s.pair(s.person.accountId, 'Theirs', undefined, colleague)
    await s.beat(theirs)
    return { ...s, colleague, theirs }
  }

  test(`${name}: another person’s joined computer never takes the work, and the wait is about the person’s own computers`, async () => {
    const s = await withColleague()
    const alone = await s.start(DOCUMENT)
    await s.settled()
    const before = await s.why(alone.id)
    await s.join(s.theirs)
    for (const each of [s.desktop, s.laptop, s.theirs]) await s.beat(each)
    const run = await s.start({ documentId: 'doc-2' })
    assert.deepEqual([run.queuedCause, run.queuedReason], before.slice(1))
    assert.deepEqual(await s.beat(s.theirs), [])
    assert.deepEqual([await s.why(alone.id), await s.why(run.id)], [before, before])
    await s.turn(false)
    await s.beat(s.theirs)
    assert.deepEqual(await s.why(run.id), before)
  })

  test(`${name}: a person’s work goes through the hub on their own computer, and waits for it while it is off`, async () => {
    const s = await withColleague()
    const own = await s.join()
    await s.join(s.theirs)
    const run = await s.start(DOCUMENT)
    assert.deepEqual(await s.beat(s.theirs), [])
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.join]), [[run.id, own]])
    const colleagues = await s.start({ documentId: 'doc-2', startedBy: s.colleague })
    assert.deepEqual(await s.beat(s.laptop, { running: [run.id] }), [])
    assert.deepEqual(await s.beat(s.theirs), [])
    assert.equal((await s.why(colleagues.id))[0], 'queued')
    s.platform.clock.advance(10 * 60_000)
    await s.beat(s.desktop)
    const waits = await s.start({ documentId: 'doc-3' })
    assert.deepEqual(await s.beat(s.theirs), [])
    const [state, , text] = await s.why(waits.id)
    assert.equal(state, 'queued')
    assert.doesNotMatch(String(text), /Theirs/)
  })

  test(`${name}: another person’s plan does not keep work from the person’s own hub`, async () => {
    const s = await withColleague()
    await s.side(s.theirs, SIGNED_IN)
    const id = await s.join()
    const run = await s.start(DOCUMENT)
    assert.equal(run.queuedCause, null)
    assert.deepEqual(await s.beat(s.theirs), [])
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.join]), [[run.id, id]])
  })

  test(`${name}: work on its way through the hub when the join stops waits with the hub’s reason, also while a colleague is joined, and starts once the person’s computer joins again`, async () => {
    const s = await withColleague()
    await s.join()
    await s.join(s.theirs)
    const run = await s.start(DOCUMENT)
    const build = await s.start(buildThrough(s.HUB, s.laptop, router))
    assert.equal((await s.beat(s.laptop)).length, 2)
    s.platform.clock.advance(10 * 60_000)
    await s.runs.sweep()
    await s.leave()
    for (const each of [s.desktop, s.theirs, s.laptop]) assert.deepEqual(await s.beat(each), [])
    for (const [{ id }, why] of [[run, TAKEN_GONE], [build, GONE]] as const) assert.deepEqual(await s.why(id), ['queued', 'source_gone', why])
    assert.deepEqual(await s.beat(s.theirs), [])
    await s.join()
    await s.beat(s.desktop)
    assert.deepEqual((await s.beat(s.laptop)).map(spec => spec.id).toSorted(), [run.id, build.id].toSorted())
  })

  test(`${name}: a person who never joined the hub a colleague is on gets no work through it, and hears nothing of the colleague`, async () => {
    const s = await withColleague()
    await s.join(s.theirs)
    await assert.rejects(s.start(buildThrough(s.HUB, s.laptop, router)), (error: Error & { status: number; code: string }) => error.status === 422 && error.code === 'source_unknown' && !/Theirs|somebody/.test(error.message))
    await s.set({ routes: { document: { agent: 'claude', source: s.HUB, model: null } } })
    const run = await s.start(DOCUMENT)
    assert.deepEqual(await s.beat(s.theirs), [])
    assert.deepEqual(await s.beat(s.laptop), [])
    const [state, cause, text] = await s.why(run.id)
    assert.equal(state, 'queued')
    if (router) assert.deepEqual([cause, text], ['source_gone', GONE])
    const shown = JSON.stringify(await s.run(run.id))
    for (const hidden of ['Desktop', 'Theirs', HUB_AT, '100.64.0.7', s.colleague, 'somebody']) assert.equal(String(text).includes(hidden) || shown.includes(hidden), false, hidden)
    await s.join()
    await s.beat(s.desktop)
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
  })

  test(`${name}: a build through the hub on another person’s computer is refused`, async () => {
    const s = await withColleague()
    await s.join()
    await s.join(s.theirs)
    await assert.rejects(s.start(buildThrough(s.HUB, s.theirs, router)), { status: 409, code: 'machine_revoked' })
  })
}

const EXPIRED: Side = { accounts: [account('claude', MARK, { expiresAt: '2020-01-01T00:00:00.000Z', refused: false })], agents: AGENTS }
const CHANGED: Side = { accounts: [account('claude', OTHER, { fingerprint: 'b'.repeat(64) })], agents: AGENTS }

const PLANS: { name: string; first?: Side; now: Side; off?: true; waits: string | null; says?: RegExp }[] = [
  { name: 'has expired', first: SIGNED_IN, now: EXPIRED, waits: 'account_expired', says: /sign-in on “.+” has expired\. Run/ },
  { name: 'was signed out', first: SIGNED_IN, now: SIGNED_OUT, waits: 'account_signed_out', says: /is signed out on “.+”\. Run/ },
  { name: 'was replaced by another account', first: SIGNED_IN, now: CHANGED, waits: 'account_changed', says: /Another account is signed in/ },
  { name: 'was turned off by the person', first: SIGNED_IN, now: SIGNED_IN, off: true, waits: null },
  { name: 'was turned off by the person and signed out', first: SIGNED_IN, now: SIGNED_OUT, off: true, waits: null },
  { name: 'was never seen', now: SIGNED_OUT, waits: null },
]

for (const router of [true, false]) {
  for (const { name, first, now, off, waits, says } of PLANS) {
    for (const where of ['the joined computer', 'another computer'] as const) {
      test(`${router ? 'router on' : 'ROUTER=off'}, a plan on ${where} that ${name}: new work ${waits ? 'waits for it' : 'goes through the hub'}`, async () => {
        const s = await hubBench({ router })
        const studio = await s.pair(s.person.accountId, 'Studio')
        const on = where === 'the joined computer' ? s.laptop : studio
        for (const side of [first ?? now, now]) await s.side(on, side)
        const signIn = first && (await s.keyOf(on, 'claude')).id
        if (off) assert.equal((await s.request('DELETE', `/api/machines/${on.machineId}/accounts/${signIn}`, { headers: s.person.headers })).status, 204)
        await s.beat(on)
        await s.join()
        const run = await s.start(DOCUMENT)
        const given = [...await s.beat(studio), ...await s.beat(s.laptop)]
        assert.deepEqual(given.map(spec => [spec.id, spec.hub?.name]), waits ? [] : [[run.id, 'Desktop']])
        if (says) assert.match(String((await s.why(run.id))[2]), says)
        const build = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO }, { person: s.person.accountId })
        if (router) assert.deepEqual([build.chosen?.source ?? null, build.refused?.reason ?? null], waits ? [null, 'cannot_start'] : [s.HUB, null])
        const targetOf = (plan: string) => s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: on.machineId, account: plan, repository: REPO, model: null }))
        if (waits) assert.equal(((await targetOf(signIn ?? '')) as { block?: { reason: string } }).block?.reason, waits)
        const picked = await s.start({ documentId: 'doc-2', pick: { source: s.HUB } })
        if (router) assert.deepEqual((await s.beat(s.laptop, { running: given.map(spec => spec.id) })).map(spec => [spec.id, spec.hub?.name]), [[picked.id, 'Desktop']])
      })
    }
  }
}

test('ROUTER=off: work that names a joined computer without a sign-in of its own goes through the hub, also when another computer has a plan', async () => {
  const s = await hubBench({ router: false })
  const studio = await s.pair(s.person.accountId, 'Studio')
  await s.side(studio, SIGNED_IN)
  await s.join()
  const [named, free] = [await s.start({ machineId: s.laptop.machineId, agent: 'claude' }), await s.start()]
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[named.id, 'Desktop']])
  assert.deepEqual((await s.beat(studio)).map(spec => [spec.id, spec.hub]), [[free.id, undefined]])
})

test('a waiting job and one at a plan’s limit can be sent to the hub by hand, and from the hub to an account', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const send = async (id: string, source: string) => {
    const { status, body } = await s.post(`/api/runs/${id}/rerun`, { pick: { source } })
    assert.deepEqual([status, body.run.choice?.source, body.run.choice?.reason], [200, source, 'sent_by_hand'])
    return body.run.id as string
  }
  const waiting = await s.start({ pick: { source: SHARED } })
  assert.equal(await send(waiting.id, s.HUB), waiting.id)
  const [through] = await s.beat(s.laptop)
  assert.deepEqual([through?.id, through?.hub?.name], [waiting.id, 'Desktop'])
  await s.finish(s.laptop, through!.id, through!.leaseToken, { type: 'failed', error: 'Every account rests.', reason: 'plan_limit' })
  const back = await send(waiting.id, SHARED)
  const [own] = await s.beat(s.laptop)
  assert.deepEqual([own?.id, own?.hub], [back, undefined])
  await s.finish(s.laptop, own!.id, own!.leaseToken, { type: 'failed', error: 'No more today.', reason: 'plan_limit' })
  const again = await send(back, s.HUB)
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[again, 'Desktop']])
})

test('work sent to a hub waits when the join is stopped or hubs are closed for the workspace, and never moves to the computer’s own sign-in', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const run = await s.start({ pick: { source: s.HUB } })
  await s.leave()
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', GONE])
  await s.join()
  s.open.clear()
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', GONE])
  s.open.add(s.person.accountId)
  await s.beat(s.desktop)
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
})

for (const how of ['a pick', 'an earlier run that was sent to it', 'a saved setting'] as const) test(`with ROUTER=off, work that ${how} sends to a hub goes through it or waits for it, never to the computer’s own sign-in`, async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const send = (more: Partial<StartInput> = {}) => s.start({ sessionId: 'ses-hub', agent: 'claude', machineId: s.laptop.machineId, ...more })
  if (how === 'an earlier run that was sent to it') {
    await send({ pick: { source: s.HUB } })
    const [given] = await s.beat(s.laptop)
    await s.finish(s.laptop, given!.id, given!.leaseToken)
  }
  if (how === 'a saved setting') await s.set({ routes: { chat: { agent: 'claude', source: s.HUB, model: null } } })
  s.platform.config.router = false
  await s.turn(false)
  const run = await send(how === 'a pick' ? { pick: { source: s.HUB } } : {})
  assert.deepEqual([run.choice?.source, run.queuedCause, run.queuedReason], [s.HUB, 'hub_off', OFF])
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.turn(true)
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
})

test('with ROUTER=off a conversation that took a hub by itself goes back to the sign-in once there is one', async () => {
  const s = await hubBench({ router: false })
  await s.join()
  const run = await s.start({ sessionId: 'ses-hub' })
  const [given] = await s.beat(s.laptop)
  assert.deepEqual([given?.id, given?.hub?.name], [run.id, 'Desktop'])
  await s.finish(s.laptop, given!.id, given!.leaseToken)
  await s.side(s.laptop, SIGNED_IN)
  const next = await s.start({ sessionId: 'ses-hub', agent: 'claude' })
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub]), [[next.id, undefined]])
})

test('work that waits for a hub that is gone says whether the person sent it there or Legan chose the hub', async () => {
  const s = await hubBench()
  await s.join()
  await s.turn(false)
  const [taken, sent] = [await s.start(DOCUMENT), await s.start({ pick: { source: s.HUB } })]
  for (const { id } of [taken, sent]) assert.deepEqual(await s.why(id), ['queued', 'hub_off', OFF])
  await s.leave()
  assert.deepEqual(await s.why(taken.id), ['queued', 'source_gone', TAKEN_GONE])
  assert.deepEqual(await s.why(sent.id), ['queued', 'source_gone', GONE])
})

test('a message that continues on a hub Legan chose says so once the hub is gone, and one that continues on a hub the person chose says that', async () => {
  for (const [picked, gone] of [[false, TAKEN_GONE], [true, GONE]] as const) {
    const s = await hubBench()
    await s.join()
    const talk = { sessionId: 'ses-next', ...DOCUMENT }
    await s.start({ ...talk, ...(picked && { pick: { source: s.HUB } }) })
    const [given] = await s.beat(s.laptop)
    assert.equal(given?.hub?.name, 'Desktop')
    await s.finish(s.laptop, given!.id, given!.leaseToken)
    await s.turn(false)
    const stopped = await s.start(talk)
    assert.deepEqual(await s.why(stopped.id), ['queued', 'hub_off', OFF])
    await s.runs.stop(s.person.accountId, stopped.id)
    const next = await s.start(talk)
    assert.deepEqual(await s.why(next.id), ['queued', 'hub_off', OFF])
    await s.leave()
    assert.deepEqual(await s.why(next.id), ['queued', 'source_gone', gone])
    const { choice } = await s.run(next.id)
    assert.deepEqual([choice?.source, choice?.reason, choice?.hubBecause], [s.HUB, 'continues', undefined])
  }
})

test('a job through the hub goes on when the computer’s own account signs out or changes', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const [own, through] = [await s.start({ pick: { source: SHARED } }), await s.start({ pick: { source: s.HUB } })]
  assert.equal((await s.beat(s.laptop)).length, 2)
  await s.side(s.laptop, { accounts: [account('claude', OTHER, { fingerprint: 'b'.repeat(64) })], agents: AGENTS })
  await s.platform.outbox.drain()
  assert.deepEqual([(await s.run(own.id)).state, (await s.run(through.id)).state], ['failed', 'running'])
})

test('a signed-out computer whose Claude Code is too old for a build still gets a chat through the hub', async () => {
  const s = await hubBench({ laptop: { ...SIGNED_OUT, agents: SIGNED_OUT.agents.map(agent => ({ ...agent, version: '2.1.340' })) } })
  await s.join()
  const answer = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.laptop.machineId, account: s.HUB, repository: REPO, model: null }))
  assert.equal('block' in answer && answer.block.reason, 'agent_outdated')
  const chat = await s.start({ pick: { source: s.HUB } })
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[chat.id, 'Desktop']])
})

test('a job sent to a hub goes to any computer that joined it', async () => {
  const s = await hubBench()
  const studio = await s.pair(s.person.accountId, 'Studio')
  await s.beat(studio)
  const mine = await s.join()
  const theirs = await s.join(studio)
  assert.notEqual(mine, theirs)
  await s.set({ machine: s.laptop.machineId })
  const run = await s.start()
  assert.equal((await s.run(run.id)).choice?.computer, 'your_default')
  await s.request('PUT', `/api/machines/${s.laptop.machineId}/paused`, { headers: s.person.headers, body: { paused: true } })
  assert.deepEqual((await s.beat(studio)).map(spec => [spec.id, spec.hub?.join]), [[run.id, theirs]])
})

test('a job through a hub counts in what the computer it runs on does at once, like any other, and not on the hub’s computer', async () => {
  const s = await hubBench()
  await s.join()
  const sent = [await s.start(), await s.start(buildThrough(s.HUB, s.laptop, true)), await s.start()]
  assert.deepEqual(sent.map(run => run.queuedCause), [null, null, 'computer_full'])
  assert.equal(sent[2]?.queuedReason, 'Waiting for “Laptop”. This is next.')
  const given = await s.beat(s.laptop)
  assert.deepEqual(given.map(spec => spec.id), sent.slice(0, 2).map(run => run.id))
  const running = given.map(spec => spec.id)
  assert.deepEqual(await s.beat(s.laptop, { running }), [])
  await s.settled()
  assert.equal((await s.run(sent[2]!.id)).queuedCause, 'computer_full')
  await s.finish(s.laptop, given[0]!.id, given[0]!.leaseToken)
  assert.deepEqual((await s.beat(s.laptop, { running: running.slice(1) })).map(spec => spec.id), [sent[2]?.id])
})

test('ROUTER=off: a job through a hub waits for no line, as before', async () => {
  const s = await hubBench({ router: false })
  await s.join()
  const named: Partial<StartInput> = { agent: 'claude', machineId: s.laptop.machineId }
  const sent = [await s.start(named), await s.start(named), await s.start(buildThrough(s.HUB, s.laptop, false))]
  assert.deepEqual(sent.map(run => run.queuedCause), [null, null, null])
  assert.equal((await s.beat(s.laptop)).length, 3)
})

test('each reason the runner gives when a job through a hub ends reaches the page as it is', async () => {
  const s = await hubBench()
  await s.join()
  for (const reason of ['hub_off', 'hub_left', 'hub_refused', 'hub_no_account', 'hub_account_refused'] satisfies WorkFailure[]) {
    const run = await s.start()
    const [spec] = await s.beat(s.laptop)
    await s.finish(s.laptop, run.id, spec!.leaseToken, { type: 'failed', error: 'It ended.', reason })
    assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).reason], ['failed', reason])
  }
})

test('a computer that the hub turned away has no place on it', async () => {
  const s = await hubBench()
  const id = await s.join()
  const callers = [{ join: id, lastUsedAt: null, refused: 'removed_on_hub' }]
  await s.poll(s.desktop, [], [], SIGNED_OUT.agents, { hub: { rev: null, state: { ...REPORT, callers } } })
  const run = await s.start()
  assert.deepEqual([await s.beat(s.laptop), (await s.run(run.id)).choice?.source], [[], null])
})

test('while a computer takes work, stopping its join waits, so no job goes out on a join that is gone', async () => {
  const s = await hubBench()
  const id = await s.join()
  let stopped = false
  let leaving: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    assert.deepEqual(await s.machines.hubs.hold(tx, s.person.accountId, s.laptop.machineId), { join: id, name: 'Desktop', hub: s.desktop.machineId })
    leaving = s.leave().then(() => (stopped = true))
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
      const { rowCount } = await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
      if (rowCount) break
    }
    assert.equal(stopped, false)
  })
  await leaving
  assert.deepEqual([stopped, await s.platform.db.tx(tx => s.machines.hubs.hold(tx, s.person.accountId, s.laptop.machineId))], [true, null])
})

test('a chat tells the hub that it is a chat', async () => {
  const s = await hubBench()
  const id = await s.join()
  await s.start()
  assert.deepEqual((await s.beat(s.laptop)).map(spec => spec.hub), [{ join: id, name: 'Desktop', kind: 'chat' }])
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a chat turn goes through the hub, and says so when the hub doesn’t answer`, async () => {
  const s = await hubBench({ router })
  const { accountId } = s.person
  const ended: string[] = []
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, _turn, outcome) => ended.push(outcome.state) > 0 })
  assert.ok(await turns.waits(accountId))
  const id = await s.join()
  await s.turn(false)
  assert.deepEqual(await turns.queue(accountId, 'turn_1'), { agent: 'claude', state: 'hub_off', computer: 'Desktop' })
  await s.turn(true)
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  const [run] = await s.beat(s.laptop)
  assert.deepEqual([run?.prompt, run?.hub], ['Answer this', { join: id, name: 'Desktop', kind: 'thread' }])
  s.open.clear()
  s.platform.clock.advance(60_000)
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.deepEqual(ended, ['lost'])
})

test('a pick of only the program stays with the hub the conversation used, also when that hub is gone', async () => {
  const s = await hubBench()
  await s.join()
  const run = await s.start({ pick: { source: s.HUB } })
  const [given] = await s.beat(s.laptop)
  await s.finish(s.laptop, given!.id, given!.leaseToken)
  await s.leave()
  await s.side(s.laptop, SIGNED_IN)
  const next = await s.start({ sessionId: run.sessionId, pick: { agent: 'claude' } })
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.deepEqual(await s.why(next.id), ['queued', 'source_gone', GONE])
})

test('a computer with a hub and an address with a key uses the hub by itself, and the address only when a person chose it', async () => {
  const s = await hubBench()
  const id = await s.join()
  const key = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
  const claim = async () => (await s.poll(s.laptop, [], [], SIGNED_OUT.agents, { version: HUB_JOBS_FROM, hub: { rev: null, state: null }, sources: [key] })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await claim()
  const source = (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'aiSources')?.data?.['source']
  assert.ok(typeof source === 'string')
  const usual = await s.start(DOCUMENT)
  const own = await s.start({ documentId: 'doc-2', pick: { source } })
  const given = new Map((await claim()).map(job => [job.id, job]))
  assert.deepEqual([given.get(usual.id)?.hub?.join, given.get(usual.id)?.source], [id, undefined])
  assert.deepEqual([given.get(own.id)?.hub, given.get(own.id)?.source, given.get(own.id)?.signIn], [undefined, 'src-one', undefined])
  await s.leave()
  const waiting = await s.start({ documentId: 'doc-3' })
  assert.deepEqual(await claim(), [])
  assert.match((await s.why(waiting.id))[2] ?? '', /“My gateway” costs money per use, so Legan uses it only when you choose it/)
})

test('a job through a hub never names the computer’s own sign-in to it, also when it is handed out again', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const mine = await s.start({ pick: { source: `claude/mark/${MARK}` } })
  const [own] = await s.beat(s.laptop)
  assert.deepEqual([own?.id, own?.signIn?.mark, own?.hub], [mine.id, MARK, undefined])
  await s.finish(s.laptop, own!.id, own!.leaseToken)
  await s.start({ pick: { source: s.HUB } })
  await s.start(buildThrough(s.HUB, s.laptop, true))
  for (let time = 0; time < 2; time++) {
    const given = await s.beat(s.laptop)
    assert.deepEqual(given.map(spec => [spec.hub?.name, spec.hub?.kind, 'signIn' in spec]).toSorted(), [['Desktop', 'build', false], ['Desktop', 'chat', false]])
    s.platform.clock.advance(60_000)
  }
})

test('a job can be sent to a hub by hand without the model of its account, and back with the person’s own model', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  await s.set({ models: { claude: 'opus' } })
  const run = await s.start(DOCUMENT)
  assert.deepEqual([run.requestedModel, run.choice?.source], ['opus', SHARED])
  const moved = await s.post(`/api/runs/${run.id}/rerun`, { pick: { source: s.HUB } })
  assert.deepEqual([moved.body.run.id, moved.body.run.requestedModel, moved.body.run.choice?.source, moved.body.run.choice?.reason], [run.id, null, s.HUB, 'sent_by_hand'])
  const [spec] = await s.beat(s.laptop)
  assert.deepEqual([spec?.id, spec?.hub?.name], [run.id, 'Desktop'])
  await s.finish(s.laptop, run.id, spec!.leaseToken, { type: 'failed', error: 'No.' })
  const back = await s.post(`/api/runs/${run.id}/rerun`, { pick: { source: SHARED } })
  assert.deepEqual([back.body.run.requestedModel, back.body.run.choice?.source, back.body.run.choice?.reason], ['opus', SHARED, 'sent_by_hand'])
  assert.equal((await s.beat(s.laptop))[0]?.hub, undefined)
})

const routesOf = async (s: Awaited<ReturnType<typeof hubBench>>, accountId = s.person.accountId) => (await s.records.get(accountId, 'settings', 'computer'))?.data?.['routes']

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: work that waits for a hub waits until the computer joins again after the hub’s computer was connected again, takes no other account, and then starts`, async () => {
    const s = await hubBench({ router })
    await s.join()
    const sent = await s.start(DOCUMENT)
    const build = await s.start(buildThrough(s.HUB, s.laptop, router))
    assert.equal((await s.beat(s.laptop)).length, 2)
    s.platform.clock.advance(10 * 60_000)
    await s.runs.sweep()
    const { desktop, HUB } = await s.reconnect()
    assert.notEqual(desktop.machineId, s.desktop.machineId)
    const studio = await s.pair(s.person.accountId, 'Studio')
    for (const on of [studio, s.laptop]) assert.deepEqual(await s.side(on, SIGNED_IN), [])
    await s.beat(desktop)
    for (const [id, why] of [[sent.id, TAKEN_GONE], [build.id, GONE]] as const) assert.deepEqual(await s.why(id), ['queued', 'source_gone', why])
    for (const on of [studio, s.laptop]) assert.deepEqual(await s.beat(on), [])
    await s.ask()
    assert.deepEqual(await s.beat(s.laptop), [])
    const join = await s.join()
    await s.beat(desktop)
    const given = await s.beat(s.laptop)
    assert.deepEqual(given.map(spec => [spec.id, spec.hub?.join]).toSorted(), [[sent.id, join], [build.id, join]].toSorted())
    const work = given.find(spec => spec.id === build.id)?.work
    assert.equal(work?.action === 'build' && work.account, HUB)
    for (const id of [sent.id, build.id]) assert.deepEqual(await s.stored(id), { sign_in: null, source: HUB })
  })

  test(`${name}: an answer to a build and the next message in a conversation go through the hub after its computer was connected again`, async () => {
    const s = await hubBench({ router })
    await s.join()
    const build = await s.start(buildThrough(s.HUB, s.laptop, router))
    const chat = await s.start(router ? { pick: { source: s.HUB } } : {})
    for (const spec of await s.beat(s.laptop)) await s.finish(s.laptop, spec.id, spec.leaseToken, spec.id === build.id ? { type: 'question', text: 'Which?' } : undefined)
    const { desktop } = await s.reconnect()
    await s.beat(desktop)
    await s.join()
    await s.beat(s.laptop)
    const answered = await s.runs.answer(s.person.accountId, build.id, { startedBy: s.person.accountId, text: 'This' })
    const next = await s.start({ sessionId: chat.sessionId })
    assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]).toSorted(), [[answered.id, 'Desktop'], [next.id, 'Desktop']].toSorted())
  })
}

test('What goes where names the hub again after its computer was connected again, and keeps the person’s other choices', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const others = { chat: { agent: 'claude', source: SHARED, model: null }, build: { agent: 'codex', source: null, model: 'gpt-5' } }
  await s.set({ models: { claude: 'opus' }, routes: { ...others, document: { agent: 'claude', source: s.HUB, model: 'sonnet' } } })
  const { desktop, HUB } = await s.reconnect()
  const kept = (await s.records.get(s.person.accountId, 'settings', 'computer'))?.data
  assert.deepEqual(kept, { agent: 'claude', models: { claude: 'opus' }, routes: { ...others, document: { agent: 'claude', source: HUB, model: 'sonnet' } } })
  await s.beat(desktop)
  const run = await s.start(DOCUMENT)
  assert.deepEqual([run.queuedCause, await s.beat(s.laptop)], ['source_gone', []])
  await s.join()
  await s.beat(desktop)
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
})

const routes = (source: string) => ({ document: { agent: 'claude' as const, source, model: null } })

test('when a hub’s computer is connected again, nothing of another account moves, and nothing moves when it goes to another person or account', async () => {
  const s = await hubBench()
  await s.join()
  const theirs = newAccount()
  await s.records.mutate(theirs, 'browser', [{ mutationId: 'theirs', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, routes: routes(s.HUB) } }])
  const other = await s.runs.start(theirs, { startedBy: theirs, sessionId: 'theirs', documentId: 'doc-1' })
  await s.set({ routes: routes(s.HUB) })
  const own = await s.start(DOCUMENT)
  assert.deepEqual([(await s.stored(own.id))?.source, (await s.stored(other.id))?.source], [s.HUB, s.HUB])

  const again = await s.reconnect()
  assert.deepEqual([(await s.stored(own.id))?.source, (await s.stored(other.id))?.source], [again.HUB, s.HUB])
  assert.deepEqual([await routesOf(s), await routesOf(s, theirs)], [routes(again.HUB), routes(s.HUB)])

  for (const [to, owner] of [[s.person.accountId, newAccount()], [theirs, theirs]] as const) {
    await s.reconnect(to, owner)
    assert.deepEqual([(await s.stored(own.id))?.source, (await s.stored(other.id))?.source], [again.HUB, s.HUB])
    assert.deepEqual([await routesOf(s), await routesOf(s, theirs)], [routes(again.HUB), routes(s.HUB)])
  }
})

test('a choice the person saves while the hub’s computer is connected again is kept', async () => {
  const s = await hubBench()
  const document = { agent: 'claude', source: s.HUB, model: null } as const
  const chat = { agent: 'codex', source: null, model: null } as const
  await s.set({ routes: { document } })
  let again: ReturnType<typeof s.reconnect> | undefined
  await s.platform.db.tx(async tx => {
    await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'meanwhile', op: 'patch', collection: 'settings', id: 'computer', data: { routes: { document, chat } } }], { tx })
    again = s.reconnect()
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
      const { rowCount } = await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
      if (rowCount) break
    }
  })
  const { HUB } = await again!
  assert.deepEqual(await routesOf(s), { document: { ...document, source: HUB }, chat })
})

const lockWaits = async (s: Awaited<ReturnType<typeof hubBench>>) => {
  for (const end = Date.now() + 2000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
    if ((await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount) return
  }
}
const pairOnly = (s: Awaited<ReturnType<typeof hubBench>>) => s.reconnect(undefined, undefined, false)

test('an answer uses the new hub account before earlier runs have moved to the new entry', async () => {
  const s = await hubBench()
  await s.join()
  const build = await s.start(buildThrough(s.HUB, s.laptop, true))
  const [spec] = await s.beat(s.laptop)
  assert.ok(spec)
  await s.finish(s.laptop, build.id, spec.leaseToken, { type: 'question', text: 'Which?' })
  const { desktop, HUB } = await pairOnly(s)
  await s.beat(desktop)
  await s.join()
  const before = await s.run(build.id)
  assert.equal(before.work?.action === 'build' && before.work.account, s.HUB)
  assert.notEqual(HUB, s.HUB)
  const answered = await s.runs.answer(s.person.accountId, build.id, { startedBy: s.person.accountId, text: 'This one.' })
  assert.equal(answered.work?.action === 'build' && answered.work.account, HUB)
})

const later = async (s: Awaited<ReturnType<typeof hubBench>>) => {
  s.platform.clock.advance(1_100)
  await s.platform.outbox.drain()
}
const finished = async (s: Awaited<ReturnType<typeof hubBench>>, sessionId: string) => {
  const run = await s.start({ sessionId })
  const [spec] = await s.beat(s.laptop)
  await s.finish(s.laptop, run.id, spec!.leaseToken)
  return run.id
}

for (const [order, first, second] of [
  ['a build starts with the workspace held and then looks at the last job', async (s, tx) => void (await s.records.mutate(s.person.accountId, 'browser', [], { tx })), async (tx, ids) => void (await tx.query('select 1 from runs_runs where id = $1 for update', [ids[0]]))],
  ['a report holds its own job and then changes an older one', async (_s, tx, ids) => void (await tx.query('select 1 from runs_runs where id = $1 for update', [ids[1]])), async (tx, ids) => void (await tx.query('update runs_runs set agent_session_id = null where id = $1', [ids[0]]))],
  ['a computer takes work with its join held and then needs the workspace', async (s, tx) => void (await s.machines.hubs.hold(tx, s.person.accountId, s.laptop.machineId)), async (tx, _ids, s) => void (await s.records.mutate(s.person.accountId, 'browser', [], { tx }))],
] as [string, (s: Awaited<ReturnType<typeof hubBench>>, tx: Tx, ids: string[]) => Promise<void>, (tx: Tx, ids: string[], s: Awaited<ReturnType<typeof hubBench>>) => Promise<void>][]) {
  test(`connecting a hub’s computer again never ends in a deadlock when ${order}, and every job moves in the end`, async () => {
    const s = await hubBench()
    await s.join()
    const ids = [await finished(s, 'ses-a'), await finished(s, 'ses-a'), (await s.start(DOCUMENT)).id]
    await s.set({ routes: { document: { agent: 'claude', source: s.HUB, model: null } } })
    let again: ReturnType<typeof s.reconnect> | undefined
    await s.platform.db.tx(async tx => {
      await first(s, tx, ids)
      again = s.reconnect()
      again.catch(() => {})
      await Promise.race([again, lockWaits(s)])
      await second(tx, ids, s)
    })
    const { HUB } = await again!
    await later(s)
    assert.deepEqual(await Promise.all(ids.map(async id => (await s.stored(id))?.source)), [HUB, HUB, HUB])
  })
}

test('jobs in use when their hub moves are moved later, also after a restart, when the move runs twice, and when the computer was connected again twice', async () => {
  const s = await hubBench()
  await s.join()
  const [used, free] = [await finished(s, 'ses-a'), await finished(s, 'ses-b')]
  await s.platform.db.query("update runs_runs set picked_account = jsonb_build_object('source', source, 'account', 'acc-1') where id = $1", [used])
  const sources = async () => [(await s.stored(used))?.source, (await s.stored(free))?.source]
  const first = await pairOnly(s)
  assert.deepEqual(await sources(), [s.HUB, s.HUB])
  await s.platform.db.tx(async tx => {
    await tx.query('select 1 from runs_runs where id = $1 for update', [used])
    await s.platform.outbox.drain()
    assert.deepEqual(await sources(), [s.HUB, first.HUB])
  })
  const second = await pairOnly(s)
  const moves = await s.platform.outbox.waiting<HubMoved>([HUB_MOVED_TOPIC])
  assert.equal(moves.length, 2)
  await s.platform.outbox.drain()
  assert.deepEqual(await sources(), [s.HUB, first.HUB])
  for (let time = 0; time < 2; time++) await later(s)
  assert.deepEqual(await sources(), [second.HUB, second.HUB])
  assert.deepEqual((await s.platform.db.query('select id, picked_account from runs_runs where id = any($1) order by n', [[used, free]])).rows, [{ id: used, picked_account: { source: second.HUB, account: 'acc-1' } }, { id: free, picked_account: null }])
  assert.deepEqual(await s.platform.outbox.waiting([HUB_MOVED_TOPIC]), [])
  await s.platform.db.tx(async tx => {
    for (const move of moves) await s.platform.outbox.add(tx, HUB_MOVED_TOPIC, `${move.from}:again`, move)
  })
  for (let time = 0; time < 2; time++) await later(s)
  assert.deepEqual(await sources(), [second.HUB, second.HUB])
  assert.deepEqual(await s.platform.outbox.waiting([HUB_MOVED_TOPIC]), [])
})

for (const when of ['before the earlier job has moved', 'while the earlier jobs move'] as const) test(`a message sent ${when} waits for the hub and then starts`, async () => {
  const s = await hubBench()
  await s.join()
  await finished(s, 'ses-a')
  const { desktop, HUB } = await pairOnly(s)
  let sending: ReturnType<typeof s.start> | undefined
  if (when === 'while the earlier jobs move') {
    await s.platform.db.tx(async tx => {
      await s.records.mutate(s.person.accountId, 'browser', [], { tx })
      sending = s.start({ sessionId: 'ses-a' })
      await lockWaits(s)
      await s.platform.outbox.drain()
    })
  }
  const next = await (sending ?? s.start({ sessionId: 'ses-a' }))
  assert.deepEqual([next.state, next.queuedCause], ['queued', 'source_gone'])
  await later(s)
  assert.deepEqual(await s.stored(next.id), { sign_in: null, source: HUB })
  await s.beat(desktop)
  await s.join()
  await s.beat(desktop)
  assert.deepEqual((await s.beat(s.laptop)).map(spec => [spec.id, spec.hub?.name]), [[next.id, 'Desktop']])
  const shown = await s.records.get(s.person.accountId, 'agentRuns', next.id)
  assert.ok(!JSON.stringify(shown?.data).includes(s.HUB))
})

async function guestBench(router: boolean, own: Side = SIGNED_OUT) {
  const s = await hubBench({ router, laptop: own })
  const used = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
  const poll = async (version: string, uses: object) => (await s.poll(s.laptop, own.accounts, [], own.agents, { version, hub: { rev: null, state: null, ...uses } })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const beat = (over: object | null = {}) => poll(HUB_GUESTS_FROM, { uses: over && { ...used, ...over } })
  const older = () => poll(oneBefore(HUB_GUESTS_FROM), {})
  return { ...s, beat, older }
}

const waitsOnLaptop = (agent: 'claude' | 'codex') => ({ agent, state: 'runner_outdated', computer: 'Laptop' })
const MIRAS = 'claude/hub/guest_anna'
const GUEST_OFF = 'Mira’s hub doesn’t answer. Ask its owner to check that its computer is awake and the hub is on, and the work begins.'
const GUEST_OFFERED = 'No Claude Code account is ready on your computers. Mira’s hub is used only when you choose it. Sign in to Claude Code and the work begins, or send this again with Mira’s hub.'

const LIMITED = 'Your limit on Mira’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.'

for (const router of [true, false]) {
  const name = router ? 'with the router on' : 'with ROUTER=off'

  test(`${name}: work waits for a reached limit, and begins by itself when the time is over or the owner raised it`, async () => {
    const s = await guestBench(router)
    const inAnHour = () => ({ limited: { until: new Date(s.platform.clock.now().getTime() + 60 * 60_000).toISOString() } })
    const limited = inAnHour()
    await s.set({ routes: { thread: { agent: 'claude', source: MIRAS, model: null } } })
    await s.beat(limited)
    const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    assert.deepEqual([run.queuedCause, run.queuedReason], ['hub_limit', LIMITED])
    assert.deepEqual(await s.beat(limited), [])
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), { agent: 'claude', state: 'hub_limit', computer: 'Mira', guest: true })
    s.platform.clock.advance(61 * 60_000)
    assert.deepEqual((await s.beat(limited)).map(({ id }) => id), [run.id])
    await s.beat(inAnHour())
    const next = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    assert.equal(next.queuedCause, 'hub_limit')
    assert.deepEqual((await s.beat({ limited: null })).map(({ id }) => id), [next.id])
  })

  for (const [what, reason, cause, why] of [['the limit there', 'plan_limit', 'hub_limit', LIMITED], ['the silence of the hub', 'hub_off', 'hub_off', GUEST_OFF]] as const) test(`${name}: work through another person’s hub that ended by ${what} is tried again on the same hub, waits while that lasts, and runs after it`, async () => {
    const s = await guestBench(router)
    await s.beat()
    const until = new Date(s.platform.clock.now().getTime() + 60 * 60_000).toISOString()
    const stopped = reason === 'plan_limit' ? { limited: { until } } : { state: 'silent' }
    const over = reason === 'plan_limit' ? stopped : {}
    const end = async ([spec]: Awaited<ReturnType<typeof s.beat>>, id: RunId) => {
      assert.deepEqual([spec?.id, spec?.hub?.join], [id, 'guest_anna'])
      await s.finish(s.laptop, id, spec!.leaseToken, { type: 'failed', error: 'It ended.', reason, ...(reason === 'plan_limit' && { limit: { resetsAt: until } }) })
      const ended = await s.run(id)
      assert.deepEqual([ended.state, ended.reason], ['failed', reason])
    }
    const again = async (id: RunId) => {
      const { status, body } = await s.post(`/api/runs/${id}/rerun`, {})
      assert.deepEqual([status, body.run.choice?.source], [200, MIRAS])
      assert.notEqual(body.run.id, id)
      return body.run.id as RunId
    }
    const first = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    await end(await s.beat(), first.id)
    assert.deepEqual(await s.beat(stopped), [])
    const waiting = await again(first.id)
    assert.deepEqual(await s.beat(stopped), [])
    assert.deepEqual(await s.why(waiting), ['queued', cause, why])
    s.platform.clock.advance(61 * 60_000)
    await end(await s.beat(over), waiting)
    const last = await again(waiting)
    assert.deepEqual((await s.beat(over)).map(({ id, hub }) => [id, hub?.join]), [[last, 'guest_anna']])
  })

  for (const [what, own] of [['no sign-in', SIGNED_OUT], ['an expired sign-in', EXPIRED]] as const) test(`${name}: a computer with ${what} sends nothing through another person’s hub until its person chooses it`, async () => {
    const s = await guestBench(router, own)
    const before = await s.start({ documentId: 'doc-0' })
    await s.beat()
    const started = [before]
    for (const [n, kind] of (['chat', 'document', 'message'] as const).entries()) started.push(await s.start({ kind, sessionId: `own-${n}`, ...(kind === 'document' && { documentId: 'doc-1' }) }))
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    assert.ok(await turns.queue(s.person.accountId, 'turn_1'))
    await s.settled()
    assert.deepEqual(await s.beat(), [])
    for (const { id } of started) {
      const { state, queuedReason, choice } = await s.run(id)
      assert.deepEqual([state, choice?.source === MIRAS, !!queuedReason], ['queued', false, true])
      if (router && own === SIGNED_OUT) assert.equal(queuedReason, GUEST_OFFERED)
    }
    const other = await s.pair(s.person.accountId, 'Other laptop')
    assert.deepEqual(await s.poll(other, own.accounts, [], own.agents, { version: HUB_JOBS_FROM }), [])
    assert.deepEqual(await s.beat(), [])
  })

  test(`${name}: work that a person sends to another person’s hub goes through it, and waits while it is silent`, async () => {
    const s = await guestBench(router)
    await s.beat()
    await s.beat({ state: 'silent' })
    const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    assert.deepEqual([run.queuedCause, run.queuedReason], ['hub_off', GUEST_OFF])
    assert.deepEqual(await s.beat({ state: 'silent' }), [])
    const [spec] = await s.beat()
    assert.deepEqual([spec?.id, spec?.hub], [run.id, { join: 'guest_anna', name: 'Mira', kind: 'document' }])
    const { choice } = await s.run(run.id)
    assert.deepEqual([choice?.source, choice?.label, choice?.hubBecause], [MIRAS, 'Mira’s hub', undefined])
    assert.deepEqual(await s.stored(run.id), { sign_in: null, source: MIRAS })
  })

  test(`${name}: work sent to another person’s hub waits while the computer has an older Legan, and goes on through that hub after the update`, async () => {
    const s = await guestBench(router, SIGNED_IN)
    await s.beat()
    assert.deepEqual(await s.older(), [])
    const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_not_ready', 'Legan on “Laptop” is too old to use a hub with Claude Code. It updates itself when it is idle, and the work begins.'])
    for (let i = 0; i < 2; i++) assert.deepEqual(await s.older(), [])
    assert.equal((await s.stored(run.id))?.source, MIRAS)
    assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub]), [[run.id, { join: 'guest_anna', name: 'Mira', kind: 'document' }]])
  })

  test(`${name}: a conversation that waits for a newer Legan names the computer that needs it, not the hub or its owner`, async () => {
    const says = async (s: Awaited<ReturnType<typeof hubBench>>, source: string, agent: 'claude' | 'codex') => {
      await s.set({ agent, routes: { thread: { agent, source, model: null } } })
      const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
      const wait = await turns.waits(s.person.accountId)
      assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), wait)
      return wait
    }
    const own = await hubBench({ router })
    await own.join()
    await own.beat(own.laptop, { version: oneBefore(HUB_JOBS_FROM) })
    assert.deepEqual(await says(own, own.HUB, 'claude'), waitsOnLaptop('claude'))
    const guest = await guestBench(router)
    await guest.beat()
    await guest.older()
    assert.deepEqual(await says(guest, MIRAS, 'claude'), waitsOnLaptop('claude'))
    assert.deepEqual(turnWait({ state: 'runner_outdated', computer: 'Laptop', hub: 'Desktop', needsCommand: true }, 'codex'), { agent: 'codex', state: 'runner_outdated', computer: 'Laptop', needsCommand: true })
  })

  test(`${name}: a computer with its own sign-in keeps using it beside another person’s hub`, async () => {
    const s = await guestBench(router, SIGNED_IN)
    await s.beat()
    const run = await s.start(DOCUMENT)
    const [spec] = await s.beat()
    assert.deepEqual([spec?.id, spec?.hub], [run.id, undefined])
  })

  test(`${name}: a job that never arrived ends once the other person’s hub refused the computer`, async () => {
    const s = await guestBench(router)
    await s.beat()
    const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    assert.equal((await s.beat()).length, 1)
    s.platform.clock.advance(5_000)
    assert.deepEqual(await s.beat({ state: 'refused' }), [])
    const { state, reason, error } = await s.run(run.id)
    assert.deepEqual([state, reason, error], ['failed', 'hub_left', '“Laptop” no longer uses Mira’s hub, so this work did not start. Choose where it runs, then send it again.'])
  })

  test(`${name}: a chat turn goes through another person’s hub when the setting names it, waits for it by that person’s name, and not once the computer left`, async () => {
    const s = await guestBench(router, SIGNED_IN)
    await s.set({ routes: { thread: { agent: 'claude', source: MIRAS, model: 'their-model' } } })
    await s.beat()
    await s.beat({ state: 'silent' })
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), { agent: 'claude', state: 'hub_off', computer: 'Mira', guest: true })
    await s.beat()
    assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
    const [given] = await s.beat()
    assert.deepEqual([given?.hub, given?.model], [{ join: 'guest_anna', name: 'Mira', kind: 'thread' }, 'their-model'])
    await s.finish(s.laptop, given!.id, given!.leaseToken)
    await s.beat(null)
    assert.equal(await turns.queue(s.person.accountId, 'turn_2'), null)
    assert.deepEqual((await s.beat(null)).map(run => [run.hub, run.model, run.signIn?.mark]), [[undefined, null, MARK]])
  })
}

test('each message to the Bot takes the account that is set then, whatever the one before it used', async () => {
  const s = await guestBench(true, SIGNED_IN)
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const setTo = (source: string) => s.set({ routes: { thread: { agent: 'claude', source, model: null } } })
  const next = async (turn: string, uses: object | null = {}) => {
    assert.equal(await turns.queue(s.person.accountId, turn), null)
    const [given] = await s.beat(uses)
    await s.finish(s.laptop, given!.id, given!.leaseToken)
    return given!.hub?.join ?? given!.signIn?.mark
  }
  await setTo(MIRAS)
  await s.beat()
  assert.equal(await next('turn_1'), 'guest_anna')
  await setTo(SHARED)
  assert.equal(await next('turn_2'), MARK)
  await setTo(MIRAS)
  assert.equal(await next('turn_3'), 'guest_anna')
  await s.beat(null)
  assert.equal(await next('turn_4', null), MARK)
})

const ENDINGS: [string, object | null][] = [['its owner ended the access', { state: 'refused' }], ['the computer left', null], ['a new code brought another mark', { mark: 'guest_bo', name: 'Bo' }]]
const LEFT_MIRA = 'Your computer no longer uses Mira’s hub. Ask its owner for a new code, or choose where this work runs, then send it again.'
const GONE_FOR: Record<string, string> = { 'its owner ended the access': LEFT_MIRA, 'the computer left': GONE, 'a new code brought another mark': GONE }

for (const who of ['the account owner', 'a colleague']) {
  test(`a chat started by ${who} uses the starter’s hub setting and preview`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    const accountId = s.person.accountId
    const colleague = newAccount()
    const [starter, other] = who === 'a colleague' ? [colleague, accountId] : [accountId, colleague]
    await ownedBy(s.platform.db, s.laptop.machineId, other)
    const own = await s.computer('Desk', SIGNED_IN.accounts, undefined, starter)
    await s.set({ routes: { chat: { agent: 'claude', source: MIRAS, model: 'their-model' } } })
    await s.beat()
    const run = await s.start({ startedBy: starter })
    assert.deepEqual([run.choice?.source, run.requestedModel, run.queuedReason], [SHARED, null, null])
    assert.equal((await s.claim(own))[0]?.id, run.id)
    if (starter === accountId) assert.equal((await s.runs.resolve(accountId, { kind: 'chat' }, { person: accountId })).chosen?.source, SHARED)
  })

  for (const state of ['answers', 'refused']) test(`a hub can keep a chat waiting only for the workspace owner, started by ${who} (${state})`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    const accountId = s.person.accountId
    const colleague = newAccount()
    const [starter, other] = who === 'a colleague' ? [colleague, accountId] : [accountId, colleague]
    if (starter !== accountId) {
      await membersFor(s.platform.db, accountId).allowSeveral()
      await fixtureMember(s.platform.db, accountId, starter)
    }
    await ownedBy(s.platform.db, s.laptop.machineId, starter)
    const desk = await s.computer('Desk', SIGNED_IN.accounts, undefined, other)
    const uses = { mark: 'guest_anna', name: 'Nina', state, forms: [{ form: 'anthropic', kind: 'key' }] }
    await s.poll(desk, SIGNED_IN.accounts, [], AGENTS, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses } })
    await s.beat({ state: 'silent' })
    if (starter !== accountId) {
      await assert.rejects(s.start({ startedBy: starter, pick: { source: MIRAS } }), { status: 422, code: 'source_unknown' })
      return
    }
    const run = await s.start({ startedBy: starter, pick: { source: MIRAS } })
    assert.equal(run.queuedCause, 'hub_off')
    await s.beat(null)
    assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', GONE])
    const messages = await s.platform.outbox.waiting<RunWaiting>(WAITING_TOPICS)
    assert.ok(messages.some(one => one.runId === run.id && one.gone))
    assert.equal((await s.runs.resolve(accountId, { kind: 'chat', sessionId: run.sessionId }, { person: accountId })).waiting?.text, GONE)
    await s.runs.stop(accountId, run.id)
    const next = await s.start({ startedBy: starter, sessionId: run.sessionId })
    assert.deepEqual([next.queuedCause, next.queuedReason], ['source_gone', GONE])
  })
}

for (const [why, over] of ENDINGS) {
  test(`a setting that names another person’s hub counts as not set after ${why}, and its model goes too`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.set({ models: { claude: 'opus' }, routes: Object.fromEntries((['chat', 'document', 'message', 'build'] as const).map(kind => [kind, { agent: 'claude', source: MIRAS, model: 'their-model' }])) })
    await s.beat()
    const chosen = async (kind: 'chat' | 'document' | 'message' | 'build') => {
      const { chosen: found } = await s.runs.resolve(s.person.accountId, { kind, ...(kind === 'build' && { repository: REPO }) }, { person: s.person.accountId })
      return [found?.source, found?.model]
    }
    for (const kind of ['chat', 'document', 'message', 'build'] as const) assert.deepEqual(await chosen(kind), [MIRAS, 'their-model'], kind)
    await s.beat({ state: 'silent' })
    assert.deepEqual(await chosen('chat'), [MIRAS, 'their-model'])
    await s.beat(over)
    for (const kind of ['chat', 'document', 'message', 'build'] as const) assert.deepEqual(await chosen(kind), [SHARED, 'opus'], kind)
  })

  test(`a conversation that went through another person’s hub stays with it and says why after ${why}, and goes on there once the same access answers`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.set({ models: { claude: 'opus' }, routes: { chat: { agent: 'claude', source: 'claude/hub/guest_bo', model: null } } })
    await s.beat()
    const run = await s.start({ pick: { source: MIRAS, model: 'their-model' } })
    const [given] = await s.beat()
    await s.finish(s.laptop, given!.id, given!.leaseToken)
    await s.beat(over)
    const { chosen, waiting } = await s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: run.sessionId }, { person: s.person.accountId })
    assert.deepEqual([chosen?.source, chosen?.model, waiting?.text], [MIRAS, 'their-model', GONE_FOR[why]])
    const next = await s.start({ sessionId: run.sessionId })
    assert.deepEqual([next.choice?.source, next.requestedModel, next.queuedCause, next.queuedReason], [MIRAS, 'their-model', 'source_gone', GONE_FOR[why]])
    for (let n = 0; n < 2; n++) assert.deepEqual(await s.beat(over), [])
    assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub?.join, spec.model]), [[next.id, 'guest_anna', 'their-model']])
  })

  test(`a mail reply without a conversation goes by the setting after ${why}, and one in a conversation that went through another person’s hub stays with it`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.set({ models: { claude: 'opus' }, routes: { message: { agent: 'claude', source: MIRAS, model: 'their-model' } } })
    await s.beat()
    const run = await s.start({ pick: { source: MIRAS } })
    const [given] = await s.beat()
    await s.finish(s.laptop, given!.id, given!.leaseToken)
    await s.beat(over)
    const [alone, reply] = [await s.start({ kind: 'message' }), await s.start({ kind: 'message', sessionId: run.sessionId })]
    assert.deepEqual([alone.choice?.source, reply.choice?.source, reply.queuedCause, reply.queuedReason], [SHARED, MIRAS, 'source_gone', GONE_FOR[why]])
    assert.deepEqual((await s.beat(over)).map(spec => [spec.id, spec.hub, spec.model]), [[alone.id, undefined, 'opus']])
  })

  test(`the target of a work order that was built through another person’s hub is the person’s own again after ${why}`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.beat()
    const build = await s.start(buildThrough(MIRAS, s.laptop, true))
    const [given] = await s.beat()
    assert.deepEqual([given?.id, given?.hub?.name], [build.id, 'Mira'])
    await s.finish(s.laptop, given!.id, given!.leaseToken, { type: 'failed', error: 'No.' })
    const usual = async () => (await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO, sessionId: 'wo-1' }, { person: s.person.accountId })).chosen?.source
    assert.equal(await usual(), MIRAS)
    await s.beat(over)
    assert.equal(await usual(), SHARED)
    const asked = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO, pick: { source: MIRAS } }, { person: s.person.accountId })
    assert.deepEqual([asked.chosen, asked.refused?.reason], [null, 'source_unknown'])
  })

  for (const kind of ['chat', 'document', 'message'] as const) test(`a ${kind} that waits for another person’s hub stays with it and says why after ${why}, and starts once the same access answers`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.beat()
    await s.beat({ state: 'silent' })
    const run = await s.start({ kind, ...(kind === 'document' && DOCUMENT), pick: { source: MIRAS, model: 'their-model', machine: s.laptop.machineId } })
    assert.deepEqual(await s.why(run.id), ['queued', 'hub_off', GUEST_OFF])
    for (let n = 0; n < 2; n++) assert.deepEqual(await s.beat(over), [])
    assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', GONE_FOR[why]])
    const { choice, requestedModel } = await s.run(run.id)
    assert.deepEqual([choice?.source, choice?.label, choice?.reason, requestedModel], [MIRAS, 'Mira’s hub', 'picked', 'their-model'])
    assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub?.join, spec.model]), [[run.id, 'guest_anna', 'their-model']])
  })

  for (const what of ['a waiting document', 'a waiting chat message', 'the next message of a conversation', 'a mail reply in a conversation'] as const) test(`${what} that is left at another person’s hub goes to the account its person sends it to after ${why}`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.set({ models: { claude: 'opus' } })
    await s.beat()
    const about = what === 'a waiting document' ? DOCUMENT : {}
    const first = (what === 'the next message of a conversation' || what === 'a mail reply in a conversation') && await s.start({ pick: { source: MIRAS, model: 'their-model' } })
    if (first) {
      const [given] = await s.beat()
      await s.finish(s.laptop, given!.id, given!.leaseToken)
    } else await s.beat({ state: 'silent' })
    if (first) await s.beat(over)
    const { id } = await s.start(first ? { sessionId: first.sessionId, ...(what === 'a mail reply in a conversation' && { kind: 'message' }) } : { ...about, pick: { source: MIRAS, model: 'their-model' } })
    assert.deepEqual(await s.beat(over), [])
    assert.deepEqual(await s.why(id), ['queued', 'source_gone', GONE_FOR[why]])
    const { status, body } = await s.post(`/api/runs/${id}/rerun`, { pick: { source: SHARED } })
    assert.deepEqual([status, body.run.id, body.run.choice?.source, body.run.choice?.reason], [200, id, SHARED, 'sent_by_hand'])
    assert.deepEqual((await s.beat(over)).map(spec => [spec.id, spec.hub, spec.model, spec.signIn?.mark]), [[id, undefined, 'opus', MARK]])
  })

  test(`work through another person’s hub that ended stays with it when it is tried again after ${why}, and says why`, async () => {
    const s = await guestBench(true, SIGNED_IN)
    await s.beat()
    const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS } })
    const [given] = await s.beat()
    await s.finish(s.laptop, run.id, given!.leaseToken, { type: 'failed', error: 'It ended.', reason: 'hub_refused' })
    await s.beat(over)
    const { status, body } = await s.post(`/api/runs/${run.id}/rerun`, {})
    assert.deepEqual([status, body.run.choice?.source], [200, MIRAS])
    assert.deepEqual(await s.beat(over), [])
    assert.deepEqual(await s.why(body.run.id), ['queued', 'source_gone', GONE_FOR[why]])
  })
}

test('a pick of another person’s hub counts again when the hub refused for a moment and the same mark answers', async () => {
  const s = await guestBench(true)
  await s.set({ routes: { chat: { agent: 'claude', source: MIRAS, model: 'their-model' } } })
  await s.beat()
  const run = await s.start({ ...DOCUMENT, pick: { source: MIRAS, model: 'their-model' } })
  const usual = async () => (await s.runs.resolve(s.person.accountId, { kind: 'chat' }, { person: s.person.accountId })).chosen?.source ?? null
  assert.equal(await usual(), MIRAS)
  assert.deepEqual(await s.beat({ state: 'refused' }), [])
  const [state, cause] = await s.why(run.id)
  assert.deepEqual([state, cause, await usual()], ['queued', 'source_gone', null])
  assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub?.join, spec.model]), [[run.id, 'guest_anna', 'their-model']])
  assert.equal(await usual(), MIRAS)
})

test('a waiting build that was sent to another person’s hub stays with it and says that the computer no longer uses it', async () => {
  const s = await guestBench(true, SIGNED_IN)
  await s.beat()
  const run = await s.start(buildThrough(MIRAS, s.laptop, true))
  assert.deepEqual(await s.beat({ state: 'silent' }), [])
  assert.deepEqual(await s.why(run.id), ['queued', 'hub_off', GUEST_OFF])
  assert.deepEqual(await s.beat({ state: 'refused' }), [])
  assert.deepEqual(await s.why(run.id), ['queued', 'source_gone', 'Your computer no longer uses Mira’s hub. Ask its owner for a new code, or choose where this work runs, then send it again.'])
})

test('a build can go to another person’s hub from the computer that uses it, and says whom to ask when it can’t', async () => {
  const s = await guestBench(true)
  await s.beat()
  const ask = { machine: s.laptop.machineId, account: 'claude/hub/guest_anna', repository: REPO, model: null }
  const target = () => s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, ask))
  assert.deepEqual([(await target()).target?.account, (await target()).target?.accountLabel], [ask.account, 'Mira’s hub'])
  await s.beat({ state: 'silent' })
  const off = await target()
  assert.deepEqual('block' in off && [off.block.reason, off.block.text], ['hub_off', 'Mira’s hub doesn’t answer. Ask its owner to check that its computer is awake and the hub is on, then try again.'])
  await s.beat({ limited: { until: new Date(s.platform.clock.now().getTime() + 60_000).toISOString() } })
  const limited = await target()
  assert.deepEqual('block' in limited && [limited.block.reason, limited.block.text], ['hub_limit', 'Your limit on Mira’s hub is reached. Wait until it starts again, or ask its owner for a higher one.'])
  await s.beat({ forms: [] })
  const none = await target()
  assert.deepEqual('block' in none && [none.block.reason, none.block.text], ['hub_no_account', 'Mira’s hub has no account that this program can use. Ask its owner to add one or turn one on, then try again.'])
  await s.beat({ state: 'refused' })
  const left = await target()
  assert.equal('block' in left && left.block.reason, 'hub_left')
})

test('work follows the person’s own hub when its computer is connected again, and never goes to another person’s hub', async () => {
  const s = await guestBench(true)
  const THEIRS = 'claude/hub/guest_anna'
  const kept = { agent: 'claude', source: THEIRS, model: null }
  await s.join()
  const own = await s.start(DOCUMENT)
  await s.leave()
  await s.beat()
  await s.beat({ state: 'silent' })
  const theirs = await s.start({ ...DOCUMENT, sessionId: 'theirs', pick: { source: THEIRS } })
  await s.set({ routes: { chat: kept, document: { ...kept, source: s.HUB } } })
  const sources = async () => [(await s.stored(own.id))?.source, (await s.stored(theirs.id))?.source]
  assert.deepEqual(await sources(), [s.HUB, THEIRS])
  const { HUB } = await s.reconnect()
  assert.deepEqual(await sources(), [HUB, THEIRS])
  assert.deepEqual(await routesOf(s), { chat: kept, document: { ...kept, source: HUB } })
  assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub?.join]), [[theirs.id, 'guest_anna']])
  assert.deepEqual(await s.beat(), [])
  assert.deepEqual(await s.why(own.id), ['queued', 'source_gone', TAKEN_GONE])
  assert.deepEqual(await sources(), [HUB, THEIRS])
})

test('work sent to another person’s hub stays with it when the computer that uses it is connected again', async () => {
  const s = await guestBench(true)
  await s.beat()
  await s.beat({ state: 'silent' })
  const { id } = await s.start({ ...DOCUMENT, pick: { source: 'claude/hub/guest_anna' } })
  const { code } = await s.machines.createPairingCode(s.person.accountId, s.person.accountId)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Laptop', os: 'Ubuntu 24.04', previousToken: s.laptop.token } })
  assert.ok(res.ok)
  const again = await res.json() as Paired
  await s.platform.outbox.drain()
  assert.notEqual(again.machineId, s.laptop.machineId)
  assert.deepEqual(await s.stored(id), { sign_in: null, source: 'claude/hub/guest_anna' })
  s.laptop.token = again.token
  s.laptop.machineId = again.machineId
  assert.deepEqual((await s.beat()).map(spec => [spec.id, spec.hub?.join]), [[id, 'guest_anna']])
})

for (const drained of [true, false]) test(`work waits for a teammate’s hub while its computer is connected again${drained ? '' : ', also before the news of it went out'}`, async () => {
  const s = await guestBench(true, SIGNED_IN)
  const studio = await s.pair(s.person.accountId, 'Studio')
  const beatStudio = async () => (await s.poll(studio, SIGNED_IN.accounts, [], SIGNED_IN.agents, { version: HUB_JOBS_FROM })).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  await beatStudio()
  await s.beat()
  await s.set({ routes: { document: { agent: 'claude', source: MIRAS, model: null } } })
  await s.beat({ state: 'silent' })
  const [picked, routed] = [await s.start({ ...DOCUMENT, sessionId: 'picked', pick: { source: MIRAS } }), await s.start({ ...DOCUMENT, sessionId: 'routed', documentId: 'doc-2' })]
  const waits = async (ids: Array<typeof picked.id>) => {
    for (const id of ids) assert.deepEqual(await s.why(id), ['queued', 'hub_off', GUEST_OFF])
  }
  await waits([picked.id, routed.id])
  assert.deepEqual(await beatStudio(), [])
  const { code } = await s.machines.createPairingCode(s.person.accountId, s.person.accountId)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Laptop', os: 'Ubuntu 24.04', previousToken: s.laptop.token } })
  assert.ok(res.ok)
  Object.assign(s.laptop, await res.json())
  if (drained) await s.platform.outbox.drain()
  assert.deepEqual(await beatStudio(), [])
  const next = await s.start({ ...DOCUMENT, sessionId: 'later', documentId: 'doc-3' })
  assert.deepEqual(await beatStudio(), [])
  for (const { id } of [picked, routed, next]) {
    const { state, choice } = await s.run(id)
    assert.deepEqual([state, choice?.source], ['queued', MIRAS])
    assert.equal((await s.why(id))[0], 'queued')
  }
  await s.beat({ state: 'silent' })
  await waits([picked.id, routed.id, next.id])
  assert.deepEqual(await beatStudio(), [])
  assert.ok((await s.beat()).every(spec => spec.hub?.join === 'guest_anna'))
})

test('a build requires both the hub and its caller to belong to the starter', async () => {
  const s = await hubBench()
  await s.join()
  const target = () => s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.laptop.machineId, account: s.HUB, repository: REPO, model: null }))
  assert.ok((await target()).target)
  for (const side of [s.desktop, s.laptop]) {
    const owner = await ownedBy(s.platform.db, side.machineId, newAccount())
    const answer = await target()
    assert.equal(answer.target ?? answer.block.reason, 'machine_revoked')
    await ownedBy(s.platform.db, side.machineId, owner)
  }
})

test('work started from a page that was opened before a hub’s computer was connected again goes through that hub', async () => {
  const s = await hubBench()
  await s.join()
  const { desktop, HUB } = await s.reconnect()
  await s.beat(desktop)
  await s.join()
  await s.beat(desktop)
  const run = await s.start({ pick: { source: s.HUB, machine: s.laptop.machineId } })
  assert.equal((await s.stored(run.id))?.source, HUB)
})

for (const during of ['start', 'sweep', 'another person’s chat']) test(`a hub choice goes by the computer’s owner, also when it is paired again (${during})`, async () => {
  const s = await guestBench(true, SIGNED_IN)
  const { accountId } = s.person
  const other = during === 'another person’s chat'
  const owner = other ? newAccount() : accountId
  await ownedBy(s.platform.db, s.laptop.machineId, owner)
  await s.computer('Desk', SIGNED_IN.accounts)
  await s.beat({ state: 'silent' })
  await s.set({ routes: { chat: { agent: 'claude', source: MIRAS, model: null } } })
  const waiting = during === 'sweep' && await s.start()
  if (waiting) assert.equal(waiting.queuedCause, 'hub_off')
  const { code } = await s.machines.createPairingCode(accountId, owner)
  const list = s.machines.list
  let paired = false
  s.machines.list = async (...args) => {
    const computers = await list(...args)
    s.machines.list = list
    const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Laptop', os: 'Ubuntu 24.04', previousToken: s.laptop.token } })
    assert.ok(res.ok)
    paired = true
    return computers
  }
  if (waiting) {
    await s.runs.sweep()
    const messages = await s.platform.outbox.waiting<RunWaiting>(WAITING_TOPICS)
    assert.equal(messages.some(one => one.runId === waiting.id && one.gone), false)
    assert.notEqual((await s.run(waiting.id)).queuedCause, 'source_gone')
  } else {
    const run = await s.start()
    assert.equal(run.choice?.source, other ? SHARED : MIRAS)
    if (other) assert.equal(run.queuedReason, null)
  }
  assert.ok(paired)
})

test('yes holds the account’s pairing, computers, hub join and use, live and late jobs, then the workspace', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  const { accountId, headers } = s.person
  const machine = s.laptop.machineId
  await s.join()
  const pick = { machine, source: SHARED }
  const first = await s.start({ pick })
  const uses = { mark: 'guest_studio', name: 'Studio', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
  const commands = await s.poll(s.laptop, SIGNED_IN.accounts, [], AGENTS, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses } })
  const [spec] = commands.flatMap(command => command.type === 'run' ? [command.run] : [])
  assert.equal(spec?.id, first.id)
  assert.equal((await s.report(s.laptop.token, first.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(first.id)).state, 'lost')
  const next = await s.runs.rerun(accountId, first.id, { startedBy: accountId, requestId: 'again', pick })
  const now = await s.pair(accountId, 'Laptop')
  assert.equal((await s.records.get(accountId, 'hubUses', machine))?.data?.mark, uses.mark)
  assert.equal((await s.records.get(accountId, 'computers', now.machineId))?.data?.sameAs?.hub, true)
  assert.equal((await s.platform.db.query(`select id from runs_runs where id = $1 and ${LATE_OPEN}`, [first.id])).rowCount, 1)
  assert.deepEqual([next.state, next.requestedMachineId], ['queued', machine])
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const answer = await s.request('POST', `/api/machines/${now.machineId}/same`, { headers, body: { earlier: machine, same: true } })
  const all = stop()
  assert.equal(answer.status, 204)
  const joined = all.find(one => one.kinds.includes('computers'))
  assert.ok(joined)
  assert.deepEqual(joined.locks, joined.sorted)
  assert.deepEqual(joined.kinds, ['pairing', 'computers', 'plan', 'joins', 'uses', 'runs', 'workspace'])
  assert.deepEqual(joined.locks.filter(lock => lock.kind === 'runs').map(lock => JSON.parse(lock.key)), [
    [accountId, [machine, now.machineId], machine, [], new Date(s.platform.clock.now().getTime() - 3 * 24 * 60 * 60_000).toISOString()],
  ])
})

test('the jobs that wait for a hub are counted while it is off, and only its own', async () => {
  const s = await hubBench({ laptop: SIGNED_IN })
  await s.join()
  const send = () => s.start({ agent: 'claude', machineId: s.laptop.machineId, pick: { source: s.HUB } })
  const count = (hub = s.desktop.machineId) => s.runs.waitingForHub(s.person.accountId, hub)
  await s.turn(false)
  await send()
  await send()
  assert.equal(await count(), 2)
  assert.equal(await count(s.laptop.machineId), 0)
  await s.turn(true)
  await s.beat(s.laptop)
  await s.settled()
  assert.equal(await count(), 0)
})
