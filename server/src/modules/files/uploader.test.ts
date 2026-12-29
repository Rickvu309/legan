import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files } from './index.ts'
import { fileStore } from './store.ts'

const { app, platform } = await testApp([identity, workspace, files])
after(() => platform.close())
const { db } = platform

const storedAs = async (id: string) => (await db.query<{ uploader: string | null; ever_held: boolean | null; made_from: unknown; idempotency_key: string | null }>('select uploader, ever_held, made_from, idempotency_key from files_files where id = $1', [id])).rows[0]

test('an upload keeps who sent it, under the same key as before', async () => {
  const { accountId, headers } = await testSignIn(app, platform)
  const { 'content-type': _type, ...sent } = headers as Record<string, string>
  const body = new FormData()
  body.set('file', new Blob(['Whitby']), 'whitby.txt')
  const res = await app.request('/api/files', { method: 'POST', headers: { ...sent, 'idempotency-key': 'one' }, body })
  assert.equal(res.status, 201)
  const { id } = await res.json() as { id: string }
  assert.deepEqual(await storedAs(id), { uploader: accountId, ever_held: false, made_from: null, idempotency_key: `upload:${createHash('sha256').update('one').digest('hex')}` })
})

test('a file that Legan stores names no uploader, and one stored before says nothing of its past', async () => {
  const { accountId } = await testSignIn(app, platform)
  const { id } = await fileStore(platform).put(accountId, { name: 'plan.txt', body: Buffer.from('Plan'), source: 'export' })
  assert.deepEqual(await storedAs(id), { uploader: null, ever_held: false, made_from: null, idempotency_key: null })
  await db.query(`insert into files_files (id, account_id, name, kind, content_type, size, sha256, source, created_at) values ('file_old', $1, 'old.txt', 'txt', 'text/plain', 3, 'x', 'upload', now())`, [accountId])
  assert.deepEqual(await storedAs('file_old'), { uploader: null, ever_held: null, made_from: null, idempotency_key: null })
})
