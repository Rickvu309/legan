import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { an, buttonsOn, onTelegram, texts, type MessageButton } from './testing/chatting.ts'
import { inThisOrder } from './testing/holding.ts'
import { postUpdate, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const OPEN = { text: 'Open', url: 'https://legan.test/khach-hang/issue/ABC-12' }
const NEWER = 'There is newer work on this already, so nothing has changed.'
const GONE = 'This button no longer works.'
const MOVED_ON = 'This work has moved on since, so nothing has changed.'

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

test('a notice about an issue that was imported as private opens Legan itself, can’t be tried again and gives no title when it is pressed', async t => {
  const c = await told(t)
  const put = (more: object) => c.s.records.mutate(c.accountId, 'browser', [{ mutationId: `secret:${Object.keys(more)}`, collection: 'issues', id: 'SEC-1', op: 'put', data: { title: 'Salary of HR', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], importedPrivate: true, ...more } }])
  await put({ project: 'p-1' })
  await c.begins({ issueId: 'SEC-1' })
  const run = await c.claimed()
  await put({})
  await c.computer.fail(run, 'SEC-1 is broken')
  const { buttons, less, message } = await c.sent()
  assert.deepEqual([labels(buttons), buttons[0]?.url], [['Open', 'Less of this'], 'https://legan.test/khach-hang'])
  assert.equal(await c.press(less, { on: message }), '“Failed” notices now come only in the morning message.')
  assert.deepEqual((await c.keyboards()).map(labels), [['Open']])
  assert.doesNotMatch(JSON.stringify([c.s.telegramCalls, await c.notices()]), /SEC-|Salary/)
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

test('“Try again” starts nothing once newer work on the item ended because the item was deleted', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  await c.begins()
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ABC-12', op: 'patch', data: { importedPrivate: true } }])
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'deleted', collection: 'issues', id: 'ABC-12', op: 'delete' }])
  assert.deepEqual(await c.computer.claim(), [])
  assert.deepEqual((await c.s.runs.latest(c.accountId)).filter(run => run.issueGone).map(run => run.issueId), ['ABC-12'])
  assert.equal(await c.press(again, { on: message }), 'This work is closed or deleted, so nothing has changed.')
  assert.deepEqual(await c.computer.claim(), [])
})

test('“Try again” starts only work that has failed, is lost or was stopped', async t => {
  const c = await told(t)
  const lost = async () => {
    await c.begins()
    const run = await c.claimed()
    assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }])).status, 200)
    c.s.platform.clock.advance(60 * 60_000)
    await c.s.runs.sweep()
    assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, 'lost')
    return { run, ...(await c.sent()) }
  }
  const back = async (run: Awaited<ReturnType<typeof c.claimed>>, event: object) => assert.equal((await c.computer.events(run, [{ seq: 2, ...event }])).status, 200)
  for (const ends of ['done', 'running'] as const) {
    const { run, again, message } = await lost()
    await back(run, ends === 'done' ? { type: 'done', text: 'Ready.', files: [] } : { type: 'text', text: 'Back.' })
    c.s.telegramCalls.length = 0
    assert.equal(await c.press(again, { on: message }), MOVED_ON, ends)
    assert.deepEqual((await c.keyboards()).map(labels), [['Open', 'Less of this']])
    assert.deepEqual((await c.computer.claim([run.id])).map(one => one.id), [], ends)
    if (ends === 'running') assert.equal((await c.computer.events(run, [{ seq: 3, type: 'done', text: 'Ready.', files: [] }])).status, 200)
  }
  const late = await lost()
  assert.deepEqual((await inThisOrder(c.s.platform, tx => c.s.runs.holdRunning(tx, c.accountId, late.run.id), [
    () => back(late.run, { type: 'done', text: 'Ready.', files: [] }),
    () => c.press(late.again, { on: late.message }),
  ])).at(-1), MOVED_ON, 'the end of the run arrives first')
  assert.deepEqual(await c.computer.claim(), [])
  const { again, message } = await lost()
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
  await c.computer.finish(await c.claimed(), 'Ready.')
  assert.deepEqual(await c.computer.claim(), [])
})

test('“Try again” starts nothing when the item is done, or when newer work on it runs, asks or has finished', async t => {
  for (const since of ['item done', 'running', 'waiting_input', 'done'] as const) {
    const c = await told(t)
    const { again, message } = await c.fails()
    const others: string[] = []
    if (since === 'item done') await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'done', collection: 'issues', id: 'ABC-12', op: 'patch', data: { status: 'done' } }])
    else {
      await c.begins({ sessionId: 'ses-2' })
      const other = await c.claimed()
      others.push(other.id)
      if (since === 'waiting_input') await c.computer.ask(other, 'Which year?')
      if (since === 'done') await c.computer.finish(other, 'Ready.')
      if (since === 'running') assert.equal((await c.computer.events(other, [{ seq: 1, type: 'started' }])).status, 200)
      assert.equal((await c.s.runs.get(c.accountId, other.id))?.state, since)
    }
    assert.equal(await c.press(again, { on: message }), since === 'item done' ? MOVED_ON : NEWER, since)
    assert.deepEqual((await c.keyboards()).map(labels), [['Open', 'Less of this']])
    assert.deepEqual(await c.computer.claim(others), [], since)
  }
})

