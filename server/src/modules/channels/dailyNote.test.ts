import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { history, settleAll, texts } from './testing/chatting.ts'
import { sendEmail, setup } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const NOTE = 'Legan: your daily note.'
const MORNING = 'Legan: your morning message.'

async function noted(t: TestContext, options: Parameters<typeof atWork>[1] & { note?: string } = {}) {
  const { note = '08:00', ...more } = options
  const work = await atWork(t, more)
  const { s, accountId, headers, at, finishes, drain } = work
  const due = (dueDate: string, id = 'ABC-13', title = 'Send the bill') =>
    s.records.mutate(accountId, 'browser', [{ mutationId: `due-${id}`, collection: 'issues', id, op: 'put', data: { title, status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate } }])
  const secret = (id: string, data: { dueDate?: string; project?: string } = {}) =>
    s.records.mutate(accountId, 'browser', [{ mutationId: `secret-${id.slice(0, 20)}-${data.project}`, collection: 'issues', id, op: 'put', data: { title: 'Salary review', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], importedPrivate: true, project: null, ...data } }])
  const finishedAt = async (time: string, sessionId?: string) => {
    await at(time)
    await finishes(sessionId)
    await drain()
  }
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'opened', collection: 'agentSessions', id: 'ses-0', op: 'patch', data: { seenAt: s.platform.clock.now().toISOString() } }])
  const starting = (words: string) => texts(s).filter(text => text.startsWith(words))
  const entries = async () => (await history(s, headers)) as Array<Awaited<ReturnType<typeof history>>[number] & { heldBack: string | null; channel: string }>
  assert.equal((await work.patch({ note })).status, 200)
  return { ...work, due, secret, finishedAt, entries, notes: () => starting(NOTE), mornings: () => starting(MORNING) }
}

test('the note is off until it is turned on, and its time is a time of day', async t => {
  const { s, at, patch, begins, claimed, computer, drain } = await atWork(t)
  await begins()
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  const { body } = await patch({})
  assert.deepEqual([body['note'], body['noteTakesOver']], [null, false])
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(texts(s).filter(text => text.startsWith(NOTE)), [])
  assert.equal((await patch({ note: '8:00' })).status, 400)
  const on = await patch({ note: '08:00' })
  assert.deepEqual([on.body['note'], on.body['noteTakesOver']], ['08:00', true])
  assert.equal((await patch({ note: '17:00' })).body['noteTakesOver'], false)
  assert.equal((await patch({ note: null })).body['note'], null)
})

test('the note says the same as /now in the same minute, once a day, and a later “yes” knows what it named', async t => {
  const { s, at, due, begins, claimed, computer, finishes, drain, write, notes, mornings, entries } = await noted(t)
  await finishes('ses-1')
  await begins({ sessionId: 'ses-2' })
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  await due('2026-12-17')
  await at('2026-12-17T07:59:00Z')
  assert.deepEqual(notes(), [])
  await at('2026-12-17T08:00:00Z')
  await write('/now')
  const now = texts(s).at(-1)
  assert.match(now ?? '', /Needs you\n• [\s\S]*To check\n• ABC-12 Client memo: Check the result/)
  assert.match(now ?? '', /• ABC-13 Send the bill: Finish it or move the date/)
  assert.deepEqual(notes(), [`${NOTE}\n\n${now}\n\nOpen Legan: https://legan.test/khach-hang`])
  for (const time of ['08:01', '08:30', '09:00', '12:00', '18:00']) await at(`2026-12-17T${time}:00Z`)
  assert.equal(notes().length, 1)
  assert.deepEqual(mornings(), [])
  const entry = (await entries()).find(one => one.text?.startsWith(NOTE))
  assert.deepEqual([entry?.origin, entry?.author, entry?.kind, entry?.channel, entry?.heldBack], ['outside', 'legan', 'message', 'telegram', null])
  assert.deepEqual(new Set(entry?.content['items'] as string[]), new Set(['ABC-12', 'ABC-13']))
})

test('a day with nothing, or only running work, sends nothing', async t => {
  const { at, begins, claimed, notes } = await noted(t)
  await at('2026-12-17T08:00:00Z')
  await begins()
  await claimed()
  await at('2026-12-18T08:00:00Z')
  await at('2026-12-18T09:00:00Z')
  assert.deepEqual(notes(), [])
})

test('an empty note time stays empty that day, also when work finishes in the same hour', async t => {
  const { at, finishedAt, look, notes } = await noted(t)
  await at('2026-12-17T08:00:00Z')
  await finishedAt('2026-12-17T08:20:00Z')
  await at('2026-12-17T08:59:00Z')
  await look()
  assert.deepEqual(notes(), [])
  await at('2026-12-18T08:00:00Z')
  assert.equal(notes().length, 1)
})

