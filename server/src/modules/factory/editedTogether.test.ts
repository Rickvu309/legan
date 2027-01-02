import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BODY, setup } from './testing/bench.ts'

test('an edit made over an older text is turned away with the newer text, and a page that does not say what it was made over still saves', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const { id } = await t.requirement(an)
  const edit = (mutationId: string, text: string, more: Record<string, unknown> = {}) => t.sync(an, { mutationId, collection: 'requirements', id, op: 'patch', data: { body: [{ ...BODY[0], text }], updatedAt: '2027-01-02T00:00:00.000Z' }, ...more })
  const body = async () => (await t.record(an, 'requirements', id))?.data?.['body']
  assert.equal((await edit('ben', 'By Ben'))?.status, 'applied')
  const late = await edit('ann', 'By Ann', { from: { body: BODY } })
  assert.deepEqual([late?.status, late && 'record' in late && late.record?.data?.['body']], ['conflict', [{ ...BODY[0], text: 'By Ben' }]])
  assert.deepEqual(await body(), [{ ...BODY[0], text: 'By Ben' }])
  assert.equal((await edit('ann-again', 'By Ann', { from: { body: await body() } }))?.status, 'applied')
  assert.equal((await edit('older-page', 'By an older page'))?.status, 'applied')
  assert.deepEqual(await body(), [{ ...BODY[0], text: 'By an older page' }])
})
