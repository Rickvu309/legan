import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { bench, turn, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

async function counted(s: Bench, act: () => Promise<unknown>) {
  const { db } = s.platform
  const { query, tx } = db
  const asked: string[] = []
  db.query = (sql, params) => { asked.push(sql); return query(sql, params) }
  db.tx = (fn, limits) => tx(inside => fn({ ...inside, query: (sql, params) => { asked.push(sql); return inside.query(sql, params) } }), limits)
  const from = performance.now()
  await act().finally(() => Object.assign(db, { query, tx }))
  return { ms: performance.now() - from, all: asked.length, ours: asked.filter(sql => sql.includes('subagents')) }
}

const middle = (all: number[]) => Math.round(all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]! * 10) / 10

for (const mode of ['on', 'off'] as const) test(`a chat without sub-agents pays one indexed read for a start and one for its end, with the switch ${mode}`, async t => {
  const s = await bench()
  turn(s.platform, mode)
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    let id = ''
    const start = await counted(s, async () => { ({ id } = await s.runs.start(s.me, { sessionId: 'plain', requestId: `plain-${i}`, message: 'Compare them', startedBy: s.me })) })
    assert.equal(start.ours.length, 1, start.ours.join('\n'))
    const spec: RunSpec = await s.works(id)
    const end = await counted(s, () => s.done(spec))
    assert.equal(end.ours.length, 1, end.ours.join('\n'))
    times.push(start.ms)
    if (i === 9) t.diagnostic(JSON.stringify({ mode, queriesOfAStart: start.all, ofUs: start.ours.length, msOfAStart: middle(times) }))
  }
  await s.platform.db.query('set enable_seqscan = off')
  const { rows } = await s.platform.db.query<{ 'QUERY PLAN': string }>("explain select 1 from subagents_starts where account_id = 'a' and main_session = 'm' order by created_at, run_id")
  assert.match(rows.map(row => row['QUERY PLAN']).join('\n'), /Index/)
})

test('a file that a sub-agent made comes with its answer, in a folder of its own', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 2)
  await s.done(main)
  for (const [i, spec] of specs.entries()) {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', 'result.md')
    form.set('file', new Blob([`Result ${i}`]), 'result.md')
    const sent = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.desk.token}` }, body: form })
    assert.equal(sent.status, 200)
    const { fileId } = await sent.json() as { fileId: string }
    await s.done(spec, { files: [fileId] })
  }
  await s.drain()
  const [wake] = await wakes()
  assert.deepEqual((await s.run(wake!.id)).inputs.map(file => file.path).toSorted(), ['A1/result.md', 'A2/result.md'])
  assert.match(wake!.prompt, /Files it made are in the folder “A1”/)
})
