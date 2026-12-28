import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claimedRun, setup } from './testing/setup.ts'

async function replay(event: object) {
  const s = await setup()
  const { accountId, token, run, spec } = await claimedRun(s)
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await s.report(token, spec.id, spec.leaseToken, [event])
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {})
  }
  const page = await s.runs.events(accountId, run.id)
  assert.ok(page)
  assert.equal(page.lastSeq, 1)
  const first = page.events[0]
  assert.ok(first)
  assert.deepEqual(page.events, [first])
  const { at, ...data } = first
  assert.ok(at)
  return { data, view: await s.runs.get(accountId, run.id) }
}

test('a tool step reported twice replays once with its original values', async () => {
  const event = { seq: 1, type: 'step', id: 's', tool: 'Chart', input: { title: 'Orders', points: [3, 7] } }
  assert.deepEqual((await replay(event)).data, event)
})
