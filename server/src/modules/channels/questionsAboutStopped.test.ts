import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { settleAll, texts } from './testing/chatting.ts'
import { atWork } from './testing/working.ts'

const WHY = 'Why did it stop?'
const PROTECTED = 'The file prices.xlsx is protected with a password.'

async function stopped(t: TestContext, { thread = 'on' }: { thread?: 'on' | 'off' } = {}) {
  const c = await atWork(t, thread === 'on' ? { thread } : {})
  const { s, accountId } = c
  await c.begins()
  await c.computer.fail(await c.claimed(), PROTECTED)
  await c.drain()
  const first = (await s.runs.newestOn(accountId, 'ABC-12'))?.id
  const { rows } = await s.platform.db.query<{ id: string }>("select telegram_message_id as id from channels_outbound where account_id = $1 and work_item_id = 'ABC-12' order by created_at desc limit 1", [accountId])
  const notice = Number(rows[0]?.id)
  assert.ok(notice)
  const reply = async (text: string, more: Record<string, unknown> = {}) => {
    s.telegramCalls.length = 0
    await c.write(text, { reply_to_message: { message_id: notice }, ...more })
    s.platform.clock.advance(1000)
    await s.conversation.look()
  }
  const change = async (op: 'patch' | 'delete' | 'put', data?: object) => {
    const [result] = await s.records.mutate(accountId, op === 'delete' ? 'browser' : 'server:workspace', [{ mutationId: `workspace:${op}:${s.platform.clock.now().getTime()}`, collection: 'issues', id: 'ABC-12', op, ...(data && { data }) } as never])
    assert.equal(result?.status, 'applied')
    s.platform.clock.advance(1000)
  }
  const isWorkedOn = async () => (await s.runs.newestOn(accountId, 'ABC-12'))?.id !== first
  const placed = async () => (await s.platform.db.query<{ item: string | null }>('select continues_item_id as item from channels_inbound where account_id = $1 order by seq desc limit 1', [accountId])).rows[0]?.item
  const comments = async () => (await s.records.list<string>(accountId, 'activity')).filter(({ data }) => data?.['issue'] === 'ABC-12' && data['kind'] === 'comment' && data['who'] !== 'legan').map(({ data }) => data?.['text'])
  const asked = async () => {
    const [spec] = await c.computer.claim()
    assert.equal(spec?.mode, 'chat')
    return spec!
  }
  return { ...c, reply, change, isWorkedOn, placed, comments, asked }
}

test('a question in reply to a notice of stopped work is answered, and no work starts', async t => {
  const c = await stopped(t)
  await c.reply(WHY)
  const spec = await c.asked()
  assert.match(spec.prompt, /  Why did it stop\?\nMessage \S+ is a reply to:\n<<<MATERIAL mark:\w+ work, [^\n]*, your notice that it failed and stopped>>>\nABC-12 \| todo \| Client memo\n/)
  await c.computer.finish(spec, 'ABC-12 stopped, because prices.xlsx has a password.')
  await settleAll(c.s)
  assert.deepEqual([texts(c.s), await c.isWorkedOn(), await c.comments()], [['ABC-12 stopped, because prices.xlsx has a password.'], false, []])
})

test('a question that asks for another try starts the work with the person’s words', async t => {
  const c = await stopped(t)
  await c.reply('Can you try again?')
  const spec = await c.asked()
  assert.ok(spec.tools)
  const id = /message (ent_\w+):\n {2}Can you try again\?/.exec(spec.prompt)?.[1]
  const res = await c.s.app.request(spec.tools.path, { method: 'POST', headers: { authorization: `Bearer ${spec.tools.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'continue_work', arguments: { item: 'ABC-12', messages: [id] } } }) })
  assert.equal(res.status, 200)
  await c.computer.finish(spec, 'I’ll pass that on.')
  await settleAll(c.s)
  assert.deepEqual([await c.isWorkedOn(), await c.comments()], [true, ['Can you try again?']])
})

for (const how of ['fails', 'is empty'] as const) {
  test(`when the answer to such a question ${how}, the person hears it and the question stays in the conversation`, async t => {
    const c = await stopped(t)
    await c.reply(WHY)
    const spec = await c.asked()
    await (how === 'fails' ? c.computer.fail(spec, 'The disk is full.') : c.computer.finish(spec, ' '))
    await settleAll(c.s)
    assert.match(texts(c.s).join('\n'), how === 'fails' ? /^I could not answer this\. The disk is full\.$/ : /^I could not answer this\. Claude Code ended without an answer\.$/)
    const history = (await (await c.s.app.request('/api/bot/history', { headers: c.headers })).json()) as { entries: { author: string; text: string }[] }
    assert.ok(history.entries.some(entry => entry.author === 'person' && entry.text === WHY))
    assert.equal(await c.isWorkedOn(), false)
  })
}

type Stopped = Awaited<ReturnType<typeof stopped>>

const AS_BEFORE: Record<string, { text?: string; thread?: 'off'; more?: Record<string, unknown>; before?: (c: Stopped) => Promise<unknown> }> = {
  'a reply without a question mark at its end': { text: 'Why? Try again.' },
  'a question from someone else': { more: { forward_origin: { type: 'hidden_user' } } },
  'a question with a file': { text: '', more: { caption: WHY, document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'prices.txt', file_size: 5 } } },
  'a question about a finished issue': { before: c => c.change('patch', { status: 'done' }) },
  'a question about a cancelled issue': { before: c => c.change('patch', { status: 'canceled' }) },
  'a question about an issue that is private now': { before: c => c.change('patch', { importedPrivate: true }) },
  'a question about a deleted issue': { before: c => c.change('delete') },
  'a question about a new issue with the number of a deleted one': { before: async c => { await c.change('delete'); await c.change('put', { title: 'Lease', status: 'todo' }) } },
  'a question once newer work has begun': { before: c => c.begins() },
  'a question once newer work has failed too': { before: async c => { await c.begins(); await c.computer.fail(await c.claimed(), 'No.') } },
  'a question while no computer can answer': { before: async c => { await c.s.app.request(`/api/machines/${c.computer.machineId}/paused`, { method: 'PUT', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ paused: true }) }) } },
  'a question without the conversation': { thread: 'off' },
}

for (const [what, { text = WHY, thread, more, before }] of Object.entries(AS_BEFORE)) {
  test(`${what} goes to the issue of the notice`, async t => {
    const c = await stopped(t, thread && { thread })
    await before?.(c)
    await c.reply(text, more)
    assert.equal(await c.placed(), 'ABC-12')
  })
}
