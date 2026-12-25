import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { BotEntry } from '../../../../shared/index.ts'
import { HttpError } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { deleteOldText } from './retention.ts'
import { RAW_FILE_TOPIC, RAW_MAIL_FOLDER } from './store.ts'
import { an, buttonsOn, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { inThisOrder } from './testing/holding.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const WORD = 'Quokkazar'
const OTHER = 'Pangolinia'
const small = (name: string) => ({ file_id: name, file_unique_id: name, file_name: name, file_size: 19 })
const OURS = /^(?:bot|channels|platform)_/

async function deleting(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  const { db, clock, config } = s.platform
  let n = 5000
  const call = (method: string, path: string, body?: object) => s.app.request(`/api${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  const history = async () => ((await (await call('GET', '/bot/history')).json()) as { entries: BotEntry[] }).entries.toReversed().filter(entry => !entry.text?.startsWith('Linked. '))
  const settle = async () => {
    clock.advance(2100)
    await settleAll(s)
  }
  const telegram = async (fields: Record<string, unknown>) => {
    clock.advance(1000)
    const id = ++n
    assert.equal((await postUpdate(s, privateMessage(an, { date: Math.floor(clock.now().getTime() / 1000), ...fields }, id))).status, 200)
    return id
  }
  const page = async (text: string) => {
    clock.advance(1000)
    assert.equal((await call('POST', '/channels/app/messages', { id: `message-${++n}`, text, files: [], seen: null })).status, 201)
  }
  const claimed = async (chat: boolean): Promise<RunSpec> => {
    clock.advance(1500)
    const first = await computer.claim()
    await s.conversation.look()
    const run = [...first, ...(await computer.claim())].find(one => (one.mode === 'chat') === chat)
    assert.ok(run, 'nothing started')
    return run
  }
  const tool = async (run: RunSpec, name: string, args: object) => {
    const res = await s.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text ?? ''
  }
  const report = async (run: RunSpec, ...events: object[]) => assert.equal((await computer.events(run, [{ seq: 1, type: 'started' }, ...events.map((event, i) => ({ seq: i + 2, ...event }))])).status, 200)
  const answer = async (text: string) => {
    await report(await claimed(true), { type: 'done', text, files: [] })
    await settle()
  }
  const holding = async (word: string): Promise<string[]> => {
    const { rows } = await db.query<{ name: string }>("select table_schema || '.' || table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1")
    const names = rows.map(row => row.name.replace(/^public\./, ''))
    assert.ok(names.length > 40 && names.includes('channels_sends') && names.includes('channels_inbound'), 'every table of the database is read')
    const found: string[] = []
    for (const name of names) {
      const { rows: held } = await db.query<{ n: number }>(`select count(*)::int as n from ${name.split('.').map(part => `"${part}"`).join('.')} x where x::text ilike $1`, [`%${word}%`])
      if (held[0]?.n) found.push(name)
    }
    for (const file of readdirSync(config.filesDir, { recursive: true, withFileTypes: true })) {
      if (file.isFile() && (file.name.includes(word) || readFileSync(join(file.parentPath, file.name)).includes(word))) found.push('a stored file')
    }
    return found
  }
  const next = async () => {
    await telegram({ text: 'What is new?' })
    const { prompt } = await claimed(true)
    assert.match(prompt, /What is new\?/)
    assert.equal(prompt.includes(WORD), false, 'the next prompt does not hold the words')
  }
  const planted = async (word = WORD) => {
    const found = await holding(word)
    assert.ok(found.some(name => name.startsWith('bot_')) && found.includes('channels_inbound'), `the words are in ${found.join(', ')}`)
    return found
  }
  const find = async (part: string) => {
    const found = (await history()).find(entry => entry.author === 'person' && JSON.stringify([entry.text, entry.content]).includes(part))
    assert.ok(found, `no message with ${part}`)
    return found
  }
  const remove = async (id: string) => {
    assert.ok((await call('DELETE', `/bot/entries/${id}`)).ok)
    await settle()
  }
  const sends = async () => (await db.query<{ n: number }>("select count(*)::int as n from channels_sends where payload <> '{}'")).rows[0]?.n
  const mails = () => readdirSync(join(config.filesDir, RAW_MAIL_FOLDER))
  return { s, db, clock, mails, accountId, headers, computer, call, history, settle, telegram, page, claimed, tool, report, answer, holding, next, planted, find, remove, sends }
}

for (const where of ['page', 'telegram'] as const) {
  test(`a deleted message is in no table and no file, and neither is the answer that repeats it: ${where}`, async t => {
    const c = await deleting(t)
    const text = `${WORD} is my code word`
    await (where === 'page' ? c.page(text) : c.telegram({ text }))
    await c.settle()
    await c.answer(`I heard ${WORD}. I will use ${WORD}.`)
    assert.equal((await c.planted()).includes('channels_sends'), where === 'telegram')
    await c.remove((await c.find(WORD)).id)
    assert.deepEqual(await c.holding(WORD), [])
    assert.deepEqual(await c.history(), [])
    await c.next()
  })
}

test('a message that is being answered is gone everywhere once its computer has stopped', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is my code word` })
  const run = await c.claimed(true)
  await c.report(run)
  await c.planted()
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual((await c.holding(WORD)).filter(name => OURS.test(name)), [])
  await c.computer.events(run, [{ seq: 2, type: 'done', text: `I heard ${WORD}.`, files: [] }])
  await c.settle()
  assert.deepEqual([await c.holding(WORD), await c.history()], [[], []])
})

