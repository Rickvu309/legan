import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const id = identity.start(platform, () => {
  throw new Error('identity uses no other module')
})
const ws = workspace.start(platform, <H extends object>() => id as unknown as H)
const record = { collection: 'documents', id: 'one' }
const data = { title: 'Café', description: '' }
const description = 'x'.repeat(1_000_000 - Buffer.byteLength(JSON.stringify(data)))

test('the record an edit makes can be exactly one million bytes', async () => {
  const results = await ws.mutate(newId('acct'), 'browser', [
    { ...record, mutationId: 'create', op: 'put', data },
    { ...record, mutationId: 'edit', op: 'patch', data: { description } },
    { ...record, mutationId: 'more', op: 'patch', data: { description: description + 'x' } },
  ])
  assert.deepEqual(results.map(r => r.status === 'refused' ? r.reason : r.status), ['applied', 'applied', 'too_large'])
})
