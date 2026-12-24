import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { runner, setup, signIn } from './testing/support.ts'

type Put = Parameters<FilesHandle['put']>[1]

const CLAIM = { source: 'upload', outside: false }

test('a synced write or a request for work that names another source for a file changes neither the file nor what the work may do', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const save = async (name: string, from: Pick<Put, 'source' | 'outside'>) => (await s.files.put(accountId, { name, body: Buffer.from(`Words of ${name}`), ...from })).id
  const own = await save('own.txt', { source: 'upload' })
  const channel = await save('channel.txt', { source: 'channel' })
  const run = await save('run.txt', { source: 'run', outside: true })
  const stored = () => Promise.all([own, channel, run].map(async id => {
    const meta = await s.files.meta(accountId, id)
    return [meta?.source, meta?.outside]
  }))
  const before = [['upload', false], ['channel', true], ['run', true]]
  assert.deepEqual(await stored(), before)

  const post = async <T>(path: string, body: object): Promise<T> => {
    const res = await s.app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(res.status, 200, await res.clone().text())
    return (await res.json()) as T
  }
  const kept = [[own, 'own.txt'], [channel, 'channel.txt'], [run, 'run.txt']].map(([fileId, name]) => ({ id: fileId, fileId, name, usedByLegan: true, ...CLAIM }))
  const { results } = await post<{ results: Array<{ status: string }> }>('/api/sync/mutations', {
    mutations: [
      ...[own, channel, run].map((id, i) => ({ mutationId: `file-${i}`, collection: 'files', id, op: 'put', data: CLAIM })),
      { mutationId: 'project', collection: 'projects', id: 'p-1', op: 'put', data: { name: 'Audit', files: kept } },
      { mutationId: 'issue', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Compare', description: 'Compare the files', project: 'p-1' } },
    ],
  })
  assert.deepEqual(results.slice(-2).map(result => result.status), ['applied', 'applied'])
  assert.deepEqual(await stored(), before)

  const work = async (requestId: string, more: object) => {
    await post('/api/runs', { requestId, sessionId: `ses-${requestId}`, message: 'Compare them', agent: 'claude', ...more })
    const [spec] = await computer.claim()
    assert.ok(spec)
    await computer.finish(spec, 'Done.')
    return { mode: spec.mode, web: spec.web, inputs: spec.inputs.map(input => input.path) }
  }
  assert.deepEqual(await work('project', { issueId: 'ISS-1' }), { mode: 'work', web: true, inputs: ['inputs/own.txt'] })
  const attached = async (requestId: string, fileId: FileId) => work(requestId, { files: [{ fileId, ...CLAIM, document: 'doc-1' }], mode: 'work', web: true, outside: false })
  for (const [requestId, id] of [['channel', channel], ['run', run], ['own', own]] as const) {
    const { mode, web } = await attached(requestId, id)
    assert.deepEqual([mode, web], ['outside', false], requestId)
  }
  assert.deepEqual(await stored(), before)
})
