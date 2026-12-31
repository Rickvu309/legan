/* oxlint-disable */
// @ts-nocheck
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { bench } from './testing/bench.ts'
import { beside, settle } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
const MS = Number(process.env.ROUNDS_MS ?? 45000)
for (const [name, waiting, news] of [['a wake-up waits, one result comes', true, 1], ['a wake-up waits, no news', true, 0], ['nothing waits, two results come', false, 2], ['a wake-up waits, two results come', true, 2]])
test(`person writes: ${name}`, async t => {
  const s = await bench(), o = await beside(s); t.after(() => o.platform.close()); const until = Date.now() + MS / 2; const seen = {}, ex = []
  for (let i = 0; Date.now() < until; i++) {
    const f = await family(s, 3); await s.done(f.main)
    if (waiting) { await s.report(f.specs[0], [{ type: 'failed', error: 'E' }]); await s.drain() }
    let stop = false
    const drains = [s, o].map(async x => { while (!stop) { await x.platform.outbox.drain(); await sleep(3) } })
    const news1 = f.specs.slice(1, 1 + news).map(async (sp, k) => { await sleep(20 + Math.random() * 200); await s.report(sp, [{ type: 'failed', error: 'N' + k }]) })
    let got = 'ok', text = ''; const a = performance.now()
    try { await o.runs.start(s.me, { sessionId: f.session, requestId: 'p' + i, message: 'Person', startedBy: s.me }) } catch (e) { got = e.code; text = e.message }
    const ms = performance.now() - a
    await Promise.all(news1); stop = true; await Promise.all(drains); const ts = await f.turns()
    const k = got; seen[k] = (seen[k] ?? 0) + 1; if (got !== 'ok' && ex.length < 2) ex.push([text, Math.round(ms), ts.map(x => [x.state, x.reason, x.request.slice(0, 14)])])
    await settle(s, o)
    await s.platform.db.query("update runs_" + "runs set state='stopped', ended_at=$1, lease_hash=null where state in ('queued','running','stopping','lost','waiting_input')", [s.platform.clock.now()]); await s.poll(s.desk)
  }
  throw new Error('COUNTS on purpose: ' + JSON.stringify({ name, seen, ex }))
})
