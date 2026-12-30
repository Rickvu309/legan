import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { BODY, setup } from './testing/documents.ts'

const ask = '/api/documents/doc-1/ask'
const start = '/api/runs'

async function page() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Notes', body: BODY })
  const send = (path: string, requestId: string, sessionId: string) =>
    s.call(browser, 'POST', path, { requestId, sessionId, message: 'Make notes', text: 'Yes' })
  const sent = async (path: string, requestId: string, sessionId: string) => {
    const res = await send(path, requestId, sessionId)
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { run: { id: string } }).run.id
  }
  const session = (sessionId: string, op: 'put' | 'delete') =>
    s.sync(browser, [{ mutationId: `m-${op}-${sessionId}`, collection: 'agentSessions', id: sessionId, op, ...(op === 'put' && { data: { title: 'Notes' } }) }])
  const snapshot = () => s.records.snapshot(browser.accountId)
  const stop = (id: string) => s.ok(browser, 'POST', `/api/runs/${id}/stop`)
  return { send, sent, session, snapshot, stop }
}

async function invalid(res: Response) {
  assert.equal(res.status, 400)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'invalid_request')
}

for (const [i, prefix] of ['attempt:', 'test:', 'press:', 'try:', 'deliver:', 'refresh:', 'timer:', 'channels:', 'tap:', 'subagents:', 'mcp:', 'turn_', 'req_'].entries()) {
  test(`a page uses its own request ids for questions, answers and retries (${i + 1})`, async () => {
    const s = await page()
    const run = await s.sent(start, 'req-first', 'ses-first')
    const before = await s.snapshot()
    const replies: Response[] = []
    for (const [n, path] of [`${start}/${run}/answer`, `${start}/${run}/rerun`, ask, start].entries()) {
      replies.push(await s.send(path, prefix + n, 'ses-next-' + n))
    }
    for (const res of replies) await invalid(res)
    assert.deepEqual(await s.snapshot(), before)
  })
}

for (const [i, prefix] of ['wo-', 'test-', 'press-', 'try-', 'fits-', 'pull-', 'ch-'].entries()) {
  test(`a page goes on in a conversation of the server once it is there (${i + 1})`, async () => {
    const s = await page()
    const before = await s.snapshot()
    const chat = await s.send(start, 'req-first', prefix + 'one')
    const document = await s.send(ask, 'req-second', prefix + 'two')
    await invalid(chat)
    await invalid(document)
    assert.deepEqual(await s.snapshot(), before)
  })
}

for (const path of [start, ask]) test(`a page’s message in a stored conversation, sent again after the deletion, returns the same run (${path === start ? 'chat' : 'document'})`, async () => {
  const s = await page()
  for (const id of ['wo-one', 'ch-one']) {
    assert.equal((await s.session(id, 'put'))[0]?.status, 'applied')
    const request = 'req-' + id
    const run = await s.sent(path, request, id)
    await s.stop(run)
    assert.equal((await s.session(id, 'delete'))[0]?.status, 'applied')
    const before = await s.snapshot()
    assert.equal(await s.sent(path, request, id), run)
    await invalid(await s.send(path, 'req-next-' + id, id))
    assert.deepEqual(await s.snapshot(), before)
  }
})

test('a page can send its own requests again', async () => {
  const s = await page()
  for (const request of ['req-one', 'ask', 'msg-req-one', 'fix-one', 'page:one']) {
    const path = request === 'ask' ? ask : start
    const send = () => s.sent(path, request, 'ses-' + request)
    assert.equal(await send(), await send())
  }
})
