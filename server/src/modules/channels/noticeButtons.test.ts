import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, buttonsOn, onTelegram, texts, type MessageButton } from './testing/chatting.ts'
import { postUpdate, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const OPEN = { text: 'Open', url: 'https://legan.test/khach-hang/issue/ABC-12' }
const NEWER = 'There is newer work on this already, so nothing has changed.'
const GONE = 'This button no longer works.'

async function told(t: TestContext) {
  const work = await atWork(t)
  const { s, computer, begins, claimed, drain, headers } = work
  let id = 9000
  const sent = async () => {
    await drain()
    const call = s.telegramCalls.findLast(one => one.method === 'sendMessage')
    const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
    const [, ...more] = buttonsOn(call)
    return { call, buttons: buttonsOn(call), message: Number(rows[0]?.id), again: more.find(one => one.text === 'Try again')?.callback_data ?? '', less: more.find(one => one.text === 'Less of this')?.callback_data ?? '' }
  }
  const fails = async () => {
    await begins()
    await computer.fail(await claimed(), 'The disk is full.')
    return sent()
  }
  const finishes = async () => {
    await work.finishes()
    return sent()
  }
  const press = async (data: string, { from = an.id, chat = an.id, on = 0 } = {}) => {
    const pressId = `press-${++id}`
    const { status } = await postUpdate(s, { update_id: id, callback_query: { id: pressId, from: { id: from, is_bot: false }, message: { message_id: on, chat: { id: chat, type: 'private' }, date: 0 }, data } })
    assert.equal(status, 200)
    return s.telegramCalls.find(call => call.method === 'answerCallbackQuery' && call.body['callback_query_id'] === pressId)?.body['text']
  }
  const keyboards = async (): Promise<MessageButton[][]> => {
    await s.platform.outbox.drain()
    return s.telegramCalls.filter(call => call.method === 'editMessageReplyMarkup').map(buttonsOn)
  }
  const kinds = async () => ((await (await s.app.request('/api/bot/notices', { headers })).json()) as { kinds: Record<string, string> }).kinds
  return { ...work, sent, fails, finishes, press, keyboards, kinds }
}

const labels = (buttons: readonly MessageButton[]) => buttons.map(button => button.text)

test('a notice opens the item with a button, and only failed work can be tried again', async t => {
  const c = await told(t)
  const failed = await c.fails()
  assert.deepEqual([labels(failed.buttons), failed.buttons[0]], [['Open', 'Try again', 'Less of this'], OPEN])
  assert.equal(failed.call?.body['text'], 'Legan: ABC-12 Client memo did not finish: The disk is full. Reply to try again.')
  assert.deepEqual(labels((await c.finishes()).buttons), ['Open', 'Less of this'])
  const { rows } = await c.s.platform.db.query<{ row: string }>('select s::text as row from channels_sends s')
  assert.ok(rows.length && rows.every(({ row }) => !row.includes(failed.again.slice(0, 22))))

  await c.s.platform.db.query('update channels_telegram_bots set updates = 1')
  assert.deepEqual((await c.fails()).buttons, [OPEN], 'without presses only the link is there')
})

test('a double press of “Try again” starts one run, and the button goes away', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  c.s.telegramCalls.length = 0
  const [one, two] = await Promise.all([c.press(again, { on: message }), c.press(again, { on: message })])
  assert.deepEqual([one, two].toSorted(), ['All right, I’ll try again.', NEWER])
  assert.deepEqual((await c.keyboards()).map(labels), [['Open', 'Less of this']])
  const run = await c.claimed()
  assert.deepEqual(await c.computer.claim([run.id]), [])
  assert.match(run.prompt, /Write it/)
  await c.computer.finish(run, 'Ready.')
  await c.sent()
  assert.equal(await c.press(again, { on: message }), NEWER)
  assert.deepEqual(await c.computer.claim(), [])
  assert.deepEqual((await c.notices()).map(notice => notice.subkind), ['failed', 'finished'])
})

test('work that read a stranger’s text stays closed off when it is tried again, whatever the button says', async t => {
  const c = await told(t)
  await c.s.records.markOutside(c.accountId, 'server:channels', { mutationId: 'channels:mark', id: 'ABC-12' })
  await c.begins()
  const first = await c.claimed()
  assert.deepEqual([first.mode, first.web], ['outside', false])
  await c.computer.fail(first, 'The disk is full.')
  const { again, message } = await c.sent()
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
  const second = await c.claimed()
  assert.deepEqual([second.mode, second.web], ['outside', false])
})

