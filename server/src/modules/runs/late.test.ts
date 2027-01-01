import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LateAnswer, WorkSpec } from '../../../../shared/index.ts'
import { startModules, type MachineId, type ModuleHandle } from '../../platform/index.ts'
import { countAccount, eraseAccount, inThisOrder, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import { setPollHold } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { bench, REPO, SHARED } from './testing/router.ts'
import { errorCode, MODULES } from './testing/setup.ts'

const LATE = 'The seven missing invoices are in March.'
const DONE = { type: 'done', text: LATE }
const pause = () => new Promise(resolve => setTimeout(resolve, 100))
const DAY = 24 * 60 * 60_000
type Said = { seq: number; type: string; [key: string]: unknown }

async function lost(input: Partial<StartInput> = {}, options: { start?: boolean } = {}) {
  const s = await bench({ router: true })
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop')
  const at = (computer: typeof desk) => ({ source: SHARED, model: null, machine: computer.machineId })
  const issue = 'LEG-1'
  await s.records.mutate<string>(s.person.accountId, 'browser', [{ mutationId: 'issue', op: 'put', collection: 'issues', id: issue, data: { id: issue, title: 'Check the invoices', status: 'todo' } }])
  const first = await s.start({ issueId: issue, pick: at(desk), ...input })
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, first.id)
  const lease = spec!.leaseToken
  if (options.start !== false) assert.equal((await s.report(desk.token, first.id, lease, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
  else await s.report(desk.token, first.id, lease, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(first.id)).state, 'lost')
  const say = (events: Said[], token = desk.token, by = lease) => s.report(token, first.id, by, events)
  const again = (on = desk) => s.runs.rerun(s.person.accountId, first.id, { startedBy: s.person.accountId, requestId: `again-${Math.random()}`, pick: at(on) })
  const record = async (id: string = first.id) => (await s.records.get(s.person.accountId, 'agentRuns', id))?.data as Record<string, unknown> & { late?: LateAnswer }
  const elsewhere = async () => {
    const newer = await again(laptop)
    const [given] = await s.claim(laptop)
    assert.equal(given?.id, newer.id)
    return { newer, lease: given!.leaseToken }
  }
  const upload = async (path: string, text: string, more: Record<string, string> = {}, by = lease) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ leaseToken: by, path, ...more })) form.set(name, value)
    form.set('file', new Blob([text]), path)
    const res = await s.app.request(`/api/runner/runs/${first.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${desk.token}` }, body: form })
    return { status: res.status, body: (await res.json()) as { fileId: string; sha256: string } }
  }
  const row = async (id: string = first.id) => (await s.platform.db.query<{ late: Record<string, unknown> | null; cost_usd: number | null }>('select late, cost_usd from runs_runs where id = $1', [id])).rows[0]!
  return { ...s, desk, laptop, first, lease, issue, say, again, record, elsewhere, upload, row }
}

type Bench = Awaited<ReturnType<typeof lost>>
const stopped = async (res: Response) => ((await res.json()) as { stop?: true }).stop === true

test('an answer that arrives after the job was run again is kept on the first run, and the newer run stays as it is', async () => {
  const s = await lost()
  const { newer } = await s.elsewhere()
  const before = await s.run(newer.id)
  assert.equal((await s.say([{ seq: 2, type: 'text', text: 'Looking.' }, { seq: 3, ...DONE }])).status, 200)
  const shown = await s.record()
  assert.deepEqual([shown['state'], shown['text'], shown['endedAt'], shown.late], ['lost', null, null, { at: s.platform.clock.now().toISOString(), text: LATE, files: [], again: true }])
  const first = await s.run(s.first.id)
  assert.deepEqual([first.state, first.text, first.endedAt], ['lost', null, null])
  assert.deepEqual(await s.run(newer.id), before)
  assert.equal((await s.record(newer.id)).late, undefined)
})

test('a late answer changes nothing of the newer answer, the issue, the inbox, the chat or what is told to others', async () => {
  const s = await lost()
  const { newer, lease } = await s.elsewhere()
  await s.finish(s.laptop, newer.id, lease, { type: 'done', text: 'The newer answer.' })
  const others = async () => (await s.records.snapshot(s.person.accountId)).records.filter(r => r.id !== s.first.id)
  const told = (await s.outbox()).length
  const before = await others()
  assert.equal((await s.say([{ seq: 2, ...DONE }])).status, 200)
  assert.equal((await s.record()).late?.text, LATE)
  assert.deepEqual(await others(), before)
  assert.equal((await s.outbox()).length, told)
  assert.ok(!JSON.stringify(before).includes(LATE))
})

