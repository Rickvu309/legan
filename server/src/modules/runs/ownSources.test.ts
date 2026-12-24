import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AiSource } from '../../../../shared/index.ts'
import { account, AGENTS, bench, MARK, REPO, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Options = Parameters<typeof bench>[0]

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))

const start = async (options: Options = {}) => {
  const s = await bench(options)
  const rows = async () => (await s.records.snapshot(s.person.accountId)).records.flatMap(r => (r.collection === 'aiSources' && r.data ? [{ id: r.id, ...r.data } as AiSource] : []))
  const report = (on: Paired, sources: unknown, { accounts = [account('claude', MARK)] as unknown[], agents = AGENTS as unknown[], running = [] as string[], more = {} } = {}) => s.poll(on, accounts, running, agents, { sources, ...more })
  const only = async () => {
    const [row, ...rest] = await rows()
    assert.ok(row)
    assert.equal(rest.length, 0)
    return row
  }
  const jobs = async (...given: Parameters<typeof report>) => (await report(...given)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  return { ...s, rows, report, only, jobs }
}

test('a reported source is shown with its name and host, one that can’t be read is left out, and a poll without the field changes nothing', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY, { ...KEY, id: 'src-two', host: 'https://ai.example.net/v1?key=made-up' }, { ...KEY, id: 'src-three', agent: 'codex' }, 'nonsense'])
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

test('a chosen source runs on a computer that is signed out, with its own model, and the conversation stays on it', async () => {
  const s = await start()
  const desk = await s.computer('Desk', [])
  const signedOut = { accounts: [], agents: OUT }
  await s.report(desk, [KEY], signedOut)
  const { source } = await s.only()
  const first = await s.start({ sessionId: 'ses-own', pick: { source } })
  const [job] = await s.jobs(desk, [KEY], signedOut)
  assert.deepEqual([job?.id, job?.source, job?.model], [first.id, 'src-one', 'big-model'])
  assert.equal(JSON.stringify(job).includes('ai.example.net'), false)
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
    assert.deepEqual([state, queuedCause, queuedReason], ['queued', 'source_gone', '“My gateway” isn’t on a computer that can do this work now. Choose another AI, then send this again.'])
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
  await s.finish(desk, run.id, job?.leaseToken ?? '', { type: 'failed', error: 'The key was refused.', reason: 'source_refused' })
  assert.equal((await s.only()).state, 'key_refused')
  const waiting = await s.start({ pick: { source } })
  assert.match(waiting.queuedReason ?? '', /“My gateway” refused its key/)
  assert.deepEqual(await s.jobs(desk, [KEY]), [])
  const usual = await s.start()
  assert.deepEqual((await s.jobs(desk, [KEY])).map(({ id }) => id), [usual.id])
  assert.deepEqual((await s.jobs(desk, [{ ...KEY, rev: 2 }])).map(({ id }) => id), [waiting.id])
  assert.equal((await s.only()).state, 'ready')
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
  const target = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: null }))
  assert.deepEqual(target.target && [target.target.account, target.target.accountLabel, target.target.agent], [id, 'My gateway', 'claude'])
  const run = await s.runs.start(s.person.accountId, {
    sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source }, machineId: desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const [job] = await s.jobs(desk, [KEY], { agents: OUT })
  assert.deepEqual([job?.id, job?.source, job?.work?.action === 'build' && job.work.proxy], [run.id, 'src-one', null])
  assert.deepEqual(asked, [])
  await s.report(desk, [])
  const gone = await s.platform.db.tx(tx => s.machines.target(tx, s.person.accountId, { machine: desk.machineId, account: id, repository: REPO, model: null }))
  assert.match(gone.target === null ? gone.block.text : '', /“My gateway” is no longer on Desk/)
})

test('a build that waits for a source that is gone ends with its name, and holds up no other job', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  assert.equal((await s.request('PUT', `/api/machines/${desk.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })).status, 200)
  const { id, source } = await s.only()
  const build = await s.runs.start(s.person.accountId, {
    sessionId: 'wo-1', requestId: 'attempt-1', message: 'Attempt 1', prompt: 'Build it.', pick: { source }, machineId: desk.machineId,
    work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null },
  })
  const usual = await s.start()
  const first = await s.jobs(desk, [])
  const { state, reason, error } = await s.run(build.id)
  assert.deepEqual([state, reason], ['failed', 'source_missing'])
  assert.match(error ?? '', /“My gateway” can’t be used on its computer now/)
  assert.deepEqual([...first, ...(await s.jobs(desk, []))].map(job => job.id), [usual.id])
})

test('a computer that leaves takes its sources off the page', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  assert.equal((await s.request('DELETE', `/api/machines/${desk.machineId}`, { headers: s.person.headers })).status < 300, true)
  assert.deepEqual(await s.rows(), [])
})

test('while OWN_SOURCES is off no source is shown and no job is sent to one', async () => {
  const s = await start()
  const desk = await s.computer('Desk')
  await s.report(desk, [KEY])
  const { source } = await s.only()
  const run = await s.start({ pick: { source } })
  s.platform.config.ownSources = false
  assert.deepEqual([await s.jobs(desk, [KEY]), await s.rows()], [[], []])
  assert.equal((await s.run(run.id)).state, 'queued')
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