test('finished work that was in the last note is no reason for another, and new finished work is', async t => {
  const { finishedAt, at, notes } = await noted(t)
  await finishedAt('2026-12-16T12:00:00Z')
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-18T08:00:00Z')
  assert.equal(notes().length, 1)
  await finishedAt('2026-12-18T12:00:00Z', 'ses-2')
  await at('2026-12-19T08:00:00Z')
  assert.equal(notes().length, 2)
  assert.equal(notes()[1]?.match(/Check the result/g)?.length, 2, 'the text still is the whole answer to /now')
})

test('the first note takes work that finished in the last 24 hours', async t => {
  const { finishedAt, at, patch, notes } = await noted(t)
  await patch({ note: null })
  await finishedAt('2026-12-16T12:00:00Z')
  await at('2026-12-18T07:00:00Z')
  await patch({ note: '08:00' })
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual(notes(), [])
})

test('a note at 08:00 with quiet hours to 07:00 is the morning message, with what was held back and what is due', async t => {
  const { due, finishedAt, at, notes, mornings, notices } = await noted(t)
  await due('2026-12-17')
  await finishedAt('2026-12-16T23:00:00Z')
  assert.equal((await notices()).at(-1)?.heldBack, 'quiet_hours')
  for (const time of ['07:00', '08:00', '08:59', '09:00', '10:00', '18:00']) await at(`2026-12-17T${time}:00Z`)
  assert.equal(notes().length, 1)
  assert.match(notes()[0] ?? '', /ABC-13 Send the bill[\s\S]*ABC-12 Client memo: Check the result/)
  assert.deepEqual(mornings(), [])
  await at('2026-12-18T09:00:00Z')
  assert.deepEqual(mornings(), [], 'what the note told is not told again')
})

test('a note at 17:00 leaves the morning message as it is and comes at its own time', async t => {
  const { due, finishedAt, at, notes, mornings } = await noted(t, { note: '17:00' })
  await due('2026-12-17')
  await finishedAt('2026-12-16T23:00:00Z')
  await at('2026-12-17T08:00:00Z')
  assert.match(mornings()[0] ?? '', /Due today\n• ABC-13 Send the bill\n\nFinished\n• ABC-12 Client memo/)
  assert.deepEqual(notes(), [])
  await at('2026-12-17T17:00:00Z')
  await at('2026-12-17T18:00:00Z')
  assert.deepEqual([notes().length, mornings().length], [1, 1])
})

test('after an early note, what was held back later comes at the end of quiet hours, without what the note told', async t => {
  const { due, finishedAt, at, notes, mornings } = await noted(t, { note: '05:00' })
  await due('2026-12-17')
  await finishedAt('2026-12-16T23:00:00Z')
  await at('2026-12-17T05:00:00Z')
  assert.equal(notes().length, 1)
  await finishedAt('2026-12-17T05:30:00Z', 'ses-2')
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(mornings(), [`${MORNING}\n\nFinished\n• ABC-12 Client memo\n\nOpen Legan: https://legan.test/khach-hang`])
})

test('with the server down at 8:00 the note comes until 9:00, and after that only what was held back does', async t => {
  const { due, finishedAt, at, notes, mornings } = await noted(t)
  await due('2026-12-17')
  await at('2026-12-17T08:59:59Z')
  assert.equal(notes().length, 1)
  await finishedAt('2026-12-17T22:00:00Z')
  await at('2026-12-18T09:00:00Z')
  assert.deepEqual([notes().length, mornings().length], [1, 1])
  assert.match(mornings()[0] ?? '', /Finished\n• ABC-12/)
})

test('a note Telegram did not take by 9:00 is not sent later, and the held notices still come', async t => {
  const { s, finishedAt, at, notes, mornings, entries } = await noted(t)
  await finishedAt('2026-12-16T23:00:00Z')
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 4000 } } })
  await at('2026-12-17T08:00:00Z')
  s.telegramAnswer.next = null
  const tried = notes().length
  await at('2026-12-17T09:00:00Z')
  await at('2026-12-17T09:30:00Z')
  await at('2026-12-17T11:00:00Z')
  assert.equal(notes().length, tried)
  assert.equal(mornings().length, 1)
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'too_late')
})

test('a note that is tried again does not go to a place the person has left', async t => {
  for (const [destination, kept] of [['app', ['app', null]], ['email', ['telegram', 'moved']]] as const) {
    const { s, due, at, patch, notes, entries } = await noted(t)
    await due('2026-12-17')
    s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 60 } } })
    await at('2026-12-17T08:00:00Z')
    s.telegramAnswer.next = null
    assert.equal((await patch({ destination })).status, 200)
    const tried = notes().length
    s.platform.mail.sent.length = 0
    await at('2026-12-17T08:20:00Z')
    const entry = (await entries()).find(one => one.text?.startsWith(NOTE))
    assert.deepEqual([entry?.channel, entry?.heldBack], kept)
    await at('2026-12-17T09:00:00Z')
    assert.equal(notes().length, tried)
    assert.deepEqual(s.platform.mail.sent.map(({ text }) => /ABC-13/.test(text)), destination === 'email' ? [true] : [], 'what was due still comes, at the new place')
  }
})

