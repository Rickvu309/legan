import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { conversationFiles } from './held.ts'
import { chat } from './testing/chat.ts'

async function example(t: TestContext) {
  const { handle, db, accountId, files, records, platform, headers, app, history } = await chat(t)
  const body = Buffer.from('Plan')
  const file = await files.put(accountId, { name: 'plan.txt', body, source: 'upload' })
  const ref = { name: file.name, fileId: file.id }
  let n = 0
  const write = async (collection: string, id: string, data?: Record<string, unknown>) => {
    const [result] = await records.mutate(accountId, 'browser', [{ mutationId: 'edit-' + ++n, collection, id, ...(data ? { op: 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  const issue = (attached = true, importedPrivate = false) => write('issues', 'ISS-1', {
    team: null, title: 'Plan', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], importedPrivate, files: attached ? [ref] : [],
  })
  const send = (author: 'person' | 'legan', itemId: string | null, listed = true) => handle.record(db, accountId, {
    key: 'message-' + ++n, channel: 'app', kind: 'message', ...(author === 'person' ? { author, origin: 'outside' as const } : { author, origin: 'legan' as const }),
    itemId, text: 'Plan', content: { files: listed ? [ref] : [] }, at: platform.clock.now(),
  })
  const answer = await send('legan', 'ISS-1')
  const read = async (id: string, opens: boolean, as = headers) => {
    const path = '/api/bot/entries/' + id + '/files/' + file.id
    for (const suffix of ['', '/text']) {
      const res = await app.request(path + suffix, { headers: as })
      assert.equal(res.status, opens ? 200 : 404)
      if (!opens) assert.match(await res.text(), /This file does not exist\./)
      else if (!suffix) assert.deepEqual(Buffer.from(await res.arrayBuffer()), body)
    }
  }
  const check = async (opens: boolean, id = answer) => {
    const entry = (await history()).find(e => e.id === id)
    assert.deepEqual(entry?.content['files'], opens ? [ref] : [{ name: ref.name }])
    await read(id, opens)
  }
  return { db, handle, records, accountId, issue, write, answer, send, read, check, ref, app, platform, headers, history }
}

test('a file under an answer opens as long as its issue is there, and again after Undo', async t => {
  const c = await example(t)
  await c.issue()
  await c.issue(false)
  await c.check(true)
  await c.write('issues', 'ISS-1')
  await c.check(false)
  await c.issue()
  await c.check(true)
})

test('a file you sent opens as long as its message is there', async t => {
  const c = await example(t)
  const sent = await c.send('person', 'ISS-1')
  await c.issue()
  await c.write('issues', 'ISS-1')
  await c.check(true, sent)
  await c.check(true)
  await c.app.request('/api/bot/entries/' + sent, { method: 'DELETE', headers: c.headers })
  await c.check(false)
})

test('a private issue leaves the answer and its file visible to its owner', async t => {
  const c = await example(t)
  await c.issue()
  await c.issue(true, true)
  assert.equal((await c.history())[0]?.text, 'Plan')
  await c.check(true)
})

test('a file of an answer without an issue opens for its owner from that answer', async t => {
  const c = await example(t)
  const id = await c.send('legan', null)
  await c.check(true, id)
  await c.read(id, false, (await testSignIn(c.app, c.platform, 'lin@example.invalid')).headers)
  await c.read(await c.send('legan', null, false), false)
})

test('a file on a living issue comes only from the account that owns the answer', async t => {
  const s = await chat(t)
  const other = await testSignIn(s.app, s.platform, 'lin@example.invalid')
  const file = await s.files.put(other.accountId, { name: 'notes.txt', body: Buffer.from('Workshop notes'), source: 'upload' })
  const [issue] = await s.records.mutate(s.accountId, 'browser', [{ mutationId: 'plan', collection: 'issues', id: 'ISS-1', op: 'put', data: { team: null, title: 'Plan', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  assert.equal(issue?.status, 'applied')
  const files = ['file_missing', file.id].map(fileId => ({ name: 'Plan.txt', fileId }))
  const id = await s.handle.record(s.db, s.accountId, {
    key: 'report', channel: 'app', kind: 'message', author: 'legan', origin: 'legan', itemId: 'ISS-1',
    text: 'Plan', content: { files }, at: s.platform.clock.now(),
  })
  const history = await s.history()
  assert.deepEqual(history[0]?.content['files'], files)
  assert.doesNotMatch(JSON.stringify(history), /notes.txt|Workshop notes/)
  for (const { fileId } of files) {
    for (const suffix of ['', '/text']) {
      const res = await s.app.request('/api/bot/entries/' + id + '/files/' + fileId + suffix, { headers: s.headers })
      assert.equal(res.status, 404)
      const text = await res.text()
      assert.match(text, /This file does not exist\./)
      assert.doesNotMatch(text, /notes.txt|Workshop notes/)
    }
  }
})

test('an old entry with another form of file list shows no files, and the history stays readable', async t => {
  const s = await chat(t)
  const odd = await s.write('Old message')
  const file = await s.files.put(s.accountId, { name: 'plan.txt', body: Buffer.from('Plan'), source: 'upload' })
  await s.db.query("update bot_entries set content = jsonb_build_object('files', jsonb_build_object('fileId', $2::text)) where id = $1", [odd, file.id])
  await s.handle.record(s.db, s.accountId, {
    key: 'report', channel: 'app', kind: 'message', author: 'legan', origin: 'legan', itemId: 'ISS-1',
    text: 'Plan', content: { files: [{ name: file.name, fileId: file.id }] }, at: s.platform.clock.now(),
  })
  const history = await s.history()
  assert.deepEqual(history.map(e => e.content['files']), [[], [{ name: file.name }]])
  assert.equal((await s.app.request('/api/bot/entries/' + odd + '/files/' + file.id, { headers: s.headers })).status, 404)
})

const lookup = async (): Promise<never> => assert.fail('unexpected lookup')

test('an entry without a file or holding its own file needs no issue lookup', async t => {
  const s = await chat(t)
  const attachments = conversationFiles(s.db, { list: lookup })
  await s.write('Hello')
  const plain = await s.history()
  assert.deepEqual(await attachments.visible(s.accountId, plain), plain)
  await s.handle.record(s.db, s.accountId, {
    key: 'sent', channel: 'app', kind: 'message', author: 'person', origin: 'outside',
    text: 'Plan', content: { files: [{ name: 'Plan.pdf', fileId: 'file_plan' }] }, at: s.platform.clock.now(),
  })
  const sent = await s.history()
  assert.deepEqual(await attachments.visible(s.accountId, sent), sent)
})

test('a shared file stays visible from each answer when one has no issue', async t => {
  const c = await example(t)
  await c.issue()
  await c.write('issues', 'ISS-1')
  const separate = await c.send('legan', null)
  await c.check(true)
  await c.check(true, separate)
})

test('only a file reference in the same account keeps a file visible after issue deletion', async t => {
  const c = await example(t)
  await c.issue()
  await c.write('issues', 'ISS-1')
  const other = await testSignIn(c.app, c.platform, 'lin@example.invalid')
  const plain = await c.send('person', null)
  await c.db.query('update bot_entries set content = $2 where id = $1', [plain, { files: [c.ref.name, c.ref.fileId] }])
  await c.handle.record(c.db, other.accountId, {
    key: 'notes', channel: 'app', kind: 'message', author: 'person', origin: 'outside',
    text: 'Notes', content: { files: [c.ref] }, at: c.platform.clock.now(),
  })
  await c.check(false)
  assert.deepEqual((await c.history()).find(entry => entry.id === plain)?.content['files'], [c.ref.name, c.ref.fileId])
})

async function sharedAnswers(t: TestContext) {
  const c = await example(t)
  await c.issue()
  await c.write('issues', 'ISS-1')
  await c.write('issues', 'ISS-2', {
    team: null, title: 'Review', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [],
  })
  const live = await c.send('legan', 'ISS-2')
  return { ...c, live }
}

test('a file shared between two answers links only from the answer with a living issue', async t => {
  const c = await sharedAnswers(t)
  await c.check(true, c.live)
  await c.check(false)
})

test('each conversation file link agrees with opening that file on that entry', async t => {
  const c = await sharedAnswers(t)
  const other = await testSignIn(c.app, c.platform, 'lin@example.invalid')
  await c.handle.record(c.db, other.accountId, {
    key: 'plan', channel: 'app', kind: 'message', author: 'person', origin: 'outside',
    text: 'Plan', content: { files: [c.ref] }, at: c.platform.clock.now(),
  })
  const attachments = conversationFiles(c.db, c.records)
  for (const files of [[c.ref.name], c.ref]) {
    const id = await c.send('person', null)
    await c.db.query('update bot_entries set content = $2 where id = $1', [id, { files }])
  }
  const compare = async () => {
    const { rows } = await c.db.query<{ id: string; content: Record<string, unknown> }>('select id, content from bot_entries where account_id = $1', [c.accountId])
    const contents = new Map(rows.map(row => [row.id, row.content]))
    const entries = (await c.history()).map(entry => ({ ...entry, content: contents.get(entry.id)! }))
    for (const entry of await attachments.visible(c.accountId, entries)) {
      const shown = entry.content['files']
      const linked = Array.isArray(shown) && shown.some(file => file.fileId === c.ref.fileId)
      assert.equal(linked, await attachments.allows(c.accountId, entry.id, c.ref.fileId), entry.id)
    }
  }
  await compare()
  await c.send('person', 'ISS-1')
  await compare()
  await c.send('legan', null)
  await compare()
})
