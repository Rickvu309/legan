import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type RunId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { RUN_STOPPED_TOPIC, type RunStopped } from './chats.ts'
import { outsideBench } from './testing/grokOutside.ts'
import { newAccount } from './testing/setup.ts'

const bench = () => outsideBench('claude')
type Bench = Awaited<ReturnType<typeof bench>>
const asker = (s: Bench, id: RunId) => s.runs.chats.asker(s.platform.db, s.person.accountId, id)
const claude = (more: Partial<StartInput> = {}): Partial<StartInput> => ({ pick: { agent: 'claude' }, ...more })

test('a run says who asked, whether it works, and whether every run of its chat came from a person in the app', async () => {
  const s = await bench()
  const run = await s.start(claude({ sessionId: 'talk', requestId: 'one', message: 'Compare them' }))
  assert.deepEqual(await asker(s, run.id), { person: s.person.accountId, sessionId: 'talk', requestId: 'one', projectId: null, message: 'Compare them', source: (await s.run(run.id)).choice?.source, account: null, mark: {}, chosen: [], works: false, byHand: true, writtenBy: null, writerRun: null })
  const [spec] = await s.beat()
  assert.equal((await asker(s, run.id))?.works, true)
  await s.runs.stop(s.person.accountId, run.id)
  assert.equal((await asker(s, run.id))?.works, false)
  assert.equal(spec?.id, run.id)
  assert.equal(await asker(s, newId('run') as RunId), null)
  await s.issue('MAIL')
  const mail = await s.start(claude({ sessionId: 'mail', kind: 'message', issueId: 'MAIL' }))
  await s.runs.stop(s.person.accountId, mail.id)
  assert.equal((await asker(s, (await s.start(claude({ sessionId: 'mail' }))).id))?.byHand, false)
  assert.equal((await asker(s, (await s.start(claude({ factory: { record: null } }))).id))?.byHand, false)
})

test('the newest run of a chat goes on while it waits, works or asks, and not when it ended', async () => {
  const s = await bench()
  const now = async () => {
    const found = (await s.runs.chats.newest(s.platform.db, s.person.accountId, ['talk', 'nothing'])).get('talk')
    return [found?.state, found?.goesOn]
  }
  await s.start(claude({ sessionId: 'talk' }))
  assert.deepEqual(await now(), ['queued', true])
  const [spec] = await s.beat()
  assert.deepEqual(await now(), ['running', true])
  await s.end(spec!, { type: 'question', text: 'Which one?' })
  assert.deepEqual(await now(), ['waiting_input', true])
  await s.start(claude({ sessionId: 'talk' }))
  const [next] = await s.beat()
  await s.end(next!)
  assert.deepEqual(await now(), ['done', false])
})

test('the files of a chat are those it was given and those it made, also in the run that works now', async () => {
  const s = await bench()
  const given = await s.file('plan.md')
  const run = await s.start(claude({ sessionId: 'talk', inputs: [given] }))
  const [spec] = await s.beat()
  const form = new FormData()
  form.set('leaseToken', spec!.leaseToken)
  form.set('path', 'result.md')
  form.set('file', new Blob(['Result']), 'result.md')
  const sent = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.desk.token}` }, body: form })
  assert.equal(sent.status, 200)
  const { fileId } = await sent.json() as { fileId: string }
  assert.deepEqual((await s.runs.chats.files(s.platform.db, s.person.accountId, run.id)).map(file => [file.fileId, file.path]), [[given.fileId, given.path], [fileId, 'result.md']])
})

test('the file of a document and the text copy of that file both name the document', async () => {
  const s = await bench()
  const [own, copy, other] = [await s.file('lease.docx'), await s.file('lease.docx.txt'), await s.file('plan.txt')]
  const run = await s.start(claude({ sessionId: 'talk', inputs: [{ ...own, document: 'DOC' }, copy, other] }))
  assert.deepEqual((await s.runs.chats.files(s.platform.db, s.person.accountId, run.id)).map(file => [file.path, file.document]), [['inputs/lease.docx', 'DOC'], ['inputs/lease.docx.txt', 'DOC'], ['inputs/plan.txt', undefined]])
})

test('work that was stopped or that no computer took doesn’t end the plan limit of its account', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  const run = await s.start(claude())
  const source = (await s.run(run.id)).choice?.source ?? ''
  await s.end((await s.beat())[0]!, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { resetsAt } })
  const ended = (id: string, state: string, by: string | null) => s.platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, claimed_by, source, created_at, ended_at)
     values ($1, $2, 'other', 'claude', '', '', '[]', '', $3, $4, $5, $6, $6::timestamptz + interval '1 minute')`, [id, s.person.accountId, state, by, source, s.platform.clock.now()])
  const limit = async () => (await s.runs.chats.limit(s.platform.db, s.person.accountId, source, null, s.platform.clock.now()))?.resetsAt ?? null
  await ended('run_stopped', 'stopped', 'mach_other')
  assert.equal(await limit(), resetsAt)
  await ended('run_nowhere', 'failed', null)
  assert.equal(await limit(), resetsAt)
  await ended('run_worked', 'done', 'mach_other')
  assert.equal(await limit(), null)
})

