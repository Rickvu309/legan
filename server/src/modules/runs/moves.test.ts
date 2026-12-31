import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { HttpError, type RunId } from '../../platform/index.ts'
import { newAccount } from './testing/setup.ts'
import { bench, SHARED, type Paired } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof bench>>
const to = ({ machineId }: Paired, more: object = {}) => ({ pick: { source: SHARED, machine: machineId, ...more } as SourcePick })

async function working(more: Parameters<Bench['start']>[0] = {}) {
  const s = await bench({ router: true })
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const run = await s.start({ sessionId: 'talk', pick: { source: SHARED, machine: desk.machineId }, ...more })
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, run.id)
  const says = (text: string) => s.report(desk.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'text', text }])
  const ends = (last: object, seq = 3) => s.report(desk.token, run.id, spec!.leaseToken, [{ seq, ...last }])
  const move = (at: Paired = laptop, extra: object = {}, id: string = run.id) => s.post(`/api/runs/${id}/move`, to(at, extra))
  const cancel = () => s.post(`/api/runs/${run.id}/move/cancel`, {})
  const all = async () => (await s.platform.db.query<{ id: RunId; state: string; machine: string | null }>('select id, state, coalesce(claimed_by, machine_id) as machine from runs_runs order by n')).rows
  const next = async () => {
    const found = (await s.run(run.id)).moving?.next
    assert.ok(found)
    return s.run(found)
  }
  return { s, desk, laptop, run, spec: spec!, says, ends, move, cancel, all, next }
}

test('work that runs moves: it stops where it is, and goes on elsewhere from what it wrote', async () => {
  const { s, desk, laptop, run, says, ends, move, all, next } = await working()
  await says('The first half of the answer.')
  const asked = await move()
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  assert.deepEqual([asked.body.run.state, asked.body.run.moving?.state, asked.body.run.moving?.computer], ['stopping', 'stopping', 'Laptop'])
  await s.outbox()
  assert.equal((await all()).length, 1)
  assert.deepEqual((await s.poll(desk, undefined, [run.id])).map(command => command.type), ['stop'])
  await ends({ type: 'stopped' })
  await s.outbox()
  const [old, started] = [await s.run(run.id), await next()]
  assert.deepEqual([old.state, old.moving?.state, started.state, started.sessionId], ['stopped', 'moved', 'queued', 'talk'])
  assert.deepEqual(await s.claim(desk), [])
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.id, started.id)
  assert.match(spec!.prompt, /<begun_answer>\nThe first half of the answer\.\n<\/begun_answer>/)
  assert.equal(spec!.resumeSessionId ?? null, null)
  assert.equal((await all()).length, 2)
})

test('pressing twice moves once, and a press after the move answers with the work that went on', async () => {
  const { s, run, ends, move, all, next } = await working()
  await Promise.all([move(), move()])
  assert.equal((await move()).status, 200)
  await ends({ type: 'stopped' }, 1)
  await Promise.all([s.outbox(), s.outbox()])
  const again = await move()
  assert.equal(again.body.run.id, (await next()).id)
  assert.notEqual(again.body.run.id, run.id)
  assert.equal((await all()).length, 2)
})

for (const [does, events] of [['ran a command', [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'step', id: 'one', tool: 'Bash', label: 'Ran a command', detail: 'send-mail' }]], ['did nothing that Legan saw', []]] as const) {
  test(`the next agent hears that the work moved, and to check first, also when the one before ${does} and wrote no text`, async () => {
    const { s, desk, laptop, run, spec, move } = await working()
    if (events.length) await s.report(desk.token, run.id, spec.leaseToken, [...events])
    await move()
    await s.report(desk.token, run.id, spec.leaseToken, [{ seq: events.length + 1, type: 'stopped' }])
    await s.outbox()
    const [next] = await s.claim(laptop)
    assert.match(next!.prompt, /This request moved here from another computer while an agent was working on it\. Its own notes and its steps did not come along\. If it may have sent, posted or changed something outside this folder, check before you do it again\./)
    assert.doesNotMatch(next!.prompt, /begun_answer|Go on from there/)
  })
}

test('another agent can take it over in the same step', async () => {
  const { laptop, s, says, ends, move } = await working()
  await says('Half.')
  assert.equal((await move(laptop, { source: null, agent: 'codex', chosen: true })).status, 200)
  await ends({ type: 'stopped' })
  await s.outbox()
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.agent, 'codex')
  assert.match(spec!.prompt, /Half\./)
})

test('work that ends before the stop keeps its answer, and nothing moves', async () => {
  const { s, run, says, ends, move, all } = await working()
  await says('All of it.')
  await move()
  await ends({ type: 'done', text: 'All of it.' })
  await s.outbox()
  const now = await s.run(run.id)
  assert.deepEqual([now.state, now.moving?.state, now.text, (await all()).length], ['done', 'finished', 'All of it.', 1])
})

test('a move can be canceled until the computer has been told to stop', async () => {
  const { s, desk, run, ends, move, cancel } = await working()
  await move()
  assert.equal((await cancel()).status, 200)
  assert.equal((await cancel()).status, 200)
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).stopRequested], ['running', false])
  assert.deepEqual(await s.poll(desk, undefined, [run.id]), [])
  await move()
  await s.poll(desk, undefined, [run.id])
  const late = await cancel()
  assert.deepEqual([late.status, late.body.error?.code], [409, 'too_late'])
  await ends({ type: 'stopped' }, 1)
  await s.outbox()
  assert.equal((await s.run(run.id)).moving?.state, 'moved')
})

test('Stop while it moves ends it: nothing starts elsewhere', async () => {
  const { s, run, ends, move, all } = await working()
  await move()
  assert.equal((await s.post(`/api/runs/${run.id}/stop`, {})).status, 200)
  await ends({ type: 'stopped' }, 1)
  await s.outbox()
  assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).moving?.state, (await all()).length], ['stopped', 'canceled', 1])
})