test('a late question of a Factory chat is kept as its words, without the choices behind it', async () => {
  const s = await lost({ factory: { record: null } })
  await s.elsewhere()
  assert.equal((await s.say([{ seq: 2, type: 'question', text: 'Which month? || March || April' }])).status, 200)
  assert.equal((await s.record()).late?.text, 'Which month?')
})

test('a late answer comes in over several batches, and its end sent twice is stored once', async () => {
  const s = await lost()
  await s.elsewhere()
  const many = Array.from({ length: 100 }, (_, i) => ({ seq: i + 2, type: 'text', text: `Step ${i}` }))
  assert.equal(await stopped(await s.say(many)), false)
  const end = [{ seq: 102, type: 'text', text: 'Last.' }, { seq: 103, ...DONE }]
  assert.equal((await s.say(end)).status, 200)
  const once = await s.record()
  s.platform.clock.advance(5000)
  assert.equal((await s.say(end)).status, 200)
  assert.equal((await s.say([])).status, 200)
  assert.deepEqual(await s.record(), once)
  assert.equal(await errorCode(await s.say([{ seq: 104, type: 'text', text: 'More.' }])), 'lease_lost')
  const gap = await lost()
  await gap.elsewhere()
  assert.equal(await errorCode(await gap.say([{ seq: 3, ...DONE }])), 'events_gap')
})

test('an agent that works on for a job that runs on another computer is stopped after half a minute, and not while it sends its files', async () => {
  const s = await lost()
  await s.elsewhere()
  assert.equal(await stopped(await s.say([{ seq: 2, type: 'text', text: 'a' }])), false)
  s.platform.clock.advance(20_000)
  assert.equal(await stopped(await s.say([{ seq: 3, type: 'text', text: 'b' }])), false)
  s.platform.clock.advance(11_000)
  assert.equal(await stopped(await s.say([])), false)
  assert.equal(await stopped(await s.say([{ seq: 4, type: 'text', text: 'c' }])), true)
  assert.equal((await s.upload('report.md', 'report')).status, 200)
  assert.equal(await stopped(await s.say([{ seq: 5, type: 'text', text: 'd' }])), false)
  assert.equal((await s.say([{ seq: 6, type: 'stopped', costUsd: 0.5 }])).status, 200)
  assert.deepEqual([(await s.record()).late, (await s.record())['costUsd'], (await s.record())['state']], [undefined, 0.5, 'lost'])
})

test('when the newer run was stopped, the agent that still works is stopped at its next contact, and an answer that is finished is still taken', async () => {
  const works = await lost()
  const { newer } = await works.elsewhere()
  await works.runs.stop(works.person.accountId, newer.id)
  assert.equal(await stopped(await works.say([])), false)
  assert.equal(await stopped(await works.say([])), true)

  const finished = await lost()
  await finished.runs.stop(finished.person.accountId, (await finished.elsewhere()).newer.id)
  assert.equal((await finished.say([{ seq: 2, ...DONE }])).status, 200)
  assert.equal((await finished.record()).late?.text, LATE)
})

test('on the same computer the newer run waits until the first agent has ended there, and then starts', async () => {
  const s = await lost()
  const newer = await s.again()
  const poll = async (running: string[]) => (await s.poll(s.desk, undefined, running)).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  assert.deepEqual(await poll([s.first.id]), [])
  assert.equal(await stopped(await s.say([])), false)
  assert.equal(await stopped(await s.say([])), true)
  assert.equal((await s.say([{ seq: 2, type: 'stopped' }])).status, 200)
  assert.deepEqual(await poll([s.first.id]), [newer.id])
})

test('five newer runs that wait for their first agents do not hold up other work for the same computer', async () => {
  const s = await bench({ router: false })
  const desk = await s.computer('Desk')
  const first = []
  for (let i = 0; i < 5; i++) first.push(await s.start({ machineId: desk.machineId }))
  const specs = await s.claim(desk)
  assert.equal(specs.length, 5)
  for (const spec of specs) assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  for (const { id } of first) await s.runs.rerun(s.person.accountId, id, { startedBy: s.person.accountId, requestId: `again-${id}` })
  const other = await s.start({ machineId: desk.machineId })
  const given = (await s.poll(desk, undefined, first.map(({ id }) => id))).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  assert.deepEqual(given, [other.id])
})

