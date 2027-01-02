import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { HttpError, type RunId } from '../../platform/index.ts'
import { movedAnswer } from './moveContext.ts'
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
  assert.deepEqual([now.state, now.stopRequested, now.moving?.state, now.text, (await all()).length], ['done', false, 'finished', 'All of it.', 1])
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

for (const offered of [false, true]) test(`the chosen computer leaves ${offered ? 'before confirming pickup' : 'before pickup'} and Try again keeps the partial answer`, async () => {
  const { s, desk, laptop, says, move, ends, next } = await working()
  await says('First part')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  assert.equal((await next()).state, 'queued')
  if (offered) assert.equal((await s.claim(laptop))[0]?.id, (await next()).id)
  assert.ok((await s.request('DELETE', '/api/machines/' + laptop.machineId, { headers: s.person.headers })).ok)
  assert.deepEqual(await s.claim(desk), [])
  await s.runs.sweep()
  const failed = await next()
  assert.equal(failed.error, 'The computer you chose was removed, so this didn’t start. Try again to use another computer, or send a message.')
  const preview = await s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: 'talk' }, { person: s.person.accountId })
  assert.equal(preview.chosen?.machine, desk.machineId)
  const retry = await s.post('/api/runs/' + failed.id + '/rerun', {})
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.notEqual(retry.body.run.requestedMachineId, laptop.machineId)
  const [job] = await s.claim(desk)
  assert.equal(job?.id, retry.body.run.id)
  assert.match(job!.prompt, /First part/)
})

test('Cancel applies to the move shown when pressed', async () => {
  const { s, run, move, cancel } = await working()
  const third = await s.computer('Third')
  const first = (await move()).body.run.moving
  const send = () => s.post('/api/runs/' + run.id + '/move/cancel', { moveId: first?.id })
  await send()
  const second = (await move(third)).body.run.moving
  const reply = await send()
  assert.equal(reply.body.run.moving?.state, 'stopping')
  assert.ok(first?.id && second?.id && first.id !== second.id)
  assert.equal(reply.body.run.moving.id, second.id)
  assert.equal((await s.run(run.id)).moving?.machine, third.machineId)
  const session = await s.record(s.person.accountId, 'agentSessions', 'talk') as { runs: { id: string; moving?: unknown }[] }
  assert.deepEqual(session.runs.find(item => item.id === run.id)?.moving, second)
  assert.equal((await cancel()).body.run.moving?.state, 'canceled')
})

test('the page uses its own request IDs for work', async () => {
  const { s, run } = await working()
  for (const prefix of ['move:', 'attempt:', 'test:', 'press:', 'try:', 'deliver:', 'refresh:', 'timer:', 'channels:', 'tap:', 'subagents:', 'turn_', 'req_']) {
    const answer = await s.post('/api/runs', { sessionId: 'other', message: 'Another task', requestId: prefix + run.id })
    assert.equal(answer.status, 400, prefix)
    assert.match(answer.body.error!.message, /Choose another request ID/)
  }
})

test('the third computer receives both parts of the answer in order', async () => {
  const { s, laptop, says, move, ends } = await working()
  const third = await s.computer('Third')
  await says('Opening line')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const [b] = await s.claim(laptop)
  assert.ok(b)
  await s.report(laptop.token, b.id, b.leaseToken, [{ seq: 1, type: 'started', sessionId: 'second' }, { seq: 2, type: 'text', text: 'Next line' }])
  await move(third, {}, b.id)
  await s.report(laptop.token, b.id, b.leaseToken, [{ seq: 3, type: 'stopped' }])
  await s.outbox()
  const [c] = await s.claim(third)
  assert.match(c!.prompt, /<begun_answer>\s+Opening line\s+Next line\s+<\/begun_answer>/)
})

test('a long partial answer keeps both ends within the same limit', async () => {
  const { s, laptop, says, move, ends } = await working()
  await says('First line' + 'word '.repeat(5000) + 'Last line')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const [b] = await s.claim(laptop)
  const text = b!.prompt.match(/<begun_answer>\n(.*?)\n<\/begun_answer>/s)?.[1]
  assert.ok(text && text.length <= 20_000 && /^First line.*middle.*Last line$/s.test(text))
})

