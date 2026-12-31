import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { setup } from './testing/setup.ts'

const body = readFileSync(new URL('./fixtures/report.docx', import.meta.url))
const path = 'inputs/report.docx'
const pair = [path, path + '.txt']
const done = { type: 'done', text: 'First reply', files: [] }
const paths = (run: RunSpec) => run.inputs.map(file => file.path).toSorted()

async function earlier(t: TestContext, { question = false, privateSource = false, ready = true, upload = false, onTime = false, usedWeb = false } = {}) {
  const s = await setup()
  const { accountId: account } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(account)
  await s.poll(token)
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(account, 'browser', [{ mutationId: randomUUID(), collection, id, data, op }])
    assert.equal(result?.status, 'applied')
  }
  if (privateSource) {
    await write('projects', 'p-1', { name: 'Library' })
    await write('issues', 'NOTE', { title: 'Notes', importedPrivate: true, project: 'p-1' })
    await write('documents', 'doc-a', { title: 'Costs', issue: 'NOTE', body: [{ type: 'p', text: 'Draft' }] })
  }
  const close = () => write('issues', 'NOTE', { project: null }, 'patch')
  const open = onTime ? null : t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const { id: fileId } = await s.files.put(account, { name: 'report.docx', body, source: upload ? 'upload' : 'channel' })
  assert.equal((await s.files.text(account, fileId))?.status, onTime ? 'ok' : 'waiting')
  open?.mock.restore()
  const send = (more: Partial<StartInput> = {}) => s.start(account, { sessionId: 'ses-report', message: 'Continue', ...more })
  const take = async () => {
    const found = await s.claim(token)
    const runs = found.length ? found : await s.claim(token)
    assert.equal(runs.length, 1)
    return runs[0]!
  }
  const end = async (run: RunSpec, event: object = done) => {
    assert.equal((await s.report(token, run.id, run.leaseToken, [{ type: 'started', seq: 1, sessionId: 'agent-report' }, { seq: 2, ...event }])).status, 200)
  }
  const first = await send({ inputs: [{ fileId, path }], message: 'Read this', sources: privateSource ? ['doc-a'] : [] })
  const run = await take()
  assert.deepEqual(paths(run), onTime ? pair : [path])
  await end(run, question ? { type: 'question', text: 'What next?' } : { ...done, usedWeb })
  const read = async () => {
    s.platform.clock.advance(60_000)
    assert.equal((await s.files.text(account, fileId))?.status, 'ok')
    await s.poll(token)
  }
  if (ready && !onTime) await read()
  const stored = async (id: string) => (await s.platform.db.query<{ inputs: Record<string, unknown>[]; prompt: string; fresh_prompt: string }>('select inputs, prompt, fresh_prompt from runs_runs where id = $1', [id])).rows[0]!
  return { ...s, account, first, fileId, write, send, take, end, read, close, stored, remove: () => s.files.remove(account, fileId) }
}

test('the next message shows only what the person attached to it', async t => {
  const s = await earlier(t)
  const next = await s.send()
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.deepEqual(next.inputs, [])
  assert.deepEqual((await s.runs.get(s.account, next.id))?.inputs, [])
  assert.deepEqual((await s.record(s.account, 'agentRuns', next.id))?.['inputs'], [])
  assert.deepEqual((await s.stored(next.id)).inputs.map(f => [f['textLater'], f['textFrom']]), [[true, s.first.id], [true, s.first.id]])
  assert.ok(run.inputs.every(file => !('textLater' in file) && !('textFrom' in file)))
})

test('two sends of one message take one copy and leave the earlier prompts and inputs intact', async t => {
  const s = await earlier(t)
  const before = await s.stored(s.first.id)
  const [a, b] = await Promise.all([s.send({ requestId: 'next' }), s.send({ requestId: 'next' })])
  assert.equal(a.id, b.id)
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  await s.end(run)
  await s.send()
  assert.deepEqual(paths(await s.take()), [])
  assert.deepEqual(await s.stored(s.first.id), before)
})

test('a stop before a computer takes the message leaves the copy for the next message', async t => {
  const s = await earlier(t)
  await s.runs.stop(s.account, (await s.send()).id)
  await s.send()
  assert.deepEqual(paths(await s.take()), pair)
})

for (const usedWeb of [true, false]) for (const stopped of [false, true]) test(`a message that brings the text of an earlier file ${usedWeb ? 'keeps the web mark of the message with that file' : 'has no web mark when nothing before it used the web'}${stopped ? ', also after a stop' : ''}`, async t => {
  const s = await earlier(t, { usedWeb })
  const markOf = async (id: RunId) => (await s.runs.usedWeb(s.account, [id])).get(id)
  if (stopped) await s.runs.stop(s.account, (await s.send()).id)
  const next = await s.send()
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.equal(await markOf(next.id), usedWeb || null)
  await s.end(run, { ...done, usedWeb: false })
  assert.equal(await markOf(next.id), usedWeb)
})