test('an account that ended on its plan limit is at its limit until the time it said, or until it worked again', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000)
  const run = await s.start(claude())
  const source = (await s.run(run.id)).choice?.source ?? ''
  const limit = (now = s.platform.clock.now()) => s.runs.chats.limit(s.platform.db, s.person.accountId, source, null, now)
  const [spec] = await s.beat()
  assert.equal(await limit(), null)
  await s.end(spec!, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: resetsAt.toISOString() } })
  assert.deepEqual(await limit(), { window: 'five_hour', resetsAt: resetsAt.toISOString() })
  assert.equal(await limit(resetsAt), null)
  s.platform.clock.advance(1000)
  await s.start(claude())
  const [next] = await s.beat()
  await s.end(next!)
  assert.equal(await limit(), null)
})

test('a limit of one model stops only that model, and one behind it still stops every model', async () => {
  const s = await bench()
  const run = await s.start(claude())
  const source = (await s.run(run.id)).choice?.source ?? ''
  await s.end((await s.beat())[0]!)
  const at = (hours: number) => new Date(s.platform.clock.now().getTime() + hours * 3_600_000)
  let n = 0
  const ended = (model: string | null, window: string | null, hours = 1) => s.platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, claimed_by, source, agent_model, reason, plan_limit, created_at, ended_at)
     values ($1, $2, 'other', 'claude', '', '', '[]', '', $3, 'mach_other', $4, $5, $6, $7, $8, $8)`,
    [`run_${++n}`, s.person.accountId, window ? 'failed' : 'done', source, model, window && 'plan_limit', window && JSON.stringify({ window, resetsAt: at(hours).toISOString() }), new Date(s.platform.clock.now().getTime() + n * 1000)])
  const windows = async () => Promise.all((['claude-sonnet-5-6', 'claude-opus-5-6', null, 'every model'] as const).map(async model =>
    (await s.runs.chats.limit(s.platform.db, s.person.accountId, source, model, s.platform.clock.now()))?.window ?? null))
  await ended('claude-opus-5-6', 'seven_day_opus', 48)
  assert.deepEqual(await windows(), [null, 'seven_day_opus', 'seven_day_opus', null])
  await ended('claude-sonnet-5-6', null)
  assert.deepEqual(await windows(), [null, 'seven_day_opus', null, null])
  await ended('claude-sonnet-5-6', 'five_hour')
  await ended('claude-opus-5-6', 'seven_day_opus', 48)
  assert.deepEqual(await windows(), ['five_hour', 'seven_day_opus', 'seven_day_opus', 'five_hour'])
  await ended(null, null)
  assert.deepEqual(await windows(), [null, 'seven_day_opus', null, null])
  await ended('claude-opus-5-6', null)
  assert.deepEqual(await windows(), [null, null, null, null])
})

test('an account that worked long ago is not looked for among all runs', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  const run = await s.start(claude())
  const source = (await s.run(run.id)).choice?.source ?? ''
  const [spec] = await s.beat()
  await s.end(spec!, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { resetsAt } })
  const later = (from: number, to: number) => s.platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, claimed_by, source, created_at, ended_at)
     select 'run_' || n, $1, 'other', 'claude', '', '', '[]', '', 'done', 'mach_other', 'another', $2, $2::timestamptz + n * interval '1 second' from generate_series($3::int, $4::int) n`,
    [s.person.accountId, s.platform.clock.now(), from, to])
  const limit = async () => (await s.runs.chats.limit(s.platform.db, s.person.accountId, source, null, s.platform.clock.now()))?.resetsAt ?? null
  await later(1, 499)
  assert.equal(await limit(), resetsAt)
  await later(500, 500)
  assert.equal(await limit(), null)
})

test('the files of a chat leave out those of later runs, of runs that no longer count, and of another workspace', async () => {
  const s = await bench()
  const names = async (id: RunId, account = s.person.accountId) => (await s.runs.chats.files(s.platform.db, account, id)).map(file => file.path)
  const [one, two, three] = [await s.file('one.md'), await s.file('two.md'), await s.file('three.md')]
  const ids: RunId[] = []
  for (const file of [one, two, three]) {
    const run = await s.start(claude({ sessionId: 'talk', inputs: [file] }))
    ids.push(run.id)
    await s.end((await s.beat())[0]!)
  }
  assert.deepEqual(await names(ids[1]!), ['inputs/one.md', 'inputs/two.md'])
  await s.platform.db.query('update runs_runs set without = array[$2] where id = $1', [ids[1], ids[0]])
  assert.deepEqual(await names(ids[1]!), ['inputs/two.md'])
  await s.platform.db.query("insert into runs_artifacts values ($1, 'made.md', 'x', $2, now())", [ids[1], one.fileId])
  assert.deepEqual([await names(ids[1]!), await names(ids[1]!, newAccount())], [['inputs/two.md', 'made.md'], []])
})

test('a stop says so once, together with the stop', async () => {
  const s = await bench()
  const heard: RunStopped[] = []
  s.platform.outbox.on<RunStopped>(RUN_STOPPED_TOPIC, async ({ payload }) => void heard.push(payload))
  const run = await s.start(claude({ sessionId: 'talk' }))
  await s.beat()
  for (let i = 0; i < 2; i++) await s.runs.stop(s.person.accountId, run.id)
  await s.platform.outbox.drain()
  assert.deepEqual(heard, [{ runId: run.id, accountId: s.person.accountId, sessionId: 'talk' }])
})