for (const end of ['contact ends', 'a stop', 'removal', 'an earlier server stops the work']) test(`a draft moves after ${end}`, async () => {
  const { s, laptop, desk, spec, says, move, ends } = await working()
  await says('First part')
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', 'report.md')
  form.set('draft', '1')
  form.set('file', new Blob(['Draft']), 'report.md')
  const uploaded = await s.app.request('/api/runner/runs/' + spec.id + '/artifacts', { method: 'POST', headers: { authorization: 'Bearer ' + desk.token }, body: form })
  assert.equal(uploaded.status, 200)
  const { fileId } = await uploaded.json() as { fileId: string }
  if (end === 'contact ends') {
    s.platform.clock.advance(5 * 60_000)
    await s.runs.sweep()
    await s.poll(laptop)
  }
  await move()
  if (end === 'a stop') await ends({ type: 'stopped' })
  if (end === 'removal') assert.ok((await s.request('DELETE', '/api/machines/' + desk.machineId, { headers: s.person.headers })).ok)
  if (end === 'an earlier server stops the work') {
    await s.platform.db.query("update runs_runs set state = 'stopped', ended_at = $2, lease_expires_at = null, lease_hash = null where id = $1", [spec.id, s.platform.clock.now()])
    await s.runs.sweep()
  }
  await s.outbox()
  const [b] = await s.claim(laptop)
  assert.ok(b!.inputs.some(file => file.fileId === fileId))
})

test('the move and the check before acting stay in a refreshed prompt', async () => {
  const s = await bench({ router: true })
  const doc = { collection: 'documents', id: 'table' } as const
  await s.records.mutate(s.person.accountId, 'browser', [{ ...doc, mutationId: 'put', op: 'put', data: { owner: s.person.accountId, title: 'Table', body: [{ id: 'row', type: 'p', text: 'Table contents' }] } }])
  const a = await s.computer('Desk')
  const b = await s.computer('Laptop')
  const old = await s.start({ ...to(a), sources: [doc.id] })
  const [x] = await s.claim(a)
  const text = 'Opening line' + 'word '.repeat(5000) + 'Last line'
  await s.report(a.token, old.id, x!.leaseToken, [{ seq: 1, type: 'started', sessionId: 'first' }, { seq: 2, type: 'text', text }])
  await s.post('/api/runs/' + old.id + '/move', to(b))
  await s.report(a.token, old.id, x!.leaseToken, [{ seq: 3, type: 'stopped' }])
  await s.outbox()
  const next = (await s.run(old.id)).moving?.next
  const { rows } = await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [next])
  const context = /This request moved here.*?check before you do it again\./s
  const queued = rows[0]!.prompt.match(context)?.[0]
  assert.ok(queued && /Opening line.*middle.*Last line/s.test(queued))
  await s.records.mutate(s.person.accountId, 'browser', [{ ...doc, mutationId: 'del', op: 'delete' }])
  await s.outbox()
  const [y] = await s.claim(b)
  const delivered = y ?? (await s.claim(b))[0]
  assert.ok(delivered)
  assert.doesNotMatch(delivered.prompt, /Table contents/)
  assert.equal(delivered.prompt.match(context)?.[0], queued)
})

test('the next computer hears when older files exceed the limit', async () => {
  const s = await bench({ router: true })
  const a = await s.computer('Desk')
  const b = await s.computer('Laptop')
  const begin = async (inputs: NonNullable<Parameters<Bench['start']>[0]>['inputs'] = []) => {
    await s.start({ sessionId: 'files', ...to(a), inputs })
    const [job] = await s.claim(a)
    assert.ok(job)
    return job
  }
  for (let i = 0; i < 201; i += 20) {
    const files = []
    for (let j = i; j < Math.min(i + 20, 201); j++) {
      const name = 'part-' + j + '.md'
      const { id } = await s.files.put(s.person.accountId, { name, body: Buffer.from(name), source: 'upload' })
      files.push({ fileId: id, path: 'inputs/' + name })
    }
    const job = await begin(files)
    await s.finish(a, job.id, job.leaseToken)
  }
  const old = await begin()
  await s.post('/api/runs/' + old.id + '/move', to(b))
  await s.finish(a, old.id, old.leaseToken, { type: 'stopped' })
  await s.outbox()
  const [next] = await s.claim(b)
  assert.equal(next!.inputs.length, 200)
  assert.match(next!.prompt, /older files.*left out/i)
})

test('trying again after a move keeps what came along', async () => {
  const { s, desk, laptop, says, move, ends, next } = await working()
  await says('Early draft')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const id = (await next()).id
  assert.equal((await s.post('/api/runs/' + id + '/stop', {})).status, 200)
  assert.equal((await s.post('/api/runs/' + id + '/rerun', to(desk))).status, 200)
  const [again] = await s.claim(desk)
  assert.match(again!.prompt, /Early draft.*check before you do it again/s)
  assert.deepEqual(await s.claim(laptop), [])
})

