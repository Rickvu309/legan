import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, newId, type AccountId } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const GONE = 'One of the files is gone. Send your message again with the file. Your message is kept in the issue.'

async function messages(t: TestContext, address = 'owner@example.invalid') {
  const start = identity.start.bind(identity)
  let workspace: AccountId | undefined
  let readers = 0
  t.mock.method(identity, 'start', (...args: Parameters<typeof start>) => {
    const people = start(...args)
    const readerOf = people.requireReader
    people.requireReader = async ctx => {
      readers++
      const reader = await readerOf(ctx)
      return workspace ? { workspace, person: reader.person } : reader
    }
    const membership = people.membershipIn
    people.membershipIn = (tx, reader) => workspace && reader.workspace === workspace
      ? Promise.resolve({ role: reader.person === workspace ? 'Owner' : 'Member', sole: false, rightsRevision: '1' })
      : membership(tx, reader)
    return people
  })
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, address)
  const upload = (uploader: AccountId, name: string) => s.files.put(workspace ?? accountId, { name, body: Buffer.from('Line one'), source: 'upload', uploader })
  const send = async (files: string[], id = 'message-one') => {
    const reply = await s.app.request('/api/channels/app/messages', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ id, text: 'Read this', files }),
    })
    const request = reply.headers.get('x-request-id')
    const body = await reply.text()
    return { status: reply.status, body: request ? body.replaceAll(request, 'request') : body }
  }
  const join = async (here = false) => {
    const colleague = (await signIn(s, 'member@example.invalid')).accountId
    workspace = here ? accountId : colleague
    return colleague
  }
  return { s, accountId, join, upload, send, readers: () => readers, entries: () => history(s, headers) }
}

test('a person alone sends a file once and can repeat the same request', async t => {
  const c = await messages(t)
  const file = await c.upload(c.accountId, 'plan.txt')
  assert.equal((await c.send([file.id])).status, 201)
  assert.equal((await c.send([file.id])).status, 200)
  assert.deepEqual((await c.entries()).map(entry => entry.content['files']), [[{ fileId: file.id, name: file.name }]])
})

test('only messages with files ask for a reader and all their files are checked together', async t => {
  const c = await messages(t)
  const one = await c.upload(c.accountId, 'notes.txt')
  const two = await c.upload(c.accountId, 'report.txt')
  const open = t.mock.method(c.s.files, 'openIn')
  const before = c.readers()
  assert.equal((await c.send([])).status, 201)
  assert.equal(c.readers(), before)
  assert.equal(open.mock.callCount(), 0)
  assert.equal((await c.send([one.id, two.id], 'message-two')).status, 201)
  assert.equal(c.readers(), before + 1)
  assert.deepEqual(open.mock.calls.map(call => call.arguments[2]), [[one.id, two.id]])
})

test('a message takes only files open to its writer and answers alike for unavailable files', async t => {
  const c = await messages(t)
  const colleague = await c.join()
  const own = await c.upload(c.accountId, 'notes.txt')
  const other = await c.upload(colleague, 'figures.csv')
  const meta = t.mock.method(c.s.files, 'meta')
  const missing = await c.send([own.id, newId('file')])
  assert.equal(missing.status, 404)
  assert.deepEqual(await c.send([own.id, other.id]), missing)
  assert.deepEqual(await c.send([own.id, 'bad-id']), missing)
  assert.ok(meta.mock.calls.every(call => call.arguments[1] !== other.id))
  assert.deepEqual(await c.entries(), [])
  assert.equal((await c.send([own.id])).status, 201)
  const { rows } = await c.s.platform.db.query('select account_id from channels_inbound')
  assert.deepEqual(rows, [{ account_id: c.accountId }])
})

test('a queued message checks the file again before giving it to work', async t => {
  const c = await messages(t)
  const file = await c.upload(c.accountId, 'plan.txt')
  assert.equal((await c.send([file.id])).status, 201)
  t.mock.method(c.s.files, 'openIn', async () => new Set())
  const start = t.mock.method(c.s.runs, 'start')
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  assert.equal(start.mock.callCount(), 0)
  assert.equal(await refusal(c.s), GONE)
})

async function refusal(s: Awaited<ReturnType<typeof setup>>) {
  const { rows } = await s.platform.db.query<{ why: string }>("select outcome->>'why' as why from channels_inbound order by seq desc limit 1")
  return rows[0]?.why
}

test('a closed file in the current workspace has the same answer as a missing file', async t => {
  const c = await messages(t)
  const file = await c.upload(c.accountId, 'numbers.csv')
  t.mock.method(c.s.files, 'openIn', async () => new Set())
  const missing = await c.send([newId('file')])
  assert.equal(missing.status, 404)
  assert.deepEqual(await c.send([file.id]), missing)
  assert.deepEqual(await c.entries(), [])
})

test('a file closed before an answer leaves the question open', async t => {
  const c = await messages(t)
  const computer = await runner(c.s, c.accountId)
  await computer.claim()
  const file = await c.upload(c.accountId, 'plan.txt')
  assert.equal((await c.send([file.id])).status, 201)
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  const [run] = await computer.claim()
  assert.ok(run)
  await computer.ask(run, 'Which figures?')
  await settleAll(c.s)
  const next = await c.upload(c.accountId, 'numbers.csv')
  assert.equal((await c.send([next.id], 'answer-one')).status, 201)
  await c.s.platform.db.query("update channels_inbound set continues_item_id = 'ISS-1' where status = 'accepted' and account_id = $1", [c.accountId])
  const answer = t.mock.method(c.s.runs, 'answer')
  t.mock.method(c.s.files, 'openIn', async () => new Set())
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  assert.equal(answer.mock.callCount(), 0)
  assert.equal(await refusal(c.s), GONE)
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, 'waiting_input')
})

test('a file closed during a start is refused without fetching its name again', async t => {
  const c = await messages(t)
  const file = await c.upload(c.accountId, 'plan.txt')
  assert.equal((await c.send([file.id])).status, 201)
  const meta = t.mock.method(c.s.files, 'meta')
  t.mock.method(c.s.runs, 'start', async () => {
    t.mock.method(c.s.files, 'openIn', async () => new Set())
    throw new HttpError(404, 'file_not_found', 'gone')
  })
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  assert.equal(meta.mock.callCount(), 0)
  assert.equal(await refusal(c.s), GONE)
})

test('a Telegram file delivered with a message starts work in a shared workspace', async t => {
  const c = await messages(t)
  await c.join(true)
  await onTelegram(c.s, c.accountId)
  const computer = await runner(c.s, c.accountId)
  await computer.claim()
  await postUpdate(c.s, privateMessage(an, { caption: 'Read this', document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }))
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  const [run] = await computer.claim()
  assert.ok(run)
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.inputs.map(input => input.path), ['inputs/lease.txt'])
})

test('a file delivered by email starts work in a shared workspace', async t => {
  const c = await messages(t, 'an@khachhang.vn')
  await c.join(true)
  const computer = await runner(c.s, c.accountId)
  await computer.claim()
  assert.equal((await sendEmail(c.s, fixture('1-new-request.eml'))).status, 202)
  c.s.platform.clock.advance(2100)
  await settleAll(c.s)
  const [run] = await computer.claim()
  assert.ok(run)
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.inputs.map(input => input.path), ['inputs/Hợp đồng thuê nhà.docx', 'inputs/Hợp đồng thuê nhà.docx.txt'])
})
