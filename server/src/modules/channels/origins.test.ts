import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { runner, sendEmail, setup, signIn } from './testing/support.ts'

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

function pdfOf(words: string): Buffer {
  const page = `BT /F1 12 Tf 72 720 Td (${words}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let file = '%PDF-1.4\n'
  const places = objects.map((object, i) => {
    const at = file.length
    file += `${i + 1} 0 obj\n${object}\nendobj\n`
    return `${String(at).padStart(10, '0')} 00000 n \n`
  })
  const size = objects.length + 1
  return Buffer.from(`${file}xref\n0 ${size}\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`)
}

test('the text copy that work gets of a PDF from a mail carries the mark of the PDF, and work with the copy alone has no web', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const sent = await sendEmail(s, `From: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: The contract\r\nMessage-ID: <pdf@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlease read it.\r\n--b\r\nContent-Type: application/pdf; name="contract.pdf"\r\nContent-Disposition: attachment; filename="contract.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdfOf('The rent is due in March').toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n--b--\r\n`)
  assert.equal(sent.status, 202)
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const attached = (await s.records.snapshot(accountId)).records.flatMap(record => (record.data?.['attach'] as { fileId: never; name: string }[] | undefined) ?? [])
  assert.deepEqual(attached.map(file => file.name), ['contract.pdf'])
  for (const { fileId } of attached) assert.equal((await s.files.text(accountId, fileId))?.status, 'ok')
  const [spec] = [...await computer.claim(), ...await computer.claim()]
  assert.ok(spec)
  const given = async (path: string) => {
    const input = spec.inputs.find(one => one.path === path)
    assert.ok(input, `${path} is not in ${spec.inputs.map(one => one.path).join(', ')}`)
    return (await s.files.meta(accountId, input.fileId))!
  }
  const pdf = await given('inputs/contract.pdf')
  const copy = await given('inputs/contract.pdf.txt')
  assert.deepEqual([pdf.kind, pdf.source, pdf.outside], ['pdf', 'channel', true])
  assert.deepEqual([copy.kind, copy.source, copy.outside], ['txt', 'export', true])
  assert.ok((await s.files.text(accountId, copy.id))?.lines.some(line => line.text.includes('due in March')))
  await computer.finish(spec, 'Read.')
  const res = await s.app.request('/api/runs', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 'copy', sessionId: 'ses-copy', message: 'Read it', agent: 'claude', files: [{ fileId: copy.id }] }) })
  assert.equal(res.status, 200)
  const [alone] = await computer.claim()
  assert.deepEqual([alone?.mode, alone?.web], ['outside', false])
})
