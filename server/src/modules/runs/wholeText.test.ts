import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunView } from './index.ts'
import { bench, REPO, type Paired } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof bench>>
type Json = Record<string, unknown>

const HALF = '\ud83d'
const KINDS = { 'half a character': ['Tìm a\ud83d', 'Tìm a\ufffd'], 'a NUL': ['Tìm\0 a', 'Tìm a'] } as const
const BRANCH = 'legan/wo-1-attempt-1'

const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]) : []
const assertWhole = (value: unknown) => assert.deepEqual(strings(value).filter(text => !text.isWellFormed() || text.includes('\0')), [])

async function take(s: Bench, desk: Paired, run: Pick<RunView, 'id'>) {
  const spec = (await s.claim(desk)).find(one => one.id === run.id)
  assert.ok(spec)
  return (events: Json[]) => s.report(desk.token, spec.id, spec.leaseToken, events.map((event, i) => ({ seq: i + 1, ...event })))
}

async function read(s: Bench, id: string) {
  const [shown, page] = await Promise.all([s.request('GET', `/api/runs/${id}`, { headers: s.person.headers }), s.request('GET', `/api/runs/${id}/events`, { headers: s.person.headers })])
  assert.deepEqual([shown.status, page.status], [200, 200])
  const { run } = (await shown.json()) as { run: RunView }
  const { events } = (await page.json()) as { events: Json[] }
  const records = (await s.records.snapshot(s.person.accountId)).records
  for (const seen of [run, events, records]) assertWhole(seen)
  return { run, events }
}

for (const [kind, [sent, kept]] of Object.entries(KINDS)) {
  test(`a job’s steps and its answer are stored whole with ${kind} in a step, in the answer and in a field name`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    const cases: Record<string, Json[]> = {
      step: [{ type: 'step', id: 's1', tool: 'Grep', label: sent, detail: sent }, { type: 'stepDone', id: 's1', ok: true, label: sent }, { type: 'done', text: 'Xong.' }],
      parts: [{ type: 'textDelta', id: 't1', text: sent }, { type: 'plan', items: [{ text: sent, state: 'pending' }] }, { type: 'done', text: 'Xong.' }],
      answer: [{ type: 'done', text: sent }],
      field: [{ type: 'text', text: 'Đang đọc', more: { [sent]: sent } }, { type: 'done', text: 'Xong.' }],
    }
    for (const [name, events] of Object.entries(cases)) {
      const started = await s.start({ sessionId: `ses-${name}` })
      const report = await take(s, desk, started)
      assert.equal((await report([{ type: 'started' }, ...events])).status, 200, name)
      const { run, events: page } = await read(s, started.id)
      assert.deepEqual([run.state, run.text, page.length], ['done', name === 'answer' ? kept : 'Xong.', events.length + 1], name)
      if (name !== 'answer') assert.ok(strings(page).includes(kept), name)
    }
  })

  test(`a question with choices keeps its choices with ${kind} in it`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    const started = await s.start({ factory: { record: null } })
    const report = await take(s, desk, started)
    assert.equal((await report([{ type: 'started' }, { type: 'question', text: `Which one ${sent}? || ${sent} || Two` }])).status, 200)
    const { run, events } = await read(s, started.id)
    assert.equal(run.state, 'waiting_input')
    assert.deepEqual(events.at(-1)?.['data'] ?? events.at(-1), { ...(events.at(-1)?.['data'] ?? events.at(-1)) as Json, text: `Which one ${kept}?`, choices: [kept, 'Two'] })
  })

  test(`a build’s evidence is kept with ${kind} in it`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    const account = (await s.machines.signIns(s.platform.db, s.person.accountId, desk.machineId)).find(one => one.agent === 'claude')?.id ?? ''
    const started = await s.start({
      title: 'WO-1', prompt: 'Build it.', agent: 'claude', model: 'haiku', machineId: desk.machineId, pick: { source: `${account}/1`, model: 'haiku', machine: desk.machineId },
      work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account, proxy: null },
    })
    const report = await take(s, desk, started)
    const evidence = { repository: REPO, base: 'a'.repeat(40), head: 'b'.repeat(40), branch: BRANCH, files: [{ path: sent, change: 'added', added: 1, removed: 0 }], patch: null, patchTruncated: false, redacted: false, checks: [{ name: sent, command: sent, status: 'failed', exitCode: 1, durationMs: 1, log: null, reason: sent }] }
    assert.equal((await report([{ type: 'started' }, { type: 'done', text: sent, files: [], evidence }])).status, 200)
    const { run } = await read(s, started.id)
    assert.deepEqual([run.state, run.text, run.evidence?.files[0]?.path, run.evidence?.checks[0]?.name, run.evidence?.checks[0]?.reason], ['done', kept, kept, kept, kept])
  })

  test(`the first message, its title and an answer are stored whole with ${kind} in them`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    const first = await s.post('/api/runs', { sessionId: 'ses-1', title: sent, message: sent })
    assert.equal(first.status, 200)
    assert.equal((await read(s, first.body.run.id)).run.message, kept)
    assert.equal((await s.record(s.person.accountId, 'agentSessions', 'ses-1'))?.['title'], kept)
    const report = await take(s, desk, first.body.run)
    assert.equal((await report([{ type: 'started' }, { type: 'question', text: 'Which year?' }])).status, 200)
    const answered = await s.post(`/api/runs/${first.body.run.id}/answer`, { text: sent })
    assert.equal(answered.status, 200)
    assert.equal((await read(s, answered.body.run.id)).run.message, kept)
  })
}

test('a message or an answer of nothing but NULs is refused as empty, and a choice with one is answered', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const empty = await s.post('/api/runs', { sessionId: 'ses-1', message: '\0\0' })
  assert.deepEqual([empty.status, empty.body.error?.code], [400, 'message_required'])
  const run = await s.start()
  const report = await take(s, desk, run)
  assert.equal((await report([{ type: 'started' }, { type: 'question', text: 'Which year?' }])).status, 200)
  const answered = await s.post(`/api/runs/${run.id}/answer`, { text: '\0 \0' })
  assert.deepEqual([answered.status, answered.body.error?.code], [400, 'invalid_request'])
  assert.equal((await s.post('/api/runs/resolve', { kind: 'build', repository: `${HALF}\0` })).status, 200)
})

test('an answer, a question, a choice and an error that are only half a character are stored whole', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const cases: Record<string, [Json, (run: RunView) => unknown]> = {
    answer: [{ type: 'done', text: HALF }, run => run.text],
    question: [{ type: 'question', text: HALF }, run => run.question],
    choice: [{ type: 'question', text: `${HALF} || ${HALF} || Two` }, run => run.question],
    error: [{ type: 'failed', error: HALF }, run => run.error],
  }
  for (const [name, [end, said]] of Object.entries(cases)) {
    const started = await s.start({ sessionId: `ses-${name}`, ...(name === 'choice' && { factory: { record: null } }) })
    const report = await take(s, desk, started)
    assert.equal((await report([{ type: 'started' }, end])).status, 200, name)
    assert.equal(said((await read(s, started.id)).run), '\ufffd', name)
  }
})
