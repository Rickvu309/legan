import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotEntry, BotState } from '../../../../shared/index.ts'
import type { AccountId, FileId, InboundId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { app as onPage } from './app/adapter.ts'
import type { ChannelDeps } from './channel.ts'
import { onTelegram, settleAll, an, texts } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

type Sent = { id?: string; files?: string[]; seen?: string | null; answer?: { to: string; is: 'yes' | 'no' } }

async function talking(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const { db, clock } = s.platform
  const busy: string[] = []
  let n = 0
  const call = (method: string, path: string, body?: object) => s.app.request(`/api${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  const history = async () => ((await (await call('GET', '/bot/history')).json()) as { entries: BotEntry[] }).entries.toReversed()
  const state = async () => (await (await call('GET', '/bot/state')).json()) as BotState
  const newest = async () => (await history()).at(-1)?.id ?? null
  const send = async (text: string, { id = `message-${++n}`, files = [], seen, answer }: Sent = {}) => {
    clock.advance(1000)
    return (await call('POST', '/channels/app/messages', { id, text, files, seen: seen === undefined ? await newest() : seen, ...(answer && { answer }) })).status
  }
  const find = async (text: string) => {
    const found = (await history()).find(entry => entry.text === text)
    assert.ok(found, `no entry “${text}”`)
    return found
  }
  const turn = async () => {
    clock.advance(1500)
    await computer.claim(busy)
    await s.conversation.look()
    const run = (await computer.claim(busy)).find(one => one.mode === 'chat')
    assert.ok(run, 'no turn started')
    return {
      run,
      use: async (name: string, args: object) => {
        const res = await s.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
        return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text ?? ''
      },
      done: async (text: string) => {
        assert.equal((await computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text, files: [] }])).status, 200)
        await settle()
      },
    }
  }
  const settle = async () => {
    clock.advance(2100)
    await settleAll(s)
  }
  const work = async () => {
    const started = (await computer.claim(busy)).filter(run => run.mode !== 'chat')
    busy.push(...started.map(run => run.id))
    return started
  }
  const finish = async (run: RunSpec, text: string) => {
    await computer.finish(run, text)
    busy.splice(busy.indexOf(run.id), 1)
    await settle()
  }
  const items = async () => (await s.records.list(accountId, 'issues')).map(item => item.id)
  const start = async (text: string, item?: string) => {
    assert.equal(await send(text), 201)
    const one = await turn()
    assert.match(await one.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: [(await find(text)).id] }), /^Noted\./)
    await one.done('All right.')
    await settle()
  }
  const says = async (key: string, text: string) => {
    clock.advance(1000)
    await s.conversation.record(db, accountId, { key, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text, content: { files: [] }, ownOnly: true, at: clock.now() })
  }
  const inbound = async () => (await db.query<{ payload: unknown; status: string; waits_for: string | null }>('select payload, status, waits_for from channels_inbound where account_id = $1 order by seq', [accountId])).rows
  return { s, db, clock, accountId, computer, call, history, state, send, find, turn, settle, work, finish, items, start, says, inbound }
}

test('a message written on the page is answered there, and sending it again changes nothing', async t => {
  const c = await talking(t)
  assert.equal(await c.send('  What is on today?  ', { id: 'message-a' }), 201)
  assert.equal(await c.send('  What is on today?  ', { id: 'message-a' }), 200)
  assert.deepEqual((await c.state()).answering?.run, null)
  const turn = await c.turn()
  const { answering } = await c.state()
  assert.equal(answering?.run, turn.run.id)
  await turn.done('Two calls.')
  assert.equal((await c.state()).answering, null)
  const entries = await c.history()
  assert.deepEqual(entries.map(entry => [entry.author, entry.origin, entry.channel, entry.text]), [['person', 'own', 'app', 'What is on today?'], ['legan', 'legan', 'app', 'Two calls.']])
  assert.equal(entries[0]?.content['sent'], 'message-a')
  assert.deepEqual(await c.items(), [])
})

test('a message with files becomes work, and the result comes back on the page in words that fit it', async t => {
  const c = await talking(t)
  const file = await c.s.files.put(c.accountId, { name: 'Guests.csv', body: Buffer.from('An\nBinh'), source: 'upload' })
  assert.equal(await c.send('Remove the duplicates', { files: [file.id] }), 201)
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.inputs.map(input => [input.fileId, input.path]), [[file.id, 'inputs/Guests.csv']])
  assert.equal((await c.find('Remove the duplicates')).itemId, 'ISS-1')
  await c.computer.ask(run, 'Keep the first or the last?')
  await c.settle()
  const said = (await c.history()).at(-1)
  assert.deepEqual([said?.channel, said?.itemId, said?.heldBack], ['app', 'ISS-1', null])
  assert.equal(said?.text, 'Legan has a question about ISS-1 (Remove the duplicates):\n\nKeep the first or the last?\n\nSend a message here with your answer.')
})

test('typed words are the person’s own, also as a follow-up, and a message with a file is not', async t => {
  const c = await talking(t)
  await c.start('Write a memo')
  const [memo] = await c.work()
  assert.ok(memo)
  await c.finish(memo, 'Done.')
  await c.start('Make it shorter', 'ISS-1')
  const file = await c.s.files.put(c.accountId, { name: 'Guests.csv', body: Buffer.from('An'), source: 'upload' })
  assert.equal(await c.send('Remove the duplicates', { files: [file.id] }), 201)
  await c.settle()
  assert.deepEqual((await c.s.records.list<string>(c.accountId, 'issues')).map(({ id, data }) => [id, data?.['outside']]).toSorted(), [['ISS-1', false], ['ISS-2', true]])
  assert.deepEqual((await c.s.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' && data['source'] ? [[data['text'], data['outside'] ?? false]] : [])), [['Make it shorter', false]])
  assert.deepEqual([(await c.find('Make it shorter')).origin, (await c.find('Remove the duplicates')).origin], ['own', 'outside'])
})

test('nobody writes to a conversation that is off, with a stranger’s file, or with nothing', async t => {
  const c = await talking(t)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  const theirs = await c.s.files.put(other.accountId, { name: 'Secret.txt', body: Buffer.from('x'), source: 'upload' })
  assert.equal(await c.send('Read it', { files: [theirs.id] }), 404)
  assert.equal(await c.send('   '), 400)
  assert.deepEqual(await c.history(), [])
  const off = await setup(t)
  const { headers } = await signIn(off, 'an@khachhang.vn')
  const res = await off.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'message-1', text: 'Hello' }) })
  assert.equal(res.status, 403)
})

test('“yes” counts only for a question the page was showing, and never on Telegram for a question asked on the page', async t => {
  const c = await talking(t)
  await onTelegram(c.s, c.accountId)
  await sendEmail(c.s, fixture('1-new-request.eml'))
  await c.settle()
  const [mailed] = await c.work()
  assert.ok(mailed)
  await c.finish(mailed, 'Done.')
  const ask = async (text: string) => {
    await c.send(text)
    const turn = await c.turn()
    await turn.use('start_work', { messages: [(await c.find(text)).id] })
    await turn.use('read_work', { id: 'ISS-1' })
    const shown = (await c.history()).at(-1)?.id ?? null
    await turn.done('')
    const question = (await c.history()).findLast(entry => entry.kind === 'question')
    assert.equal(question?.reason, 'step')
    return { shown, question }
  }
  const first = await ask('Write a memo')
  assert.equal(await c.send('yes', { seen: first.shown }), 201)
  await (await c.turn()).done('Yes to what?')
  assert.deepEqual(await c.items(), ['ISS-1'], 'a question that came while the person typed is not answered')

  const second = await ask('Write a plan')
  c.clock.advance(5000)
  await postUpdate(c.s, privateMessage(an, { text: 'yes', date: Math.floor(c.clock.now().getTime() / 1000) }, 900))
  await (await c.turn()).done('Yes to what?')
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.notEqual(second.question?.id, first.question?.id)

  await ask('Write a list')
  await c.says('held', 'Send the letter?')
  assert.equal(await c.send('yes'), 201)
  await (await c.turn()).done('Yes to what?')
  assert.deepEqual(await c.items(), ['ISS-1'], '“yes” may mean what Legan said after the question')

  await ask('Write a letter')
  assert.equal(await c.send('yes'), 201)
  await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
})

test('a button on the page answers its own question, whatever Legan said after it, and no other', async t => {
  const c = await talking(t)
  await sendEmail(c.s, fixture('1-new-request.eml'))
  await c.settle()
  const [mailed] = await c.work()
  assert.ok(mailed)
  await c.finish(mailed, 'Done.')
  const ask = async (text: string) => {
    await c.send(text)
    const turn = await c.turn()
    await turn.use('start_work', { messages: [(await c.find(text)).id] })
    await turn.use('read_work', { id: 'ISS-1' })
    await turn.done('')
    const question = (await c.history()).findLast(entry => entry.kind === 'question')
    assert.ok(question)
    return question
  }
  const first = await ask('Write a memo')
  assert.equal(await c.send('Leave it', { answer: { to: first.id, is: 'no' } }), 201)
  assert.deepEqual([(await c.history()).find(entry => entry.id === first.id)?.answer, (await c.history()).at(-1)?.text], ['no', 'All right, I’ll leave it.'])

  const second = await ask('Write a plan')
  assert.equal(await c.send('Do it', { answer: { to: first.id, is: 'yes' } }), 201)
  assert.equal((await c.history()).at(-1)?.text, 'This question is closed already, so nothing has changed.')
  assert.deepEqual([(await c.history()).find(entry => entry.id === second.id)?.answer, await c.items()], [null, ['ISS-1']])
  assert.notEqual(second.id, first.id)

  const third = await ask('Write a list')
  await c.says('late', 'A letter is due.')
  assert.equal(await c.send('Do it', { answer: { to: third.id, is: 'yes' } }), 201)
  await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
})

test('stopping an answer ends that answer only, and work goes on', async t => {
  const c = await talking(t)
  await c.start('Write a memo')
  const [memo] = await c.work()
  assert.ok(memo)
  await c.send('How long will it take?')
  const turn = await c.turn()
  await c.send('And a second question')
  const { answering } = await c.state()
  assert.equal((await c.call('POST', `/bot/turns/${answering?.turn}/stop`)).status, 204)
  assert.equal((await c.call('POST', `/bot/turns/${answering?.turn}/stop`)).status, 204)
  assert.equal((await c.history()).filter(entry => entry.text === 'This answer was stopped.').length, 1)
  await c.computer.events(turn.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Too late', files: [] }])
  assert.equal((await c.history()).some(entry => entry.text === 'Too late'), false)
  assert.equal((await c.s.runs.get(c.accountId, memo.id))?.state, 'running')
  assert.match((await c.turn()).run.prompt, /And a second question/)
})

test('a deleted message leaves nothing of its text, its item stays, and an answer to it stops', async t => {
  const c = await talking(t)
  await c.start('Write a memo about apples')
  const memo = await c.find('Write a memo about apples')
  assert.equal((await c.call('DELETE', `/bot/entries/${memo.id}`)).status, 200)
  assert.equal((await c.call('DELETE', `/bot/entries/${memo.id}`)).status, 404)
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.equal(JSON.stringify([await c.history(), await c.inbound()]).includes('apples'), false)

  await c.send('First question')
  await c.send('Second question')
  const turn = await c.turn()
  const first = await c.find('First question')
  assert.equal((await c.call('DELETE', `/bot/entries/${first.id}`)).status, 200)
  await c.computer.events(turn.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'About both', files: [] }])
  const next = await c.turn()
  assert.match(next.run.prompt, /Second question/)
  assert.doesNotMatch(next.run.prompt, /First question/)
  await next.done('Here you are.')
  assert.equal((await c.history()).some(entry => entry.text === 'About both'), false)

  await c.send('Only question')
  assert.equal((await c.call('DELETE', `/bot/entries/${(await c.find('Only question')).id}`)).status, 200)
  assert.equal((await c.state()).answering, null)
})

test('an answer that has already read a message starts again without it when the message is deleted', async t => {
  const c = await talking(t)
  await c.send('My code word is pelican')
  await (await c.turn()).done('I will not say it again.')
  await c.send('What did I tell you?')
  const turn = await c.turn()
  assert.match(turn.run.prompt, /pelican/)
  assert.equal((await c.call('DELETE', `/bot/entries/${(await c.find('My code word is pelican')).id}`)).status, 200)
  await c.computer.events(turn.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'You said pelican', files: [] }])
  const next = await c.turn()
  assert.match(next.run.prompt, /What did I tell you\?/)
  assert.doesNotMatch(next.run.prompt, /pelican/)

  await c.send('Later thought')
  assert.equal((await c.call('DELETE', `/bot/entries/${(await c.find('Later thought')).id}`)).status, 200)
  assert.equal((await c.state()).answering?.run, next.run.id)
  await next.done('Nothing I can still see.')
  const said = (await c.history()).map(entry => entry.text)
  assert.equal(said.at(-1), 'Nothing I can still see.')
  assert.equal(said.some(text => text === 'You said pelican' || text === 'This answer was stopped.'), false)
})

test('an item keeps a card in the conversation when its only message is deleted', async t => {
  const c = await talking(t)
  const file = await c.s.files.put(c.accountId, { name: 'Guests.csv', body: Buffer.from('An'), source: 'upload' })
  await c.send('Remove the duplicates', { files: [file.id] })
  await c.settle()
  const message = await c.find('Remove the duplicates')
  await c.call('DELETE', `/bot/entries/${message.id}`)
  const [card] = await c.history()
  assert.deepEqual([card?.kind, card?.subkind, card?.itemId, card?.text, card?.at], ['card', 'deleted', 'ISS-1', null, message.at])
  await c.call('DELETE', `/bot/entries/${card?.id}`)
  assert.deepEqual(await c.history(), [])
})

test('a deleted message that waits to start work does not start, and the one beside it does', async t => {
  const c = await talking(t)
  await c.start('Write a memo')
  const [memo] = await c.work()
  assert.ok(memo)
  for (const text of ['Add a page on apples', 'Add a page on pears']) await c.start(text, 'ISS-1')
  assert.deepEqual((await c.inbound()).map(row => row.waits_for), [null, 'ISS-1', 'ISS-1'])
  await c.call('DELETE', `/bot/entries/${(await c.find('Add a page on apples')).id}`)
  assert.deepEqual((await c.inbound()).map(row => row.waits_for), [null, null, 'ISS-1'])
  await c.finish(memo, 'The memo.')
  const [next] = await c.work()
  assert.match(next?.prompt ?? '', /pears/)
  assert.doesNotMatch(next?.prompt.split('Add a page on pears').at(-1) ?? '', /apples/)
  await c.call('DELETE', `/bot/entries/${(await c.find('Add a page on pears')).id}`)
})

test('the only message that waits to start work, once deleted, starts nothing', async t => {
  const c = await talking(t)
  await c.start('Write a memo')
  const [memo] = await c.work()
  assert.ok(memo)
  await c.start('Add a page on apples', 'ISS-1')
  await c.call('DELETE', `/bot/entries/${(await c.find('Add a page on apples')).id}`)
  await c.finish(memo, 'The memo.')
  assert.deepEqual(await c.work(), [])
})

test('deleting the conversation takes every message and fact, and leaves the work and other people’s conversations', async t => {
  const c = await talking(t)
  await onTelegram(c.s, c.accountId)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.s.conversation.record(c.db, other.accountId, { key: 'theirs', kind: 'message', author: 'person', origin: 'own', channel: 'app', text: 'Mine', content: { files: [] }, at: c.clock.now() })
  await c.start('Write a memo about apples')
  await c.send('Remember: I like apples')
  await c.settle()
  assert.equal(((await (await c.call('GET', '/bot/facts')).json()) as { count: number }).count, 1)
  await c.send('And apples today?')
  await c.turn()
  assert.equal((await c.call('DELETE', '/bot/entries')).status, 204)
  await c.settle()
  assert.deepEqual(await c.history(), [])
  assert.deepEqual([(await c.state()).answering, await c.items()], [null, ['ISS-1']])
  assert.equal(((await (await c.call('GET', '/bot/facts')).json()) as { count: number }).count, 0)
  assert.equal(JSON.stringify(await c.inbound()).includes('apples'), false)
  assert.equal(JSON.stringify((await c.db.query('select payload from channels_sends')).rows).includes('apples'), false)
  const theirs = (await (await c.s.app.request('/api/bot/history', { headers: other.headers })).json()) as { entries: BotEntry[] }
  assert.deepEqual(theirs.entries.map(entry => entry.text), ['Mine'])
  assert.equal(texts(c.s).some(text => text.includes('apples')), false)
})

test('a deleted day is in no table, its item stays with a card, and work that has begun goes on', async t => {
  const c = await talking(t)
  await onTelegram(c.s, c.accountId)
  await c.settle()
  await postUpdate(c.s, privateMessage(an, { text: 'Do I like apples?', date: Math.floor(c.clock.now().getTime() / 1000) }, 100))
  const asked = await c.turn()
  await asked.done('You like apples.')
  await c.start('Write a memo about apples')
  const [memo] = await c.work()
  assert.ok(memo)
  await c.start('Add a page on apples', 'ISS-1')
  await sendEmail(c.s, fixture('1-new-request.eml'))
  await c.settle()
  const mail = (await c.history()).find(entry => entry.subkind === 'mail')
  assert.ok(mail)
  await c.send('Remember: I like apples')
  await c.settle()

  const day = c.clock.now().toISOString().slice(0, 10)
  const shown = (await (await c.call('GET', `/bot/days/${day}`)).json()) as { zone: string; messages: number; facts: number }
  assert.deepEqual([shown.zone, shown.messages, shown.facts], ['UTC', (await c.history()).length, 1])
  assert.equal((await c.call('DELETE', `/bot/days/${day}?zone=UTC`)).status, 200)
  await c.settle()
  const left = await c.history()
  assert.ok(left.length >= 1 && left.every(entry => entry.subkind === 'deleted' && entry.text === null))
  assert.ok(left.some(entry => entry.itemId === 'ISS-1'))
  assert.ok((await c.items()).includes('ISS-1'))
  const { rows: tables } = await c.db.query<{ name: string }>("select table_name as name from information_schema.columns where table_schema = current_schema() and (table_name like 'bot\\_%' or table_name like 'channels\\_%') group by table_name")
  assert.ok(tables.length > 8)
  for (const { name } of tables) {
    const { rows } = await c.db.query<{ row: string }>(`select t::text as row from ${name} t`)
    assert.ok(rows.every(({ row }) => !/apples/i.test(row)), name)
  }
  assert.equal((await c.db.query('select 1 from channels_inbound where raw_file_key is not null')).rowCount, 0)

  c.s.telegramCalls.length = 0
  await c.finish(memo, 'The memo is ready.')
  assert.deepEqual((await c.work()).filter(run => /Add a page/.test(run.prompt.split('---').at(-1) ?? '')), [], 'what waited does not start')
  assert.ok((await c.history()).some(entry => entry.text?.includes('The memo is ready.')))
})

test('a task that a message on the page names has that name, and its text is the message', async t => {
  const c = await talking(t)
  const asked = 'Start a new task called Plan the summer party'
  await c.start(asked)
  assert.deepEqual((await c.s.records.list(c.accountId, 'issues')).map(({ data }) => [data?.title, data?.description]), [['Plan the summer party', asked]])
  assert.equal(await c.send('/now'), 201)
  await c.settle()
  assert.match((await c.history()).at(-1)?.text ?? '', /ISS-1 Plan the summer party/)
})

for (const isAsked of [false, true]) test(`“Stop it” in the app ${isAsked ? 'answers the question Legan has just asked, and the work goes on' : 'stops the work that was started there'}`, async t => {
  const c = await talking(t)
  await c.start('Write a memo')
  const [run] = await c.work()
  assert.ok(run)
  if (isAsked) {
    await c.send('Look at the weekly mail')
    await (await c.turn()).done('LEGAN_ASKS: Keep the weekly mail or stop it?')
    await c.settle()
  }
  assert.equal(await c.send('Stop it'), 201)
  await c.settle()
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, isAsked ? 'running' : 'stopping')
  if (isAsked) assert.match((await c.turn()).run.prompt, /Stop it/)
})

test('/help in the app is answered with what to write and starts no work', async t => {
  const c = await talking(t)
  assert.equal(await c.send('/help'), 201)
  await c.settle()
  assert.match((await c.history()).at(-1)?.text ?? '', /^Ask me a question, or write what you need.*\n\n\/new and your request/)
  assert.deepEqual(await c.s.records.list(c.accountId, 'issues'), [])
})

const ASKED = 'Look at the memo. Say what you would cut and ask me'
const AGREED = 'Yes, do exactly that.'

async function agreeing(t: TestContext) {
  const c = await talking(t)
  const noted = async (written: readonly string[], tool = 'start_work', more: object = {}) => {
    const turn = await c.turn()
    const messages = await Promise.all(written.map(async text => (await c.find(text)).id))
    const said = await turn.use(tool, { ...more, messages })
    assert.equal((await c.computer.events(turn.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'All right.', files: [] }])).status, 200)
    return said
  }
  const propose = async () => {
    assert.equal(await c.send(ASKED), 201)
    await (await c.turn()).done('I would cut the history.\nLEGAN_ASKS: Is that fine?')
  }
  const agree = async (tool?: string, more?: object) => {
    await propose()
    assert.equal(await c.send(AGREED), 201)
    assert.match(await noted([ASKED, AGREED], tool, more), /what you proposed goes with it/)
  }
  const issues = async () => (await c.s.records.list<string>(c.accountId, 'issues')).map(({ data }) => [data?.['title'], data?.['description'], data?.['outside']])
  const given = async () => {
    const [run] = await c.work()
    assert.ok(run)
    return { run, proposals: run.prompt.split('I would cut the history.').length - 1, inputs: (await c.s.runs.get(c.accountId, run.id))?.inputs.map(input => input.path) }
  }
  return { ...c, noted, propose, agree, issues, given }
}

for (const tries of ['at once', 'when it is taken up a second time', 'and again when that work failed'] as const) test(`work that a person agrees to on the page gets every message of its step and the proposal, ${tries}`, async t => {
  const c = await agreeing(t)
  await c.agree()
  if (tries === 'when it is taken up a second time') {
    c.clock.advance(2100)
    await c.s.platform.outbox.drain()
    c.clock.advance(2100)
    assert.ok(await c.s.handle.claimNextInbound())
    c.clock.advance(61_000)
  }
  await c.settle()
  assert.deepEqual(await c.issues(), [['Look at the memo', `${ASKED}\n\n${AGREED}`, false]])
  const first = await c.given()
  assert.deepEqual([first.proposals, first.inputs, first.run.mode, first.run.web], [1, [], 'work', true])
  assert.ok(first.run.prompt.includes(ASKED) && first.run.prompt.includes(AGREED))
  if (tries !== 'and again when that work failed') return
  await c.computer.fail(first.run, 'Out of credit')
  await c.settle()
  assert.ok((await c.call('POST', `/runs/${first.run.id}/rerun`, { requestId: 'again-1' })).ok)
  const second = await c.given()
  assert.deepEqual([second.proposals, second.inputs, second.run.mode, second.run.web], [1, [], 'work', true])
  assert.ok(second.run.prompt.includes(ASKED) && second.run.prompt.includes(AGREED))
})

test('a step that goes on with an item puts every one of its messages there, in the order they were written', async t => {
  const c = await agreeing(t)
  await c.start('Write a memo')
  const [memo] = await c.work()
  assert.ok(memo)
  await c.finish(memo, 'Done.')
  await c.agree('continue_work', { item: 'ISS-1' })
  await c.settle()
  assert.deepEqual((await c.s.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' && data['source'] ? [data['text']] : [])), [`${ASKED}\n\n${AGREED}`])
  const { run, proposals } = await c.given()
  assert.equal(proposals, 1)
  assert.ok(run.prompt.includes(`${ASKED}\n\n${AGREED}`))
})

test('the most and longest messages that one step takes all reach its work whole', async t => {
  const c = await agreeing(t)
  const longest = [1, 2, 3, 4, 5].map(n => `${n} ${'ế'.repeat(19_998)}`)
  for (const text of longest) assert.equal(await c.send(text), 201)
  assert.match(await c.noted(longest), /^Noted/)
  await c.settle()
  assert.equal((await c.issues())[0]?.[1], longest.join('\n\n'))
  assert.equal((await c.work()).length, 1)
})

for (const gone of [ASKED, AGREED]) test(`a message that is deleted before its step is taken up is not in the work: “${gone}”`, async t => {
  const c = await agreeing(t)
  await c.agree()
  assert.equal((await c.call('DELETE', `/bot/entries/${(await c.find(gone)).id}`)).status, 200)
  await c.settle()
  const left = gone === ASKED ? AGREED : ASKED
  for (const [, description] of await c.issues()) assert.equal(description, left)
  for (const run of await c.work()) assert.equal(run.prompt.includes(gone), false)
  assert.equal(JSON.stringify(await c.inbound()).includes(gone), false)
})

test('a file that comes with the first message or with the yes is given to its work, which counts as outside', async t => {
  for (const withFile of [ASKED, AGREED]) {
    const c = await agreeing(t)
    const file = await c.s.files.put(c.accountId, { name: 'Guests.csv', body: Buffer.from('An'), source: 'upload' })
    if (withFile === AGREED) await c.propose()
    assert.equal(await c.send(withFile, { files: [file.id] }), 201)
    await c.settle()
    assert.deepEqual(await c.issues(), [[withFile === ASKED ? 'Look at the memo' : 'Yes, do exactly that', withFile, true]])
    assert.deepEqual((await c.given()).inputs, ['inputs/Guests.csv'])
  }
})

const textFile = (n: number) => ({ fileId: `file_${n}` as FileId, name: `${n}.txt` })

test('messages of one step are read together: their words in order, all their files, and outside when one has a file', async () => {
  const { read } = onPage.adapter({ id: 'app' } as ChannelDeps)
  const said = (text: string, ...files: ReturnType<typeof textFile>[]) => ({ id: text, text, files })
  const together = async (payload: object, ...album: object[]) => {
    const { message } = await read({ id: 'in_1' as InboundId, accountId: 'acc_1' as AccountId, channel: 'app', kind: 'step', continuesItemId: null, mutationId: 'm', receivedAt: new Date(0), payload, album, claimToken: 't', attempt: 1 })
    return [message.text, message.attachments, message.origin]
  }
  assert.deepEqual(await together(said('One'), said('Two')), ['One\n\nTwo', [], 'own'])
  assert.deepEqual(await together(said('One', textFile(1)), said('Two')), ['One\n\nTwo', [textFile(1)], 'outside'])
  assert.deepEqual(await together(said('One'), said('', textFile(1), textFile(2)), said('Three', textFile(3))), ['One\n\nThree', [textFile(1), textFile(2), textFile(3)], 'outside'])
  assert.deepEqual(await together(said('One'), {}), ['One', [], 'own'])
  assert.deepEqual(await together({}, said('Two')), ['Two', [], 'own'])
})

test('a file on an answer in the app opens only for the person who asked', async t => {
  const c = await talking(t)
  await c.start('Write a short memo.')
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'Here is your memo.', [{ path: 'memo.txt', content: 'Welcome.' }])
  await c.settle()
  const answer = (await c.history()).at(-1)
  assert.ok(answer)
  assert.equal(answer.author, 'legan')
  assert.equal(answer.channel, 'app')
  const [file] = answer.content['files'] as { fileId: string; name: string }[]
  assert.equal(file?.name, 'memo.txt')
  assert.ok(file?.fileId)
  const path = '/bot/entries/' + answer.id + '/files/' + file.fileId
  assert.equal(await (await c.call('GET', path)).text(), 'Welcome.')
  const { headers } = await signIn(c.s, 'rui@example.invalid')
  assert.equal((await c.s.app.request('/api' + path, { headers })).status, 404)
})