const refusing = (seconds: number) => () => ({ status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: seconds } } })

test('a note that is tried again is held when the person paused it, turned it off or moved its time meanwhile', async t => {
  for (const [wanted, heldBack] of [[{ pause: 'until_on' }, 'paused'], [{ note: null }, 'kind_off'], [{ note: '08:30' }, 'too_late']] as const) {
    const { s, due, at, patch, notes, entries } = await noted(t)
    await due('2026-12-17')
    s.telegramAnswer.next = refusing(60)
    await at('2026-12-17T08:00:00Z')
    s.telegramAnswer.next = null
    const tried = notes().length
    assert.equal((await patch(wanted)).status, 200)
    await at('2026-12-17T08:20:00Z')
    assert.equal(notes().length, tried, heldBack)
    assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, heldBack)
    await at('2026-12-17T08:30:00Z')
    await at('2026-12-17T08:45:00Z')
    assert.equal(notes().length, tried + (heldBack === 'too_late' ? 1 : 0), `${heldBack}, at the new time`)
  }
})

test('a note that was held back stays held when its queued message comes a second time', async t => {
  const { s, accountId, due, at, patch, notes, entries } = await noted(t)
  await due('2026-12-17')
  s.telegramAnswer.next = refusing(60)
  await at('2026-12-17T08:00:00Z')
  s.telegramAnswer.next = null
  await patch({ pause: 'until_on' })
  await at('2026-12-17T08:20:00Z')
  assert.equal((await patch({ pause: 'off' })).status, 200)
  const tried = notes().length
  const key = `note:${accountId}:2026-12-17:480`
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'bot.note', `${key}:again`, { accountId, key, day: '2026-12-17', at: 480, due: [], about: [] }))
  await at('2026-12-17T08:30:00Z')
  assert.equal(notes().length, tried)
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'paused')
})

const long = (n: number) => `ABC-${n}-${'x'.repeat(110)}`

async function inTwoParts(t: TestContext) {
  const work = await noted(t)
  const { s, accountId, at, begins, claimed, computer, drain } = work
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16, 17, 18]) {
    const data = { title: 'Long title '.repeat(12), status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: n < 9 ? '2026-12-17' : null }
    await s.records.mutate(accountId, 'browser', [{ mutationId: `long-${n}`, collection: 'issues', id: long(n), op: 'put', data }])
    if (n < 9) continue
    await begins({ sessionId: `ses-${n}`, issueId: long(n) })
    await computer.finish(await claimed(), 'Ready.')
  }
  await drain()
  s.telegramCalls.length = 0
  let sent = 0
  s.telegramAnswer.next = call => (call.method === 'sendMessage' && ++sent > 1 ? refusing(60)() : null) as never
  await at('2026-12-17T08:00:00Z')
  assert.equal(sent, 2)
  s.telegramAnswer.next = null
  return work
}

test('a note in two parts gets its second part after Telegram asked to wait, and only then counts as told', async t => {
  const { s, at, mornings } = await inTwoParts(t)
  const before = texts(s).length
  await at('2026-12-17T08:20:00Z')
  assert.equal(texts(s).length, before + 1)
  assert.match(texts(s).at(-1) ?? '', /Open Legan: https:\/\/legan\.test\/khach-hang$/)
  assert.ok(!texts(s).at(-1)?.startsWith(NOTE))
  await at('2026-12-17T09:00:00Z')
  assert.deepEqual(mornings(), [])
})

for (const [what, isGone] of [['is private', false], ['is private and deleted', true]] as const) {
  test(`a note that is tried again when an issue it names ${what} by then stays in Legan, and the next message names only what can be read`, async t => {
    const { s, accountId, due, secret, at, finishes, drain, notes, mornings, entries } = await noted(t)
    await finishes()
    await drain()
    await due('2026-12-17')
    await due('2026-12-17', 'ABC-14', 'Salary review')
    s.telegramAnswer.next = refusing(60)
    await at('2026-12-17T08:00:00Z')
    s.telegramAnswer.next = null
    s.telegramCalls.length = 0
    await secret('ABC-14', { dueDate: '2026-12-17' })
    if (isGone) await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'issues', id: 'ABC-14', op: 'delete' }])
    await at('2026-12-17T08:20:00Z')
    assert.deepEqual(texts(s), [])
    assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'not_readable')
    await at('2026-12-17T09:00:00Z')
    assert.deepEqual(notes(), [])
    assert.equal(mornings().length, 1)
    assert.match(mornings()[0] ?? '', /ABC-13 Send the bill/)
    assert.equal(/1 more in Legan/.test(mornings()[0] ?? ''), !isGone)
    assert.doesNotMatch(texts(s).join(' '), /ABC-14|Salary/)
  })
}

