import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { bench } from './testing/router.ts'

for (const path of ['taken', 'sent again'] as const) for (const why of ['stands alone', 'agreement withdrawn'] as const) {
  test(`a request for work answers for a job that begins anew, and gives each job once: ${path}, ${why}`, async () => {
    const s = await bench()
    const { db } = s.platform
    const laptop = await s.computer('Laptop')
    const answers: Record<string, { text: string; given: string[] } | 'alone' | 'gone'> = { older: { text: 'Agreed', given: [] } }
    let stands = true
    s.runs.material(async (_tx, run) => answers[run.requestId] ?? null)
    s.runs.standing(async () => stands)
    const older = await s.start({ sessionId: 'ses-old', requestId: 'older' })
    const [spec] = await s.claim(laptop)
    assert.equal(spec?.id, older.id)
    assert.equal((await s.report(laptop.token, older.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: '0b9f5a52-7c55-4f0e-9d0e-2f8a4f1f6a11' }, { seq: 2, type: 'text', text: 'I begin.' }, { seq: 3, type: 'failed', error: 'Out of credit' }])).status, 200)
    const one = await s.start({ sessionId: 'ses-new', requestId: 'one' })
    const two = await s.start({ sessionId: 'ses-old', requestId: 'two' })
    if (path === 'sent again') {
      assert.equal((await s.claim(laptop)).length, 2)
      s.platform.clock.advance(20_000)
    }
    if (why === 'stands alone') answers['two'] = 'alone'
    else {
      stands = false
      answers['older'] = 'gone'
    }
    const { asked } = await db.tx(async tx => {
      await tx.query('select 1 from runs_runs where id = $1 for update', [older.id])
      const claiming = s.claim(laptop)
      claiming.catch(() => {})
      let waits = false
      for (let i = 0; i < 500 && !waits; i++) {
        waits = (await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount > 0
        if (!waits) await sleep(10)
      }
      assert.ok(waits, 'the request waits for the earlier job')
      await s.records.mutate(s.person.accountId, 'browser', [], { tx })
      return { asked: claiming }
    })
    assert.deepEqual((await asked).map(run => run.id), why === 'stands alone' ? [one.id, two.id] : [one.id])
    assert.equal((await s.run(two.id)).state, why === 'stands alone' ? 'running' : 'waiting_input')
  })
}
