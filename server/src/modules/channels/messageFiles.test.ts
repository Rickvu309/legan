import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { history, settleAll } from './testing/chatting.ts'
import { setup, signIn } from './testing/support.ts'

async function messages(t: TestContext) {
  const start = identity.start.bind(identity)
  let other: AccountId | undefined
  t.mock.method(identity, 'start', (...args: Parameters<typeof start>) => {
    const people = start(...args)
    const readerOf = people.requireReader
    people.requireReader = async ctx => {
      const reader = await readerOf(ctx)
      return other ? { workspace: other, person: reader.person } : reader
    }
    const membership = people.membershipIn
    people.membershipIn = (tx, reader) => other && reader.workspace === other
      ? Promise.resolve({ role: reader.person === other ? 'Owner' : 'Member', sole: false, rightsRevision: '1' })
      : membership(tx, reader)
    return people
  })
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'owner@example.invalid')
  const upload = (uploader: AccountId, name: string) => s.files.put(other ?? accountId, { name, body: Buffer.from('Line one'), source: 'upload', uploader })
  const send = async (files: string[]) => {
    const reply = await s.app.request('/api/channels/app/messages', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'message-one', text: 'Read this', files }),
    })
    const request = reply.headers.get('x-request-id')
    const body = await reply.text()
    return { status: reply.status, body: request ? body.replaceAll(request, 'request') : body }
  }
  const join = async () => {
    other = (await signIn(s, 'member@example.invalid')).accountId
    return other
  }
  return { s, accountId, join, upload, send, entries: () => history(s, headers) }
}

test('a person alone sends a file once and can repeat the same request', async t => {
  const c = await messages(t)
  const file = await c.upload(c.accountId, 'plan.txt')
  assert.equal((await c.send([file.id])).status, 201)
  assert.equal((await c.send([file.id])).status, 200)
  assert.deepEqual((await c.entries()).map(entry => entry.content['files']), [[{ fileId: file.id, name: file.name }]])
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
  const { rows } = await c.s.platform.db.query("select outcome->>'why' as why from channels_inbound where account_id = $1", [c.accountId])
  assert.deepEqual(rows, [{ why: 'One of the files is gone. Send your message again with the file. Your message is kept in the issue.' }])
})