test('a deleted day takes the replies of a later day and every stored send, and an older day stays', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${OTHER} is for today` })
  await c.settle()
  await c.answer(`I noted ${OTHER}.`)
  const { at } = await c.find(OTHER)
  c.clock.advance(24 * 60 * 60_000)
  await c.settle()
  const day = new Date(c.clock.now()).toISOString().slice(0, 10)
  assert.notEqual(at.slice(0, 10), day)
  await c.computer.claim()
  await c.telegram({ text: `Remember: ${WORD} is my code word` })
  await c.telegram({ text: `Look up ${WORD}` })
  c.clock.advance(24 * 60 * 60_000)
  await c.computer.claim()
  await c.telegram({ text: '/stop' })
  await c.settle()
  assert.ok((await c.planted()).includes('channels_sends'))
  assert.ok((await c.history()).some(entry => entry.author === 'legan' && entry.at.slice(0, 10) > day && entry.text?.includes(WORD)), 'a later day repeats it')
  const removed = await c.call('DELETE', `/bot/days/${day}?zone=UTC`)
  assert.equal(removed.status, 200)
  await c.settle()
  assert.deepEqual((await c.holding(WORD)), [])
  await c.planted(OTHER)
})

test('“Remember:” leaves neither the fact nor the line that repeats it', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `Remember: ${WORD} is my code word` })
  await c.settle()
  assert.ok((await c.planted()).includes('channels_sends'))
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual(await c.history(), [])
})

test('the reason why nothing was remembered goes with the message', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `Nho: ${WORD}` })
  await c.settle()
  await c.planted()
  assert.equal(await c.sends(), 1)
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual([await c.history(), await c.sends()], [[], 0])
})

for (const [gone, kept] of [[WORD, OTHER], [OTHER, WORD]] as const) {
  test(`one answer to two messages goes with ${gone === WORD ? 'the first' : 'the second'}, and the other message stays`, async t => {
    const c = await deleting(t)
    await c.telegram({ text: `${WORD} is the first` })
    await c.telegram({ text: `${OTHER} is the second` })
    await c.answer(`You said ${WORD} and ${OTHER}.`)
    assert.ok((await c.planted(gone)).includes('channels_sends'))
    await c.remove((await c.find(gone)).id)
    assert.deepEqual(await c.holding(gone), [])
    assert.deepEqual((await c.history()).map(entry => entry.text?.split(' ')[0]), [kept])
    await c.planted(kept)
  })
}

test('why a turn of two messages failed goes with either of them', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is the first` })
  await c.telegram({ text: `${OTHER} is the second` })
  await c.report(await c.claimed(true), { type: 'failed', error: `It broke at ${WORD}` })
  await c.settle()
  assert.ok((await c.planted()).includes('channels_sends'))
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual((await c.history()).map(entry => entry.text), [`${OTHER} is the second`])
})