test('Stop after the computer stopped and before the next work started ends it too', async () => {
  const { s, run, ends, move, all } = await working()
  await move()
  await ends({ type: 'stopped' }, 1)
  assert.equal((await s.run(run.id)).moving?.state, 'starting')
  assert.equal((await s.post(`/api/runs/${run.id}/stop`, {})).status, 200)
  await s.outbox()
  assert.deepEqual([(await s.run(run.id)).moving?.state, (await all()).length], ['canceled', 1])
})

test('Stop on the work that moved away stops the work that went on', async () => {
  const { s, run, ends, move, next } = await working()
  await move()
  await ends({ type: 'stopped' }, 1)
  await s.outbox()
  await s.post(`/api/runs/${run.id}/stop`, {})
  assert.equal((await next()).state, 'stopped')
})

test('a stop of work that moved away is judged for the work that went on, and tells that this was stopped', async () => {
  const { s, run, ends, move, next } = await working()
  await move()
  await ends({ type: 'stopped' }, 1)
  await s.outbox()
  const { id } = await next()
  const account = s.person.accountId
  const looks: unknown[] = []
  const still = async (_tx: unknown, about: Readonly<Record<string, readonly string[]>> = {}) => {
    looks.push(about)
    if (about['runs']?.includes(id)) throw new HttpError(404, 'not_found', 'Nothing is here.')
  }
  await assert.rejects(s.runs.stop(account, run.id, { still }), { code: 'not_found' })
  assert.deepEqual([looks, (await next()).state], [[{ runs: [run.id] }, { runs: [id] }], 'queued'])
  const told: unknown[] = []
  const answer = await s.runs.stop(account, run.id, { done: async (_tx, touched) => void told.push(...touched.map(one => [one.id, one.before !== null && one.after > one.before])) })
  assert.deepEqual([answer?.id, told, (await next()).state], [run.id, [[id, true]], 'stopped'])
})

test('a second place is refused while it moves, and the place it is at is no place to move to', async () => {
  const { s, desk, move, all } = await working()
  const third = await s.computer('Third')
  const there = await move(desk)
  assert.deepEqual([there.status, there.body.error?.code], [409, 'works_there'])
  await move()
  const other = await move(third)
  assert.deepEqual([other.status, other.body.error?.code, other.body.error?.message], [409, 'already_moving', 'This is already moving to Laptop. Cancel that first.'])
  assert.equal((await all()).length, 1)
})

test('a message while it moves is refused as it is while it works', async () => {
  const { s, ends, move } = await working()
  await move()
  await assert.rejects(s.start({ sessionId: 'talk', message: 'And?' }), { status: 409 })
  await ends({ type: 'stopped' }, 1)
  await assert.rejects(s.start({ sessionId: 'talk', message: 'And?' }), { status: 409 })
  await s.outbox()
  await assert.rejects(s.start({ sessionId: 'talk', message: 'And?' }), { status: 409 })
})

test('a computer that went away loses its work at once, and is refused when it comes back', async () => {
  const { s, desk, laptop, run, says, ends, move, all } = await working()
  await says('Half.')
  s.platform.clock.advance(5 * 60_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'lost')
  await s.poll(laptop)
  const asked = await move()
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  await s.outbox()
  const back = await ends({ type: 'done', text: 'I went on alone.' })
  assert.notEqual(back.status, 200)
  assert.deepEqual((await s.poll(desk, undefined, [run.id])).map(command => command.type), ['stop'])
  assert.deepEqual((await all()).map(row => row.state), ['stopped', 'queued'])
  const [spec] = await s.claim(laptop)
  assert.match(spec!.prompt, /Half\./)
  assert.doesNotMatch(spec!.prompt, /I went on alone/)
})

test('a computer that goes away after the press is not waited for', async () => {
  const { s, laptop, run, ends, move, all } = await working()
  await move()
  s.platform.clock.advance(5 * 60_000)
  await s.runs.sweep()
  await s.outbox()
  assert.equal((await s.run(run.id)).moving?.state, 'moved')
  assert.notEqual((await ends({ type: 'done', text: 'Late.' }, 1)).status, 200)
  assert.equal((await all()).length, 2)
  assert.equal((await s.claim(laptop)).length, 1)
})

test('a place that can’t take it is refused before anything stops', async () => {
  const { s, laptop, run, move } = await working()
  s.platform.clock.advance(5 * 60_000)
  await s.poll(await s.computer('Other'))
  const off = await move(laptop)
  assert.equal(off.status, 409, JSON.stringify(off.body))
  assert.equal((await s.run(run.id)).moving ?? null, null)
})

test('a place that is gone when the next work should start leaves the work ended with the reason', async () => {
  const { s, laptop, run, ends, move, all } = await working()
  await move()
  assert.ok((await s.request('DELETE', `/api/machines/${laptop.machineId}`, { headers: s.person.headers })).ok)
  await ends({ type: 'stopped' }, 1)
  await s.outbox()
  const now = await s.run(run.id)
  const rows = await all()
  assert.ok(now.moving?.state === 'refused' ? now.moving.text : rows.length === 2, JSON.stringify([now, rows]))
})

test('only the person who started it moves it', async () => {
  const { s, laptop, run } = await working()
  const stranger = newAccount()
  await s.platform.db.query('update runs_runs set started_by = $2 where id = $1', [run.id, stranger])
  const res = await s.post(`/api/runs/${run.id}/move`, to(laptop))
  assert.ok([403, 404].includes(res.status), `${res.status}`)
  assert.equal((await s.run(run.id)).state, 'running')
})
