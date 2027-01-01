import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'

const OLD = 77

async function chatting(t: TestContext, { thread }: { thread?: 'on' } = {}) {
  const s = await setup(t, thread ? { thread } : {})
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId, thread ? [{ id: 'codex', name: 'Codex', version: '1.0.0', model: 'gpt-5-codex' }] : undefined)
  await computer.claim()
  await onTelegram(s, accountId)
  let id = 3000
  const write = async (text: string, { to, ...more }: { to?: number } & Record<string, unknown> = {}) => {
    s.platform.clock.advance(5000)
    s.telegramCalls.length = 0
    const date = Math.floor(s.platform.clock.now().getTime() / 1000)
    const message = ++id
    await postUpdate(s, privateMessage(an, { message_id: message, date, ...(more['document'] ? { caption: text } : { text }), ...(to !== undefined && { reply_to_message: { message_id: to } }), ...more }, message))
    await settleAll(s)
    return message
  }
  const album = async (group: string, parts: Array<{ to?: number }>) => {
    s.platform.clock.advance(5000)
    s.telegramCalls.length = 0
    const date = Math.floor(s.platform.clock.now().getTime() / 1000)
    const messages = parts.map(() => ++id)
    for (const [n, { to }] of parts.entries()) {
      const message = messages[n]
      await postUpdate(s, privateMessage(an, { message_id: message, date, media_group_id: group, ...(n === 0 && { caption: `The files of ${group}` }), document: { file_id: `F${message}`, file_unique_id: `U${message}`, file_name: `${message}.txt`, file_size: 5 }, ...(to !== undefined && { reply_to_message: { message_id: to } }) }, message))
    }
    s.platform.clock.advance(5000)
    await settleAll(s)
    return messages
  }
  const claimed = async () => {
    const [run] = await computer.claim()
    assert.ok(run)
    return run
  }
  const items = async () => (await s.records.list(accountId, 'issues')).filter(({ deleted }) => !deleted).map(({ id: item }) => item).toSorted()
  const on = async (item: string) => (await s.records.list<string>(accountId, 'activity')).flatMap(({ data }) => (data?.['issue'] === item && data['kind'] === 'comment' && data['who'] !== 'legan' ? [data['text']] : []))
  const change = (item: string, more: object) => s.records.mutate(accountId, 'browser', [{ mutationId: `change:${item}`, collection: 'issues', id: item, ...more } as never])
  return { s, accountId, computer, write, album, claimed, items, on, change }
}

for (const newest of ['works', 'asks'] as const) for (const how of ['words', 'a file'] as const) test(`${how} in reply to a message Legan can’t link to work start a new task while the newest work ${newest}`, async t => {
  const c = await chatting(t)
  await c.write('Write a memo')
  const run = await c.claimed()
  if (newest === 'asks') {
    await c.computer.ask(run, 'Which year?')
    await settleAll(c.s)
  }
  await c.write('And the lease?', { to: OLD, ...(how === 'a file' && { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 5 } }) })
  assert.deepEqual([await c.items(), await c.on('ISS-1')], [['ISS-1', 'ISS-2'], []])
  assert.match(texts(c.s).join(), /^Got it\. This is a new issue, ISS-2 \(And the lease\?\).* To add this to ISS-1 instead, reply to my last message about ISS-1\.$/)
  await c.write('2026')
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'], 'a message that is no reply still joins the newest work')
})

test('a reply to a message of Legan that has no record starts a new task', async t => {
  const c = await chatting(t)
  await c.write('Write a memo')
  await c.claimed()
  const { rows } = await c.s.platform.db.query<{ id: string }>("delete from channels_outbound where work_item_id = 'ISS-1' returning telegram_message_id as id")
  assert.ok(rows.length)
  await c.write('Another one', { to: Number(rows[0]?.id) })
  assert.deepEqual([await c.items(), await c.on('ISS-1')], [['ISS-1', 'ISS-2'], []])
})