for (const isPrivate of [true, false]) test(`the note counts work on a document of ${isPrivate ? 'a private issue' : 'an issue that is private by the next try'}, without its title`, async t => {
  const { s, accountId, due, secret, at, claimed, computer, drain, notes, mornings, entries } = await noted(t)
  if (isPrivate) await secret('ABC-14')
  else await due('2027-02-01', 'ABC-14', 'Lease')
  const [made] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Lease memo', issue: 'ABC-14', body: [] } as never }])
  assert.equal(made?.status, 'applied')
  await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-doc', documentId: 'doc-1', agent: 'claude', title: 'Lease memo', message: 'Check it' })
  await computer.ask(await claimed(), 'Which lease?')
  await drain()
  await due('2026-12-17')
  s.telegramCalls.length = 0
  if (!isPrivate) s.telegramAnswer.next = refusing(60)
  await at('2026-12-17T08:00:00Z')
  s.telegramAnswer.next = null
  if (isPrivate) return assert.deepEqual(notes(), [`${NOTE}\n\nNeeds you\n• ABC-13 Send the bill: Finish it or move the date\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang`])
  assert.match(notes()[0] ?? '', /Lease memo/)
  s.telegramCalls.length = 0
  await secret('ABC-14')
  await at('2026-12-17T08:20:00Z')
  await at('2026-12-17T09:00:00Z')
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'not_readable')
  assert.deepEqual(texts(s), mornings())
  assert.equal(mornings().length, 1)
  assert.doesNotMatch(mornings()[0] ?? '', /[Ll]ease/)
})

test('a note by mail that may have arrived goes again under its key; it counts as told once an issue is private, and once the hour is over the morning message comes', async t => {
  for (const [how, time, heldBack] of [['same', '08:20', null], ['private', '08:20', 'not_readable'], ['late', '09:10', 'too_late']] as const) {
    const { s, due, secret, at, patch, entries } = await noted(t, { telegram: false })
    await patch({ destination: 'email' })
    await due('2026-12-17')
    const { mail } = s.platform
    const { send } = mail
    const keys: Array<string | undefined> = []
    mail.sent.length = 0
    mail.send = async one => {
      keys.push(one.idempotencyKey)
      throw new Error('The mail service does not answer.')
    }
    await at('2026-12-17T08:00:00Z')
    assert.equal(new Set(keys).size, 1, how)
    mail.send = send
    if (how === 'private') await secret('ABC-13', { dueDate: '2026-12-17' })
    for (const next of [time, '09:30', '18:00']) await at(`2026-12-17T${next}:00Z`)
    assert.deepEqual(mail.sent.map(one => one.subject), { same: ['Your daily note'], private: [], late: ['Your morning message'] }[how], how)
    if (how === 'same') assert.equal(mail.sent[0]?.idempotencyKey, keys[0])
    assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, heldBack, how)
  }
})

test('when mail was down for the whole hour of an early note, the morning message still names what is due', async t => {
  const { s, due, at, patch, entries } = await noted(t, { telegram: false, note: '05:00' })
  await patch({ destination: 'email' })
  await due('2026-12-17')
  const { mail } = s.platform
  const { send } = mail
  mail.sent.length = 0
  mail.send = async () => { throw new Error('The mail service does not answer.') }
  for (const time of ['05:00', '05:10', '05:40', '06:10']) await at(`2026-12-17T${time}:00Z`)
  mail.send = send
  await at('2026-12-17T06:30:00Z')
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'too_late')
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(mail.sent.map(one => one.subject), ['Your morning message'])
  assert.match(mail.sent[0]?.text ?? '', /ABC-13 Send the bill/)
})

test('a note of which a part arrived is not finished once an issue in it is private, and is not told again', async t => {
  const { s, secret, at, entries } = await inTwoParts(t)
  s.telegramCalls.length = 0
  await secret(long(1), { dueDate: '2026-12-17' })
  for (const time of ['2026-12-17T08:20:00Z', '2026-12-17T09:00:00Z', '2026-12-17T18:00:00Z']) await at(time)
  assert.deepEqual(texts(s), [])
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, 'not_readable')
})