test('a reply that waits to be sent is not sent and not stored after its message is deleted', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is my code word` })
  const run = await c.claimed(true)
  c.s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 30 } } })
  await c.report(run, { type: 'done', text: `I heard ${WORD}.`, files: [] })
  for (let i = 0; i < 5 && c.s.telegramAnswer.next; i++) await c.s.platform.outbox.drain()
  await c.planted()
  const before = texts(c.s).length
  await c.remove((await c.find(WORD)).id)
  c.clock.advance(60_000)
  await c.settle()
  assert.equal(texts(c.s).length, before)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual(await c.history(), [])
})

test('a later message that quotes the deleted one stays, without the quote', async t => {
  const c = await deleting(t)
  const first = await c.telegram({ text: `${WORD} is my code word` })
  await c.answer(`I heard ${WORD}.`)
  const quoted = { message_id: first, from: { id: an.id, is_bot: false }, chat: { id: an.id, type: 'private' }, date: 1797400000, text: `${WORD} is my code word` }
  await c.telegram({ text: 'What did I mean?', reply_to_message: quoted })
  await c.telegram({ text: 'And by this?', reply_to_message: quoted, quote: { text: WORD, position: 0 } })
  await c.settle()
  await c.planted()
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  const left = (await c.history()).filter(entry => entry.author === 'person').map(entry => entry.text)
  assert.deepEqual(left, ['What did I mean?', 'And by this?'])
})

test('a reply to /stop that names the stopped message goes with that message, and /stop stays', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is my code word` })
  const run = await c.claimed(true)
  await c.telegram({ text: '/stop' })
  await c.settle()
  await c.report(run, { type: 'stopped' })
  assert.ok(texts(c.s).some(text => text.includes(WORD)))
  await c.planted()
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual((await c.history()).map(entry => entry.text), ['/stop'])
  await c.next()
})

const strange = (c: Awaited<ReturnType<typeof deleting>>) =>
  c.s.records.createIssue(c.accountId, 'server:channels', { mutationId: 'channels:m1', id: 'ISS-1', issue: { team: null, title: 'Lease', description: 'From someone else', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, source: { kind: 'email', from: 'mai@example.com', name: null, message: 'm1', at: c.clock.now().toISOString() }, outside: true, createdAt: c.clock.now().toISOString() } })

for (const end of ['open', 'yes', '/stop'] as const) {
  test(`a question that quotes the message goes with it, and nothing starts: ${end}`, async t => {
    const c = await deleting(t)
    await strange(c)
    await c.telegram({ text: `${WORD} needs a memo` })
    await c.telegram({ text: `${OTHER} is the second` })
    const run = await c.claimed(true)
    await c.tool(run, 'read_work', { id: 'ISS-1' })
    assert.match(await c.tool(run, 'start_work', { messages: [(await c.find(WORD)).id] }), /^Noted/)
    await c.report(run, { type: 'done', text: '', files: [] })
    await c.settle()
    assert.ok((await c.history()).some(entry => entry.kind === 'question' && entry.text?.includes(WORD)), 'it asks first')
    if (end !== 'open') await c.telegram({ text: end })
    if (end === '/stop') await c.settle()
    await c.planted()
    await c.remove((await c.find(WORD)).id)
    assert.deepEqual(await c.holding(WORD), [])
    assert.equal((await c.history()).some(entry => entry.kind === 'question'), false)
    await c.planted(OTHER)
  })
}

for (const first of ['yes', 'delete'] as const) {
  test(`a message is deleted at the moment its question gets a yes, and both take place: the ${first} is first`, async t => {
    const c = await deleting(t)
    await strange(c)
    await c.telegram({ text: `${WORD} needs a memo` })
    const run = await c.claimed(true)
    const { id } = await c.find(WORD)
    await c.tool(run, 'read_work', { id: 'ISS-1' })
    assert.match(await c.tool(run, 'start_work', { messages: [id] }), /^Noted/)
    await c.report(run, { type: 'done', text: '', files: [] })
    await c.settle()
    assert.ok((await c.history()).some(entry => entry.kind === 'question'), 'it asks first')
    const yes = async () => {
      await c.telegram({ text: 'yes' })
      return 'heard'
    }
    const remove = async () => (await c.call('DELETE', `/bot/entries/${id}`)).ok
    const words = "select 1 from channels_inbound where account_id = $1 and payload::text like '%' || $2 || '%' for update"
    const done = await inThisOrder(c.s.platform, tx => tx.query(words, [c.accountId, WORD]), first === 'yes' ? [yes, remove] : [remove, yes])
    assert.deepEqual(done, first === 'yes' ? ['heard', true] : [true, 'heard'])
    await c.settle()
    assert.equal((await c.history()).some(entry => entry.kind === 'question' || entry.text?.includes(WORD)), false)
    assert.deepEqual((await c.s.records.list(c.accountId, 'issues')).map(issue => issue.id), ['ISS-1'], 'nothing starts')
  })
}