test('a reply to the person’s own message goes to the work of that message, not to the newest', async t => {
  const c = await chatting(t)
  const first = await c.write('Write a memo')
  await c.computer.finish(await c.claimed(), 'Ready.')
  await settleAll(c.s)
  await c.write('/new Plan the garden')
  await c.claimed()
  await c.write('Two pages', { to: first })
  assert.deepEqual([await c.items(), await c.on('ISS-1'), await c.on('ISS-2')], [['ISS-1', 'ISS-2'], ['Two pages'], []])
})

test('a reply to the second file of an album goes to the work of the album', async t => {
  const c = await chatting(t)
  const [, second] = await c.album('lease', [{}, {}])
  await c.computer.finish(await c.claimed(), 'Ready.')
  await settleAll(c.s)
  await c.write('/new Plan the garden')
  await c.claimed()
  await c.write('Two pages', { to: second })
  assert.deepEqual([await c.items(), await c.on('ISS-1'), await c.on('ISS-2')], [['ISS-1', 'ISS-2'], ['Two pages'], []])
})

test('an album whose second file is the reply goes where that reply points', async t => {
  const c = await chatting(t)
  const first = await c.write('Write a memo')
  await c.computer.finish(await c.claimed(), 'Ready.')
  await settleAll(c.s)
  await c.write('/new Plan the garden')
  await c.claimed()
  await c.album('plans', [{}, { to: first }])
  assert.deepEqual([await c.items(), await c.on('ISS-1'), await c.on('ISS-2')], [['ISS-1', 'ISS-2'], ['The files of plans'], []])
})

test('a reply to the person’s own message on private work is refused like every reply to that work', async t => {
  const c = await chatting(t)
  const first = await c.write('Write a memo')
  await c.computer.finish(await c.claimed(), 'Ready.')
  await settleAll(c.s)
  await c.write('/new Plan the garden')
  const other = await c.claimed()
  await c.change('ISS-1', { op: 'patch', data: { title: 'Salary of HR', importedPrivate: true } })
  await c.write('Two pages', { to: first })
  assert.match(texts(c.s).join(), /^Your message is saved, and Legan has not started on it\. Its issue is private\. Share the issue with Legan first/)
  assert.doesNotMatch(texts(c.s).join(), /ISS-1|Salary/)
  assert.deepEqual([await c.items(), await c.on('ISS-2'), await c.computer.claim([other.id])], [['ISS-1', 'ISS-2'], [], []])
})

for (const which of ['the person’s own message', 'Legan’s message'] as const) test(`a reply to ${which} on deleted work starts a new task`, async t => {
  const c = await chatting(t)
  const own = await c.write('Write a memo')
  const { rows } = await c.s.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  await c.computer.finish(await c.claimed(), 'Ready.')
  await settleAll(c.s)
  await c.write('/new Plan the garden')
  await c.claimed()
  await c.change('ISS-1', { op: 'delete' })
  await c.write('Two pages', { to: which === 'Legan’s message' ? Number(rows[0]?.id) : own })
  assert.deepEqual(await c.on('ISS-2'), [])
  assert.equal((await c.items()).length, 2)
  assert.match(texts(c.s).join(), /This is a new issue/)
})

test('a reply to an own message that became no work starts a new task, and private work is not named', async t => {
  const c = await chatting(t)
  const command = await c.write('/start')
  await c.write('Write a memo')
  await c.claimed()
  await c.change('ISS-1', { op: 'patch', data: { importedPrivate: true } })
  await c.write('Plan the garden', { to: command })
  assert.deepEqual([await c.items(), await c.on('ISS-1')], [['ISS-1', 'ISS-2'], []])
  assert.doesNotMatch(texts(c.s).join(), /ISS-1/)
})

test('with the conversation on and no computer with Claude, a reply to an unknown message starts a new task', async t => {
  const c = await chatting(t, { thread: 'on' })
  await c.write('Write a memo')
  assert.deepEqual(await c.items(), ['ISS-1'])
  await c.write('And the lease?', { to: OLD })
  assert.deepEqual([await c.items(), await c.on('ISS-1')], [['ISS-1', 'ISS-2'], []])
})

