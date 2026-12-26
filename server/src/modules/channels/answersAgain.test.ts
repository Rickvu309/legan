import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError } from '../../platform/index.ts'
import { an, buttonsOn, history, onTelegram, settleAll, type Entry } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn, UNREADABLE, type TelegramCall } from './testing/support.ts'

const CANT_SEND = 'I can’t send this here, because it may be about an issue that is private now. Open Legan to see it.'
const DROPPED = 'I wanted to ask you something, but it may be about an issue that is private now, so I dropped the question. Open Legan to see it.'
const LATER = 60_000
const BUSY = { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
const FAULT = { status: 500, body: { ok: false, error_code: 500, description: 'Internal' } }

type Asked = Entry & { answer: string | null; expiresAt: string | null }

async function talking(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  let change = 0
  const put = (id: string, data: object, op: 'put' | 'patch' = 'patch') => s.records.mutate(accountId, 'browser', [{ mutationId: `change-${++change}`, op, collection: 'issues', id, data } as never])
  const issue = { team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] }
  await put('PAY-1', { ...issue, title: 'Salary' }, 'put')
  await put('OUT-1', { ...issue, title: 'A mail', outside: true }, 'put')
  const write = async (...messages: string[]) => {
    for (const text of messages) {
      s.platform.clock.advance(100)
      await postUpdate(s, privateMessage(an, { text, date: Math.floor(s.platform.clock.now().getTime() / 1000) }))
    }
    s.platform.clock.advance(2500)
  }
  const turn = async (...messages: string[]) => {
    await write(...messages)
    await computer.claim()
    await s.conversation.look()
    const run = (await computer.claim()).find(one => one.mode === 'chat')
    assert.ok(run, 'no turn started')
    const use = async (name: string, args: object) => {
      const res = await s.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      const { result } = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
      assert.ok(!result.isError, result.content[0]?.text)
    }
    const done = async (text: string) => assert.equal((await computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text, files: [] }])).status, 200)
    return { run, use, done, ids: [...run.prompt.matchAll(/message (ent_\w+):/g)].map(match => match[1] ?? '') }
  }
  const calls = (): TelegramCall[] => s.telegramCalls.filter(call => call.method !== 'sendChatAction')
  const said = () => calls().map(call => call.body['text'] ?? call.method)
  const later = async () => {
    s.platform.clock.advance(LATER)
    await settleAll(s)
  }
  const answers = (answer: { status: number; body: object } | (typeof UNREADABLE)['breaks off']) => {
    s.telegramAnswer.next = call => (call.method === 'sendChatAction' ? null : answer)
  }
  const shut = (importedPrivate = true) => put('PAY-1', { importedPrivate })
  const last = async () => (await history(s, headers)).findLast(entry => entry.author === 'legan') as Asked
  const isOpen = async () => {
    const { answer, expiresAt } = await last()
    return answer === null && expiresAt !== null && new Date(expiresAt) > s.platform.clock.now()
  }
  const sentKey = async () => {
    const { rows } = await s.platform.db.query<{ key: string }>("select regexp_replace(key, '(:[0-9]+)+$', '') as key from channels_sends where key like 'turn:%' order by created_at desc limit 1")
    assert.ok(rows[0])
    return rows[0].key
  }
  const sayAgain = async (more: { markdown?: true } = {}) => {
    const key = await sentKey()
    await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'bot.say', `${key}:again-${++change}`, { accountId, key, ...more }))
    await settleAll(s)
  }
  const stopAfterTheFixedWords = async (left: string) => {
    const { db } = s.platform
    const { tx } = db
    s.telegramAnswer.next = call => {
      if (call.method === 'sendChatAction') return null
      db.tx = async () => {
        db.tx = tx
        throw new Error('stopped')
      }
      return FAULT
    }
    await settleAll(s)
    assert.equal(db.tx, tx)
    await s.conversation.holdBack(db, accountId, await sentKey(), left)
  }
  const answer = async (text = 'It is nine.', messages = ['What does it say?']) => {
    const one = await turn(...messages)
    await one.use('read_work', { id: 'PAY-1' })
    await one.done(text)
  }
  const askToAdd = async () => {
    const one = await turn('Add the bonus')
    await one.use('read_work', { id: 'OUT-1' })
    await one.use('continue_work', { item: 'PAY-1', messages: one.ids })
    await one.done('')
  }
  const keepsRest = async () => (await s.platform.db.query("select 1 from channels_sends where account_id = $1 and payload ? 'whole'", [accountId])).rowCount > 0
  return { s, accountId, computer, keepsRest, write, turn, calls, said, later, answers, shut, last, isOpen, sayAgain, stopAfterTheFixedWords, answer, askToAdd, settle: () => settleAll(s) }
}

