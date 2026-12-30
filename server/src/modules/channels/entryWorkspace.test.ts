import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, onTelegram, settleAll, an } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'
import { atWork } from './testing/working.ts'

async function stored({ platform: { db } }: Setup, id: string | undefined): Promise<string | null> {
  const { rows: tables } = await db.query<{ name: string }>("select table_name as name from information_schema.columns where table_schema = current_schema() and column_name in ('id', 'workspace_id') group by table_name having count(*) = 2")
  const found = await Promise.all(tables.map(async ({ name }) => (await db.query<{ workspace: string | null }>(`select workspace_id as workspace from "${name}" where id = $1`, [id])).rows))
  assert.equal(found.flat().length, 1, `one row is ${id}`)
  return found.flat()[0]?.workspace ?? null
}

async function createWorkspace(s: Setup, headers: Record<string, string>) {
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
}

test('a message in the app and its answer store the workspace the sender is in, and one sent to a workspace of somebody else stores nothing', async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await createWorkspace(s, headers)
  const { accountId: named } = await signIn(s, 'other@legan.test')
  const send = (id: string, text: string, query = '', chosen: Record<string, string> = {}) => s.app.request(`/api/channels/app/messages${query}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', ...chosen }, body: JSON.stringify({ id, text, workspace: named, workspaceId: named, workspace_id: named }) })
  assert.equal((await send('message-0', 'What is waiting there?', `?workspace=${named}`)).status, 404)
  assert.equal((await send('message-0', 'What is waiting there?', '', { 'x-legan-workspace': named })).status, 404)
  assert.deepEqual(await history(s, headers), [])
  assert.equal((await send('message-1', 'What is waiting?')).status, 201)
  assert.equal((await send('message-1', 'What is waiting?')).status, 200)
  s.platform.clock.advance(1500)
  await computer.claim()
  await s.conversation.look()
  const run = (await computer.claim()).find(one => one.mode === 'chat')
  assert.ok(run)
  await computer.finish(run, 'Nothing is waiting.')
  await settleAll(s)
  const entries = await history(s, headers)
  assert.deepEqual(entries.map(entry => entry.text), ['What is waiting?', 'Nothing is waiting.'])
  assert.deepEqual(await Promise.all(entries.map(({ id }) => stored(s, id))), [accountId, accountId])
})

test(`a mail and a Telegram message store no workspace, and the result of their work stores the workspace of the run`, async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await createWorkspace(s, headers)
  const come = { email: () => sendEmail(s, fixture('1-new-request.eml')), telegram: () => postUpdate(s, privateMessage(an, { text: 'Write a memo on the new VAT rate' }, 101)) }
  for (const [channel, arrives] of Object.entries(come)) {
    await arrives()
    await settleAll(s)
    s.platform.clock.advance(1000)
    const [run] = await computer.claim()
    assert.ok(run)
    await computer.finish(run, 'The memo is ready.', [{ path: 'memo.txt', content: 'memo' }])
    await settleAll(s)
    s.platform.clock.advance(1000)
    const entries = (await history(s, headers)).filter(entry => entry.channel === channel)
    const heard = entries.filter(entry => entry.author === 'person')
    const result = entries.at(-1)
    assert.equal(heard.length, 1)
    assert.ok(result)
    if (channel === 'telegram') assert.match(result.text ?? '', /The memo is ready\./)
    assert.equal((result.content['files'] as unknown[]).length, 1)
    assert.equal(await stored(s, heard[0]?.id), null)
    assert.equal(await stored(s, result.id), accountId)
  }
})

test(`a notice about a run stores the workspace of the run, and a due date and the daily note store none`, async t => {
  const { s, headers, computer, begins, claimed, drain, patch, at, accountId } = await atWork(t)
  await begins()
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  const newest = async () => (await history(s, headers)).at(-1)
  const asks = await newest()
  assert.match(asks?.text ?? '', /has a question/)
  assert.equal(await stored(s, asks?.id), accountId)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  assert.equal((await patch({ note: '17:00' })).status, 200)
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-17T17:00:00Z')
  const entries = await history(s, headers)
  const due = entries.find(entry => entry.text?.startsWith('ABC-13 Send the bill is due'))
  const note = entries.find(entry => entry.text?.startsWith('Legan: your daily note.'))
  assert.ok(due && note)
  assert.deepEqual([await stored(s, due.id), await stored(s, note.id)], [null, null])
})

test('a message copied into the conversation stores no workspace', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await createWorkspace(s, headers)
  const { db, clock } = s.platform
  await s.conversation.record(db, accountId, { key: 'asked', kind: 'message', author: 'person', origin: 'own', channel: 'email', text: 'Old request', content: { files: [] }, refs: ['email:<old.1@khachhang.vn>'], workspace: accountId, at: clock.now() })
  const payload = { to: 'an@khachhang.vn', subject: 'Re: Old request', text: 'Words of an old reply', messageId: '<legan.1@in.legan.app>', inReplyTo: '<old.1@khachhang.vn>', references: [], replyTo: 'x', files: [] }
  await db.query("insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at) values ('channels:reply:run_1', $1, 'ISS-1', 'email', 'sent', $2, $3)", [accountId, JSON.stringify(payload), new Date(clock.now().getTime() + 1000)])
  await s.copy()
  const copied = (await history(s, headers)).find(entry => entry.kind === 'card') as { id: string; belongsTo?: string | null } | undefined
  assert.ok(copied?.belongsTo)
  assert.equal(await stored(s, copied.id), null)
})
