import assert from 'node:assert/strict'
import { test } from 'node:test'
import { talking } from './testing/talking.ts'

const HINT = 'To add it to an earlier issue, reply to a message about that issue.'
const file = (id: string) => ({ document: { file_id: id, file_unique_id: id, file_name: `${id}.txt`, file_size: 10 } })

test('with the conversation on, the receipt for a file says how to add it to an earlier issue, once there is one', async t => {
  const c = await talking(t)
  await c.write('Tóm tắt giúp mình', file('mot'))
  const first = (await c.settle()).join('\n')
  assert.match(first, /This is a new issue, ISS-1/)
  assert.ok(!first.includes(HINT))
  await c.write('Dịch giúp mình', file('hai'))
  const second = (await c.settle()).join('\n')
  assert.match(second, /This is a new issue, ISS-2/)
  assert.equal(second.split(HINT).length, 2)
  await c.write('/new Viết thư mời')
  assert.ok(!(await c.settle()).join('\n').includes(HINT))
})
