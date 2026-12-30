import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type RunId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { RUN_STOPPED_TOPIC, type RunStopped } from './chats.ts'
import { outsideBench } from './testing/grokOutside.ts'

const bench = () => outsideBench('claude')
type Bench = Awaited<ReturnType<typeof bench>>
const asker = (s: Bench, id: RunId) => s.runs.chats.asker(s.platform.db, s.person.accountId, id)
const claude = (more: Partial<StartInput> = {}): Partial<StartInput> => ({ pick: { agent: 'claude' }, ...more })

test('a run says who asked, whether it works, and whether every run of its chat came from a person in the app', async () => {
  const s = await bench()
  const run = await s.start(claude({ sessionId: 'talk', requestId: 'one', message: 'Compare them' }))
  assert.deepEqual(await asker(s, run.id), { person: s.person.accountId, sessionId: 'talk', requestId: 'one', projectId: null, message: 'Compare them', source: (await s.run(run.id)).choice?.source, chosen: [], works: false, byHand: true })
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

test('an account that ended on its plan limit is at its limit until the time it said, or until it worked again', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000)
  const run = await s.start(claude())
  const source = (await s.run(run.id)).choice?.source ?? ''
  const limit = (now = s.platform.clock.now()) => s.runs.chats.limit(s.platform.db, s.person.accountId, source, now)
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