for (const [where, id] of [['bot', 'botId'], ['chat', 'chatId']] as const) test(`a message id of another ${where} finds no work`, async t => {
  const c = await chatting(t)
  const first = await c.write('Write a memo')
  await c.claimed()
  await c.s.platform.db.query("update channels_inbound set payload = payload || jsonb_build_object($1::text, 1)", [id])
  await c.write('Two pages', { to: first })
  assert.deepEqual([await c.items(), await c.on('ISS-1')], [['ISS-1', 'ISS-2'], []])
})

test('a document that the work changed comes back once, as a Word file, and one that it left alone is named', async t => {
  const { s, accountId, computer, write, claimed } = await chatting(t)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'rules', collection: 'documents', id: 'doc-rules', op: 'put', data: { title: 'Shop rules', body: [{ type: 'p', id: 'b1', text: 'Open at eight.' }] } }])
  const { start } = s.runs
  t.mock.method(s.runs, 'start', (id: typeof accountId, input: Parameters<typeof start>[1]) => start(id, { ...input, sources: ['doc-rules'], chosen: ['doc-rules'] }))
  const work = async (text: string, files: { path: string; content: string }[]) => {
    await write('/new Open at nine')
    s.telegramCalls.length = 0
    await computer.finish(await claimed(), text, files)
    await settleAll(s)
    return { said: texts(s).join('\n'), sent: s.telegramCalls.filter(call => call.method === 'sendDocument').map(call => /filename="([^"]+)"/.exec(call.raw.toString())?.[1]) }
  }
  const changed = await work('I changed documents/Shop rules.md.', [{ path: 'documents/Shop rules.md', content: 'Open at nine.\n' }])
  assert.match(changed.said, /^I changed Shop rules\.docx\./)
  assert.doesNotMatch(changed.said, /didn’t change/)
  assert.deepEqual(changed.sent, ['Shop rules.docx'])
  const other = await work('Here it is.', [{ path: 'notes.txt', content: 'Open at ten.' }])
  assert.match(other.said, /^Here it is\.\n\nLegan didn’t change “Shop rules”\./)
  assert.deepEqual(other.sent, ['notes.txt'])
})

test('a changed document that can’t be read, or that was deleted during the work, comes back with the reason', async t => {
  const { s, accountId, computer, write, claimed } = await chatting(t)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'rules', collection: 'documents', id: 'doc-rules', op: 'put', data: { title: 'Shop rules', body: [{ type: 'p', id: 'b1', text: 'Open at eight.' }] } }])
  const { start } = s.runs
  t.mock.method(s.runs, 'start', (id: typeof accountId, input: Parameters<typeof start>[1]) => start(id, { ...input, sources: ['doc-rules'], chosen: ['doc-rules'] }))
  const work = async (content: string, during?: () => Promise<unknown>) => {
    await write('/new Open at nine')
    s.telegramCalls.length = 0
    const run = await claimed()
    await during?.()
    await computer.finish(run, 'I changed Shop rules.', [{ path: 'documents/Shop rules.md', content }])
    await settleAll(s)
    return { said: texts(s).join('\n'), sent: s.telegramCalls.filter(call => call.method === 'sendDocument').map(call => /filename="([^"]+)"/.exec(call.raw.toString())?.[1]) }
  }
  const unread = await work('')
  assert.match(unread.said, /^I changed Shop rules\.\n\nLegan’s changes to “Shop rules” were not applied, because Shop rules\.md has a problem:\n- Shop rules\.md: is empty\n/)
  assert.deepEqual(unread.sent, ['Shop rules.md'])
  const deleted = await work('Open at nine.\n', () => s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'gone', collection: 'documents', id: 'doc-rules', op: 'delete' } as never]))
  assert.match(deleted.said, /^I changed Shop rules\.\n\nLegan finished, but the document was deleted while it worked, so its changes were not applied\. The file is attached\./)
  assert.deepEqual(deleted.sent, ['Shop rules.md'])
})