test('a question that is deleted alone starts no new answer to its message', async t => {
  const c = await deleting(t)
  await strange(c)
  await c.telegram({ text: `${WORD} needs a memo` })
  const run = await c.claimed(true)
  await c.tool(run, 'read_work', { id: 'ISS-1' })
  assert.match(await c.tool(run, 'start_work', { messages: [(await c.find(WORD)).id] }), /^Noted/)
  await c.report(run, { type: 'done', text: '', files: [] })
  await c.settle()
  const question = (await c.history()).find(entry => entry.kind === 'question')
  await c.remove(question?.id ?? '')
  assert.deepEqual((await c.history()).map(entry => entry.text), [`${WORD} needs a memo`])
  c.clock.advance(6000)
  await c.computer.claim()
  await c.s.conversation.look()
  assert.deepEqual(await c.computer.claim(), [])
})

for (const first of ['day', 'press'] as const) {
  test(`a day is deleted at the moment its question is answered, and both take place: the ${first} is first`, async t => {
    const c = await deleting(t)
    await strange(c)
    await c.telegram({ text: `${WORD} needs a memo` })
    const run = await c.claimed(true)
    await c.tool(run, 'read_work', { id: 'ISS-1' })
    assert.match(await c.tool(run, 'start_work', { messages: [(await c.find(WORD)).id] }), /^Noted/)
    await c.report(run, { type: 'done', text: '', files: [] })
    await c.settle()
    const data = c.s.telegramCalls.flatMap(buttonsOn).find(button => button.text === 'Do it')?.callback_data ?? ''
    const { rows } = await c.db.query<{ key: string; on: string }>("select regexp_replace(key, '(:[0-9]+)+$', '') as key, (select max(telegram_message_id) from channels_outbound) as on from channels_sends where key like 'turn:%:steps%'")
    assert.equal(rows.length, 1)
    const press = async () => {
      await postUpdate(c.s, { update_id: 9001, callback_query: { id: 'press', from: { id: an.id, is_bot: false }, message: { message_id: Number(rows[0]?.on), chat: { id: an.id, type: 'private' }, date: 0 }, data } })
      return c.s.telegramCalls.find(call => call.method === 'answerCallbackQuery')?.body['text']
    }
    const day = async () => (await c.call('DELETE', `/bot/days/${c.clock.now().toISOString().slice(0, 10)}?zone=UTC`)).status
    const done = await inThisOrder(c.s.platform, tx => c.s.conversation.place(tx, c.accountId, rows.map(row => row.key), 'ISS-1'), first === 'day' ? [day, press] : [press, day])
    assert.deepEqual(done, first === 'day' ? [200, 'This question is closed already, so nothing has changed.'] : ['All right.', 200])
    await c.settle()
    assert.equal((await c.history()).some(entry => entry.kind === 'question' || entry.text?.includes(WORD)), false)
  })
}

test('a question before work goes with a message of an earlier answer, and Legan looks at the other message again', async t => {
  const c = await deleting(t)
  await strange(c)
  await c.telegram({ text: `${WORD} needs a memo` })
  await c.report(await c.claimed(true), { type: 'done', text: 'LEGAN_ASKS: For whom?', files: [] })
  await c.settle()
  await c.telegram({ text: `For ${OTHER}` })
  const run = await c.claimed(true)
  const other = (await c.find(OTHER)).id
  await c.tool(run, 'read_work', { id: 'ISS-1' })
  assert.match(await c.tool(run, 'start_work', { messages: [(await c.find(WORD)).id, other] }), /^Noted/)
  await c.report(run, { type: 'done', text: '', files: [] })
  await c.settle()
  assert.ok((await c.history()).some(entry => entry.kind === 'question' && entry.text?.includes(WORD) && entry.belongsTo === other), 'it asks first, and names both')
  assert.ok((await c.planted()).includes('channels_sends'))
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding(WORD), [])
  assert.deepEqual((await c.history()).map(entry => entry.text), [`For ${OTHER}`])
  const again = await c.claimed(true)
  assert.match(again.prompt, new RegExp(`For ${OTHER}`))
  assert.equal(again.prompt.includes(WORD), false)
  assert.match(await c.tool(again, 'start_work', { messages: [other] }), /^Noted/, 'the old step holds it no longer')
})

