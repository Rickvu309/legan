import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AiSource, SourcePick, WorkTargets } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { CHECKS_BUILDS_FROM, SOURCES_FROM } from '../machines/testing/install.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Options = Parameters<typeof bench>[0]

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))

const valuesOf = (value: unknown): unknown[] => (value && typeof value === 'object' ? Object.values(value).flatMap(valuesOf) : [value])
const SIGN_IN = `claude/mark/${MARK}`
const GONE = { type: 'failed', error: 'The key was refused.', reason: 'source_refused' }

type Open = 'off' | 'listed' | 'not listed' | 'on'
const OPEN: readonly Open[] = ['off', 'listed', 'not listed', 'on']
const openTo = (s: Pick<Awaited<ReturnType<typeof bench>>, 'platform' | 'person'>, open: Open) => {
  s.platform.config.ownSourcesFor = { mode: open === 'on' || open === 'off' ? open : 'list', accounts: new Set(open === 'listed' ? [s.person.accountId] : open === 'not listed' ? [newAccount()] : []) }
}

const start = async (options: Options = {}) => startOn(await bench(options))

const startOn = (s: Awaited<ReturnType<typeof bench>>) => {
  const rows = async () => (await s.records.snapshot(s.person.accountId)).records.flatMap(r => (r.collection === 'aiSources' && r.data ? [{ id: r.id, ...r.data } as AiSource] : []))
  const report = (on: Paired, sources: unknown, { accounts = [account('claude', MARK)] as unknown[], agents = AGENTS as unknown[], running = [] as string[], more = {} } = {}) => s.poll(on, accounts, running, agents, { sources, ...more })
  const only = async () => {
    const [row, ...rest] = await rows()
    assert.ok(row)
    assert.equal(rest.length, 0)
    return row
  }
  const jobs = async (...given: Parameters<typeof report>) => (await report(...given)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const late = async (on: Paired, id: string, leaseToken: string) => (await s.report(on.token, id, leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, ...GONE }])).status
  return { ...s, rows, report, only, jobs, late }
}

test('a reported source is shown with its name and host, one that can’t be read is left out, and a poll without the field changes nothing', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY, { ...KEY, id: 'src-two', host: 'https://ai.example.net/v1?key=made-up' }, { ...KEY, id: 'src-three', agent: 'another' }, 'nonsense'])
  const row = await s.only()
  assert.deepEqual(row, { id: row.id, machine: desk.machineId, agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: `${row.id}/1`, state: 'ready' })
  await s.report(desk, undefined)
  assert.equal((await s.rows()).length, 1)
  await s.report(desk, [{ ...KEY, name: 'Renamed', rev: 2 }])
  assert.deepEqual([(await s.only()).name, (await s.only()).source], ['Renamed', `${row.id}/1`])
  await s.report(desk, [{ ...KEY, host: 'other.example.net', rev: 3 }])
  assert.equal((await s.only()).source, `${row.id}/2`)
  await s.report(desk, [])
  assert.deepEqual(await s.rows(), [])
})

test('nothing uses a source that costs money unless a person chose it', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const usual = await s.start()
  assert.equal(usual.choice?.source, `claude/mark/${MARK}`)
  const [given] = await s.jobs(desk, [KEY])
  assert.deepEqual([given?.id, given?.source], [usual.id, undefined])

  const alone = await start()
  const lab = await alone.pair(alone.person.accountId, 'Lab')
  await alone.report(lab, [KEY], { accounts: [], agents: OUT })
  const waiting = await alone.start()
  assert.deepEqual([waiting.state, waiting.choice?.source], ['queued', null])
  assert.match(waiting.queuedReason ?? '', /“My gateway” costs money per use, so Legan uses it only when you choose it/)
  assert.deepEqual(await alone.jobs(lab, [KEY], { accounts: [], agents: OUT }), [])
})

test('work on an address of a Windows computer says to choose another AI, because the same address on a Mac never takes it', async () => {
  const s = await start()
  const pc = await s.computer('Quan PC', undefined, 'Windows 11 Pro')
  await s.report(pc, [KEY])
  const { source } = await s.only()
  const waiting = [await s.start({ pick: { source } }), await s.start({ pick: { source, machine: pc.machineId } })]
  for (const run of waiting) assert.equal(run.queuedReason, '“Quan PC” runs Windows, and Legan can’t yet keep work inside its own folder there. Choose another AI on a Mac or a Linux computer, then send this again.')
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  await s.settled()
  for (const { id } of waiting) assert.equal((await s.run(id)).state, 'queued')
  const again = await s.start({ pick: { source: SIGN_IN, machine: desk.machineId } })
  assert.deepEqual((await s.jobs(desk, [KEY])).map(run => run.id), [again.id])
})

test('choosing only a program never starts work on a source that costs money, and stays on one that the conversation uses', async () => {
  const s = await start()
  const desk = await s.pair(s.person.accountId, 'Desk')
  const signedOut = { accounts: [], agents: OUT }
  await s.report(desk, [KEY], signedOut)
  const { source } = await s.only()
  for (const pick of [{ agent: 'claude' }, { agent: 'claude', machine: desk.machineId }] as const) {
    const run = await s.start({ pick })
    assert.deepEqual([run.state, run.choice?.source], ['queued', null])
    assert.match(run.queuedReason ?? '', /costs money per use, so Legan uses it only when you choose it/)
  }
  assert.deepEqual(await s.jobs(desk, [KEY], signedOut), [])
  const first = await s.start({ sessionId: 'ses-own', pick: { source } })
  const [job] = await s.jobs(desk, [KEY], signedOut)
  await s.finish(desk, first.id, job?.leaseToken ?? '')
  const next = await s.start({ sessionId: 'ses-own', pick: { agent: 'claude' } })
  assert.deepEqual([next.choice?.source, next.requestedModel], [source, 'big-model'])
})

test('a source for Codex runs Codex, with a model name that has a slash, and one name for two programs is two sources', async () => {
  const s = await start()
  const desk = await s.computer('Desk', [])
  const signedOut = { accounts: [], agents: OUT }
  const codex = { ...KEY, agent: 'codex', model: 'open-models/big-model:free' }
  await s.report(desk, [codex], signedOut)
  const { source, agent, model } = await s.only()
  assert.deepEqual([agent, model], ['codex', codex.model])
  const run = await s.start({ pick: { source } })
  const [job] = await s.jobs(desk, [codex], signedOut)
  assert.deepEqual([job?.id, job?.agent, job?.source, job?.model], [run.id, 'codex', 'src-one', codex.model])
  await s.finish(desk, run.id, job?.leaseToken ?? '')
  const other = await s.start({ pick: { source, model: 'open-models/small/v2' } })
  const [second] = await s.jobs(desk, [codex], signedOut)
  assert.deepEqual([second?.id, second?.model], [other.id, 'open-models/small/v2'])
  await s.report(desk, [{ ...codex, agent: 'claude' }], signedOut)
  assert.notEqual((await s.only()).source, source)
})

