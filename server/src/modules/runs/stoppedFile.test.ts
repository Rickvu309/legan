import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import type { RunFile } from './index.ts'
import { newAccount, setup } from './testing/setup.ts'

const body = readFileSync(new URL('./fixtures/report.docx', import.meta.url))
const pair = ['inputs/report.docx', 'inputs/report.docx.txt']
const paths = (run: RunSpec) => run.inputs.map(file => file.path).toSorted()
const named = (run: RunSpec) => (run.prompt.split('\n\n---\n\n')[0]?.match(/inputs\/[\w-]+\.\w+(?:\.txt)?/g) ?? []).toSorted()

async function conversation() {
  const s = await setup()
  const account = newAccount()
  const a = await s.pair(account, 'A')
  const b = await s.pair(account, 'B')
  await s.poll(a.token)
  await s.poll(b.token)
  const sessionId = 'ses-report'
  const file = async (name: string, content = name) => {
    const { id } = await s.files.put(account, { name, body: name.endsWith('.docx') ? body : Buffer.from(content), source: 'upload' })
    return { fileId: id, path: 'inputs/' + name }
  }
  const send = (inputs: RunFile[] = [], message = 'Continue') => s.start(account, { sessionId, message, inputs })
  const stop = async (...inputs: RunFile[]) => {
    const queued = await send(inputs, 'Read this')
    assert.equal(queued.state, 'queued')
    assert.equal((await s.runs.stop(account, queued.id))?.state, 'stopped')
    return queued
  }
  const take = async (computer = a) => {
    const [run] = await s.claim(computer.token)
    assert.ok(run)
    return run
  }
  const end = async (run: RunSpec, resume = true) => {
    assert.equal((await s.report(a.token, run.id, run.leaseToken, [
      { seq: 1, type: 'started', ...(resume && { sessionId: 'agent-report' }) },
      { seq: 2, type: 'done', text: 'Ready', files: [] },
    ])).status, 200)
  }
  const begin = async (resume = true) => {
    await send([await file('base.md')], 'Begin')
    const first = await take()
    assert.deepEqual(paths(first), ['inputs/base.md'])
    await end(first, resume)
  }
  const download = (run: RunSpec, input: RunFile) => s.request('GET', `/api/runner/runs/${run.id}/inputs/${input.fileId}`, { token: a.token })
  return { ...s, account, a, b, file, send, stop, take, begin, end, download }
}

for (const where of ['resumed on A', 'fresh on A', 'fresh on B']) test(`a conversation ${where} has the ready files of a message stopped before pickup`, async () => {
  const s = await conversation()
  await s.begin(where !== 'fresh on A')
  const file = await s.file('report.docx')
  assert.equal((await s.files.text(s.account, file.fileId))?.status, 'ok')
  const queued = await s.stop(file)
  assert.deepEqual(queued.inputs.map(f => f.path), pair)
  const next = where === 'fresh on B' ? await s.start(s.account, { sessionId: 'ses-report', message: 'Continue', machineId: s.b.machineId }) : await s.send()
  const run = await s.take(where === 'fresh on B' ? s.b : s.a)
  assert.equal(run.id, next.id)
  assert.equal(!!run.resumeSessionId, where === 'resumed on A')
  const folder = ['inputs/base.md', ...pair]
  assert.deepEqual({ files: paths(run), named: named(run) }, {
    files: where === 'fresh on B' ? folder : pair,
    named: where === 'resumed on A' ? pair : folder,
  })
})

test('a computer can fetch the newest file at each path from consecutive stopped messages', async () => {
  const s = await conversation()
  await s.begin()
  const old = await s.file('prices.md', 'Old')
  const kept = await s.file('dates.md')
  await s.stop(old, kept)
  const latest = await s.file('prices.md', 'New')
  await s.stop(latest)
  await s.send()
  const run = await s.take()
  const response = await s.download(run, latest)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'New')
  assert.equal((await s.download(run, old)).status, 404)
  assert.deepEqual(paths(run), [kept.path, latest.path])
})

test('only files since the last begun run in the folder come along', async () => {
  const s = await conversation()
  await s.begin()
  await s.stop(await s.file('first.md'))
  await s.send([await s.file('middle.md')])
  const middle = await s.take()
  assert.deepEqual(paths(middle), ['inputs/first.md', 'inputs/middle.md'])
  await s.end(middle)
  await s.stop(await s.file('last.md'))
  await s.send()
  const last = await s.take()
  assert.deepEqual(paths(last), ['inputs/last.md'])
  assert.deepEqual(named(last), paths(last))
})

test('a stopped message leaves one copy when its file is read later', async t => {
  const s = await conversation()
  await s.begin()
  const busy = t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const file = await s.file('report.docx')
  assert.equal((await s.files.text(s.account, file.fileId))?.status, 'waiting')
  busy.mock.restore()
  await s.stop(file)
  s.platform.clock.advance(60_000)
  assert.equal((await s.files.text(s.account, file.fileId))?.status, 'ok')
  await s.poll(s.a.token)
  await s.stop()
  await s.send()
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.match(run.prompt, /now read.*inputs\/report\.docx/)
})

