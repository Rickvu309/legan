import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asGrok, GROK, grokBench, putIssue } from './testing/grok.ts'

const DESCRIPTION = 'Compare the three offers for the office.'
const TALK = 'b5a0c2d4-0000-4000-8000-000000000001'

async function promptAfterStop(agent: 'claude' | typeof GROK, events: object[]): Promise<string> {
  const s = await grokBench({ router: false })
  const desk = await s.computer('Desk')
  await putIssue(s, 'MKT-1', { description: DESCRIPTION })
  const about = { sessionId: 'talk', issueId: 'MKT-1' }
  const { id } = await s.start(about)
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, id)
  assert.match(spec.prompt, new RegExp(DESCRIPTION))
  if (agent === GROK) await asGrok(s.platform.db, id)
  const all = [{ type: 'started', sessionId: TALK }, ...events, { type: 'stopped' }].map((event, i) => ({ seq: i + 1, ...event }))
  assert.equal((await s.report(desk.token, id, spec.leaseToken, all)).status, 200)
  assert.equal((await s.run(id)).state, 'stopped')
  const next = await s.start({ ...about, message: 'Go on', agent })
  const { rows } = await s.platform.db.query<{ prompt: string; resume: string | null }>('select prompt, resume_session_id as resume from runs_runs where id = $1', [next.id])
  assert.equal(rows[0]?.resume, TALK, 'the next run goes on with the same conversation')
  return rows[0].prompt
}

test('a stopped run of Grok Build that only named its conversation counts as one that read nothing', async () => {
  assert.match(await promptAfterStop(GROK, []), new RegExp(DESCRIPTION))
  assert.doesNotMatch(await promptAfterStop('claude', []), new RegExp(DESCRIPTION), 'Claude Code names its conversation once it has read the request')
})

for (const [what, event] of [
  ['wrote text', { type: 'text', text: 'I read the offers.' }],
  ['took a step', { type: 'step', id: 'step-1', tool: 'Read', label: 'Read', detail: 'offers.txt' }],
] as const) test(`a stopped run of Grok Build that ${what} has read the request, so the next one doesn’t repeat it`, async () => {
  assert.doesNotMatch(await promptAfterStop(GROK, [event]), new RegExp(DESCRIPTION))
})

test('a run of Grok Build that stops at a limit without a time shows a limit and no time', async () => {
  for (const limit of [undefined, {}, { window: 'monthly' }, { window: 'monthly', resetsAt: null }, { resetsAt: 'soon' }]) {
    const s = await grokBench()
    const desk = await s.computer('Desk')
    const { id } = await s.start()
    const [spec] = await s.claim(desk)
    assert.ok(spec)
    await asGrok(s.platform.db, id)
    await s.finish(desk, id, spec.leaseToken, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', ...(limit && { limit }) })
    const run = await s.run(id)
    assert.deepEqual([run.state, run.reason, run.agent], ['failed', 'plan_limit', GROK])
    assert.ok(run.limit)
    assert.equal(run.limit.resetsAt, undefined, JSON.stringify(limit))
  }
})

const SENTENCE = 'Grok Build can’t go on with this work.'

async function failedWith(last: object) {
  const s = await grokBench()
  const desk = await s.computer('Desk')
  const { id } = await s.start()
  const [spec] = await s.claim(desk)
  assert.ok(spec)
  await asGrok(s.platform.db, id)
  const answer = await s.report(desk.token, id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: TALK }, { seq: 2, type: 'failed', ...last }])
  assert.equal(answer.status, 200)
  const { state, agent, reason, error } = await s.run(id)
  assert.deepEqual([state, agent], ['failed', GROK])
  return { reason, error }
}

for (const reason of ['model', 'conversation_too_long', 'source_unreachable']) test(`a run of Grok Build that failed with ${reason} keeps that reason and the sentence sent with it`, async () => {
  assert.deepEqual(await failedWith({ reason, error: SENTENCE }), { reason, error: SENTENCE })
})

test('a reason that only a newer Legan on the computer knows still ends the run, with the sentence sent with it', async () => {
  assert.deepEqual(await failedWith({ reason: 'not_known_here_yet', error: SENTENCE }), { reason: 'not_known_here_yet', error: SENTENCE })
})

for (const [what, reason] of [
  ['is one letter too long', 'a'.repeat(33)],
  ['has other signs', 'Model gone!'],
  ['isn’t a word', 7],
] as const) test(`a reason that ${what} is dropped, and the run still ends with the sentence sent with it`, async () => {
  assert.deepEqual(await failedWith({ reason, error: SENTENCE }), { reason: null, error: SENTENCE })
})

test('a run of Grok Build that failed without a sentence says that the run failed', async () => {
  for (const error of [undefined, '']) assert.deepEqual(await failedWith({ reason: 'model', error }), { reason: 'model', error: 'The run failed.' })
})