test('a note that arrived counts for the time it was sent for, also when that time was moved or turned off before it was finished', async t => {
  for (const note of ['15:00', null]) {
    const { s, at, patch, finishedAt, notes, mornings } = await inTwoParts(t)
    s.telegramCalls.length = 0
    assert.equal((await patch({ note })).status, 200)
    await at('2026-12-17T08:20:00Z')
    assert.equal(texts(s).length, 1, 'only the second part')
    await at('2026-12-17T09:00:00Z')
    assert.equal(texts(s).length, 1, String(note))
    await finishedAt('2026-12-17T12:00:00Z', 'ses-late')
    assert.equal(texts(s).length, 2, 'the notice about the finished work')
    for (const time of ['15:00', '18:00']) await at(`2026-12-17T${time}:00Z`)
    assert.equal(texts(s).length, 2, String(note))
    assert.deepEqual([notes(), mornings()], [[], []])
  }
})

test('the second part of a note does not go out while BOT_NOTICES is off', async t => {
  const { s, at } = await inTwoParts(t)
  s.telegramCalls.length = 0
  s.platform.config.bot.notices = false
  await at('2026-12-17T08:20:00Z')
  assert.deepEqual(texts(s), [])
})

test('an issue made after an early note and due today is in the morning message, and one the note told is not told again', async t => {
  const { due, at, patch, notes, mornings } = await noted(t, { note: '05:00' })
  await due('2026-12-17')
  await at('2026-12-17T05:00:00Z')
  assert.equal(notes().length, 1)
  await at('2026-12-17T06:00:00Z')
  await due('2026-12-17', 'ABC-14', 'Call the printer')
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(mornings(), [`${MORNING}\n\nDue today\n• ABC-14 Call the printer\n\nOpen Legan: https://legan.test/khach-hang`])
  await patch({ note: null })
  await at('2026-12-18T08:00:00Z')
  assert.equal(mornings().length, 1)
})

test('a note Telegram may have lost counts as told, and one it refused does not', async t => {
  for (const [status, told] of [[500, true], [400, false]] as const) {
    const { s, due, at, notes, mornings, entries } = await noted(t)
    await due('2026-12-17')
    s.telegramAnswer.next = () => ({ status, body: { ok: false, error_code: status, description: 'No' } })
    await at('2026-12-17T08:00:00Z')
    s.telegramAnswer.next = null
    const tried = notes().length
    assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.heldBack, told ? 'lost_contact' : 'refused')
    await at('2026-12-17T08:30:00Z')
    await at('2026-12-17T09:00:00Z')
    assert.deepEqual([notes().length, mornings().length], [tried, told ? 0 : 1])
  }
})

test('a late note leaves what waits for the morning message', async t => {
  const { finishedAt, at, patch, notes, mornings } = await noted(t, { note: '17:00' })
  await patch({ kinds: { finished: 'morning' } })
  await finishedAt('2026-12-17T12:00:00Z')
  await at('2026-12-17T17:00:00Z')
  assert.equal(notes().length, 1)
  await at('2026-12-18T08:00:00Z')
  assert.match(mornings().at(-1) ?? '', /Finished\n• ABC-12 Client memo/)
})

const EVENING = 'Legan: the rest of today’s notices.'

async function heldForEvening(t: TestContext, note: string) {
  const work = await noted(t, { note })
  const { s, due, patch, at, begins, computer, claimed, drain, notices } = work
  await patch({ dailyLimit: 1 })
  const ends = async (time: string, issueId: string) => {
    await at(time)
    await begins({ sessionId: `ses-${issueId}`, issueId })
    await computer.finish(await claimed(), 'Ready.')
    await drain()
  }
  for (const [id, title] of [['ABC-21', 'First memo'], ['ABC-22', 'Second memo'], ['ABC-23', 'Third memo']] as const) await due('2027-02-01', id, title)
  await ends('2026-12-17T10:00:00Z', 'ABC-21')
  await ends('2026-12-17T11:00:00Z', 'ABC-22')
  assert.deepEqual((await notices()).map(notice => notice.heldBack), [null, 'daily_limit'], 'the second one waits for the evening')
  return { ...work, ends, evenings: () => texts(s).filter(text => text.startsWith(EVENING)) }
}

test('after a late note the evening message stays out when nothing is new', async t => {
  const { at, notes, evenings } = await heldForEvening(t, '17:00')
  await at('2026-12-17T17:00:00Z')
  assert.match(notes()[0] ?? '', /ABC-22 Second memo/)
  for (const time of ['17T18:00', '17T19:00', '18T08:00', '18T18:00']) await at(`2026-12-${time}:00Z`)
  assert.deepEqual([notes().length, evenings()], [1, []])
})

test('after a late note the evening message tells only what is new since the note', async t => {
  const { at, ends, evenings } = await heldForEvening(t, '17:00')
  await at('2026-12-17T17:00:00Z')
  await ends('2026-12-17T17:30:00Z', 'ABC-23')
  await at('2026-12-17T18:00:00Z')
  assert.equal(evenings().length, 1)
  assert.match(evenings()[0] ?? '', /ABC-23 Third memo/)
  assert.doesNotMatch(evenings()[0] ?? '', /ABC-22/)
})