test('an answer that was refused and is tried again follows its issue’s state', async t => {
  const c = await talking(t)
  c.answers(BUSY)
  await c.answer()
  await c.settle()
  assert.deepEqual(c.said(), ['It is nine.'])
  await c.shut()
  await c.later()
  await c.later()
  assert.deepEqual(c.said().slice(1), [CANT_SEND])
  const { text, heldBack } = await c.last()
  assert.deepEqual([text, heldBack], ['It is nine.', 'not_readable'])
})

for (const [how, fault] of Object.entries({ 'is a fault': FAULT, ...UNREADABLE })) test(`an answer that may have arrived says so, and no other words follow it: what Telegram says ${how}`, async t => {
  const c = await talking(t)
  c.answers(fault)
  await c.answer()
  await c.settle()
  assert.equal((await c.last()).heldBack, 'lost_contact')
  await c.shut()
  await c.sayAgain()
  assert.deepEqual(c.said(), ['It is nine.'])
  assert.equal((await c.last()).heldBack, 'lost_contact')
})

test('a question that arrived stays open and is not told again, and a yes to it starts nothing for a private issue', async t => {
  const c = await talking(t)
  await c.askToAdd()
  await c.settle()
  assert.match(String(c.said()[0]), /^Add “Add the bonus” to PAY-1 Salary\?/)
  await c.shut()
  await c.sayAgain()
  assert.equal(c.said().length, 1)
  assert.deepEqual([(await c.last()).heldBack, await c.isOpen()], [null, true])
  c.s.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.match(String(c.said().at(-1)), /^I didn’t add “Add the bonus”, because its issue is closed, deleted or not shared with Legan\./)
  assert.deepEqual((await c.computer.claim()).filter(run => run.mode !== 'chat'), [])
})

for (const [what, asks] of [['in its own words', c => c.answer('It is nine.\nLEGAN_ASKS: Shall I raise it?')], ['before it adds to an issue', c => c.askToAdd()]] as [string, (c: Awaited<ReturnType<typeof talking>>) => Promise<void>][]) {
  test(`a question Legan asks ${what} follows its issue’s state on the next try, and stays closed when the issue is shared again`, async t => {
    const c = await talking(t)
    c.answers(BUSY)
    await asks(c)
    await c.settle()
    assert.equal(c.calls().length, 1)
    await c.shut()
    c.answers(BUSY)
    await c.later()
    assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
    await c.shut(false)
    await c.later()
    await c.sayAgain()
    assert.deepEqual(c.said().slice(1), [DROPPED, DROPPED])
    assert.deepEqual(c.calls().slice(1).flatMap(buttonsOn), [])
    assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
  })
}

test('a question that may have arrived stays open, and a yes to it starts nothing for a private issue', async t => {
  const c = await talking(t)
  c.answers(FAULT)
  await c.askToAdd()
  await c.settle()
  await c.shut()
  await c.sayAgain()
  assert.equal(c.said().length, 1)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [true, 'lost_contact'])
  c.s.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.deepEqual((await c.computer.claim()).filter(run => run.mode !== 'chat'), [])
})

test('an answer to two messages goes out in the fixed words alone when its issue is private before the first try', async t => {
  const c = await talking(t)
  await c.answer('It is nine.', ['What is the salary?', 'And the bonus?'])
  await c.shut()
  await c.settle()
  assert.deepEqual(c.said(), [CANT_SEND])
  assert.equal((await c.last()).heldBack, 'not_readable')
})

test('an answer that was refused goes out in its own words when the issue is shared again before the next try', async t => {
  const c = await talking(t)
  c.answers(BUSY)
  await c.answer()
  await c.settle()
  await c.shut()
  await c.shut(false)
  await c.later()
  assert.deepEqual(c.said(), ['It is nine.', 'It is nine.'])
  assert.equal((await c.last()).heldBack, null)
})

for (const first of ['arrived', 'may have arrived'] as const) test(`no other words follow a long answer whose first part ${first}`, async t => {
  const c = await talking(t)
  let parts = 0
  c.s.telegramAnswer.next = call => {
    if (call.method === 'sendChatAction') return null
    const part = ++parts
    if (part === 1 && first === 'may have arrived') {
      setImmediate(() => c.answers(BUSY))
      return FAULT
    }
    return part === 2 ? BUSY : null
  }
  await c.answer(`It is nine. ${'More of it. '.repeat(700)}`)
  await c.settle()
  assert.deepEqual([c.calls().length, await c.keepsRest()], [2, true])
  await c.shut()
  await c.later()
  assert.deepEqual([c.calls().length, await c.keepsRest()], [2, false])
  assert.equal((await c.last()).heldBack, first === 'arrived' ? null : 'lost_contact')
})