test('a newer run that waits for the first agent takes no place in the line of its computer', async () => {
  const s = await lost()
  await s.again()
  const other = await s.start({ pick: { source: SHARED, model: null, machine: s.desk.machineId } })
  const given = (await s.poll(s.desk, undefined, [s.first.id])).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  assert.deepEqual(given, [other.id])
})

test('files hold back the stop of an agent for ten minutes after the last one, and then the newer run starts', async () => {
  const s = await lost()
  const newer = await s.again()
  const given = async (running: string[]) => (await s.poll(s.desk, undefined, running)).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  assert.equal(await stopped(await s.say([])), false)
  assert.equal((await s.upload('one.md', 'one')).status, 200)
  s.platform.clock.advance(9 * 60_000)
  assert.equal(await stopped(await s.say([])), false)
  assert.equal((await s.upload('two.md', 'two')).status, 200)
  s.platform.clock.advance(9 * 60_000)
  assert.equal(await stopped(await s.say([])), false)
  assert.deepEqual(await given([s.first.id]), [])
  s.platform.clock.advance(60_000)
  assert.equal(await stopped(await s.say([])), true)
  assert.equal((await s.say([{ seq: 2, type: 'stopped' }])).status, 200)
  assert.deepEqual(await given([]), [newer.id])
})

test('a computer that waits for work gets the newer run as soon as the first agent has ended there', async () => {
  const s = await lost()
  const newer = await s.again()
  setPollHold(s.platform, 4000)
  const waits = s.poll(s.desk, undefined, [s.first.id])
  await pause()
  assert.equal((await s.say([{ seq: 2, ...DONE }])).status, 200)
  assert.deepEqual((await waits).flatMap(c => (c.type === 'run' ? [c.run.id] : [])), [newer.id])
})

const REFUSED: [string, (s: Bench) => Promise<Response>, Partial<StartInput>?][] = [
  ['another lease', async s => s.say([{ seq: 2, ...DONE }], undefined, 'lease_not-the-one')],
  ['another computer', async s => s.say([{ seq: 2, ...DONE }], s.laptop.token)],
  ['more than seven days', async s => {
    s.platform.clock.advance(7 * DAY)
    return s.say([{ seq: 2, ...DONE }])
  }],
  ['a deleted chat', async s => {
    await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'agentSessions', id: s.first.sessionId }])
    return s.say([{ seq: 2, ...DONE }])
  }],
  ['a deleted issue', async s => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'issue-gone', op: 'delete', collection: 'issues', id: s.issue }])
    assert.equal(result?.status, 'applied')
    return s.say([{ seq: 2, ...DONE }])
  }],
  ['a stop of the first run', async s => {
    await s.runs.stop(s.person.accountId, s.first.id)
    return s.say([{ seq: 2, ...DONE }])
  }],
  ['an account that was signed out on its computer', async s => {
    await s.poll(s.desk, [], [], [{ id: 'claude', name: 'Claude Code', version: '2.1.347', problem: 'signed_out' }])
    await s.outbox()
    return s.say([{ seq: 2, ...DONE }])
  }],
  ['the Factory being switched off', async s => {
    s.machines.workSwitch(async () => ({ reason: 'factory_off', error: 'The Factory is off.' }))
    return s.say([{ seq: 2, ...DONE }])
  }, { factory: { record: null } }],
]

for (const [what, send, input] of REFUSED) test(`no late answer is taken with or after ${what}`, async () => {
  const s = await lost(input)
  await s.again()
  const res = await send(s)
  assert.ok([404, 409].includes(res.status), String(res.status))
  const { late } = await s.row()
  assert.equal(late?.['end'], undefined)
  assert.ok(!JSON.stringify((await s.records.snapshot(s.person.accountId)).records).includes(LATE))
})