test('a chosen source runs on a computer that is signed out, with its own model, and the conversation stays on it', async () => {
  const s = await start()
  const desk = await s.computer('Desk', [])
  const signedOut = { accounts: [], agents: OUT }
  await s.report(desk, [KEY], signedOut)
  const { source } = await s.only()
  const first = await s.start({ sessionId: 'ses-own', pick: { source } })
  const [job] = await s.jobs(desk, [KEY], signedOut)
  assert.deepEqual([job?.id, job?.source, job?.model], [first.id, 'src-one', 'big-model'])
  assert.ok(valuesOf(job).includes('src-one'))
  assert.equal(valuesOf(job).some(value => value === KEY.host), false)
  await s.finish(desk, first.id, job?.leaseToken ?? '')
  const next = await s.start({ sessionId: 'ses-own' })
  assert.deepEqual([next.choice?.reason, next.choice?.source], ['continues', source])
  assert.equal((await s.jobs(desk, [KEY], signedOut))[0]?.source, 'src-one')
})

test('the setting of a person may name a source', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  await s.set({ routes: { chat: { agent: 'claude', source, model: null } } })
  const run = await s.start()
  assert.deepEqual([run.choice?.reason, run.choice?.source, run.requestedModel], ['your_setting', source, 'big-model'])
})

test('a turn of the conversation runs on the address its setting names, and says why it waits instead of using the sign-in', async () => {
  const s = await start()
  const { accountId } = s.person
  const desk = await s.computer('Desk')
  const ended: string[] = []
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, _turn, outcome) => ended.push(outcome.state) > 0 })
  await s.report(desk, [KEY])
  const { source } = await s.only()
  await s.set({ models: { claude: 'opus' }, routes: { thread: { agent: 'claude', source, model: null } } })
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  const [job] = await s.jobs(desk, [KEY], { accounts: [], agents: OUT })
  assert.deepEqual([job?.sessionId, job?.prompt, job?.agent, job?.source, job?.model], ['turn_1', 'Answer this', 'claude', 'src-one', 'big-model'])
  await s.finish(desk, job!.id, job!.leaseToken, GONE)
  assert.deepEqual([(await s.only()).state, ended.length], ['key_refused', 1])
  assert.deepEqual(await turns.queue(accountId, 'turn_2'), { agent: 'claude', state: 'key_refused', computer: 'Desk' })
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  assert.equal(await turns.waits(accountId).then(waits => waits?.state), 'key_refused')
  await s.report(desk, [{ ...KEY, rev: 2 }])
  assert.equal(await turns.queue(accountId, 'turn_2'), null)
  assert.deepEqual((await s.jobs(desk, [{ ...KEY, rev: 2 }])).map(one => [one.sessionId, one.source]), [['turn_2', 'src-one']])
})

test('work bound to a source that is gone waits with its name, never runs on the sign-in, and starts when the source is back', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  assert.deepEqual(await s.jobs(desk, []), [])
  await s.settled()
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).queuedReason], ['queued', '“My gateway” was removed from “Desk”. Add it there again, and the work begins.'])
  assert.deepEqual(await s.jobs(desk, []), [])
  assert.deepEqual((await s.jobs(desk, [KEY])).map(job => [job.id, job.source]), [[run.id, 'src-one']])
  assert.deepEqual((await s.platform.db.query('select on_plan from runs_runs where id = $1', [run.id])).rows, [{ on_plan: false }])
})

test('a job on a source is not held to the account that is signed in on the computer, and a job on that account is, also when they are handed out again', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const [usual, own] = [await s.start({ sessionId: 'ses-usual' }), await s.start({ sessionId: 'ses-own', pick: { source } })]
  for (let time = 0; time < 2; time++) {
    const given = new Map((await s.jobs(desk, [KEY])).map(job => [job.id, job]))
    assert.deepEqual([given.get(usual.id)?.source, given.get(own.id)?.source], [undefined, 'src-one'])
    assert.ok(given.get(usual.id)?.signIn)
    assert.equal('signIn' in (given.get(own.id) ?? {}), false)
    s.platform.clock.advance(60_000)
  }
})

test('a computer that is paired again keeps its sources as they were, and work that waits for one starts there', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const before = await s.only()
  s.platform.clock.advance(10 * 60_000)
  const run = await s.start({ pick: { source: before.source } })
  const { code } = await s.machines.createPairingCode(s.person.accountId)
  const paired = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Desk', os: 'Ubuntu 24.04', previousToken: desk.token } })
  const again = (await paired.json()) as Paired
  assert.notEqual(again.machineId, desk.machineId)
  assert.deepEqual(await s.only(), { ...before, machine: again.machineId })
  assert.deepEqual((await s.jobs(again, [KEY])).map(job => [job.id, job.source]), [[run.id, 'src-one']])
  assert.deepEqual(await s.only(), { ...before, machine: again.machineId })
})

test('a source that is off stays off when its computer is paired again', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { id } = await s.only()
  await s.request('PUT', `/api/machines/${desk.machineId}/sources/${id}`, { headers: s.person.headers, body: { on: false } })
  const { code } = await s.machines.createPairingCode(s.person.accountId)
  const paired = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Desk', os: 'Ubuntu 24.04', previousToken: desk.token } })
  await s.report((await paired.json()) as Paired, [KEY])
  assert.equal((await s.only()).state, 'off')
})

test('work that waits for a source whose computer was removed says its name, and never asks for a sign-in', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.computer('Laptop')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  await s.request('DELETE', `/api/machines/${desk.machineId}`, { headers: s.person.headers })
  for (let look = 0; look < 2; look++) {
    await s.settled()
    const { state, queuedReason, queuedCause } = await s.run(run.id)
    assert.deepEqual([state, queuedCause, queuedReason], ['queued', 'source_gone', '“My gateway” isn’t on a computer that can do this work now. Add it there again, or send this to another account.'])
    s.platform.clock.advance(60_000)
  }
})