test('trying the message again brings its earlier file and copy again', async t => {
  const s = await earlier(t)
  const next = await s.send()
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  const retry = await s.runs.rerun(s.account, next.id, { startedBy: s.account })
  assert.deepEqual(paths(await s.take()), pair)
  assert.deepEqual(retry.inputs, [])
})

test('a message goes out quietly while the earlier text is unavailable and the next gets it', async t => {
  const s = await earlier(t, { ready: false })
  const next = await s.send()
  assert.equal(next.queuedReason, null)
  const run = await s.take()
  assert.deepEqual(paths(run), [])
  await s.end(run)
  await s.read()
  await s.send()
  assert.deepEqual(paths(await s.take()), pair)
})

for (const when of ['before', 'after']) for (const reason of ['closed', 'deleted']) test(`an earlier file ${reason} ${when} the next message was sent stays out of its files and prompt`, async t => {
  const s = await earlier(t, { privateSource: reason === 'closed' })
  const change = reason === 'closed' ? s.close : s.remove
  if (when === 'before') await change()
  await s.send()
  if (when === 'after') await change()
  const run = await s.take()
  assert.deepEqual([paths(run), run.prompt.includes(path)], [[], false])
})

test('a newer file at the same path takes the place of the earlier one', async t => {
  const s = await earlier(t)
  const { id } = await s.files.put(s.account, { name: 'report.docx', source: 'upload', body })
  await s.files.text(s.account, id)
  await s.send({ inputs: [{ fileId: id, path }] })
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.equal(run.inputs[0]?.fileId, id)
  assert.doesNotMatch(run.prompt, /now read.*report/)
})

test('two different messages sent together leave one run with the copy', async t => {
  const s = await earlier(t)
  const results = await Promise.allSettled(['one', 'two'].map(message => s.send({ requestId: message, message })))
  assert.deepEqual(results.map(result => result.status === 'fulfilled' ? 'sent' : result.reason.code).toSorted(), ['sent', 'session_busy'])
  assert.deepEqual(paths(await s.take()), pair)
})

test('both prompts name the newly read report as an earlier file', async t => {
  const s = await earlier(t)
  const next = await s.send()
  const run = await s.take()
  assert.equal(run.resumeSessionId, 'agent-report')
  for (const prompt of [run.prompt, (await s.stored(next.id)).fresh_prompt]) {
    assert.match(prompt, /now read.*earlier in this conversation: inputs\/report\.docx\./)
    assert.doesNotMatch(prompt, /files for this request are.*report/)
  }
})

test('an earlier upload keeps the run outside and the web off', async t => {
  const s = await earlier(t, { upload: true })
  await s.send()
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.deepEqual([run.mode, run.web], ['outside', false])
})

test('the text copy of an earlier channel file carries its outside mark', async t => {
  const s = await earlier(t)
  await s.send()
  const copy = (await s.take()).inputs.find(f => f.path === pair[1])
  assert.ok(copy)
  assert.equal((await s.files.meta(s.account, copy.fileId))?.outside, true)
})

for (const onTime of [true, false]) test(`a project conversation can use the web with an upload first read ${onTime ? 'on time' : 'later'}`, async t => {
  const s = await earlier(t, { upload: true, onTime })
  let copy = s.first.inputs.find(file => file.path === pair[1])
  if (!onTime) {
    await s.send()
    const run = await s.take()
    copy = run.inputs.find(file => file.path === pair[1])
    await s.end(run)
  }
  assert.ok(copy)
  const file = { id: s.fileId, fileId: s.fileId, name: 'report.docx', usedByLegan: true }
  await s.write('projects', 'library', { name: 'Library', files: [file] })
  await s.send({ sessionId: 'ses-project', projectId: 'library' })
  const next = await s.take()
  assert.deepEqual(paths(next), pair)
  assert.equal(next.inputs.find(f => f.path === pair[1])?.fileId, copy.fileId)
  assert.deepEqual([next.mode, next.web], ['work', true])
})

test('an answer brings the text of the earlier file', async t => {
  const s = await earlier(t, { question: true })
  await s.runs.answer(s.account, s.first.id, { startedBy: s.account, text: 'Summarize' })
  const run = await s.take()
  assert.deepEqual(paths(run), pair)
  assert.match(run.prompt, /now read.*report\.docx/)
})

test('a start waits for a successful check of the earlier message and can be tried again', async t => {
  const s = await earlier(t)
  let busy = true
  s.runs.deletedMessages(async () => {
    if (busy) throw new Error('Busy')
    return new Set()
  })
  const send = () => s.send({ requestId: 'next' })
  await assert.rejects(send(), /Busy/)
  busy = false
  await send()
  assert.deepEqual(paths(await s.take()), pair)
})

test('an earlier file still awaiting its text needs no message lookup', async t => {
  const s = await earlier(t, { ready: false })
  s.runs.deletedMessages(async () => { throw new Error('Busy') })
  await s.send()
  assert.deepEqual(paths(await s.take()), [])
})