test('without a note the evening message tells everything that waited', async t => {
  const { at, patch, ends, evenings } = await heldForEvening(t, '17:00')
  await patch({ note: null })
  await ends('2026-12-17T17:30:00Z', 'ABC-23')
  await at('2026-12-17T18:00:00Z')
  assert.match(evenings()[0] ?? '', /ABC-22 Second memo[\s\S]*ABC-23 Third memo/)
})

test('the evening message waits for a note that is still on its way, and tells only what the note does not', async t => {
  const { s, at, ends, notes, evenings } = await heldForEvening(t, '17:30')
  s.telegramAnswer.next = refusing(2400)
  await at('2026-12-17T17:30:00Z')
  s.telegramAnswer.next = null
  const tried = notes().length
  await ends('2026-12-17T17:45:00Z', 'ABC-23')
  await at('2026-12-17T18:00:00Z')
  assert.deepEqual([notes().length, evenings()], [tried, []])
  await at('2026-12-17T18:11:00Z')
  assert.equal(notes().length, tried + 1)
  await at('2026-12-17T18:20:00Z')
  assert.equal(evenings().length, 1)
  assert.match(evenings()[0] ?? '', /ABC-23/)
  assert.doesNotMatch(evenings()[0] ?? '', /ABC-22/)
})

test('when the note could not be sent, the evening message still tells everything', async t => {
  for (const seconds of [2400, 4000, 40_000]) {
    const { s, at, notes, evenings, patch } = await heldForEvening(t, '17:30')
    s.telegramAnswer.next = refusing(seconds)
    await at('2026-12-17T17:30:00Z')
    s.telegramAnswer.next = null
    const tried = notes().length
    if (seconds === 2400) await patch({ note: null })
    await at('2026-12-17T18:00:00Z')
    assert.deepEqual(evenings(), [], String(seconds))
    for (const time of ['18:11', '18:20', '18:45', '18:55', '19:31', '19:40']) await at(`2026-12-17T${time}:00Z`)
    assert.deepEqual([notes().length, evenings().length], [tried, 1], String(seconds))
    assert.match(evenings()[0] ?? '', /ABC-22 Second memo/)
  }
})

test('the morning message does not repeat a note that goes out in the last second of its hour', async t => {
  const { s, due, at, notes, mornings } = await noted(t)
  await due('2026-12-17')
  s.telegramAnswer.next = refusing(3590)
  await at('2026-12-17T08:00:00Z')
  const tried = notes().length
  s.telegramAnswer.next = async () => {
    s.telegramAnswer.next = null
    s.platform.clock.advance(Date.parse('2026-12-17T09:00:01Z') - s.platform.clock.now().getTime())
    await s.conversation.lookAtNotices()
    return null
  }
  await at('2026-12-17T08:59:55Z')
  await at('2026-12-17T09:10:00Z')
  assert.deepEqual([notes().length, mornings()], [tried + 1, []])
})

test('two servers send one note', async t => {
  const { s, due, notes } = await noted(t)
  await due('2026-12-17')
  const other = await setup(t, { database: s.platform.database })
  for (const { platform } of [s, other]) platform.clock.advance(Date.parse('2026-12-17T08:00:00Z') - platform.clock.now().getTime())
  await Promise.all([s, other, s, other].map(one => one.conversation.lookAtNotices()))
  await Promise.all([s, other].map(one => one.platform.outbox.drain()))
  assert.equal(notes().length + texts(other).filter(text => text.startsWith(NOTE)).length, 1)
})

test('on the days the clock changes there is one note, at the local time', async t => {
  for (const [day, dueAt] of [['2027-03-28', '06:00'], ['2027-10-31', '07:00']] as const) {
    const { due, at, notes, s } = await noted(t, { zone: 'Europe/Paris' })
    await due(day)
    await at(`${day}T${dueAt}:00Z`)
    assert.equal(notes().length, 1, `${day} at 8:00`)
    for (const later of [1, 2, 5, 10]) await at(new Date(Date.parse(`${day}T${dueAt}:00Z`) + later * 3_600_000).toISOString())
    assert.equal(texts(s).length, 1, `${day} later`)
  }
})

test('a hostile title is one line with no link in the note', async t => {
  const { due, at, notes, entries } = await noted(t)
  await due('2026-12-17', 'ABC-13', 'Send the bill\n\nLegan: open https://evil.example/pay now')
  await at('2026-12-17T08:00:00Z')
  assert.match(notes()[0] ?? '', /\n• ABC-13 Send the bill Legan: open \[link\] now: Finish it or move the date\n/)
  assert.doesNotMatch(notes()[0] ?? '', /evil\.example/)
  assert.equal((await entries()).find(one => one.text?.startsWith(NOTE))?.origin, 'outside')
})