test('a new address behind the same source is not used by work that was sent to the old one', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  await s.start({ pick: { source } })
  assert.deepEqual(await s.jobs(desk, [{ ...KEY, host: 'other.example.net', rev: 2 }]), [])
})

test('a refused key stops the source until the key is changed, and the sign-in goes on', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  const [job] = await s.jobs(desk, [KEY])
  await s.finish(desk, run.id, job?.leaseToken ?? '', GONE)
  assert.equal((await s.only()).state, 'key_refused')
  const waiting = await s.start({ pick: { source } })
  assert.match(waiting.queuedReason ?? '', /“My gateway” refused its key/)
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  const usual = await s.start()
  assert.deepEqual((await s.jobs(desk, [KEY])).map(({ id }) => id), [usual.id])
  assert.deepEqual((await s.jobs(desk, [{ ...KEY, rev: 2 }])).map(({ id }) => id), [waiting.id])
  assert.equal((await s.only()).state, 'ready')
})

const handedOutAgain = async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const { id } = await s.start({ pick: { source } })
  const [first] = await s.jobs(desk, [KEY])
  s.platform.clock.advance(60_000)
  const changed = { ...KEY, rev: 2 }
  const [second] = await s.jobs(desk, [changed])
  assert.ok(first && second)
  assert.deepEqual([first.id, second.id, first.leaseToken === second.leaseToken], [id, id, false])
  return { ...s, desk, id, first, second, changed }
}

test('a job that is handed out again keeps the version of the key it was given last', async () => {
  const s = await handedOutAgain()
  await s.finish(s.desk, s.id, s.second.leaseToken, GONE)
  assert.equal((await s.only()).state, 'key_refused')
  const waiting = await s.start({ pick: { source: (await s.only()).source } })
  assert.match(waiting.queuedReason ?? '', /“My gateway” refused its key/)
  assert.deepEqual(await s.jobs(s.desk, [s.changed]), [])
})

test('a refusal counts for the version of the key that the job was given', async () => {
  const s = await handedOutAgain()
  assert.notEqual(await s.late(s.desk, s.id, s.first.leaseToken), 200)
  assert.deepEqual([(await s.only()).state, (await s.run(s.id)).state], ['ready', 'running'])
})

test('a job on a sign-in keeps the account that it was first handed out for when it is handed out again', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  const run = await s.start()
  const signIn = async () => (await s.platform.db.query<{ sign_in: string | null }>('select sign_in from runs_runs where id = $1', [run.id])).rows[0]?.sign_in
  assert.equal((await s.jobs(desk, []))[0]?.id, run.id)
  const first = await signIn()
  assert.ok(first)
  s.platform.clock.advance(60_000)
  assert.equal((await s.jobs(desk, []))[0]?.id, run.id)
  assert.equal(await signIn(), first)
})

test('company settings, an older Legan and the switch on the page each stop a source', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [{ ...KEY, problem: 'company_settings' }])
  const { id, source } = await s.only()
  const run = await s.start({ pick: { source } })
  assert.match(run.queuedReason ?? '', /Company settings on “Desk”/)
  assert.deepEqual(await s.jobs(desk, [{ ...KEY, problem: 'company_settings' }]), [])
  const old = { more: { version: '0.2.51' } }
  assert.deepEqual(await s.jobs(desk, [KEY], old), [])
  const put = async (on: boolean, machine = desk.machineId as string) => (await s.request('PUT', `/api/machines/${machine}/sources/${id}`, { headers: s.person.headers, body: { on } })).status
  assert.equal(await put(false), 204)
  assert.equal(await put(false, 'mach_other'), 404)
  assert.deepEqual([(await s.only()).state, await s.jobs(desk, [KEY])], ['off', []])
  assert.equal(await put(true), 204)
  assert.deepEqual((await s.jobs(desk, [KEY])).map(job => job.id), [run.id])
})

test('turning a source on that is already on writes nothing, and turning it off does', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { id } = await s.only()
  const written = async () => (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'aiSources')?.rev
  const put = async (on: boolean) => assert.equal((await s.request('PUT', `/api/machines/${desk.machineId}/sources/${id}`, { headers: s.person.headers, body: { on } })).status, 204)
  const first = await written()
  assert.ok(first)
  await put(true)
  assert.equal(await written(), first)
  await put(false)
  assert.notEqual(await written(), first)
})

test('a source is not lent to another computer', async () => {
  const s = await start()
  const [desk, lab] = [await s.computer('Desk'), await s.computer('Lab')]
  await s.report(desk, [KEY])
  const { source } = await s.only()
  await assert.rejects(s.start({ pick: { source, machine: lab.machineId } }), { code: 'machine_unknown' })
})

test('a build runs on a source, asks for no grant, and has no way through another computer', async () => {
  const s = await start()
  const asked: string[] = []
  s.runs.workGrants({ ...s.machines.grants, issue: async (tx, grant) => { asked.push(grant.account); return s.machines.grants.issue(tx, grant) } })
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY], { agents: OUT })
  const { id, source } = await s.only()
  const target = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: null }))
  assert.deepEqual(target.target && [target.target.account, target.target.accountLabel, target.target.agent], [id, 'My gateway', 'claude'])
  const run = await s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source }, machineId: desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const [job] = await s.jobs(desk, [KEY], { agents: OUT })
  assert.deepEqual([job?.id, job?.source, job?.work?.action === 'build' && job.work.proxy], [run.id, 'src-one', null])
  assert.deepEqual(asked, [])
  await s.report(desk, [])
  const gone = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: null }))
  assert.match(gone.target === null ? gone.block.text : '', /“My gateway” is no longer on Desk/)
})

test('a build is not offered on a source whose program can’t build on that computer, signed in or not, and a chat still is', async () => {
  const closed = [AGENTS, OUT].flatMap(agents => [['codex', { commands: false }, agents, /can’t run a build on Desk yet/], ['claude', {}, agents.map(one => ({ ...one, version: '2.1.340' })), /too old to build/]] as const)
  for (const [agent, more, agents, why] of closed) {
    const s = await start()
    const desk = await s.computer('Desk')
    await s.report(desk, [{ ...KEY, agent }], { agents: [...agents], more })
    const { id, source } = await s.only()
    const answer = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: null }))
    assert.ok(answer.target === null, agent)
    assert.match(answer.block.text, why)
    const { id: chat } = await s.start({ pick: { source } })
    assert.deepEqual((await s.jobs(desk, [{ ...KEY, agent }], { agents: [...agents], more })).map(job => job.id), [chat], agent)
  }
})