for (const shares of [false, true]) test(`a long answer stops where its issue becomes private${shares ? ', and the rest follows when the issue is shared again before the next look' : ''}`, async t => {
  const c = await talking(t)
  let parts = 0
  c.s.telegramAnswer.next = async call => {
    if (call.method !== 'sendChatAction' && ++parts === 1) await c.shut()
    return null
  }
  await c.answer(`It is nine. ${'More of it. '.repeat(700)}`)
  await c.settle()
  assert.equal(c.calls().length, 1)
  assert.ok(!c.said().includes(CANT_SEND))
  if (shares) await c.shut(false)
  await c.sayAgain()
  assert.equal(c.calls().length, shares ? 3 : 1)
  assert.equal((await c.last()).heldBack, null)
})

test('a long answer on a shared issue arrives whole and once, also when a part has to wait', async t => {
  const c = await talking(t)
  let parts = 0
  c.s.telegramAnswer.next = call => (call.method !== 'sendChatAction' && ++parts === 2 ? BUSY : null)
  await c.answer(`It is nine. ${'More of it. '.repeat(700)}`)
  await c.settle()
  await c.later()
  const arrived = c.said().filter((_, at) => at !== 1)
  assert.equal(arrived.join(' ').match(/More of it\./g)?.length, 700)
  assert.equal(new Set(arrived).size, arrived.length)
})

test('an answer whose issue becomes private just before its first part goes out in the fixed words alone', { timeout: 20_000 }, async t => {
  const c = await talking(t)
  await c.answer()
  const read = c.s.records.closedRefs.bind(c.s.records)
  let looks = 0
  c.s.records.closedRefs = async (...args) => {
    const closed = await read(...args)
    if (++looks === 1) await c.shut()
    return closed
  }
  await c.settle()
  assert.deepEqual(c.said(), [CANT_SEND])
  const { text, heldBack } = await c.last()
  assert.deepEqual([text, heldBack], ['It is nine.', 'not_readable'])
})

test('an answer does not follow fixed words that may have arrived, also when its issue is shared again', { timeout: 20_000 }, async t => {
  const c = await talking(t)
  await c.answer()
  await c.shut()
  c.answers(FAULT)
  await c.settle()
  await c.sayAgain()
  await c.shut(false)
  await c.sayAgain()
  assert.deepEqual(c.said(), [CANT_SEND])
})

const LONG = `It is nine. ${'More of it. '.repeat(700)}`
const LONG_QUESTION = `${LONG}\nLEGAN_ASKS: Shall I raise it?`
const partsOf = (c: Awaited<ReturnType<typeof talking>>, answerTo: (part: number) => typeof FAULT | null | Promise<typeof FAULT | null>) => {
  let part = 0
  c.s.telegramAnswer.next = call => (call.method === 'sendChatAction' ? null : answerTo(++part))
}

for (const [when, answerTo] of [
  ['its second part has to wait', (part: number) => (part === 2 ? BUSY : null)],
  ['its first part may have arrived and the next has to wait', null],
] as const) test(`a long question is closed when its issue becomes private before its last part went: ${when}`, async t => {
  const c = await talking(t)
  if (answerTo) partsOf(c, answerTo)
  else c.s.telegramAnswer.next = call => {
    if (call.method === 'sendChatAction') return null
    setImmediate(() => c.answers(BUSY))
    return FAULT
  }
  await c.answer(LONG_QUESTION)
  await c.settle()
  assert.equal(c.calls().length, 2)
  assert.equal(await c.isOpen(), true)
  await c.shut()
  await c.later()
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
  await c.shut(false)
  await c.sayAgain()
  assert.equal(c.calls().length, 2)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})

test('a long question of which a part is missing is closed also when Telegram is no longer linked', async t => {
  const c = await talking(t)
  partsOf(c, part => (part === 2 ? BUSY : null))
  await c.answer(LONG_QUESTION)
  await c.settle()
  await c.shut()
  await c.s.platform.db.query('update channels_telegram_bots set chat_id = null, linked_at = null where account_id = $1', [c.accountId])
  await c.later()
  assert.equal(c.calls().length, 2)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})

test('a long question is closed when its issue becomes private while its first part goes out', async t => {
  const c = await talking(t)
  partsOf(c, async part => {
    if (part === 1) await c.shut()
    return null
  })
  await c.answer(LONG_QUESTION)
  await c.settle()
  assert.equal(c.calls().length, 1)
  assert.ok(!c.said().includes(DROPPED))
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})

for (const [what, words, open, heldBack] of [['question is closed', LONG_QUESTION, false, 'not_readable'], ['answer keeps its reason', LONG, false, 'lost_contact']] as const) test(`a long ${what} when its first part may have arrived and its issue becomes private before the next`, async t => {
  const c = await talking(t)
  partsOf(c, async part => {
    if (part === 1) await c.shut()
    return FAULT
  })
  await c.answer(words)
  await c.settle()
  assert.equal(c.calls().length, 1)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [open, heldBack])
  await c.shut(false)
  await c.later()
  assert.equal(c.calls().length, 1)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [open, heldBack])
})