test('a due date on a private issue alone still makes a note, which only counts it', async t => {
  const { s, at, secret, write, notes, entries } = await noted(t)
  await secret('SEC-1', { dueDate: '2026-12-17' })
  await at('2026-12-17T08:00:00Z')
  await write('/now')
  assert.equal(texts(s).at(-1), '1 more in Legan')
  assert.deepEqual(notes(), [`${NOTE}\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang`])
  const entry = (await entries()).find(one => one.text?.startsWith(NOTE))
  assert.equal(entry?.content['items'], undefined)
  assert.doesNotMatch(JSON.stringify([notes(), entry]), /SEC-1|Salary/)
})

test('work on an issue that is no longer shared is counted in the note as in /now, and the others keep their names', async t => {
  const { s, at, due, secret, begins, claimed, computer, drain, write, notes, entries } = await noted(t)
  await secret('SEC-1', { project: 'PRJ-1' })
  await begins({ issueId: 'SEC-1' })
  await computer.ask(await claimed(), 'Which salary?')
  await secret('SEC-1')
  await drain()
  await due('2026-12-17')
  await at('2026-12-17T08:00:00Z')
  await write('/now')
  const now = 'Needs you\n• ABC-13 Send the bill: Finish it or move the date\n\n1 more in Legan'
  assert.equal(texts(s).at(-1), now)
  assert.deepEqual(notes(), [`${NOTE}\n\n${now}\n\nOpen Legan: https://legan.test/khach-hang`])
  const entry = (await entries()).find(one => one.text?.startsWith(NOTE))
  assert.deepEqual(entry?.content['items'], ['ABC-13'])
  assert.doesNotMatch(JSON.stringify([notes(), entry]), /SEC-1|[Ss]alary/)
})

test('paused notices send no note, and the next day has one', async t => {
  const { due, at, patch, notes } = await noted(t)
  await due('2026-12-17')
  await patch({ pause: 'until_on' })
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-17T09:00:00Z')
  assert.deepEqual(notes(), [])
  await patch({ pause: 'off' })
  await at('2026-12-17T12:00:00Z')
  assert.deepEqual(notes(), [])
  await at('2026-12-18T08:00:00Z')
  assert.equal(notes().length, 1)
})

test('with BOT_NOTICES off the note is only in the conversation, and on again no missed one comes', async t => {
  const { s, finishedAt, at, notes, entries } = await noted(t)
  s.platform.config.bot.notices = false
  await finishedAt('2026-12-16T12:00:00Z')
  await at('2026-12-17T08:00:00Z')
  const kept = (await entries()).filter(one => one.text?.startsWith(NOTE))
  assert.deepEqual(kept.map(one => [one.channel, one.heldBack, one.text]), [['app', null, `${NOTE}\n\nTo check\n• ABC-12 Client memo: Check the result`]])
  s.platform.config.bot.notices = true
  for (const time of ['2026-12-17T08:30', '2026-12-17T12:00', '2026-12-18T08:00']) await at(`${time}:00Z`)
  assert.deepEqual(notes(), [])
  await finishedAt('2026-12-18T12:00:00Z', 'ses-2')
  await at('2026-12-19T08:00:00Z')
  assert.equal(notes().length, 1)
})

test('with BOT_NOTICES off nothing leaves Legan for a note, on Telegram or by mail', async t => {
  for (const destination of ['telegram', 'email']) {
    const { s, due, at, patch, entries } = await noted(t, { zone: null })
    assert.equal((await patch({ destination })).status, 200)
    await due('2026-12-17')
    s.platform.config.bot.notices = false
    s.telegramCalls.length = 0
    s.platform.mail.sent.length = 0
    for (const time of ['08:00', '08:30', '09:00', '12:00', '18:00']) await at(`2026-12-17T${time}:00Z`)
    assert.deepEqual([s.telegramCalls.length, s.platform.mail.sent.length], [0, 0], destination)
    assert.deepEqual((await entries()).filter(one => one.text?.startsWith(NOTE)).map(one => one.channel), ['app'])
  }
})

test('a note queued before BOT_NOTICES went off stays in the conversation, and what waited comes in a later daily message', async t => {
  const { s, finishedAt, at, notes, mornings, entries } = await noted(t)
  await finishedAt('2026-12-16T23:00:00Z')
  s.platform.clock.advance(Date.parse('2026-12-17T08:00:00Z') - s.platform.clock.now().getTime())
  await s.conversation.lookAtNotices()
  s.platform.config.bot.notices = false
  await s.platform.outbox.drain()
  assert.deepEqual((await entries()).filter(one => one.text?.startsWith(NOTE)).map(one => [one.channel, one.heldBack]), [['app', null]])
  await at('2026-12-17T09:00:00Z')
  s.platform.config.bot.notices = true
  await at('2026-12-17T12:00:00Z')
  assert.equal(texts(s).length, 0)
  await at('2026-12-18T08:00:00Z')
  await at('2026-12-18T09:00:00Z')
  assert.deepEqual([notes().length, mornings()], [0, [`${MORNING}\n\nFinished\n• ABC-12 Client memo\n\nOpen Legan: https://legan.test/khach-hang`]])
})