test('a run that was stopped before the job was run again keeps no lease, and a removed computer closes the ones it had', async () => {
  const s = await lost()
  await s.runs.stop(s.person.accountId, s.first.id)
  await s.again()
  assert.equal((await s.row()).late, null)
  assert.equal(await errorCode(await s.say([{ seq: 2, ...DONE }])), 'lease_lost')

  const removed = await lost()
  await removed.again()
  assert.ok((await removed.row()).late)
  assert.equal((await removed.request('DELETE', `/api/machines/${removed.desk.machineId}`, { headers: removed.person.headers })).status, 204)
  assert.equal((await removed.row()).late, null)
})

for (const end of ['its computer is removed', 'its account ends'] as const) test(`${end}: an older turn that may still answer is taken before a newer one that works, as everywhere else`, async () => {
  const s = await lost()
  await s.elsewhere()
  const works = await s.start({ pick: { source: SHARED, model: null, machine: s.desk.machineId } })
  assert.equal((await s.claim(s.desk))[0]?.id, works.id)
  const { db, outbox, clock } = s.platform
  const ends = {
    'its computer is removed': async () => assert.equal((await s.request('DELETE', `/api/machines/${s.desk.machineId}`, { headers: s.person.headers })).status, 204),
    'its account ends': async () => {
      const { rows: [row] } = await db.query<{ account: string }>('select sign_in as account from runs_runs where id = $1', [works.id])
      assert.ok(row?.account)
      await db.tx(tx => outbox.add(tx, 'machines.account.ended', 'ended', { account: row.account, accountId: s.person.accountId, machine: s.desk.machineId, state: 'signed_out', at: clock.now().toISOString() }))
      await outbox.drain()
    },
  }
  const lock = 'select id from runs_runs where id = $1 for update'
  const ending = await db.tx(async tx => {
    await tx.query(lock, [s.first.id])
    const going = ends[end]()
    await untilWaiting(s.platform, 1)
    await tx.query(`${lock} nowait`, [works.id])
    return { going }
  })
  await ending.going
  assert.deepEqual([(await s.row()).late, (await s.run(works.id)).state], [null, end === 'its account ends' ? 'failed' : 'queued'])
})