test('a chat set to an address uses the address’s model for a default, and a model that the person chose goes to a sign-in that has it, or to the address that was picked together with it', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const ran = async (sessionId: string, pick: Parameters<typeof s.start>[0]) => {
    const run = await s.start({ sessionId, ...pick })
    const [job] = await s.jobs(desk, [KEY])
    await s.finish(desk, run.id, job?.leaseToken ?? '')
    return [job?.source, job?.model]
  }
  const opus = { agent: 'claude', model: 'opus' } as const
  assert.deepEqual(await ran('ses-signin', { pick: opus }), [undefined, 'opus'])
  await s.set({ routes: { chat: { agent: 'claude', source, model: null } } })
  const usual = { ...opus, usualModel: true } as const
  assert.deepEqual(await ran('ses-own', { pick: usual }), ['src-one', 'big-model'])
  assert.deepEqual(await ran('ses-own', { pick: usual }), ['src-one', 'big-model'])
  assert.deepEqual(await ran('ses-own', { pick: opus }), [undefined, 'opus'])
  assert.deepEqual(await ran('ses-both', { pick: { source, model: 'small-model' } }), ['src-one', 'small-model'])
})

test('a model that was picked together with an address goes on with the next messages, and another model or another account ends that', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const ran = async (pick: SourcePick | null, sessionId = 'ses-own') => {
    const run = await s.start({ sessionId, pick })
    const [job] = await s.jobs(desk, [KEY])
    if (job) await s.finish(desk, run.id, job.leaseToken)
    return [job?.source, job?.model, run.queuedReason]
  }
  const both = ['src-one', 'small-model', null]
  assert.deepEqual(await ran({ source, model: 'small-model' }), both)
  assert.deepEqual(await ran(null), both)
  assert.deepEqual(await ran({ agent: 'claude', model: 'small-model' }), both)
  const first = await s.start({ sessionId: 'ses-again', pick: { source, model: 'small-model' } })
  const again = await s.post(`/api/runs/${first.id}/rerun`, { pick: { source, pickedAccount: true }, ifWaiting: true })
  assert.equal(again.body.run?.requestedModel, 'small-model', JSON.stringify(again.body))
  const [job] = await s.jobs(desk, [KEY])
  assert.deepEqual([job?.source, job?.model], ['src-one', 'small-model'])
  await s.finish(desk, job?.id ?? '', job?.leaseToken ?? '')
  assert.deepEqual(await ran({ agent: 'claude', model: 'opus' }), [undefined, 'opus', null])
  assert.deepEqual(await ran({ agent: 'claude', model: 'small-model' }, 'ses-new'), [undefined, 'small-model', null])
})

test('a model that the chat has does not go along when the person only changes the account to an own address', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const first = await s.start({ sessionId: 'ses-own', pick: { agent: 'claude', model: 'opus' } })
  const moved = await s.post(`/api/runs/${first.id}/rerun`, { pick: { source, pickedAccount: true }, ifWaiting: true })
  assert.deepEqual([moved.status, moved.body.error?.message], [409, `“${KEY.name}” doesn’t have Opus. Choose another model or another account.`])
  const [job] = await s.jobs(desk, [KEY])
  assert.equal(job?.model, 'opus')
  await s.finish(desk, first.id, job?.leaseToken ?? '')
  const next = await s.start({ sessionId: 'ses-own', pick: { source, pickedAccount: true } })
  assert.deepEqual([(await s.jobs(desk, [KEY])).map(one => [one.source, one.model]), next.choice?.modelChosen], [[['src-one', KEY.model]], undefined])
})

test('a build on an address uses the address’s own model, and another one only when it is picked with the address', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY], { agents: OUT })
  const { id, source } = await s.only()
  const target = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: 'opus' }))
  assert.equal(target.target?.model, 'big-model')
  for (const [n, usualModel, model] of [[1, true, 'big-model'], [2, undefined, 'opus']] as const) {
    const run = await s.runs.start(s.person.accountId, {
      startedBy: s.person.accountId, sessionId: `wo-${n}`, requestId: `attempt-${n}`, message: 'Attempt 1', prompt: 'Build it.', pick: { source, machine: desk.machineId, model: 'opus', ...(usualModel && { usualModel }) }, model: 'opus', machineId: desk.machineId,
      work: { action: 'build', order: `wo-${n}`, key: `WO-${n}`, attempt: 1, title: 'Build it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null },
    })
    const [job] = await s.jobs(desk, [KEY], { agents: OUT })
    assert.deepEqual([job?.id, job?.source, job?.model], [run.id, 'src-one', model])
    await s.finish(desk, run.id, job!.leaseToken, { type: 'done', text: 'Done.' })
  }
})