for (const pickedUp of [false, true]) {
  test(`one of two messages goes before their work is made, and the other still becomes work: ${pickedUp ? 'the first try was cut off' : 'not picked up yet'}`, async t => {
    const c = await deleting(t)
    await c.telegram({ text: `${WORD} needs a memo` })
    await c.telegram({ text: `${OTHER} goes in it too` })
    const turn = await c.claimed(true)
    const ids = [(await c.find(WORD)).id, (await c.find(OTHER)).id]
    assert.match(await c.tool(turn, 'start_work', { messages: ids }), /^Noted/)
    await c.report(turn, { type: 'done', text: '', files: [] })
    await c.s.platform.outbox.drain()
    c.clock.advance(5000)
    if (pickedUp) {
      assert.equal((await c.s.handle.claimNextInbound())?.album.length, 1)
      c.clock.advance(60 * 60_000)
    }
    assert.ok((await c.call('DELETE', `/bot/entries/${ids[0]}`)).ok)
    await c.settle()
    await c.computer.claim()
    const work = await c.claimed(false)
    assert.match(work.prompt, new RegExp(OTHER))
    assert.deepEqual(await c.holding(WORD), [])
  })
}

test('a message whose work is being made is not made into work a second time when the other message is deleted', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} needs a memo` })
  await c.telegram({ text: `${OTHER} goes in it too` })
  const turn = await c.claimed(true)
  const ids = [(await c.find(WORD)).id, (await c.find(OTHER)).id]
  assert.match(await c.tool(turn, 'start_work', { messages: ids }), /^Noted/)
  await c.report(turn, { type: 'done', text: '', files: [] })
  await c.s.platform.outbox.drain()
  c.clock.advance(5000)
  const claim = await c.s.handle.claimNextInbound()
  assert.equal(claim?.album.length, 1)
  assert.ok((await c.call('DELETE', `/bot/entries/${ids[0]}`)).ok)
  assert.equal(await c.s.handle.claimNextInbound(), null)
  assert.ok(claim && await c.s.handle.finishInbound(claim, 'ISS-7'))
  assert.deepEqual((await c.db.query("select status from channels_inbound where status = 'accepted'")).rows, [], 'the kept message is done with its work')
  assert.equal((await c.find(OTHER)).itemId, 'ISS-7')
})

for (const first of ['file', 'delete'] as const) {
  test(`the second file of an album comes at the moment its first is deleted, and both take place: the ${first} is first`, async t => {
    const c = await deleting(t)
    await c.telegram({ media_group_id: 'album', caption: `${WORD} for you`, document: small('one.docx') })
    const { id } = await c.find(WORD)
    const file = async () => {
      await c.telegram({ media_group_id: 'album', document: small(`${OTHER}.docx`) })
      return 'stored'
    }
    const remove = async () => (await c.call('DELETE', `/bot/entries/${id}`)).ok
    const done = await inThisOrder(c.s.platform, tx => c.s.conversation.lock(tx, c.accountId), first === 'file' ? [file, remove] : [remove, file])
    assert.deepEqual(done, first === 'file' ? ['stored', true] : [true, 'stored'])
    assert.deepEqual(await c.holding(WORD), [])
    if (first === 'file') return assert.deepEqual(await c.holding(OTHER), [])
    await c.remove((await c.find(OTHER)).id)
    assert.deepEqual(await c.holding(OTHER), [])
  })
}

for (const [first, second] of [['What is a lease?', '/new'], ['/new', 'What is a lease?']] as const) {
  test(`“${first}” and “${second}” at the same moment follow each other`, async t => {
    const c = await deleting(t)
    const write = (text: string) => async () => {
      await c.telegram({ text })
      return 'heard'
    }
    const bot = 'select 1 from channels_telegram_bots where account_id = $1 for update'
    assert.deepEqual(await inThisOrder(c.s.platform, tx => tx.query(bot, [c.accountId]), [write(first), write(second)]), ['heard', 'heard'])
  })
}

test('a /stop that is deleted before its answer is written still stops, and is not answered', async t => {
  const c = await deleting(t)
  await c.telegram({ text: 'What is a lease?' })
  await c.claimed(true)
  await c.telegram({ text: '/stop' })
  await c.remove((await c.find('/stop')).id)
  assert.deepEqual((await c.history()).map(entry => entry.text), ['What is a lease?'])
  assert.deepEqual(await c.s.platform.outbox.waiting(['bot.command']), [])
})

test('a message that became work on Telegram leaves its words only in the item', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `/new ${WORD} needs a memo` })
  await c.settle()
  await c.computer.finish(await c.claimed(false), `The memo on ${WORD}.`)
  await c.settle()
  assert.ok(texts(c.s).filter(text => text.includes(WORD)).length >= 2, 'the notice and the result repeat it')
  assert.ok((await c.planted()).includes('channels_sends'))
  await c.remove((await c.find(WORD)).id)
  const left = await c.holding(WORD)
  assert.deepEqual(left.filter(name => OURS.test(name)), [])
  assert.ok(left.length > 0, 'the item stays')
  assert.deepEqual((await c.history()).map(entry => [entry.subkind, entry.itemId]), [['deleted', 'ISS-1']])
})

test('a reply that says why work could not start goes with its message', async t => {
  const c = await deleting(t)
  t.mock.method(c.s.runs, 'start', async () => { throw new HttpError(422, 'template_gone', 'internal words') })
  await c.telegram({ text: `/new ${WORD}` })
  await c.settle()
  assert.deepEqual((await c.history()).map(entry => entry.text?.split('\n')[0]), [WORD, 'The document template you chose was deleted. Choose another one. Your message is kept in the issue.'])
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual((await c.history()).map(entry => [entry.subkind, entry.itemId]), [['deleted', 'ISS-1']])
  assert.deepEqual(await c.holding('you chose was deleted'), [])
})

test('a message that waited and could not start leaves no reason behind once it is deleted', async t => {
  const c = await deleting(t)
  await c.telegram({ text: '/new Write a memo' })
  await c.settle()
  await c.telegram({ text: `/new ${WORD}` })
  await c.settle()
  await c.s.platform.db.query("update channels_inbound set run_id = null, waits_for = 'ISS-2' where work_item_id = 'ISS-2'")
  t.mock.method(c.s.runs, 'start', async () => { throw new HttpError(422, 'template_gone', 'internal words') })
  t.mock.method(c.s.runs, 'latestForIssue', async () => null)
  await c.s.platform.db.tx(tx => c.s.platform.outbox.add(tx, 'channels.next', 'again', { workItemId: 'ISS-2', accountId: c.accountId }))
  await c.settle()
  assert.ok((await c.history()).some(entry => entry.text?.startsWith('The document template you chose was deleted. Choose another one. Your message is kept in the issue.')))
  assert.notDeepEqual(await c.holding('you chose was deleted'), [])
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual(await c.holding('you chose was deleted'), [])
})

test('an album with files leaves its words and file names only in the item', async t => {
  const c = await deleting(t)
  const document = (name: string) => ({ file_id: name, file_unique_id: name, file_name: name, file_size: name.startsWith(OTHER) ? 30 * 1024 * 1024 : 19 })
  await c.telegram({ media_group_id: 'album', caption: `${WORD} for you`, document: document(`${WORD}.docx`) })
  await c.telegram({ media_group_id: 'album', document: document(`${OTHER}.docx`) })
  await c.settle()
  await c.computer.finish(await c.claimed(false), `The memo on ${WORD}.`)
  await c.settle()
  await c.planted()
  await c.remove((await c.find(WORD)).id)
  for (const word of [WORD, OTHER]) assert.deepEqual((await c.holding(word)).filter(name => OURS.test(name)), [], word)
})

test('an album is deleted with the answers to each of its files, also after its text was deleted for its age', async t => {
  const c = await deleting(t)
  await c.telegram({ media_group_id: 'album', caption: `${WORD} for you`, document: small('one.docx') })
  await c.settle()
  const run = await c.claimed(false)
  await c.telegram({ media_group_id: 'album', document: small('two.docx') })
  await c.settle()
  const notice = /saved on it/
  assert.ok((await c.history()).some(entry => notice.test(entry.text ?? '')), 'the second file got an answer of its own')
  await c.computer.finish(run, 'The memo.')
  await c.settle()
  c.clock.advance(31 * 24 * 60 * 60_000)
  await deleteOldText(c.s.platform)
  Object.assign(c.headers, (await signIn(c.s, 'an@khachhang.vn')).headers)
  assert.deepEqual((await c.db.query('select payload from channels_inbound where album is not null')).rows, [{ payload: {} }, { payload: {} }])
  await c.remove((await c.find(WORD)).id)
  assert.deepEqual((await c.history()).filter(entry => notice.test(entry.text ?? '')), [])
})

test('the chat number of a sender without an account goes with the message and its answer, also when it was an album', async t => {
  const c = await deleting(t)
  const chat = 7123456789
  const stranger = { id: chat, username: 'binh_vn' }
  const photo = (id: number) => privateMessage(stranger, { media_group_id: 'g', photo: [{ file_id: `f${id}`, file_unique_id: `u${id}` }] }, id)
  for (const id of [6001, 6002]) assert.equal((await postUpdate(c.s, photo(id))).status, 200)
  await c.settle()
  const inbound = async () => (await c.db.query<{ left: string }>("select (to_jsonb(i) - 'payload')::text as left from channels_inbound i")).rows.map(row => row.left).join()
  assert.ok(!(await inbound()).includes(String(chat)), 'straight away only the message itself has the number')
  const where = async () => (await c.holding(String(chat))).map(name => name.split('_')[0]).toSorted()
  assert.deepEqual(await where(), ['channels', 'platform'], 'the message and our answer')
  await c.db.query("update channels_inbound set album = '9:' || $1 || ':g' where account_id is null", [String(chat)])
  c.clock.advance(8 * 24 * 60 * 60_000)
  await deleteOldText(c.s.platform)
  assert.deepEqual(await where(), ['platform'])
  c.clock.advance(23 * 24 * 60 * 60_000)
  await c.settle()
  assert.deepEqual(await c.holding(String(chat)), [])
})

test('a mail leaves its words only in the item, and its subject with the item’s mail thread', async t => {
  const c = await deleting(t)
  const mail = ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'From: An <an@khachhang.vn>', 'To: task@in.legan.app', `Subject: ${OTHER}`, 'Message-ID: <deleting@mail.khachhang.vn>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', `${WORD} needs a memo`, ''].join('\r\n')
  assert.equal((await sendEmail(c.s, mail)).status, 202)
  await c.settle()
  await c.computer.finish(await c.claimed(false), `The memo on ${WORD}.`)
  await c.settle()
  assert.ok((await c.holding(WORD)).includes('a stored file'))
  assert.ok((await c.holding(WORD)).includes('channels_sends'))
  await c.planted(OTHER)
  await c.remove((await c.find(OTHER)).id)
  assert.deepEqual((await c.holding(WORD)).filter(name => OURS.test(name) || name === 'a stored file'), [])
  assert.deepEqual((await c.holding(OTHER)).filter(name => OURS.test(name)), ['channels_threads'])
})

test('a mail that arrives after the look keeps its file when the day is refused, and still becomes work with its attachment', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is my code word` })
  const day = c.clock.now().toISOString().slice(0, 10)
  const { seen } = (await (await c.call('GET', `/bot/days/${day}?zone=UTC`)).json()) as { seen: string }
  assert.equal((await sendEmail(c.s, fixture('1-new-request.eml'))).status, 202)
  const refused = await c.call('DELETE', `/bot/days/${day}?${new URLSearchParams({ zone: 'UTC', seen })}`)
  assert.equal(refused.status, 409)
  assert.equal(c.mails().length, 1)
  await c.settle()
  const run = await c.claimed(false)
  assert.equal(run.inputs.filter(input => input.path.endsWith('.docx')).length, 1)
})