test('work marked after it failed is closed off when it is tried again', async t => {
  const c = await told(t)
  await c.begins()
  const first = await c.claimed()
  assert.equal(first.mode, 'work')
  await c.computer.fail(first, 'The disk is full.')
  const { again, message } = await c.sent()
  await c.s.records.markOutside(c.accountId, 'server:channels', { mutationId: 'channels:mark', id: 'ABC-12' })
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
  const second = await c.claimed()
  assert.deepEqual([second.mode, second.web], ['outside', false])
})

test('“Try again” starts nothing when there is newer work, or when the item is closed or deleted', async t => {
  for (const change of ['newer', 'canceled', 'deleted']) {
    const c = await told(t)
    const { again, message } = await c.fails()
    if (change === 'newer') await c.finishes()
    else await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: change, collection: 'issues', id: 'ABC-12', ...(change === 'deleted' ? { op: 'delete' } : { op: 'patch', data: { status: 'canceled' } }) }])
    assert.equal(await c.press(again, { on: message }), change === 'newer' ? NEWER : 'This work is closed or deleted, so nothing has changed.')
    assert.deepEqual(labels((await c.keyboards()).at(-1) ?? []), ['Open', 'Less of this'])
    assert.deepEqual(await c.computer.claim(), [], change)
  }
})

test('“Less of this” moves its kind one step once, from the message or from the app, and the button goes away', async t => {
  const c = await told(t)
  const { less, again, message } = await c.fails()
  const [one, two] = await Promise.all([c.press(less, { on: message }), c.press(less, { on: message })])
  assert.deepEqual([one, two], Array(2).fill('“Failed” notices now come only in the morning message.'))
  assert.equal((await c.kinds())['failed'], 'morning')
  const [keyboard = []] = await c.keyboards()
  assert.deepEqual(labels(keyboard), ['Open', 'Try again'])
  assert.notEqual(keyboard[1]?.callback_data, again)
  assert.equal(await c.press(keyboard[1]?.callback_data ?? '', { on: message }), 'All right, I’ll try again.')

  await c.computer.finish(await c.claimed(), 'Ready.')
  const finished = await c.sent()
  c.s.telegramCalls.length = 0
  const entry = (await c.notices()).findLast(notice => notice.subkind === 'finished')
  assert.equal((await c.s.app.request(`/api/bot/notices/${entry?.id}/less`, { method: 'POST', headers: c.headers })).status, 200)
  assert.deepEqual(await c.keyboards(), [[OPEN]])
  assert.equal(await c.press(finished.less, { on: finished.message }), '“Finished” notices now come only in the morning message.')
  assert.equal((await c.kinds())['finished'], 'morning')
})

test('a press on a notice by another person, in another chat, on another message or for another account does nothing', async t => {
  const c = await told(t)
  const { again, less, message } = await c.fails()
  const NOT_YOURS = 'Only the person who connected this bot can use its buttons.'
  for (const data of [again, less]) {
    assert.equal(await c.press(data, { on: message, from: 7000000002 }), NOT_YOURS)
    assert.equal(await c.press(data, { on: message, chat: 7000000002 }), NOT_YOURS)
    assert.equal(await c.press(data, { on: message - 1 }), GONE)
    assert.equal(await c.press(data.replace(/\d$/, '7'), { on: message }), GONE)
    assert.equal(await c.press(`${'x'.repeat(22)}.0`, { on: message }), GONE)
  }
  await c.s.handle.disconnectTelegram(c.accountId)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await onTelegram(c.s, other.accountId)
  assert.equal(await c.press(again, { on: message }), GONE)
  assert.deepEqual(await c.computer.claim(), [])
  assert.equal((await c.kinds())['failed'], 'at_once')
})

test('when the server fails after the run is queued, the button still works and starts no second run', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  const rerun = c.s.runs.rerun.bind(c.s.runs)
  const broken = t.mock.method(c.s.runs, 'rerun', async (...given: Parameters<typeof rerun>) => {
    await rerun(...given)
    throw new Error('The answer was lost.')
  })
  assert.equal(await c.press(again, { on: message }), 'That didn’t work, so nothing has changed. Press again.')
  assert.equal(broken.mock.callCount(), 1)
  broken.mock.restore()
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
  const run = await c.claimed()
  assert.deepEqual(await c.computer.claim([run.id]), [])
})

test('a notice by mail keeps the plain link and has no button that starts work', async t => {
  const c = await told(t)
  assert.equal((await c.patch({ destination: 'email' })).status, 200)
  const before = texts(c.s).length
  c.s.platform.mail.sent.length = 0
  await c.fails()
  const [mail] = c.s.platform.mail.sent
  assert.match(mail?.text ?? '', /did not finish: The disk is full\. Reply to try again\.\n\nOpen it: https:\/\/legan\.test\/khach-hang\/issue\/ABC-12\n/)
  assert.doesNotMatch(mail?.text ?? '', /Try again:|bot\/do/)
  assert.equal(texts(c.s).length, before)
})
