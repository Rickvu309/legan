import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import { after, test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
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

for (const when of ['before', 'after'] as const) test(`a large keyed upload ends with no file or row when membership ends ${when} the transfer`, { timeout: 15_000 }, async t => {
  const { app: site, platform: local } = await testApp([identity, workspace, files])
  t.after(() => local.close())
  const owner = await testSignIn(site, local)
  const { accountId, headers } = await testSignIn(site, local)
  const made = await site.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(local.db, owner.accountId)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  const { tx } = local.db
  let first = true
  local.db.tx = async (run, limits) => {
    if (first && when === 'before') await members.leave(accountId)
    first = false
    return tx(run, limits)
  }
  const { put } = local.files
  let key = ''
  t.mock.method(local.files, 'put', async (...args: Parameters<typeof put>) => {
    const stored = await put(...args)
    key = args[0]
    if (when === 'after') await members.leave(accountId)
    return stored
  })
  const sent = new Headers(headers)
  sent.delete('content-type')
  sent.set('x-legan-workspace', owner.accountId)
  sent.set('idempotency-key', 'late')
  const body = new FormData()
  body.set('file', new Blob(['a'.repeat(8 * 1024 * 1024)]), 'whitby.txt')
  const response = await site.request('/api/files', { method: 'POST', headers: sent, body })
  assert.equal(first, false)
  const { rowCount } = await local.db.query('select 1 from files_files where account_id = $1', [owner.accountId])
  assert.deepEqual([response.status, rowCount], [404, 0])
  if (when === 'before') assert.equal(key, '')
  else {
    assert.ok(key.startsWith(owner.accountId + '/'))
    await assert.rejects(buffer(local.files.open(key)), { code: 'ENOENT' })
  }
})

test('an upload can finish during a workspace save and holds only its own membership against changes', async t => {
  const { app: site, platform: local } = await testApp([identity, workspace, files])
  t.after(() => local.close())
  const owner = await testSignIn(site, local)
  const { accountId, headers } = await testSignIn(site, local)
  const made = await site.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(local.db, owner.accountId)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  const sent = new Headers(headers)
  sent.delete('content-type')
  sent.set('x-legan-workspace', owner.accountId)
  sent.set('idempotency-key', 'plan')
  const body = new FormData()
  body.set('file', new Blob(['Plan']), 'plan.txt')
  const { tx } = local.db
  const available: boolean[] = []
  local.db.tx = (run, limits) => tx(inner => run({
    ...inner,
    query: async (sql, params) => {
      if (sql.includes('insert into files_files')) {
        available.push(await members.availableForChange(accountId), await members.availableForChange(owner.accountId))
      }
      return inner.query(sql, params)
    },
  }), { ...limits, lockMs: 500 })
  const response = await tx(async hold => {
    await hold.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [owner.accountId])
    return site.request('/api/files', { method: 'POST', headers: sent, body })
  })
  assert.equal(response.status, 201)
  assert.deepEqual(available, [false, true])
  assert.ok(await members.availableForChange(accountId))
})