test('the file of a mail goes only once its deletion is final, and is tried again until it is gone', async t => {
  const c = await deleting(t)
  assert.equal((await sendEmail(c.s, fixture('1-new-request.eml'))).status, 202)
  await c.settle()
  const { id } = await c.find('.docx')
  await c.db.query("create function refuse() returns trigger language plpgsql as $$ begin raise exception 'cut off'; end $$")
  await c.db.query('create constraint trigger refuse after update on channels_inbound deferrable initially deferred for each row execute function refuse()')
  assert.equal((await c.call('DELETE', `/bot/entries/${id}`)).status, 500)
  await c.settle()
  assert.equal(c.mails().length, 1)
  assert.equal((await c.s.platform.outbox.waiting([RAW_FILE_TOPIC])).length, 0)
  await c.db.query('drop trigger refuse on channels_inbound')

  const { files } = c.s.platform
  const { remove } = files
  t.after(() => Object.assign(files, { remove }))
  Object.assign(files, { remove: async () => { throw new Error('the disk is away') } })
  await c.remove(id)
  assert.equal(c.mails().length, 1)
  Object.assign(files, { remove })
  c.clock.advance(60_000)
  await c.settle()
  assert.deepEqual(c.mails(), [])
})

test('deleting the whole conversation leaves the words of no message and no answer', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `Remember: ${WORD} is my code word` })
  await c.settle()
  await c.page(`${WORD} once more`)
  await c.answer(`I heard ${WORD}.`)
  await c.telegram({ text: `${WORD} at last` })
  await c.telegram({ text: `${OTHER} at last` })
  await c.answer(`I heard ${WORD} and ${OTHER}.`)
  await c.planted()
  assert.equal((await c.call('DELETE', '/bot/entries')).status, 204)
  await c.settle()
  assert.deepEqual([await c.holding(WORD), await c.holding(OTHER), await c.history()], [[], [], []])
})

