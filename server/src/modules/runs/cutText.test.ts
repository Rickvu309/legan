import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/router.ts'

const long = (most: number) => `${'a'.repeat(most - 1)}👋 xong`

test('a long question, choice, answer and reason are cut between whole characters, and the job ends', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const faults: string[] = []
  for (const [name, more, event] of [
    ['question', {}, { type: 'question', text: long(10_000) }],
    ['question with choices', { factory: { record: null } }, { type: 'question', text: long(10_000) }],
    ['choice', { factory: { record: null } }, { type: 'question', text: `Which? || ${long(200)} || Two` }],
    ['answer', {}, { type: 'done', text: long(200_000) }],
    ['reason', {}, { type: 'failed', error: long(10_000) }],
    ['short reason', {}, { type: 'failed', error: `${'a '.repeat(10)}${'b'.repeat(119)}👋 xong` }],
    ['model', {}, { type: 'started', model: long(100) }],
  ] as const) {
    const run = await s.start({ sessionId: `ses-${name.replaceAll(' ', '-')}`, ...more })
    const spec = (await s.claim(desk)).find(one => one.id === run.id)
    assert.ok(spec)
    const { status } = await s.report(desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, ...event }])
    const kept = JSON.stringify([await s.run(run.id), (await s.records.snapshot(s.person.accountId)).records])
    if (status !== 200) faults.push(`${name}: ${status}`)
    else if (kept.includes('\ufffd') || /\\ud[89a-f]/.test(kept)) faults.push(`${name}: a broken character is stored`)
    if (status !== 200 || name === 'model') await s.report(desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'started' }, { seq: 3, type: 'stopped' }].slice(status === 200 ? 2 : 0))
  }
  assert.deepEqual(faults, [])
})