test('a stopped file deleted before pickup stays out with its copy', async () => {
  const s = await conversation()
  await s.begin()
  const file = await s.file('report.docx')
  await s.files.text(s.account, file.fileId)
  const queued = await s.stop(file)
  const copy = queued.inputs.find(f => f.path === pair[1])
  assert.ok(copy)
  await s.send()
  await s.files.remove(s.account, file.fileId)
  const run = await s.take()
  assert.deepEqual(paths(run), [])
  assert.deepEqual(named(run), [])
  assert.equal((await s.download(run, copy)).status, 404)
})

test('a resumed delivery names the files still present before the omission notice and keeps the stored prompt', async () => {
  const s = await conversation()
  await s.begin()
  const gone = await s.file('gone.md')
  const report = await s.file('report.docx')
  assert.equal((await s.files.text(s.account, report.fileId))?.status, 'ok')
  await s.stop(gone, report)
  const next = await s.send()
  const stored = async () => (await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [next.id])).rows[0]?.prompt
  const before = await stored()
  await s.files.remove(s.account, gone.fileId)
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.deepEqual(named(run), pair)
  assert.match(run.prompt, /Files from earlier in this conversation are in this folder too: inputs\/report\.docx, inputs\/report\.docx\.txt\.\nEach file ending in \.txt[^\n]+\n\n---\n\nSomething attached to this work/)
  assert.equal(await stored(), before)
  s.platform.clock.advance(21_000)
  const again = await s.take()
  assert.deepEqual([again.id, paths(again), again.prompt], [run.id, pair, run.prompt])
})

test('a resumed delivery names a stopped file beside a new one with one copy instruction', async () => {
  const s = await conversation()
  await s.begin()
  const report = await s.file('report.docx')
  const plan = await s.file('plan.docx')
  for (const file of [report, plan]) await s.files.text(s.account, file.fileId)
  await s.stop(report)
  await s.send([plan])
  const run = await s.take()
  assert.deepEqual(named(run), ['inputs/plan.docx', 'inputs/plan.docx.txt', ...pair])
  assert.equal(run.prompt.split('Each file ending in .txt').length, 2)
})

for (const where of ['A', 'B'] as const) for (const read of [false, true]) test(`a new file of the same name comes ${read ? 'with its own text copy' : 'without the copy of the older one, and its missing text is named'} on ${where}`, async t => {
  const s = await conversation()
  await s.begin()
  const old = await s.file('report.docx')
  assert.equal((await s.files.text(s.account, old.fileId))?.status, 'ok')
  await s.stop(old)
  const busy = read ? null : t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const { id } = await s.files.put(s.account, { name: 'report.docx', body: read ? body : Buffer.concat([body, Buffer.from('v2')]), source: 'upload' })
  assert.equal((await s.files.text(s.account, id))?.status, read ? 'ok' : 'waiting')
  await s.start(s.account, { sessionId: 'ses-report', message: 'Use this one instead', inputs: [{ fileId: id, path: 'inputs/report.docx' }], machineId: (where === 'A' ? s.a : s.b).machineId })
  const run = await s.take(where === 'A' ? s.a : s.b)
  busy?.mock.restore()
  const files = [...(where === 'B' ? ['inputs/base.md'] : []), ...(read ? pair : ['inputs/report.docx'])]
  assert.deepEqual(paths(run), files)
  assert.equal(run.inputs.find(file => file.path === 'inputs/report.docx')?.fileId, id)
  assert.equal(/has no text copy|have no text copy/.test(run.prompt), !read, run.prompt)
  assert.equal(run.prompt.includes('Read that copy, not the original'), read)
})

for (const where of ['A', 'B'] as const) test(`a newer stopped file of the same name leaves the older copy out, and a file the person named like a copy stays, on ${where}`, async t => {
  const s = await conversation()
  await s.begin()
  const old = await s.file('report.docx')
  assert.equal((await s.files.text(s.account, old.fileId))?.status, 'ok')
  await s.stop(old)
  await s.stop(await s.file('notes.docx.txt', 'my own notes'))
  const busy = t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const newer = []
  for (const name of ['report.docx', 'notes.docx']) newer.push({ fileId: (await s.files.put(s.account, { name, body: Buffer.concat([body, Buffer.from(name)]), source: 'upload' })).id, path: `inputs/${name}` })
  await s.stop(...newer)
  await s.start(s.account, { sessionId: 'ses-report', message: 'Continue', machineId: (where === 'A' ? s.a : s.b).machineId })
  const run = await s.take(where === 'A' ? s.a : s.b)
  busy.mock.restore()
  assert.deepEqual(paths(run), [...(where === 'B' ? ['inputs/base.md'] : []), 'inputs/notes.docx', 'inputs/notes.docx.txt', 'inputs/report.docx'])
  assert.equal(run.inputs.find(file => file.path === 'inputs/report.docx')?.fileId, newer[0]?.fileId)
})