test('a long question whose first part may have arrived and whose other parts went stays open, also when its issue becomes private later', async t => {
  const c = await talking(t)
  partsOf(c, () => FAULT)
  await c.answer(LONG_QUESTION)
  await c.settle()
  const all = c.calls().length
  assert.ok(all > 1)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [true, 'lost_contact'])
  await c.shut()
  await c.sayAgain({ markdown: true })
  assert.equal(c.calls().length, all)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [true, 'lost_contact'])
})

for (const plain of [false, true]) test(`a long question that arrived whole stays open when its issue becomes private${plain ? ', also when its parts went as plain words' : ''}`, async t => {
  const c = await talking(t)
  if (plain) c.answers({ status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } })
  await c.answer(plain ? `**It is nine.** ${LONG_QUESTION}` : LONG_QUESTION)
  await c.settle()
  const all = c.calls().length
  assert.ok(all > 1)
  await c.shut()
  await c.sayAgain({ markdown: true })
  assert.equal(c.calls().length, all)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [true, null])
})

for (const left of ['not_readable', 'lost_contact']) for (const shares of [false, true]) test(`a question is closed when the server stops while its fixed words are on their way, with “${left}” left behind${shares ? ' and its issue shared again' : ''}`, async t => {
  const c = await talking(t)
  await c.askToAdd()
  await c.shut()
  await c.stopAfterTheFixedWords(left)
  assert.equal(await c.isOpen(), true)
  if (shares) await c.shut(false)
  await c.later()
  assert.deepEqual(c.said(), [DROPPED])
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})

test('no part of a long answer follows its fixed words when the server stopped behind them and its issue is shared again', async t => {
  const c = await talking(t)
  await c.answer(LONG)
  await c.shut()
  await c.stopAfterTheFixedWords('lost_contact')
  await c.shut(false)
  await c.later()
  assert.deepEqual(c.said(), [CANT_SEND])
  assert.equal((await c.last()).heldBack, 'not_readable')
})

test('no other words follow the plain parts of an answer when the first of them may have arrived', async t => {
  const c = await talking(t)
  const next = [{ status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } }, FAULT, BUSY]
  const answerNext = () => {
    const answer = next.shift()
    if (answer) c.s.telegramAnswer.next = call => {
      if (call.method === 'sendChatAction') return null
      setImmediate(answerNext)
      return answer
    }
  }
  answerNext()
  await c.answer(`**It is nine.** ${'More of it. '.repeat(700)}`)
  await c.settle()
  assert.deepEqual(c.calls().map(call => call.method), ['sendRichMessage', 'sendMessage', 'sendMessage'])
  await c.shut()
  await c.later()
  assert.equal(c.calls().length, 3)
  assert.equal((await c.last()).heldBack, 'lost_contact')
})

test('an answer that did not go out keeps its reason when nobody knows whether the fixed words arrived', async t => {
  const c = await talking(t)
  await c.answer()
  await c.shut()
  c.answers(FAULT)
  await c.settle()
  await c.later()
  assert.deepEqual(c.said(), [CANT_SEND])
  assert.equal((await c.last()).heldBack, 'not_readable')
})

test('by mail the fixed words go to Legan’s own address, and a question keeps its address on every try', async t => {
  const c = await talking(t)
  const { s, accountId } = c
  await s.conversation.record(s.platform.db, accountId, { key: 'asks', channel: 'email', kind: 'question', reason: 'turn', author: 'legan', origin: 'legan', text: 'Which year?', content: { answers: null }, expiresAt: new Date('2027-01-01'), at: s.platform.clock.now() })
  const address = { to: 'an@khachhang.vn', subject: 'Lease', lastMessageId: null, references: [] }
  const send = (text: string, closed?: true) => s.sender.sendRecorded('asks', { accountId, workItemId: null, channel: 'email', address }, { text, files: [], ...(closed && { closed }) })
  const tries: Array<[string, string | undefined]> = []
  const answers = [new MailError(422, 'validation_error'), new MailError(422, 'validation_error')]
  s.platform.mail.send = async message => {
    tries.push([message.text, message.replyTo])
    const answer = answers.shift()
    if (answer) throw answer
  }
  await assert.rejects(send('Which year?'))
  const own = 'task+question@in.legan.app'
  await s.platform.db.query("update channels_sends set payload = payload || jsonb_build_object('replyTo', $1::text) where key = 'asks'", [own])
  await assert.rejects(send('Which year?'))
  assert.equal(await send(DROPPED, true), 'sent')
  assert.deepEqual(tries, [['Which year?', 'task@in.legan.app'], ['Which year?', own], [DROPPED, 'task@in.legan.app']])
})
