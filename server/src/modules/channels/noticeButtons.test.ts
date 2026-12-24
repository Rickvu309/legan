import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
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

test('“Try again” starts only work that has failed, is lost or was stopped, from the button and from the mail', async t => {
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

  assert.equal((await c.patch({ destination: 'email' })).status, 200)
  const { run } = await lost()
  const link = linkIn(c.s.platform.mail.sent.at(-1)?.text)
  await back(run, { type: 'done', text: 'Ready.', files: [] })
  const { pathname, search } = new URL(link)
  assert.ok((await (await c.s.app.request(pathname + search, { method: 'POST' })).text()).includes(`<h1>${MOVED_ON}</h1>`))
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

const DAY_MS = 24 * 60 * 60_000
const AGAIN = 'All right, I’ll try again.'

const linkIn = (text: string | undefined): string => /\n\nTry it again: (https:\S+)\n/.exec(text ?? '')?.[1] ?? ''

async function mailed(t: TestContext) {
  const c = await told(t)
  assert.equal((await c.patch({ destination: 'email' })).status, 200)
  const mails = c.s.platform.mail.sent
  mails.length = 0
  const open = async (method: string, url: string, init: RequestInit = {}) => {
    const { pathname, search } = new URL(url)
    const res = await c.s.app.request(pathname + search, { method, ...init })
    return { status: res.status, headers: res.headers, page: await res.text() }
  }
  const pressed = async (url: string) => /<h1>([^<]*)<\/h1>/.exec((await open('POST', url)).page)?.[1]
  const fails = async () => {
    await c.fails()
    return linkIn(mails.at(-1)?.text)
  }
  return { ...c, mails, open, pressed, fails }
}

test('a mail about failed Office work has a link to a page that starts it once more, and other mails have none', async t => {
  const c = await mailed(t)
  const link = await c.fails()
  assert.match(c.mails[0]?.text ?? '', /did not finish: The disk is full\. Reply to try again\.\n\nOpen it: https:\/\/legan\.test\/khach-hang\/issue\/ABC-12\n\nTry it again: https:\/\/legan\.test\/api\/bot\/again\?t=[\w-]{22}\n\nTurn off /)
  for (let i = 0; i < 2; i++) {
    const shown = await c.open('GET', link)
    assert.equal(shown.status, 200)
    assert.match(shown.page, /<h1>Try this work again\?<\/h1><p>Legan starts it once more on your computer\.<\/p><form method="post"><button>Try again<\/button><\/form>/)
    assert.doesNotMatch(shown.page, /ABC-12|Client memo|<script|https?:/)
    assert.deepEqual(['cache-control', 'x-robots-tag', 'referrer-policy', 'x-frame-options'].map(name => shown.headers.get(name)), ['no-store', 'noindex', 'no-referrer', 'DENY'])
  }
  assert.deepEqual(await c.computer.claim(), [], 'opening the page starts nothing')

  assert.deepEqual((await Promise.all([c.pressed(link), c.pressed(link)])).toSorted(), [AGAIN, NEWER])
  const run = await c.claimed()
  assert.deepEqual(await c.computer.claim([run.id]), [])
  assert.match(run.prompt, /Write it/)
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.startedFrom, 'an@khachhang.vn')
  assert.equal(await c.pressed(link), NEWER, 'it runs')
  await c.computer.finish(run, 'Ready.')
  await c.sent()
  assert.equal(await c.pressed(link), NEWER, 'it is done')
  assert.equal(c.mails.length, 2)
  assert.equal(linkIn(c.mails[1]?.text), '')
  assert.deepEqual(await c.computer.claim(), [])
  const token = new URL(link).searchParams.get('t') ?? ''
  assert.equal(token.length, 22)
  const kept = await Promise.all(['history', 'export'].map(async path => (await c.s.app.request(`/api/bot/${path}`, { headers: c.headers })).text()))
  assert.ok(kept.every(text => text.includes('The disk is full.') && !text.includes(token)), 'the conversation does not hold the link')
  assert.ok(!JSON.stringify(c.s.platform.logs).includes(token))
})

test('the link in a mail works from any page and only with a press, and its neighbours still refuse a foreign page', async t => {
  const c = await mailed(t)
  const link = await c.fails()
  const foreign = { origin: 'https://evil.example', cookie: 'a=b' }
  assert.equal((await c.open('POST', link, { body: 'x'.repeat(17 * 1024) })).status, 413)
  for (const [method, path] of [['PUT', '/api/bot/again'], ['DELETE', '/api/bot/again'], ['POST', '/api/bot/again/'], ['POST', '/api/bot/entries/ent_1/undo']] as const) {
    assert.equal((await c.open(method, `https://legan.test${path}`, { headers: foreign })).status, 403, `${method} ${path}`)
  }
  assert.deepEqual(await c.computer.claim(), [])
  const answer = await c.open('POST', link, { headers: { ...foreign, 'content-type': 'application/x-www-form-urlencoded' } })
  assert.match(answer.page, /I’ll try again\./)
  assert.equal((await c.computer.claim()).length, 1)
})

test('the link in a mail starts nothing for newer, closed or deleted work, after a week, or with another token', async t => {
  const c = await mailed(t)
  const GONE_LINK = 'This link no longer works.'
  const link = await c.fails()
  assert.equal(await c.press(`${new URL(link).searchParams.get('t')}.0`, { on: 1 }), GONE, 'Telegram does not take it')
  for (const token of ['', 'x', 'x'.repeat(22)]) assert.equal(await c.pressed(`https://legan.test/api/bot/again?t=${token}`), GONE_LINK)
  await c.finishes()
  assert.equal(await c.pressed(link), NEWER)

  const late = await c.fails()
  c.s.platform.clock.advance(7 * DAY_MS + 1)
  assert.equal(await c.pressed(late), GONE_LINK)

  const closed = await c.fails()
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'closed', collection: 'issues', id: 'ABC-12', op: 'patch', data: { status: 'canceled' } }])
  assert.equal(await c.pressed(closed), 'This work is closed or deleted, so nothing has changed.')
  assert.deepEqual(await c.computer.claim(), [])

  const onChat = await told(t)
  const { again } = await onChat.fails()
  assert.match((await (await onChat.s.app.request(`/api/bot/again?t=${again.slice(0, 22)}`, { method: 'POST' })).text()), /This link no longer works\./, 'the token of a Telegram button')
  assert.deepEqual(await onChat.computer.claim(), [])
})

test('work of one person can be tried again from their own mail only', async t => {
  const c = await mailed(t)
  const link = await c.fails()
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.open('POST', link, { headers: { cookie: other.headers['cookie'] ?? '', origin: 'https://legan.test' } })
  const run = await c.claimed()
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.startedFrom, 'an@khachhang.vn', 'whoever is signed in, it is the owner’s work')
  assert.equal(await c.s.runs.get(other.accountId, run.id), null)
})