test('a reply whose message is deleted while it is on its way is neither sent nor stored', async t => {
  const c = await deleting(t)
  await c.telegram({ text: `${WORD} is my code word` })
  await c.answer('Heard.')
  const [message, reply] = await c.history()
  assert.ok(message && reply)
  const { rows } = await c.db.query<{ key: string }>("select key from channels_sends where payload::text like '%Heard%'")
  const key = rows[0]?.key.replace(/:0$/, '') ?? ''
  const thread = { accountId: c.accountId, workItemId: null, channel: 'telegram' as const, address: { chatId: an.id, personMessageId: null } }
  const outgoing = { text: `I heard ${WORD}.`, files: [] }
  assert.equal(await c.s.sender.sendRecorded(`${key}:more`, thread, outgoing), 'deleted')
  await c.remove(message.id)
  const before = texts(c.s).length
  assert.equal(await c.s.sender.sendRecorded(key, thread, outgoing), 'deleted')
  const { rows: heard } = await c.db.query<{ id: string }>("select id from channels_inbound where text_deleted_at is not null")
  assert.equal(await c.s.sender.send(`channels:notice:${heard[0]?.id}`, thread, outgoing, 'legan', heard[0]?.id), 'deleted')
  assert.equal(texts(c.s).length, before)
  assert.deepEqual([await c.holding(WORD), await c.history()], [[], []])
})

