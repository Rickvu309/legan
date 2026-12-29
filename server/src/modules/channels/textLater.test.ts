import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

for (const remove of ['never', 'before reading', 'after reading', 'while queued']) test(`a follow-up by mail gets the earlier text only while its message remains (deleted ${remove})`, async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const { open } = s.platform.files
  const busy = t.mock.method(s.platform.files, 'open', (key: string) => key.includes('file_') ? new Readable({ read() { this.destroy(new Error('Busy')) } }) : open.call(s.platform.files, key))
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  const [first] = await computer.claim()
  assert.ok(first)
  assert.equal(first.inputs.length, 1)
  busy.mock.restore()
  await computer.finish(first, 'Ready')
  await settleAll(s)
  const entry = (await history(s, headers)).find(e => e.author === 'person')
  assert.ok(entry)
  const forget = async () => {
    assert.ok((await s.app.request('/api/bot/entries/' + entry.id, { method: 'DELETE', headers })).ok)
    await settleAll(s)
  }
  if (remove === 'before reading') await forget()
  s.platform.clock.advance(60_000)
  const read = await s.files.text(accountId, first.inputs[0]!.fileId as FileId)
  if (remove !== 'before reading') assert.equal(read?.status, 'ok')
  if (remove === 'after reading') await forget()
  const to = (await s.handle.replyAddress(accountId, 'ISS-1'))!
  await sendEmail(s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', to), { to })
  await settleAll(s)
  if (remove === 'while queued') await forget()
  const [next] = await computer.claim()
  const taken = next ?? (await computer.claim())[0]
  assert.ok(taken)
  const path = first.inputs[0]!.path
  assert.deepEqual(taken.inputs.map(f => f.path), remove === 'never' ? [path, path + '.txt'] : [])
  assert.equal(taken.prompt.includes(path), remove === 'never')
  if (remove === 'never') assert.match(taken.prompt, /now read.*earlier in this conversation/)
})

const body = readFileSync(new URL('./fixtures/report.docx', import.meta.url))

test('a deleted second part of an album keeps both late texts out of the next message', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  const { put } = s.files
  t.mock.method(s.files, 'put', (account: typeof accountId, file: Parameters<typeof put>[1]) => put(account, file.source === 'channel' ? { ...file, body } : file))
  const busy = t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  for (const id of [501, 502]) {
    const name = id + '.docx'
    const document = { file_id: name, file_unique_id: name, file_name: name, file_size: 19 }
    await postUpdate(s, privateMessage(an, { media_group_id: 'album', caption: 'Read', document }, id))
  }
  s.platform.clock.advance(3000)
  await settleAll(s)
  const [first] = await computer.claim()
  assert.ok(first)
  assert.equal(first.inputs.length, 2)
  busy.mock.restore()
  await computer.finish(first, 'Ready')
  await settleAll(s)
  s.platform.clock.advance(60_000)
  for (const file of first.inputs) assert.equal((await s.files.text(accountId, file.fileId as FileId))?.status, 'ok')
  const { rowCount } = await s.platform.db.query('update channels_inbound set text_deleted_at = $2 where account_id = $1 and joined_to is not null and run_id is null', [accountId, s.platform.clock.now()])
  assert.equal(rowCount, 1)
  const run = await s.runs.get(accountId, first.id)
  assert.ok(run)
  await s.runs.start(accountId, { sessionId: run.sessionId, issueId: run.issueId, message: 'Continue' })
  const [next] = await computer.claim()
  assert.ok(next)
  assert.deepEqual(next.inputs, [])
  assert.doesNotMatch(next.prompt, /50[12]\.docx/)
})

test('an app message has its earlier copy without a channel entry', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const busy = t.mock.method(s.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const { id } = await s.files.put(accountId, { source: 'upload', name: 'report.docx', body })
  assert.equal((await s.files.text(accountId, id))?.status, 'waiting')
  busy.mock.restore()
  const request = { sessionId: 'ses-report', message: 'Read' }
  await s.runs.start(accountId, { ...request, inputs: [{ fileId: id, path: 'inputs/report.docx' }] })
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Ready')
  s.platform.clock.advance(60_000)
  assert.equal((await s.files.text(accountId, id))?.status, 'ok')
  await s.runs.start(accountId, { ...request, message: 'Continue' })
  const [next] = await computer.claim()
  assert.deepEqual(next?.inputs.map(file => file.path), ['inputs/report.docx', 'inputs/report.docx.txt'])
})

for (const tries of [2, 3]) for (const remove of ['never', 'before reading', 'after reading', 'while queued']) test(`a text read after try ${tries} of a mail goes along only while its message remains (deleted ${remove})`, async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const { open } = s.platform.files
  const busy = t.mock.method(s.platform.files, 'open', (key: string) => key.includes('file_') ? new Readable({ read() { this.destroy(new Error('Busy')) } }) : open.call(s.platform.files, key))
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  let [run] = await computer.claim()
  for (let done = 1; done < tries; done += 1) {
    assert.ok(run)
    assert.equal((await computer.events(run, [{ seq: 1, type: 'failed', error: 'No network' }])).status, 200)
    await settleAll(s)
    await s.runs.rerun(accountId, run.id)
    ;[run] = await computer.claim()
  }
  assert.ok(run)
  assert.equal(run.inputs.length, 1)
  busy.mock.restore()
  await computer.finish(run, 'Ready')
  await settleAll(s)
  const entry = (await history(s, headers)).find(e => e.author === 'person')
  assert.ok(entry)
  const forget = async () => {
    assert.ok((await s.app.request('/api/bot/entries/' + entry.id, { method: 'DELETE', headers })).ok)
    await settleAll(s)
  }
  if (remove === 'before reading') await forget()
  s.platform.clock.advance(60_000)
  await s.files.text(accountId, run.inputs[0]!.fileId as FileId)
  if (remove === 'after reading') await forget()
  const view = await s.runs.get(accountId, run.id)
  assert.ok(view)
  await s.runs.start(accountId, { sessionId: view.sessionId, issueId: view.issueId, message: 'Continue' })
  if (remove === 'while queued') await forget()
  const next = (await computer.claim())[0] ?? (await computer.claim())[0]
  assert.ok(next)
  const path = run.inputs[0]!.path
  assert.deepEqual(next.inputs.map(file => file.path), remove === 'never' ? [path, path + '.txt'] : [])
  assert.equal(next.prompt.includes(path), remove === 'never')
})
