import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, history, onTelegram, settleAll, type Entry } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn, type TelegramCall } from './testing/support.ts'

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
  const answers = (answer: { status: number; body: object }) => {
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
  return { s, accountId, computer, write, turn, calls, said, later, answers, shut, last, isOpen, sayAgain, answer, askToAdd, settle: () => settleAll(s) }
}

const LONG = `It is nine. ${'More of it. '.repeat(700)}`
const LONG_QUESTION = `${LONG}\nLEGAN_ASKS: Shall I raise it?`
const partsOf = (c: Awaited<ReturnType<typeof talking>>, answerTo: (part: number) => typeof FAULT | null | Promise<typeof FAULT | null>) => {
  let part = 0
  c.s.telegramAnswer.next = call => (call.method === 'sendChatAction' ? null : answerTo(++part))
}

const DRAWN_QUESTION = `**It is nine.** ${LONG_QUESTION}`
const REFUSED = { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } }

for (const isPrivate of [false, true]) test(`a question that arrived whole stays open and is told once, also when it can’t be drawn on the next try${isPrivate ? ' and its issue is private by then' : ''}`, async t => {
  const c = await talking(t)
  await c.answer(DRAWN_QUESTION)
  await c.settle()
  const all = c.calls().length
  if (isPrivate) await c.shut()
  await c.sayAgain()
  assert.equal(c.calls().length, all)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [true, null])
})

for (const drawn of [false, true]) test(`a question whose last plain part did not go out is closed on the next try${drawn ? '' : ', also when it can’t be drawn then'}`, async t => {
  const c = await talking(t)
  const plan = [REFUSED, null, BUSY]
  const next = () => {
    const answer = plan.shift() ?? null
    if (plan.length) setImmediate(() => (c.s.telegramAnswer.next = call => (call.method === 'sendChatAction' ? null : next())))
    return answer
  }
  c.s.telegramAnswer.next = call => (call.method === 'sendChatAction' ? null : next())
  await c.answer(DRAWN_QUESTION)
  await c.settle()
  assert.deepEqual(c.calls().map(call => call.method), ['sendRichMessage', 'sendMessage', 'sendMessage'])
  await c.shut()
  await c.sayAgain(drawn ? { markdown: true } : {})
  assert.equal(c.calls().length, 3)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})

for (const plain of [false, true]) test(`an answer that arrived whole${plain ? ' in plain parts' : ''} sends nothing more on another try, also when it can’t be drawn then`, async t => {
  const c = await talking(t)
  if (plain) c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? REFUSED : null)
  await c.answer(`**It is nine.** ${'More of it. '.repeat(700)}`)
  await c.settle()
  const all = c.calls().length
  await c.sayAgain()
  assert.equal(c.calls().length, all)
  assert.equal((await c.last()).heldBack, null)
})

test('a question with a missing number between its parts is not whole', async t => {
  const c = await talking(t)
  await c.answer(LONG_QUESTION)
  await c.settle()
  const { rows } = await c.s.platform.db.query<{ key: string }>("select key from channels_sends where key like 'turn:%' order by key")
  assert.ok(rows.length > 1)
  await c.s.platform.db.query('delete from channels_sends where key = $1', [rows[0]?.key])
  const all = c.calls().length
  await c.shut()
  await c.sayAgain({ markdown: true })
  assert.equal(c.calls().length, all)
  assert.equal(await c.isOpen(), false)
})

test('a question that lost its last part closes on the next try, and nothing more goes out', async t => {
  const c = await talking(t)
  partsOf(c, part => (part === 2 ? FAULT : null))
  await c.answer(LONG_QUESTION)
  await c.settle()
  const { rows } = await c.s.platform.db.query<{ key: string }>("select key from channels_sends where key like 'turn:%' order by key")
  assert.ok(rows.length > 1)
  await c.s.platform.db.query('delete from channels_sends where key = $1', [rows.at(-1)?.key])
  const all = c.calls().length
  await c.shut()
  await c.sayAgain({ markdown: true })
  assert.equal(c.calls().length, all)
  assert.deepEqual([await c.isOpen(), (await c.last()).heldBack], [false, 'not_readable'])
})