test('a build that lost contact takes no late answer', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const work = async (attempt: number) => ({ action: 'build', order: 'wor_1', key: 'WO-1', attempt, title: 'Add it', repository: REPO, from: null, account: (await s.keyOf(desk, 'claude')).id, proxy: null }) as WorkSpec
  const first = await s.start({ sessionId: 'wo-1', machineId: desk.machineId, prompt: 'Build it.', work: await work(1) })
  const [spec] = await s.claim(desk)
  await s.report(desk.token, first.id, spec!.leaseToken, [{ seq: 1, type: 'started' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.poll(desk, undefined, [first.id])
  await s.start({ sessionId: 'wo-1', machineId: desk.machineId, prompt: 'Build it.', work: await work(2) })
  assert.equal(await errorCode(await s.report(desk.token, first.id, spec!.leaseToken, [{ seq: 2, ...DONE }])), 'lease_lost')
  assert.equal((await s.platform.db.query<{ late: unknown }>('select late from runs_runs where id = $1', [first.id])).rows[0]?.late, null)
})

test('the files of a late answer are kept when the newer run is on another computer, and make no result of the job', async () => {
  const s = await lost()
  await s.elsewhere()
  const { status, body: { fileId } } = await s.upload('report.md', 'late report')
  assert.equal(status, 200)
  assert.equal((await s.say([{ seq: 2, ...DONE, files: [fileId] }])).status, 200)
  assert.deepEqual((await s.record()).late?.files, [{ fileId, path: 'report.md' }])
  assert.deepEqual([(await s.record())['files'], (await s.run(s.first.id)).files], [[], []])
  assert.equal((await s.request('GET', `/api/files/${fileId}`, { headers: s.person.headers })).status, 200)
  const draft = await lost()
  await draft.elsewhere()
  let checks = 0
  draft.runs.slidesReady(async () => void checks++)
  for (const path of ['deck.pptx', 'legan-check-deck.md']) assert.equal((await draft.upload(path, 'deck', { draft: '1' })).status, 200)
  assert.equal(checks, 0)
  assert.equal((await draft.platform.db.query<{ draft: unknown }>('select draft from runs_runs where id = $1', [draft.first.id])).rows[0]?.draft, null)
})

for (const draft of [false, true]) test(`no ${draft ? 'draft' : 'file'} is stored when the late lease closes just before it`, async () => {
  const s = await lost()
  await s.elsewhere()
  const { query } = s.platform.db
  let isClosed = false
  s.platform.db.query = (async (sql: string, params?: unknown[]) => {
    if (!isClosed && sql.includes("'uploading'")) {
      isClosed = true
      await query.call(s.platform.db, `update runs_runs set late = jsonb_set(late, '{lease}', 'null') where id = $1`, [s.first.id])
    }
    return query.call(s.platform.db, sql, params)
  }) as typeof query
  const { status, body } = await s.upload('report.md', 'late report', draft ? { draft: '1' } : {})
  s.platform.db.query = query
  assert.deepEqual([status, (body as unknown as { error?: { code: string } }).error?.code], [409, 'lease_lost'])
  assert.equal((await s.platform.db.query('select 1 from runs_artifacts where run_id = $1', [s.first.id])).rowCount, 0)
})

test('a file that a late answer lists twice is shown once', async () => {
  const s = await lost()
  await s.elsewhere()
  const { body: { fileId } } = await s.upload('report.md', 'late report')
  assert.equal((await s.say([{ seq: 2, ...DONE, files: [fileId, fileId] }])).status, 200)
  const { late } = await s.record()
  assert.deepEqual([late?.files, late?.missing], [[{ fileId, path: 'report.md' }], undefined])
})

test('no file of a late answer is kept once the newer run was given to the same computer, and the answer says so', async () => {
  const s = await lost()
  const newer = await s.again()
  assert.equal((await s.claim(s.desk))[0]?.id, newer.id)
  const { status, body } = await s.upload('report.md', 'mixed report')
  assert.deepEqual([status, body.sha256], [200, ''])
  assert.equal((await s.say([{ seq: 2, ...DONE, files: [body.fileId] }])).status, 200)
  const { late } = await s.record()
  assert.deepEqual([late?.text, late?.files, late?.missing], [LATE, [], true])
  assert.equal((await s.platform.db.query('select 1 from runs_artifacts where run_id = $1', [s.first.id])).rowCount, 0)
})

const day = (at: Date) => at.toISOString().slice(0, 10)
const count = (n: number) => ({ fresh: n, cached: 0, written: 0, output: n })

test('Router counts the cost and the tokens of a late answer once, on the day it arrived', async () => {
  const s = await lost()
  const { newer, lease } = await s.elsewhere()
  assert.equal((await s.report(s.laptop.token, newer.id, lease, [{ seq: 1, type: 'started', sessionId: 'agent-session-2' }, { seq: 2, type: 'done', text: 'Newer.', costUsd: 0.25, tokens: { total: { haiku: count(10) } } }])).status, 200)
  s.platform.clock.advance(DAY)
  const end = [{ seq: 2, ...DONE, costUsd: 0.5, tokens: { total: { haiku: count(7) } } }]
  for (let time = 0; time < 2; time++) assert.equal((await s.say(end)).status, 200)
  const today = day(s.platform.clock.now())
  const from = day(new Date(s.platform.clock.now().getTime() - 3 * DAY))
  const res = await s.request('GET', `/api/runs/tokens?from=${from}&days=7&zone=UTC`, { headers: s.person.headers })
  assert.equal(res.status, 200)
  const { rows } = (await res.json()) as { rows: { day: string; machine: MachineId; fresh: number }[] }
  assert.deepEqual(rows.filter(r => r.machine === s.desk.machineId).map(r => [r.day, r.fresh]), [[today, 7]])
  assert.deepEqual([(await s.run(s.first.id)).costUsd, (await s.run(newer.id)).costUsd], [0.5, 0.25])
})

test('the newer run of the same agent conversation keeps its own cost when the late answer brings its cost', async () => {
  const s = await lost()
  const next = await s.start({ sessionId: s.first.sessionId, issueId: s.issue, message: 'Go on', pick: { source: SHARED, model: null, machine: s.desk.machineId } })
  const [spec] = await s.claim(s.desk)
  assert.deepEqual([spec?.id, spec?.resumeSessionId], [next.id, 'agent-session-1'])
  await s.report(s.desk.token, next.id, spec!.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'done', text: 'Newer.', costUsd: 0.75 }])
  const before = (await s.run(next.id)).costUsd
  assert.equal((await s.say([{ seq: 2, ...DONE, costUsd: 0.5 }])).status, 200)
  assert.deepEqual([(await s.run(s.first.id)).costUsd, (await s.run(next.id)).costUsd], [0.5, before])
  assert.equal((await s.record()).late?.again, undefined)
})

