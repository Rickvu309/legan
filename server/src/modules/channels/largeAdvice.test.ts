import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_EMAIL_BYTES } from './email/email.ts'
import { talking } from './testing/talking.ts'

test('the answer to a file over 20 MB points to the upload in Legan', async t => {
  const c = await talking(t)
  const size = MAX_EMAIL_BYTES + 1
  await c.write('Summarise this', { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'plans.pdf', file_size: size } })
  const said = (await c.settle()).join('\n')
  assert.match(said, /plans\.pdf is over 20 MB/)
  assert.match(said, /upload it in Legan/i)
  assert.doesNotMatch(said, /e?mail/i)
})
