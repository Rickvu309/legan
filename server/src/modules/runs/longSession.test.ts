import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, Stored } from '../../../../shared/index.ts'
import type { AccountId, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { newAccount, setup } from './testing/setup.ts'

const SESSION = 'ses-long'

async function long() {
  const s = await setup()
  const accountId: AccountId = newAccount()
  const { token } = await s.pair(accountId)
  const seqs = new Map<string, number>()
  const send = async (spec: RunSpec, events: object[]) => {
    for (let i = 0; i < events.length; i += 100) {
      const from = seqs.get(spec.id) ?? 0
      const batch = events.slice(i, i + 100).map((event, k) => ({ ...event, seq: from + k + 1 }))
      seqs.set(spec.id, from + batch.length)
      assert.equal((await s.report(token, spec.id, spec.leaseToken, batch)).status, 200)
    }
  }
  const begin = async (message: string, agentSession?: string) => {
    const run = await s.start(accountId, { sessionId: SESSION, message })
    const [spec] = await s.claim(token)
    assert.equal(spec?.id, run.id)
    await send(spec!, [{ type: 'started', ...(agentSession && { sessionId: agentSession }), model: 'sonnet' }])
    return spec!
  }
  const fill = () => {
    const old = Array.from({ length: 4000 }, (_, i) => ({ id: `run_old${i}`, state: 'failed', startedAt: '2026-12-01T00:00:00.000Z', agent: 'claude', error: 'x'.repeat(250) }))
    return s.platform.db.query('update runs_sessions set runs = $2::jsonb || runs where session_id = $1', [SESSION, JSON.stringify(old)])
  }
  const session = async () => (await s.record(accountId, 'agentSessions', SESSION)) as Stored<AgentSession> | null
  const kept = async () => (await s.platform.db.query<{ activities: AgentSession['activities'] }>('select activities from runs_sessions where session_id = $1', [SESSION])).rows[0]?.activities ?? []
  const refusals = () => s.platform.logs.filter(l => l['event'] === 'runs.session_record_refused').map(l => l['reason'])
  return { ...s, accountId, token, send, begin, fill, session, kept, refusals }
}

const steps = (n: number) => Array.from({ length: n }, (_, i) => [
  { type: 'step', id: `t${i}`, tool: 'Read', label: 'Đang đọc', detail: `hợp-đồng-${i}.md` },
  { type: 'stepDone', id: `t${i}`, ok: true, label: 'Đã đọc', detail: `hợp-đồng-${i}.md, 40 dòng` },
]).flat()

const done = (text: string) => ({ type: 'done', text, files: [] })
const reply = (n: number) => `Trả lời ${n}: ` + 'điều khoản thanh toán trong ba mươi ngày. '.repeat(3500) + `Hết phần ${n}.`
const lastRun = (session: Stored<AgentSession> | null) => session?.runs.at(-1)

test('a run with 10,000 step events shows as done with its answer, a second run in the session shows too, and the server keeps every step', { timeout: 120_000 }, async () => {
  const s = await long()
  const first = await s.begin('Đọc tất cả hợp đồng')
  await s.send(first, steps(5000))
  await s.send(first, [done('Tổng là 42.')])
  const after = await s.session()
  assert.deepEqual([lastRun(after)?.id, lastRun(after)?.state], [first.id, 'done'])
  assert.deepEqual([after?.activities[0]?.body, after?.activities.at(-1)?.body], ['Đọc tất cả hợp đồng', 'Tổng là 42.'])
  const line = after?.activities[1]?.action
  assert.match(line?.label ?? '', /^[\d,]+ earlier steps$/)
  assert.equal((line?.folded?.tools['Read'] ?? 0) + (after?.activities.filter(a => a.action && !a.action.folded).length ?? 0), 5000)
  assert.equal((await s.kept()).length, 5002)

  const second = await s.begin('Còn câu thứ hai?')
  assert.deepEqual([lastRun(await s.session())?.id, lastRun(await s.session())?.state], [second.id, 'running'])
  await s.send(second, [done('Đây là câu trả lời thứ hai.')])
  const both = await s.session()
  assert.deepEqual(both?.runs.map(r => r.state), ['done', 'done'])
  assert.deepEqual(both?.activities.filter(a => !a.action).map(a => a.body), ['Đọc tất cả hợp đồng', 'Tổng là 42.', 'Còn câu thứ hai?', 'Đây là câu trả lời thứ hai.'])
  assert.deepEqual(s.refusals(), [])
})

test('with long replies the page gets the old ones shortened, while channels read them whole and the server keeps them', { timeout: 120_000 }, async () => {
  const s = await long()
  for (let n = 1; n <= 5; n++) await s.send(await s.begin(`Câu ${n}`), [done(reply(n))])
  const shown = (await s.session())?.activities.filter(a => a.type === 'response') ?? []
  assert.equal(shown.length, 5)
  assert.match(shown[0]?.body ?? '', /shortened here/)
  assert.equal(shown[4]?.body, reply(5))
  assert.deepEqual((await s.kept()).filter(a => a.type === 'response').map(a => a.body), [1, 2, 3, 4, 5].map(reply))
  const told = (await s.outbox()).map(m => (m.payload as { runId: RunId }).runId)
  const texts = await Promise.all([...new Set(told)].map(async id => (await s.runs.get(s.accountId, id))?.text))
  assert.deepEqual(texts, [1, 2, 3, 4, 5].map(reply))
})

test('a follow-up on a fresh agent gets the earlier messages from the full list, also those the page no longer has', async () => {
  const s = await long()
  await s.send(await s.begin('Câu đầu'), [done('Số cần nhớ là 731.')])
  await s.records.mutate(s.accountId, 'server:runs', [{ mutationId: 'runs:test:trimmed', collection: 'agentSessions', id: SESSION, op: 'patch', data: { activities: [] } }])
  const next = await s.begin('Số đó là gì?')
  assert.match(next.prompt, /731/)
})

test('a session that was stuck shows how its run ended after the server starts again, once, and other sessions are left alone', { timeout: 120_000 }, async () => {
  const s = await long()
  const run = await s.begin('Đọc tất cả hợp đồng')
  const stuck = await s.session()
  await s.send(run, steps(5000))
  await s.send(run, [done('Tổng là 42.')])
  await s.records.mutate(s.accountId, 'server:runs', [{ mutationId: 'runs:test:stuck', collection: 'agentSessions', id: SESSION, op: 'patch', data: { activities: stuck?.activities, runs: stuck?.runs } }])
  assert.equal(lastRun(await s.session())?.state, 'running')
  const small = await s.start(s.accountId, { sessionId: 'ses-small' })
  const before = (await s.changes(s.accountId)).length
  await s.runs.sweep()
  assert.deepEqual([lastRun(await s.session())?.state, (await s.session())?.activities.at(-1)?.body], ['done', 'Tổng là 42.'])
  const changes = (await s.changes(s.accountId)).slice(before)
  assert.ok(changes.length > 0 && changes.every(c => c.id === SESSION || c.id === run.id), JSON.stringify([small.id, changes.map(c => c.id)]))
  await s.runs.sweep()
  assert.equal((await s.changes(s.accountId)).length, before + changes.length)
})

test('a session record that is refused all the same is written again in short, so the page still learns how the run ended', async () => {
  const s = await long()
  const run = await s.begin('Đọc hợp đồng')
  await s.fill()
  await s.send(run, [done('Tổng là 42.')])
  const session = await s.session()
  assert.deepEqual([lastRun(session)?.id, lastRun(session)?.state, session?.activities.at(-1)?.body], [run.id, 'done', 'Tổng là 42.'])
  assert.deepEqual(s.refusals(), ['too_large'])
})

test('a new request in a conversation that is too large for its record shows there at once in short, with its question', async () => {
  const s = await long()
  await s.send(await s.begin('Đọc hợp đồng'), [done('Tổng là 42.')])
  await s.fill()
  const run = await s.start(s.accountId, { sessionId: SESSION, message: 'Còn câu thứ hai?' })
  const session = await s.session()
  assert.deepEqual([lastRun(session)?.id, lastRun(session)?.state], [run.id, 'queued'])
  const asked = session?.activities.at(-1)
  assert.deepEqual([asked?.type, asked?.body, asked?.runId], ['prompt', 'Còn câu thứ hai?', run.id])
  assert.deepEqual(s.refusals(), ['too_large'])
})
