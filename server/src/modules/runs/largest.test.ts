import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claimedRun, setup } from './testing/setup.ts'

const EVENT_BYTES = 256 * 1024
const BATCH_BYTES = 4 * 1024 * 1024
const FILE_BYTES = 50 * 1024 * 1024
const FIRST = { seq: 1, type: 'text', text: '' }

const s = await setup()

test('sixteen long texts in one request, the last one the answer, are saved whole', async () => {
  const { accountId, token, run, spec } = await claimedRun(s)
  const long = 'ế'.repeat(Math.floor((EVENT_BYTES - 100) / 3))
  const events = Array.from({ length: 16 }, (_, n) => ({ ...FIRST, seq: n + 1, type: n < 15 ? 'text' : 'done', text: long.slice(0, n < 15 ? undefined : -500) }))
  const bytes = Buffer.byteLength(JSON.stringify({ leaseToken: spec.leaseToken, events }))
  assert.ok(bytes > BATCH_BYTES - 10_000 && bytes <= BATCH_BYTES, `${bytes} bytes`)
  const res = await s.report(token, run.id, spec.leaseToken, events)
  assert.equal(res.status, 200, (await res.clone().text()).slice(0, 300))
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'done')
  const { rows } = await s.platform.db.query<{ text: string }>("select data->>'text' as text from runs_events where run_id = $1 order by seq", [run.id])
  assert.deepEqual(rows.map(({ text }) => text === long || text === long.slice(0, -500)), Array(16).fill(true))
})

test('a result file of exactly 50 MB is taken, and one byte more is refused', async () => {
  const { token, run, spec } = await claimedRun(s)
  const upload = (bytes: number) => {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', 'ế'.repeat(240))
    form.set('file', new Blob([new Uint8Array(bytes)]), 'ế'.repeat(240))
    return s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  }
  const full = await upload(FILE_BYTES)
  assert.equal(full.status, 200, await full.clone().text())
  const over = await upload(FILE_BYTES + 1)
  assert.deepEqual([over.status, ((await over.json()) as { error: { code: string } }).error.code], [413, 'file_too_large'])
})