test('a waiting message sent by hand stays in the chat when the chosen computer leaves', async () => {
  const s = await bench({ router: true })
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop')
  const run = await s.start(to(desk))
  const sent = await s.post('/api/runs/' + run.id + '/rerun', { ...to(laptop), ifWaiting: true })
  assert.equal(sent.body.run.choice?.reason, 'sent_by_hand')
  assert.equal(sent.body.run.requestedMachineId, laptop.machineId)
  assert.ok((await s.request('DELETE', '/api/machines/' + laptop.machineId, { headers: s.person.headers })).ok)
  await s.runs.sweep()
  assert.deepEqual(await s.claim(desk), [])
  assert.equal((await s.run(run.id)).error, 'The computer you chose was removed, so this didn’t start. Try again to use another computer, or send a message.')
})

test('each part of a moved answer follows access to the run that wrote it', async () => {
  const first = { id: 'run_first' as RunId, repeats: null, state: 'stopped', moved: true, last_seq: 2 } as const
  const second = { id: 'run_second' as RunId, repeats: first.id, state: 'stopped', moved: true, last_seq: 2 } as const
  const read = async (id: RunId) => id === first.id ? 'First' : 'Second'
  for (const [hidden, expected] of [[first.id, 'Second'], [second.id, 'First']] as const) {
    assert.equal(await movedAnswer([first, { ...second, moved: false }], second.id, 'Second', [hidden], read, async () => new Set()), expected)
    assert.equal(await movedAnswer([first, second], first.id, undefined, [hidden], read, async () => new Set()), expected)
  }
})

for (const offered of [false, true]) test(`a move follows the computer paired again ${offered ? 'before confirming pickup' : 'while queued'}`, async () => {
  const { s, desk, laptop, says, move, ends, next } = await working()
  await says('First part')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const queued = await next()
  if (offered) assert.equal((await s.claim(laptop))[0]?.id, queued.id)
  s.platform.clock.advance(60 * 60_000)
  const same = await s.computer('Laptop')
  const joined = await s.request('POST', '/api/machines/' + same.machineId + '/same', { headers: s.person.headers, body: { earlier: laptop.machineId, same: true } })
  assert.equal(joined.status, 204)
  await s.runs.sweep()
  assert.equal((await next()).requestedMachineId, same.machineId)
  await s.outbox()
  assert.deepEqual(await s.claim(desk), [])
  assert.deepEqual((await s.claim(same)).map(job => job.id), [queued.id])
})

for (const end of ['done', 'failed', 'lost']) test(`a new attempt after moved work ends as ${end} gets the right context`, async () => {
  const { s, laptop, desk, says, move, ends } = await working()
  await says('First part')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const [b] = await s.claim(laptop)
  assert.ok(b)
  await s.report(laptop.token, b.id, b.leaseToken, [{ seq: 1, type: 'started', sessionId: 'two' }, { seq: 2, type: 'text', text: 'Second part' }])
  if (end === 'lost') {
    s.platform.clock.advance(5 * 60_000)
    await s.poll(desk)
    await s.runs.sweep()
  } else {
    await s.report(laptop.token, b.id, b.leaseToken, [end === 'done' ? { seq: 3, type: 'done', text: 'Whole answer' } : { seq: 3, type: 'failed', error: 'Stopped early' }])
  }
  assert.equal((await s.run(b.id)).state, end)
  const again = await s.post('/api/runs/' + b.id + '/rerun', end === 'lost' ? to(desk) : {})
  assert.equal(again.status, 200)
  const [job] = await s.claim(end === 'lost' ? desk : laptop)
  assert.ok(job)
  assert.doesNotMatch(job.prompt, /This request moved here/)
  if (end === 'done') assert.doesNotMatch(job.prompt, /begun_answer|First part|Second part/)
  else assert.match(job.prompt, /Earlier attempts.*First part\s+Second part.*check before you do it again/s)
})

test('a moved answer includes only words from messages still in the chat', async () => {
  const { s, run, laptop, says, move, ends } = await working()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => id === run.id)))
  await says('Opening line')
  await move()
  await ends({ type: 'stopped' })
  await s.outbox()
  const [job] = await s.claim(laptop)
  assert.ok(job)
  assert.doesNotMatch(job.prompt, /Opening line/)
})
