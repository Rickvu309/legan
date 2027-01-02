import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files } from './index.ts'
import { fileStore, type PutInput } from './store.ts'

const SECURED = { 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' }
const answer = (status: number, value: object) => [status, JSON.stringify(value), { 'content-type': 'application/json', 'content-length': String(JSON.stringify(value).length) }]
const GONE = answer(404, { error: { code: 'file_not_found', message: 'This file does not exist.' } })
const link = (fileId: string) => ({ fileId, name: 'one.txt', size: 4 })
const picture = (file: string) => ({ body: [{ id: 'b1', type: 'picture', file, alt: '', width: 20, height: 20 }] })

for (const isNamed of [true, false]) test(`a person alone ${isNamed ? 'in a workspace' : 'who has not named their workspace'} reads each of their files whatever became of what held it, and hears one answer for every other`, async t => {
  const { app, platform } = await testApp([identity, workspace, files])
  t.after(() => platform.close())
  const { accountId, cookie, headers: json } = await testSignIn(app, platform)
  const { accountId: somebody } = await testSignIn(app, platform)
  const headers = { origin: TEST_SITE_ORIGIN, cookie }
  if (isNamed) assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const store = fileStore(platform)
  const put = async (name: string, more: Partial<PutInput> = {}, owner = accountId) => (await store.put(owner, { name: `${name}.txt`, body: Buffer.from(name), source: 'upload', ...more })).id
  const send = async (name: string) => {
    const body = new FormData()
    body.set('file', new Blob([name]), `${name}.txt`)
    const res = await app.request('/api/files', { method: 'POST', headers, body })
    assert.equal(res.status, 201)
    return (await res.json() as { id: string }).id
  }
  const write = async (...mutations: object[]) => {
    const res = await app.request('/api/sync/mutations', { method: 'POST', headers: json, body: JSON.stringify({ mutations: mutations.map(one => ({ mutationId: newId('mut'), ...one })) }) })
    const { results } = await res.json() as { results: { status: string }[] }
    assert.deepEqual(results.map(({ status }) => status), mutations.map(() => 'applied'))
  }
  const [loose, held, left, moved] = [await send('loose'), await send('held'), await send('left'), await send('moved')]
  const [mailed, made, removed] = [await put('mailed', { source: 'channel' }), await put('made', { source: 'run' }), await put('removed')]
  const text = await put('text', { source: 'export', idempotencyKey: `runs:text:${removed}` })
  await write(
    { op: 'put', collection: 'issues', id: 'i', data: { title: 'One', files: [link(held), link(left)] } },
    { op: 'put', collection: 'documents', id: 'd', data: { owner: 'somebody', title: 'Theirs', visibility: 'Restricted', ...picture(moved) } },
  )
  await write({ op: 'patch', collection: 'issues', id: 'i', data: { files: [link(held)] } }, { op: 'delete', collection: 'documents', id: 'd' })
  await store.remove(accountId, removed)

  const ask = async (path: string) => {
    const res = await app.request(`/api/files/${path}`, { headers })
    const { 'x-request-id': _request, ...told } = Object.fromEntries(res.headers)
    return [res.status, await res.text(), told] as const
  }
  for (const [id, name] of [[loose, 'loose'], [held, 'held'], [left, 'left'], [moved, 'moved'], [mailed, 'mailed'], [made, 'made'], [text, 'text']] as const) {
    assert.deepEqual(await ask(id), [200, name, { ...SECURED, 'content-type': 'text/plain; charset=utf-8', 'content-length': String(name.length), 'content-disposition': `attachment; filename="${name}.txt"; filename*=UTF-8''${name}.txt` }])
    assert.deepEqual(await ask(`${id}/text`), answer(200, { status: 'ok', lines: [{ text: name }], truncated: false }))
  }
  const theirs = await put('theirs', {}, somebody)
  for (const id of [removed, theirs, newId('file'), 'nothing', 'file_1']) for (const path of [id, `${id}/text`]) assert.deepEqual(await ask(path), GONE)
})