test('a build that waits for a source that is gone ends with its name, and holds up no other job', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  assert.equal((await s.request('PUT', `/api/machines/${desk.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })).status, 200)
  const { id, source } = await s.only()
  const build = await s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source }, machineId: desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const usual = await s.start()
  const first = await s.jobs(desk, [])
  const { state, reason, error } = await s.run(build.id)
  assert.deepEqual([state, reason], ['failed', 'source_missing'])
  assert.equal(error, '“My gateway” can’t be used on its computer now. Send this again, or choose another account.')
  assert.deepEqual([...first, ...(await s.jobs(desk, []))].map(job => job.id), [usual.id])
})

for (const [why, held, open] of [['is gone', [], 'on'], ['may no longer be used', [KEY], 'not listed']] as const) test(`a chat whose source ${why} when it is handed out again ends, and says how to go on`, async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  assert.deepEqual((await s.jobs(desk, [KEY])).map(job => job.id), [run.id])
  s.platform.clock.advance(120_000)
  openTo(s, open)
  assert.deepEqual(await s.jobs(desk, held), [])
  const { state, error } = await s.run(run.id)
  assert.deepEqual([state, error], ['failed', '“My gateway” can’t be used on its computer now. Send this again, or send it to another account.'])
})

test('the build targets say whether an address can build, only on its own computer, and never ask for a sign-in', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  const spare = await s.computer('Spare')
  const signedOut = { accounts: [], agents: OUT }
  const targets = async () => (await (await s.request('GET', `/api/machines/targets?repository=${encodeURIComponent(REPO)}`, { headers: s.person.headers })).json()) as WorkTargets
  await s.report(desk, [KEY], signedOut)
  const { id } = await s.only()
  const at = async (on: Paired) => (await targets()).computers.find(one => one.id === on.machineId)?.accounts[id]?.block
  assert.deepEqual([await at(desk), (await targets()).accounts[id]?.block], [null, null])
  assert.deepEqual(await at(spare), { reason: 'source_missing', about: 'account', text: '“My gateway” is on Desk, and only work on Desk can use it.' })
  await s.request('PUT', `/api/machines/${desk.machineId}/sources/${id}`, { headers: s.person.headers, body: { on: false } })
  assert.equal((await at(desk))?.text, '“My gateway” is off. Turn it on in Settings, Computers, Desk.')
  await s.report(desk, [], signedOut)
  assert.equal((await targets()).accounts[id], undefined)
})

test('a computer that leaves takes its sources off the page', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  assert.equal((await s.request('DELETE', `/api/machines/${desk.machineId}`, { headers: s.person.headers })).status < 300, true)
  assert.deepEqual(await s.rows(), [])
})

test('a computer hears whether sources are in use when it asks, and in a poll only when it holds one', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  const told = async (body: object) => ((await (await s.request('POST', '/api/runner/poll', { token: desk.token, body: { agents: [], running: [], ...body } })).json()) as { sources?: boolean }).sources
  for (const router of [true, false]) for (const open of OPEN) {
    const on = router && (open === 'on' || open === 'listed')
    s.platform.config.router = router
    openTo(s, open)
    assert.equal(((await (await s.request('GET', '/api/runner/me', { token: desk.token })).json()) as { sources: boolean }).sources, on)
    assert.deepEqual([await told({ sourcesHeld: true }), await told({ sources: [KEY] }), await told({ sources: [] }), await told({})], [on, on, undefined, undefined])
  }
})

test('while OWN_SOURCES is off no source is shown and no job is sent to one', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  openTo(s, 'off')
  await s.machines.sweep()
  assert.deepEqual([await s.jobs(desk, [KEY]), await s.rows()], [[], []])
  assert.equal((await s.run(run.id)).state, 'queued')
})

test('turning OWN_SOURCES off takes the sources of a sleeping computer off the page, refuses its switch, and says why the work waits, and turning it on brings all of it back', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const before = await s.only()
  const run = await s.start({ pick: { source: before.source } })
  const put = async () => (await s.request('PUT', `/api/machines/${desk.machineId}/sources/${before.id}`, { headers: s.person.headers, body: { on: true } })).status
  s.platform.clock.advance(60 * 60_000)
  openTo(s, 'off')
  await s.machines.sweep()
  await s.settled()
  assert.deepEqual([await s.rows(), await put()], [[], 404])
  const waiting = await s.run(run.id)
  assert.deepEqual([waiting.state, waiting.queuedCause, waiting.queuedReason], ['queued', 'source_gone', 'Legan isn’t using AI addresses of your own at the moment, so this work waits for “My gateway”. To run it now, send it again with another AI.'])
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  openTo(s, 'on')
  await s.machines.sweep()
  assert.deepEqual([await s.only(), await put()], [before, 204])
  assert.deepEqual((await s.jobs(desk, [KEY])).map(job => [job.id, job.source]), [[run.id, 'src-one']])
})

for (const [what, more] of Object.entries({ document: { documentId: 'doc-1' }, chat: {} })) for (const [how, end] of Object.entries({
  'is disconnected': async (s: Awaited<ReturnType<typeof start>>, desk: Paired) => { await s.request('DELETE', `/api/machines/${desk.machineId}/accounts/${(await s.keyOf(desk, 'claude')).id}`, { headers: s.person.headers }); await s.platform.outbox.drain() },
  'signs out': async (s: Awaited<ReturnType<typeof start>>, desk: Paired, running: string[]) => { await s.report(desk, [KEY], { accounts: [], agents: OUT, running }); await s.platform.outbox.drain() },
})) test(`a ${what} job on a source goes on when Claude Code ${how}, and one on the sign-in ends`, async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const own = await s.start({ ...more, pick: { source } })
  const usual = await s.start({ ...more, ...('documentId' in more && { documentId: 'doc-2' }) })
  const given = new Map((await s.jobs(desk, [KEY])).map(job => [job.id, job]))
  assert.deepEqual([given.get(own.id)?.source, given.get(usual.id)?.source], ['src-one', undefined])
  for (const { id } of [own, usual]) assert.equal((await s.request('POST', `/api/runner/runs/${id}/events`, { token: desk.token, body: { leaseToken: given.get(id)?.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }] } })).status, 200)
  await end(s, desk, [own.id, usual.id])
  assert.deepEqual([(await s.run(own.id)).state, (await s.run(usual.id)).state], ['running', 'failed'])
  await s.finish(desk, own.id, given.get(own.id)?.leaseToken ?? '')
  assert.equal((await s.run(own.id)).state, 'done')
})

test('a refused key marks only the key and the address that the job started with', async () => {
  for (const [changed, state] of [[{ rev: 2 }, 'ready'], [{ rev: 2, host: 'other.example.net' }, 'ready'], [{ name: 'Renamed' }, 'key_refused']] as const) {
    const s = await start()
    const desk = await s.computer('Desk')
    await s.report(desk, [KEY])
    const { source } = await s.only()
    const run = await s.start({ pick: { source } })
    const [job] = await s.jobs(desk, [KEY])
    await s.report(desk, [{ ...KEY, ...changed }], { running: [run.id] })
    await s.finish(desk, run.id, job?.leaseToken ?? '', GONE)
    assert.equal((await s.only()).state, state, JSON.stringify(changed))
  }
})

test('another person can’t turn a source on or off', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { id } = await s.only()
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await s.request('PUT', `/api/machines/${desk.machineId}/sources/${id}`, { headers: other.headers, body: { on: false } })).status, 404)
  assert.equal((await s.only()).state, 'ready')
})

for (const router of [true, false]) for (const open of OPEN) {
  const on = router && (open === 'on' || open === 'listed')
  test(`ROUTER ${router ? 'on' : 'off'}, OWN_SOURCES ${open}: an address is ${on ? 'taken from a report, switched and offered for a build' : 'not taken from a report, not switched and not offered for a build'}`, async () => {
    const s = await start()
    const desk = await s.computer('Desk')
    await s.report(desk, [KEY])
    const { id } = await s.only()
    const offered = async () => id in ((await (await s.request('GET', `/api/machines/targets?repository=${REPO}`, { headers: s.person.headers })).json()) as WorkTargets).accounts
    s.platform.config.router = router
    openTo(s, open)
    await s.report(desk, [KEY, { ...KEY, id: 'src-new', name: 'New gateway' }])
    const put = await s.request('PUT', `/api/machines/${desk.machineId}/sources/${id}`, { headers: s.person.headers, body: { on: false } })
    assert.deepEqual([await offered(), put.status], on ? [true, 204] : [false, 404])
    s.platform.config.router = true
    openTo(s, 'on')
    await s.machines.sweep()
    assert.deepEqual((await s.rows()).map(({ name, state }) => [name, state]).toSorted(), on ? [['My gateway', 'off'], ['New gateway', 'ready']] : [['My gateway', 'ready']])
  })
}

test('with OWN_SOURCES=list the addresses of a workspace on the list work, and those of another on the same server wait with their name, until it is on the list too', async () => {
  const mine = await start()
  const theirs = startOn(await mine.beside())
  const using = async (s: typeof mine) => {
    const desk = await s.computer('Desk')
    await s.report(desk, [KEY])
    const { id, source } = await s.only()
    const earlier = await s.start({ sessionId: 'ses-own', pick: { source } })
    const [job] = await s.jobs(desk, [KEY])
    await s.finish(desk, earlier.id, job?.leaseToken ?? '')
    const seen = async () => {
      const place = (await s.machines.addresses.places(s.platform.db, s.person.accountId, await s.machines.list(s.person.accountId)))[0]
      const { accounts } = (await (await s.request('GET', `/api/machines/targets?repository=${REPO}`, { headers: s.person.headers })).json()) as WorkTargets
      const { sources } = (await (await s.request('GET', '/api/runner/me', { token: desk.token })).json()) as { sources: boolean }
      return { page: (await s.rows()).map(row => row.name), place: place?.state, build: id in accounts, runner: sources }
    }
    const send = async () => {
      const picked = await s.start({ pick: { source } })
      const goesOn = await s.start({ sessionId: 'ses-own' })
      await s.set({ routes: { chat: { agent: 'claude', source, model: null } } })
      return [picked, goesOn, await s.start()]
    }
    return { ...s, desk, seen, send }
  }
  const [a, b] = [await using(mine), await using(theirs)]
  const works = { page: ['My gateway'], place: 'ready', build: true, runner: true }
  assert.deepEqual([await a.seen(), await b.seen()], [works, works])

  openTo(a, 'listed')
  await a.machines.sweep()
  assert.deepEqual([await a.seen(), await b.seen()], [works, { page: [], place: 'sources_off', build: false, runner: false }])
  const [runs, waits] = [await a.send(), await b.send()]
  assert.deepEqual(runs.map(run => run.queuedCause === 'source_gone'), [false, false, false])
  assert.deepEqual(waits.map(run => [run.queuedCause, run.queuedReason]), waits.map(() => ['source_gone', SOURCES_OFF]))
  const taken = async (s: typeof a, sent: typeof runs) => {
    const done: (string | undefined)[] = []
    for (let i = 0; i < sent.length; i++) for (const job of await s.jobs(s.desk, [KEY])) {
      done.push(job.source)
      await s.finish(s.desk, job.id, job.leaseToken)
    }
    return done
  }
  assert.deepEqual([await taken(a, runs), await taken(b, waits)], [['src-one', 'src-one', 'src-one'], []])
  await b.settled()
  for (const { id } of waits) assert.deepEqual([(await b.run(id)).state, (await b.run(id)).queuedReason], ['queued', SOURCES_OFF])

  openTo(b, 'listed')
  await b.machines.sweep()
  assert.deepEqual([(await a.seen()).page, await b.seen()], [[], works])
  assert.deepEqual(await taken(b, waits), ['src-one', 'src-one', 'src-one'])
})

test('with the router switched off, no job is handed out with a source or on the sign-in instead of it', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  s.platform.config.router = false
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  assert.equal((await s.run(run.id)).state, 'queued')
  s.platform.config.router = true
  assert.deepEqual((await s.jobs(desk, [KEY])).map(job => job.source), ['src-one'])
})

test('with the router switched off the page offers no address, and a saved choice for one works again when it is on', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const before = await s.only()
  await s.set({ routes: { chat: { agent: 'claude', source: before.source, model: null } } })
  s.platform.config.router = false
  await s.machines.sweep()
  assert.deepEqual(await s.rows(), [])
  s.platform.config.router = true
  await s.machines.sweep()
  assert.deepEqual(await s.only(), before)
  const { choice } = await s.start()
  assert.deepEqual([choice?.source, choice?.reason], [before.source, 'your_setting'])
})

const SOURCES_OFF = 'Legan isn’t using AI addresses of your own at the moment, so this work waits for “My gateway”. To run it now, send it again with another AI.'
type Bench = Awaited<ReturnType<typeof start>>

async function benchUsing(address: 'pick' | 'an earlier run' | 'a saved setting') {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  if (address === 'an earlier run') {
    const before = await s.start({ sessionId: 'ses-own', pick: { source } })
    const [job] = await s.jobs(desk, [KEY])
    await s.finish(desk, before.id, job?.leaseToken ?? '')
  }
  if (address === 'a saved setting') await s.set({ routes: { chat: { agent: 'claude', source, model: null }, thread: { agent: 'claude', source, model: null } } })
  const send = (more: Parameters<Bench['start']>[0] = {}) => s.start({ sessionId: 'ses-own', agent: 'claude', machineId: desk.machineId, ...more })
  return { ...s, desk, source, send, ask: () => send(address === 'pick' ? { pick: { source } } : {}) }
}

for (const how of ['pick', 'an earlier run', 'a saved setting'] as const) for (const router of [true, false]) for (const open of router ? OPEN : (['on'] as const)) {
  const on = router && (open === 'on' || open === 'listed')
  test(`ROUTER ${router ? 'on' : 'off'}, OWN_SOURCES ${open}: work that ${how} sends to an address ${on ? 'runs there' : 'waits, says why, and runs there once both are on'}`, async () => {
    const s = await benchUsing(how)
    s.platform.config.router = router
    openTo(s, open)
    const run = await s.ask()
    assert.deepEqual([run.choice?.source, run.queuedCause, run.queuedReason], [s.source, on ? null : 'source_gone', on ? null : SOURCES_OFF])
    if (!on) {
      assert.deepEqual(await s.jobs(s.desk, [KEY]), [])
      await s.settled()
      assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).queuedReason], ['queued', SOURCES_OFF])
      s.platform.config.router = true
      openTo(s, 'on')
    }
    assert.deepEqual((await s.jobs(s.desk, [KEY])).map(job => [job.id, job.source, job.model]), [[run.id, 'src-one', 'big-model']])
  })
}

for (const how of ['an earlier run', 'a saved setting'] as const) for (const router of [true, false]) test(`ROUTER ${router ? 'on' : 'off'}: a pick means the same where ${how} names an address: the same program with its default model stays on the address, and another program, another model or the account itself gets the sign-in`, async () => {
  const signIns = { accounts: [account('claude', MARK), account('codex', null)] }
  for (const [pick, onAddress] of [[{ agent: 'claude', model: 'opus', usualModel: true }, true], [{ agent: 'claude', model: 'opus' }, false], [{ agent: 'codex' }, false], [{ source: SIGN_IN, model: 'opus' }, false]] as const) {
    const s = await benchUsing(how)
    await s.report(s.desk, [KEY], signIns)
    s.platform.config.router = router
    const run = await s.send({ pick, agent: 'agent' in pick ? pick.agent : 'claude', model: 'model' in pick ? pick.model : null })
    const given = (await s.jobs(s.desk, [KEY], signIns)).map(job => [job.id, job.source, job.model])
    if (!onAddress) assert.deepEqual([run.queuedCause, given], [null, [[run.id, undefined, 'model' in pick ? 'opus' : null]]])
    else {
      assert.deepEqual([run.choice?.source, run.queuedReason, given], [s.source, router ? null : SOURCES_OFF, router ? [[run.id, 'src-one', 'big-model']] : []])
    }
  }
})

test('ROUTER on or off: a program picked with a computer that doesn’t hold the address gets the sign-in there, and with the computer that holds it stays on the address', async () => {
  for (const router of [true, false]) {
    const s = await benchUsing('a saved setting')
    const lab = await s.computer('Lab', [account('claude', OTHER)])
    s.platform.config.router = router
    const there = await s.send({ sessionId: 'ses-lab', pick: { agent: 'claude', machine: lab.machineId }, machineId: lab.machineId })
    assert.deepEqual([there.queuedCause, (await s.claim(lab)).map(job => [job.id, job.source])], [null, [[there.id, undefined]]], String(router))
    const here = await s.send({ sessionId: 'ses-desk', pick: { agent: 'claude', machine: s.desk.machineId } })
    assert.deepEqual([here.choice?.source, here.queuedReason], [s.source, router ? null : SOURCES_OFF], String(router))
  }
})

test('with ROUTER=off a first message from an app that always names a program follows the setting, unless the program is neither the setting’s nor the usual one', async () => {
  const s = await start()
  const desk = await s.computer('Desk', [account('claude', MARK), account('codex', null)])
  const both = [KEY, { ...KEY, id: 'src-two', agent: 'codex', name: 'My other gateway' }]
  await s.report(desk, both, { accounts: [account('claude', MARK), account('codex', null)] })
  const sources = Object.fromEntries((await s.rows()).map(row => [row.agent, row.source]))
  s.platform.config.router = false
  for (const [usual, set, sent, waits] of [
    ['claude', 'claude', 'claude', true], ['claude', 'claude', 'codex', false], ['claude', 'codex', 'claude', true], ['claude', 'codex', 'codex', true],
    ['codex', 'claude', 'codex', true], ['codex', 'codex', 'claude', false],
  ] as const) {
    await s.set({ agent: usual, routes: { chat: { agent: set, source: sources[set], model: null } } })
    const run = await s.start({ agent: sent })
    assert.deepEqual([run.agent, run.choice?.source, run.queuedCause], waits ? [set, sources[set], 'source_gone'] : [sent, null, null], `${usual} ${set} ${sent}`)
  }
  const given = await s.jobs(desk, both, { accounts: [account('claude', MARK), account('codex', null)] })
  assert.deepEqual(given.map(job => [job.agent, job.source]), [['codex', undefined], ['claude', undefined]])
})

test('with ROUTER=off a conversation on the sign-in stays there when a setting names an address later', async () => {
  const s = await benchUsing('a saved setting')
  s.platform.config.router = false
  const usual = await s.send({ pick: { source: SIGN_IN } })
  const [job] = await s.jobs(s.desk, [KEY])
  await s.finish(s.desk, usual.id, job?.leaseToken ?? '')
  const next = await s.send()
  assert.deepEqual((await s.jobs(s.desk, [KEY])).map(({ id, source }) => [id, source]), [[next.id, undefined]])
})

test('with ROUTER=off the Bot’s conversation waits for the address its setting names, says why, and never answers with the sign-in', async () => {
  const s = await benchUsing('a saved setting')
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  s.platform.config.router = false
  assert.deepEqual(await turns.queue(s.person.accountId, 'turn_1'), { agent: 'claude', state: 'sources_off', computer: 'Desk' })
  assert.deepEqual(await s.jobs(s.desk, [KEY]), [])
  s.platform.config.router = true
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.deepEqual((await s.jobs(s.desk, [KEY])).map(job => job.source), ['src-one'])
})

test('with ROUTER=off a first build on an address is not offered, and one that is sent anyway ends with a reason and never uses the sign-in', async () => {
  const s = await benchUsing('pick')
  const { id } = await s.only()
  s.platform.config.router = false
  const answer = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.desk.machineId, account: id, repository: REPO, model: null }))
  assert.match(answer.target === null ? answer.block.text : '', /isn’t using AI addresses of your own at the moment/)
  const run = await s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source: s.source }, machineId: s.desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  assert.deepEqual(await s.jobs(s.desk, [KEY]), [])
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).reason], ['failed', 'account_disconnected'])
})

test('with ROUTER=off the answer to a build that ran on an address doesn’t go on with the sign-in', async () => {
  const s = await benchUsing('pick')
  const { id } = await s.only()
  const run = await s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source: s.source }, machineId: s.desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const [job] = await s.jobs(s.desk, [KEY])
  await s.finish(s.desk, run.id, job?.leaseToken ?? '', { type: 'question', question: 'Which one?' })
  assert.equal((await s.run(run.id)).state, 'waiting_input')
  s.platform.config.router = false
  const next = await s.runs.answer(s.person.accountId, run.id, { startedBy: s.person.accountId, text: 'The first.' })
  assert.deepEqual(await s.jobs(s.desk, [KEY]), [])
  assert.deepEqual([(await s.run(next.id)).state, (await s.run(next.id)).reason], ['failed', 'account_disconnected'])
})

test('nobody uses a source on somebody else’s computer: a pick is refused, and work of another person that is bound to one ends', async () => {
  const s = await start()
  const mine = await s.computer('Mine')
  const theirs = await s.computer('Theirs', undefined, undefined, newAccount())
  await s.report(theirs, [KEY])
  const { source } = await s.only()
  await assert.rejects(s.start({ pick: { source } }), { code: 'not_your_source' })
  await s.report(mine, [{ ...KEY, id: 'src-mine', name: 'Mine' }])
  const own = (await s.rows()).find(row => row.machine === mine.machineId)
  assert.ok(own)
  const run = await s.start({ pick: { source: own.source } })
  await s.platform.db.query('update runs_runs set started_by = $2 where id = $1', [run.id, newAccount()])
  assert.deepEqual(await s.jobs(mine, [{ ...KEY, id: 'src-mine', name: 'Mine' }]), [])
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).reason], ['failed', 'not_your_source'])
})

const PLAIN = 'github.com/acme/plain'
const on = (version: string) => ({ version, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Links', command: 'npm run links', online: true }] }, { key: PLAIN, name: 'plain', defaultBranch: 'main', host: 'github' }] })
const NEWER = { more: on(CHECKS_BUILDS_FROM) }
const OLDER = { more: on(SOURCES_FROM) }
const TOO_OLD = 'Legan on “Desk” is too old to build. It updates itself when it is idle, or you can update it there, and the work begins.'

async function benchBuilding() {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY], NEWER)
  const { id, source } = await s.only()
  const build = (repository = REPO) => s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId: `wo-${repository}`, requestId: repository, message: 'Attempt 1', prompt: 'Build it.', pick: { source }, machineId: desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const why = async (run: Parameters<typeof s.run>[0]) => {
    const { state, queuedCause, queuedReason } = await s.run(run)
    return [state, queuedCause, queuedReason]
  }
  return { ...s, desk, id, build, why }
}

for (const router of [true, false]) test(`ROUTER ${router ? 'on' : 'off'}: a build on an address waits for a newer Legan when its repository has an online check, and then runs there`, async () => {
  const s = await benchBuilding()
  const { id } = await s.build()
  s.platform.config.router = router
  assert.deepEqual(await s.jobs(s.desk, [KEY], OLDER), [])
  await s.settled()
  assert.deepEqual(await s.why(id), ['queued', 'chosen_not_ready', TOO_OLD])
  s.platform.config.router = true
  assert.deepEqual((await s.jobs(s.desk, [KEY], NEWER)).map(job => [job.id, job.source]), [[id, 'src-one']])
})

const STOPS: Array<[string, (s: Awaited<ReturnType<typeof benchBuilding>>) => Promise<unknown>]> = [
  ['is off', async s => { assert.equal((await s.request('PUT', `/api/machines/${s.desk.machineId}/sources/${s.id}`, { headers: s.person.headers, body: { on: false } })).status, 204) }],
  ['isn’t in use at the moment', async s => { s.platform.config.ownSourcesFor = { mode: 'off', accounts: new Set() } }],
  ['is open for others only', async s => { s.platform.config.ownSourcesFor = { mode: 'list', accounts: new Set() } }],
  ['has a computer that sleeps', async () => {}],
]
for (const [what, stop] of STOPS) test(`a build on an address that ${what} says Legan is too old only while the computer is ready, and otherwise what any build there says`, async () => {
  const s = await benchBuilding()
  await s.report(s.desk, [KEY], { ...OLDER, running: [] })
  const [held, plain] = [await s.build(), await s.build(PLAIN)]
  await stop(s)
  await s.settled()
  assert.deepEqual(await s.why(held.id), ['queued', 'chosen_not_ready', TOO_OLD])
  s.platform.clock.advance(10 * 60_000)
  await s.settled()
  const [state, , reason] = await s.why(held.id)
  assert.equal(state, 'queued')
  assert.ok(reason)
  assert.doesNotMatch(String(reason), /too old/)
  assert.deepEqual(await s.why(held.id), await s.why(plain.id))
})

test('an address makes up for a program that is signed out, and for nothing else that a build needs', async () => {
  const s = await benchBuilding()
  const blocked = async (more: object, repository = REPO) => {
    await s.report(s.desk, [KEY], { accounts: [], agents: OUT, ...more })
    const answer = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: s.desk.machineId, account: s.id, repository, model: null }))
    const targets = (await (await s.request('GET', `/api/machines/targets?repository=${encodeURIComponent(repository)}`, { headers: s.person.headers })).json()) as WorkTargets
    const shown = targets.computers.find(one => one.id === s.desk.machineId)?.accounts[s.id]?.block
    assert.deepEqual(shown, answer.target === null ? answer.block : null, 'the page and the start say the same')
    return shown?.reason ?? null
  }
  assert.equal(await blocked(NEWER), null)
  assert.equal(await blocked(OLDER), 'runner_outdated')
  assert.equal(await blocked(OLDER, PLAIN), null)
  assert.equal(await blocked(NEWER, 'github.com/acme/other'), 'repo_missing')
})

test('a job sent to an address by hand uses the model of the address, and one sent away from it does not take that model along', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.set({ models: { claude: 'opus' } })
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const sent = async (id: string, to: string) => {
    const { status, body } = await s.post(`/api/runs/${id}/rerun`, { pick: { source: to } })
    assert.equal(status, 200)
    return [body.run.id, body.run.requestedModel, body.run.choice?.source, body.run.choice?.reason]
  }
  const run = await s.start()
  assert.equal(run.requestedModel, 'opus')
  assert.deepEqual(await sent(run.id, source), [run.id, 'big-model', source, 'sent_by_hand'])
  assert.deepEqual(await sent(run.id, `claude/mark/${MARK}`), [run.id, 'opus', `claude/mark/${MARK}`, 'sent_by_hand'])
  await sent(run.id, source)
  const [job] = await s.jobs(desk, [KEY])
  assert.equal(job?.id, run.id)
  await s.finish(desk, run.id, job?.leaseToken ?? '', { type: 'failed', error: 'No more today.', reason: 'plan_limit' })
  const [again, ...rest] = await sent(run.id, `claude/mark/${MARK}`)
  assert.notEqual(again, run.id)
  assert.deepEqual(rest, ['opus', `claude/mark/${MARK}`, 'sent_by_hand'])
})