test('nobody else’s message, answer or stored reply goes with a deleted one', async t => {
  const c = await deleting(t)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.telegram({ text: `${WORD} is my code word` })
  await c.answer(`I heard ${WORD}.`)
  const { id } = await c.find(WORD)
  await c.s.conversation.record(c.db, other.accountId, { key: 'theirs', kind: 'message', author: 'legan', origin: 'legan', channel: 'app', text: 'Mine', content: { files: [], replies: [id] }, belongsTo: id, at: c.clock.now() })
  const refused = await c.s.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: other.headers })
  assert.equal(refused.status, 404)
  await c.planted()
  await c.remove(id)
  const theirs = (await (await c.s.app.request('/api/bot/history', { headers: other.headers })).json()) as { entries: BotEntry[] }
  assert.deepEqual(theirs.entries.map(entry => entry.text), ['Mine'])
})

for (const messages of [1, 2]) {
  test(`work that an answer started takes every reply with it, and the item stays: ${messages === 1 ? 'one message' : 'two messages in one step'}`, async t => {
    const c = await deleting(t)
    await c.telegram({ text: `${WORD} needs a memo` })
    if (messages === 2) await c.telegram({ text: `${OTHER} goes in it too` })
    const turn = await c.claimed(true)
    const ids = [(await c.find(WORD)).id, ...(messages === 2 ? [(await c.find(OTHER)).id] : [])]
    assert.match(await c.tool(turn, 'start_work', { messages: ids }), /^Noted/)
    await c.report(turn, { type: 'done', text: `I start the memo on ${WORD}.`, files: [] })
    await c.settle()
    const work = await c.claimed(false)
    await c.computer.finish(work, `The memo on ${WORD}.`)
    await c.settle()
    assert.ok(texts(c.s).filter(text => text.includes(WORD)).length >= 3, 'the answer, the notice and the result repeat it')
    await c.planted()
    await c.remove(ids[0] ?? '')
    const left = await c.holding(WORD)
    assert.deepEqual(left.filter(name => OURS.test(name)), [])
    assert.ok(left.length > 0, 'the item stays')
    const history = (await c.history()).map(entry => entry.text ?? entry.subkind)
    assert.deepEqual(history, messages === 2 ? [`${OTHER} goes in it too`] : ['deleted'])
    const before = texts(c.s).length
    await c.db.tx(tx => c.s.platform.outbox.add(tx, 'runs.settled.channels', `${work.id}:late`, { runId: work.id, accountId: c.accountId }))
    await c.settle()
    assert.equal(texts(c.s).length, before, 'the result is not sent again')
    assert.deepEqual((await c.holding(WORD)).filter(name => OURS.test(name)), [])
    assert.deepEqual((await c.history()).map(entry => entry.text ?? entry.subkind), history)
  })
}