test('“Try again” that could not be started stays, and the next press starts the work', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  const { rerun } = c.s.runs
  c.s.runs.rerun = async () => {
    throw new HttpError(409, 'session_busy', 'Busy.')
  }
  assert.equal(await c.press(again, { on: message }), 'That didn’t work, so nothing has changed. Press again.')
  c.s.runs.rerun = rerun
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
  assert.ok(await c.claimed())
})

test('with the switch off a notice has only its link, and an older button changes nothing', async t => {
  const c = await told(t)
  const { again, less, message } = await c.fails()
  const before = await c.kinds()
  c.s.platform.config.channels.telegramButtons = false
  for (const data of [again, less]) assert.equal(await c.press(data, { on: message }), 'Buttons are off right now, so nothing has changed. Write to me or open Legan instead.')
  assert.deepEqual(await c.kinds(), before)
  assert.deepEqual(await c.computer.claim(), [])
  assert.deepEqual((await c.fails()).buttons, [OPEN])
})

test('a button on a message that Telegram never confirmed says that it no longer works', async t => {
  const c = await told(t)
  c.s.telegramAnswer.next = () => ({ status: 502, body: { ok: false, error_code: 502, description: 'Bad Gateway' } })
  const { again } = await c.fails()
  assert.notEqual(again, '')
  assert.equal(await c.press(again, { on: 77 }), GONE)
})

test('“Try again” starts failed work when newer work on the item failed too', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  await c.begins({ sessionId: 'ses-failed' })
  await c.computer.fail(await c.claimed(), 'The disk is full.')
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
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

test('with BOT_NOTICES off a press on an older notice answers and changes no buttons', async t => {
  const c = await told(t)
  const { less, message } = await c.fails()
  c.s.platform.config.bot.notices = false
  assert.equal(await c.press(less, { on: message }), '“Failed” notices now come only in the morning message.')
  assert.deepEqual(await c.keyboards(), [])
  assert.equal((await c.kinds())['failed'], 'morning')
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

test('a notice whose buttons could not be stored at first goes out once, a little later, with buttons that work', async t => {
  const c = await told(t)
  const { db } = c.s.platform
  const { query } = db
  let failed = 0
  db.query = (async (text: string, values?: unknown[]) => {
    if (text.includes('set token_hashes = ') && !failed++) throw new Error('The database does not answer.')
    return query(text, values)
  }) as typeof query
  c.s.telegramCalls.length = 0
  await c.fails()
  const { again, message } = await c.sent()
  assert.equal(failed, 2)
  assert.equal(texts(c.s).length, 1)
  assert.equal(await c.press(again, { on: message }), 'All right, I’ll try again.')
})

test('after a press on a notice whose issue has changed, its buttons go away', async t => {
  const c = await told(t)
  const { less, message } = await c.fails()
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ABC-12', op: 'patch', data: { importedPrivate: true } }])
  c.s.telegramCalls.length = 0
  assert.equal(await c.press(less, { on: message }), '“Failed” notices now come only in the morning message.')
  assert.deepEqual(await c.keyboards(), [[]])
  assert.doesNotMatch(JSON.stringify(c.s.telegramCalls), /ABC-12|memo/)
})

test('a press that could not be answered did nothing, so the same press works when Telegram sends it again', async t => {
  const c = await told(t)
  const { again, message } = await c.fails()
  const { db } = c.s.platform
  const { query } = db
  db.query = (async (text: string, values?: unknown[]) => {
    if (!text.startsWith('select * from channels_telegram_bots where account_id')) return query(text, values)
    db.query = query
    throw new Error('The database does not answer.')
  }) as typeof query
  const update = { update_id: 9900, callback_query: { id: 'press-lost', from: { id: an.id, is_bot: false }, message: { message_id: message, chat: { id: an.id, type: 'private' }, date: 0 }, data: again } }
  assert.equal((await postUpdate(c.s, update)).status, 500)
  assert.equal((await postUpdate(c.s, update)).status, 200)
  assert.equal(c.s.telegramCalls.find(call => call.method === 'answerCallbackQuery')?.body['text'], 'All right, I’ll try again.')
  assert.ok(await c.claimed())
})

test('a bot that an earlier server version connected again gets no buttons that act until it is asked for presses again', async t => {
  const c = await told(t)
  await c.s.platform.db.query("update channels_telegram_bots set secret_hash = 'from-an-earlier-version', old_secret_hash = null, look_at = null")
  assert.deepEqual(labels((await c.fails()).buttons), ['Open'])
  assert.equal(await c.s.renewNext(), true)
  assert.deepEqual(labels((await c.fails()).buttons), ['Open', 'Try again', 'Less of this'])
})