test('the report and "run again" decide one after the other: the run is back, or its answer is late', async () => {
  for (const reportFirst of [true, false]) {
    const s = await lost()
    const report = async () => s.say([{ seq: 2, ...(reportFirst ? { type: 'text', text: 'Back.' } : DONE) }])
    const again = () => s.again().catch((error: unknown) => error)
    const answers = await inThisOrder(s.platform, tx => tx.query('select 1 from runs_runs where id = $1 for update', [s.first.id]), reportFirst ? [report, again] : [again, report])
    const [res, other] = (reportFirst ? answers : answers.toReversed()) as [Response, unknown]
    assert.equal(res.status, 200)
    assert.equal((await s.run(s.first.id)).state, reportFirst ? 'running' : 'lost')
    if (reportFirst) assert.equal((other as { code?: string }).code, 'session_busy')
    else assert.equal((await s.record()).late?.text, LATE)
  }
})

test('no part of a late answer is in the prompt of the next message, also when the newer run never began a conversation', async () => {
  for (const began of [true, false]) {
    const s = await lost()
    const { newer, lease } = await s.elsewhere()
    const { body: { fileId } } = await s.upload('late-report.md', LATE)
    assert.equal((await s.say([{ seq: 2, type: 'text', text: LATE }, { seq: 3, ...DONE, files: [fileId] }])).status, 200)
    await s.report(s.laptop.token, newer.id, lease, began ? [{ seq: 1, type: 'started', sessionId: 'agent-session-2' }, { seq: 2, type: 'done', text: 'Newer.' }] : [{ seq: 1, type: 'failed', error: 'No.' }])
    const next = await s.start({ sessionId: s.first.sessionId, issueId: s.issue, message: 'And now?', pick: { source: SHARED, model: null, machine: (began ? s.laptop : s.desk).machineId } })
    const { rows: [stored] } = await s.platform.db.query<Record<string, unknown>>('select * from runs_runs where id = $1', [next.id])
    const [spec] = await s.claim(began ? s.laptop : s.desk)
    assert.equal(spec?.id, next.id)
    assert.notEqual(spec?.resumeSessionId, 'agent-session-1')
    for (const whole of [JSON.stringify(stored), JSON.stringify(spec)]) for (const word of [LATE, 'late-report.md', fileId]) assert.ok(!whole.includes(word), word)
  }
})

test('a late answer keeps what the run read, so the text is known as text from outside', async () => {
  const s = await lost({}, { start: false })
  await s.platform.db.query('update runs_runs set read = $2 where id = $1', [s.first.id, JSON.stringify({ repository: REPO })])
  await s.elsewhere()
  const commit = 'b'.repeat(40)
  assert.equal((await s.say([{ seq: 1, type: 'started', sessionId: 'agent-session-1', read: { commit } }, { seq: 2, ...DONE }])).status, 200)
  assert.deepEqual((await s.record()).late?.read, { repository: REPO, commit })
})

test('only the hash of a late lease is stored, and neither the lease nor its hash is in a record', async () => {
  const s = await lost()
  await s.elsewhere()
  const hash = String((await s.row()).late?.['lease'])
  assert.match(hash, /^[0-9a-f]{64}$/)
  assert.equal((await s.say([{ seq: 2, ...DONE }])).status, 200)
  const kept = JSON.stringify([await s.row(), (await s.records.snapshot(s.person.accountId)).records])
  assert.ok(!kept.includes(s.lease))
  assert.ok(!JSON.stringify((await s.records.snapshot(s.person.accountId)).records).includes(hash))
})

test('a late answer and its files go when the workspace is erased', async t => {
  const s = await lost()
  await s.elsewhere()
  const { body: { fileId } } = await s.upload('report.md', 'late report')
  assert.equal((await s.say([{ seq: 2, ...DONE, files: [fileId] }])).status, 200)
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  await eraseAccount(s.platform, handles, s.person.accountId, { settleMs: 0, stopMs: 0 })
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 0)
  assert.deepEqual(await countAccount(s.platform, handles, s.person.accountId), { rows: {}, rawMails: 0 })
})