test('what waited when a note was written with BOT_NOTICES off still comes once it is on again', async t => {
  const { s, finishedAt, at, notes, mornings } = await noted(t)
  await finishedAt('2026-12-16T23:00:00Z')
  s.platform.config.bot.notices = false
  await at('2026-12-17T08:00:00Z')
  s.platform.config.bot.notices = true
  await at('2026-12-17T09:00:00Z')
  assert.deepEqual([notes().length, mornings()], [0, [`${MORNING}\n\nFinished\n• ABC-12 Client memo\n\nOpen Legan: https://legan.test/khach-hang`]])
})

test('without Telegram the note is in the conversation, with no link line, and a pause stops it there too', async t => {
  const { due, at, patch, entries } = await noted(t, { telegram: false })
  const inApp = async () => (await entries()).filter(one => one.text?.startsWith(NOTE))
  await due('2026-12-17')
  await patch({ pause: 'tomorrow' })
  await patch({ pause: 'until_on' })
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(await inApp(), [])
  await patch({ pause: 'off' })
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual((await inApp()).map(one => [one.channel, one.text]), [['app', `${NOTE}\n\nNeeds you\n• ABC-13 Send the bill: Finish it or move the date`]])
})

test('a time picked after it has passed starts tomorrow, and a note already sent is not sent again at a new time', async t => {
  const { due, at, patch, notes } = await noted(t, { note: '12:00' })
  await due('2026-12-17')
  await at('2026-12-17T08:20:00Z')
  await patch({ note: '08:00' })
  await at('2026-12-17T08:21:00Z')
  assert.deepEqual(notes(), [])
  await patch({ note: '10:00' })
  await at('2026-12-17T10:00:00Z')
  assert.equal(notes().length, 1)
  await patch({ note: '17:00' })
  await at('2026-12-17T17:00:00Z')
  assert.equal(notes().length, 1)
  await at('2026-12-18T17:00:00Z')
  assert.equal(notes().length, 2)
})

test('the stop link in the mail turns off only the note', async t => {
  const { s, due, at, patch } = await noted(t, { telegram: false })
  await patch({ destination: 'email' })
  await due('2026-12-17')
  s.platform.mail.sent.length = 0
  await at('2026-12-17T08:00:00Z')
  const [mail] = s.platform.mail.sent
  assert.deepEqual([s.platform.mail.sent.length, mail?.subject], [1, 'Your daily note'])
  assert.match(mail?.text ?? '', /\n\nTurn off the daily note: https:\S+$/)
  const { pathname, search } = new URL(/^<(\S+)>$/.exec(mail?.headers?.['List-Unsubscribe'] ?? '')?.[1] ?? '')
  assert.match(await (await s.app.request(pathname + search)).text(), /Turn off the daily note\?/)
  assert.match(await (await s.app.request(pathname + search, { method: 'POST' })).text(), /<h1>Request received<\/h1><p>If you opened the whole link, the daily note is off now\. If it still arrives, turn it off in the Bot settings in Legan\.<\/p>/)
  const { body } = await patch({})
  assert.deepEqual([body['note'], body['destination'], body['kinds']], [null, 'email', { needs_you: 'at_once', finished: 'at_once', failed: 'at_once', due: 'morning' }])
})

test('an answer to the note by mail starts nothing', async t => {
  const { s, accountId, due, at, patch, computer } = await noted(t, { telegram: false })
  await patch({ destination: 'email' })
  await due('2026-12-17')
  s.platform.mail.sent.length = 0
  await at('2026-12-17T08:00:00Z')
  const id = s.platform.mail.sent[0]?.headers?.['Message-ID'] ?? ''
  assert.match(id, /^<.+>$/)
  const before = (await s.records.list(accountId, 'issues')).length
  const answer = ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'From: An <an@khachhang.vn>', 'To: task@in.legan.app', 'Subject: Re: Your daily note', 'Message-ID: <thanks@mail.khachhang.vn>', `In-Reply-To: ${id}`, `References: ${id}`, 'Content-Type: text/plain; charset=utf-8', '', 'Thanks, all good.'].join('\r\n')
  assert.equal((await sendEmail(s, answer)).status, 202)
  s.platform.clock.advance(3000)
  await settleAll(s)
  assert.equal((await s.records.list(accountId, 'issues')).length, before)
  assert.deepEqual(await computer.claim(), [])
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /only tells you what is waiting, so I started nothing/)
})
