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

test('a keyed upload follows the selected workspace and the current reader on every retry', async t => {
  const { app: site, platform: local } = await testApp([identity, workspace, files])
  t.after(() => local.close())
  const owner = await testSignIn(site, local)
  const member = await testSignIn(site, local)
  for (const [name, headers] of [['Studio', owner.headers], ['Orchard', member.headers]] as const) {
    const made = await site.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name }) })
    assert.equal(made.status, 201, await made.text())
  }
  const members = membersFor(local.db, owner.accountId)
  const write = async (headers: Record<string, string>, mutation: object) => {
    const result = await site.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations: [mutation] }) })
    const { results } = await result.json() as { results: { status: string }[] }
    assert.deepEqual(results.map(one => one.status), ['applied'])
  }
  await write(owner.headers, { mutationId: 'team', collection: 'teams', id: 'open', op: 'put', data: { access: 'open', members: [member.accountId] } })
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const shared = { ...member.headers, 'x-legan-workspace': owner.accountId }
  const send = (as: Record<string, string>, words: string) => {
    const headers = new Headers(as)
    headers.delete('content-type')
    headers.set('idempotency-key', 'same')
    const body = new FormData()
    body.set('file', new Blob([words]), 'draft.txt')
    return site.request('/api/files', { method: 'POST', headers, body })
  }
  const upload = async (as: Record<string, string>, words: string) => {
    const response = await send(as, words)
    assert.equal(response.status, 201)
    return (await response.json() as { id: string }).id
  }
  assert.equal((await send(member.headers, 'Ambiguous')).status, 409)
  const id = await upload(shared, 'Café')
  assert.equal(await upload(shared, 'Retry'), id)
  const other = await upload(owner.headers, 'Owner')
  assert.notEqual(other, id)
  const read = (file: string, headers: Record<string, string>, suffix = '') => site.request(`/api/files/${file}${suffix}`, { headers })
  assert.equal(await (await read(id, member.headers, `?workspace=${owner.accountId}`)).text(), 'Café')
  assert.match(await (await read(id, shared, '/text')).text(), /Café/)
  for (const suffix of ['', '/text']) {
    assert.equal((await read(id, owner.headers, suffix)).status, 404)
    assert.equal((await read(other, shared, suffix)).status, 404)
    assert.equal((await read(id, member.headers, `${suffix}?workspace=${member.accountId}`)).status, 404)
  }
  const issue = { collection: 'issues', id: 'draft' }
  const data = { title: 'Draft', team: 'open', project: null, files: [{ fileId: id, name: 'draft.txt', size: 5 }] }
  await write(shared, { ...issue, mutationId: 'put', op: 'put', data })
  const version = async () => {
    const { rows } = await local.db.query<{ version: string }>('select xmin::text as version from files_files where id = $1', [id])
    assert.ok(rows[0])
    return rows[0].version
  }
  const attached = await version()
  assert.equal(await upload(shared, 'Retry'), id)
  assert.equal(await version(), attached)
  await write(shared, { ...issue, mutationId: 'delete', op: 'delete' })
  assert.equal((await read(id, shared)).status, 404)
  const revoked = await version()
  assert.equal((await send(shared, 'Retry')).status, 404)
  assert.equal(await version(), revoked)
})
