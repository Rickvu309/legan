import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, texts } from './testing/chatting.ts'
import { setup, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

type Work = Awaited<ReturnType<typeof atWork>>

const held = async (work: Work) => (await work.notices()).map(one => one.heldBack)

const messages = async ({ s, headers }: Work, key: string) => {
  const res = await s.app.request('/api/bot/history', { headers })
  return ((await res.json()) as { entries: Array<{ kind: string; text: string }> }).entries.filter(one => one.kind === 'message' && one.text.includes(key)).map(one => one.text)
}

const less = async ({ s, headers }: Work, entryId: string | undefined) => {
  const res = await s.app.request(`/api/bot/notices/${entryId}/less`, { method: 'POST', headers })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

test('a notice waits 30 seconds, and what the person opened by then is not told', async t => {
  const work = await atWork(t)
  const { s, accountId, computer, begins, claimed, finishes, look, notices } = work
  const opens = async () => {
    s.platform.clock.advance(10_000)
    await s.records.mutate(accountId, 'browser', [{ mutationId: `seen-${s.platform.clock.now().getTime()}`, collection: 'agentSessions', id: 'ses-1', op: 'patch', data: { seenAt: s.platform.clock.now().toISOString() } }])
  }
  await finishes()
  await look()
  s.platform.clock.advance(29_000)
  await look()
  assert.deepEqual(await notices(), [])
  s.platform.clock.advance(1000)
  await look()
  assert.equal((await notices()).length, 1)

  await finishes()
  await look()
  await opens()
  await work.drain()
  await begins()
  await computer.ask(await claimed(), 'Which year?')
  await look()
  await opens()
  await work.drain()
  assert.equal((await notices()).length, 1)
  assert.equal(texts(s).length, 1)
})

test('two facts at the same moment with one left in the limit send one, and the other comes at 18:00', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch } = work
  await patch({ dailyLimit: 1 })
  await finishes('ses-1')
  await finishes('ses-2')
  await drain()
  assert.deepEqual((await held(work)).toSorted(), ['daily_limit', null])
  assert.equal(texts(s).length, 1)
  await at('2026-12-16T17:59:00Z')
  assert.equal(texts(s).length, 1)
  await at('2026-12-16T18:00:00Z')
  await at('2026-12-16T18:30:00Z')
  assert.equal(texts(s).length, 2)
  assert.match(texts(s)[1] ?? '', /^Legan: the rest of today’s notices\.\n\nFinished\n• ABC-12 Client memo\n\nOpen Legan: https:\/\/legan\.test\/khach-hang$/)
  const evening = (await history(s, work.headers)).findLast(entry => entry.text?.startsWith('Legan: the rest of today’s notices.'))
  assert.deepEqual(evening?.content['items'], ['ABC-12'], 'a later “yes” knows which work the message named')
  await finishes('ses-3')
  await drain()
  assert.equal((await held(work)).at(-1), 'daily_limit')
  await at('2026-12-17T08:00:00Z')
  assert.match(texts(s)[2] ?? '', /^Legan: your morning message\.\n\nFinished\n• ABC-12/)
  await finishes('ses-4')
  await drain()
  assert.equal((await held(work)).at(-1), null, 'a new day has a new limit')
})

test('quiet hours hold a notice until one morning message, which has what is due and starts no work', async t => {
  const work = await atWork(t)
  const { s, accountId, at, computer, begins, claimed, drain, finishes, notices } = work
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  await at('2026-12-16T23:00:00Z')
  await finishes('ses-1')
  await begins({ sessionId: 'ses-2' })
  const asking = await claimed()
  await computer.ask(asking, 'Which year?')
  await drain()
  assert.deepEqual(await held(work), ['quiet_hours', 'quiet_hours'])
  await at('2026-12-17T07:59:00Z')
  assert.equal(texts(s).length, 0)
  await at('2026-12-17T08:00:00Z')
  for (const hour of ['09', '12', '18', '20']) await at(`2026-12-17T${hour}:00:00Z`)
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /Due today\n• ABC-13 Send the bill\n\nNeeds you\n• ABC-12 Client memo\n\nFinished\n• ABC-12 Client memo/)
  assert.deepEqual((await notices()).slice(2).map(one => [one.subkind, one.text, one.heldBack]), [['due', 'ABC-13 Send the bill is due today and still open.', null]])
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 1, 'a due date is told once')
  assert.deepEqual(await computer.claim(), [], 'nothing was started')
})

test('a pause holds everything until the first morning after it, from the settings and from Telegram', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch, write } = work
  const { body } = await patch({ pause: 'tomorrow' })
  assert.equal((body['pause'] as { until: string }).until, '2026-12-17T00:00:00.000Z')
  await finishes()
  await drain()
  assert.deepEqual(await held(work), ['paused'])
  assert.equal(texts(s).length, 0)
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).length, 1)

  s.telegramCalls.length = 0
  await write('/pause')
  assert.deepEqual(texts(s), ['No notices until you send /pause off. I still answer you here.'])
  await finishes()
  await drain()
  await at('2026-12-19T08:00:00Z')
  assert.equal(texts(s).length, 1)
  await write('/pause off')
  await write('/pause week')
  await write('/pause off')
  await write('/pause soon')
  assert.deepEqual(texts(s).slice(1, 4), ['Notices are on again.', 'No notices for a week. I still answer you here.', 'Notices are on again.'])
  assert.match(texts(s)[4] ?? '', /^Send \/pause to stop notices/)
  await at('2026-12-20T08:00:00Z')
  assert.match(texts(s)[5] ?? '', /^Legan: your morning message\./)
})

test('each kind can wait for the morning or be off, and "less of this" moves it one step, once per notice', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, notices, patch } = work
  await finishes()
  await drain()
  const [first] = await notices()
  assert.deepEqual((await less(work, first?.id)).body, { kind: 'finished', now: 'morning', said: '“Finished” notices now come only in the morning message.' })
  assert.equal((await less(work, first?.id)).body['now'], 'morning')
  assert.equal((await messages(work, 'only in the morning')).length, 1)
  await finishes()
  await drain()
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).length, 2)
  assert.deepEqual((await less(work, (await notices())[1]?.id)).body['now'], 'off')
  await finishes()
  await drain()
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 2)
  assert.deepEqual(await held(work), [null, 'morning_only', 'kind_off'])
  assert.equal((await less(work, 'ent_unknown')).status, 404)
  assert.deepEqual((await patch({ kinds: { finished: 'at_once' } })).body['kinds'], { needs_you: 'at_once', finished: 'at_once', failed: 'at_once', due: 'morning' })
})

test('a pause of a week ends by itself: what it held comes the next morning, and new notices come at once', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch } = work
  const { until } = (await patch({ pause: 'week' })).body['pause'] as { until: string }
  assert.equal(Date.parse(until) - s.platform.clock.now().getTime(), 7 * 24 * 60 * 60_000)
  await finishes('ses-1')
  await drain()
  await at(new Date(Date.parse(until) - 120_000).toISOString())
  await finishes('ses-2')
  await drain()
  assert.deepEqual(await held(work), ['paused', 'paused'])
  assert.equal(texts(s).length, 0)
  await at(until)
  assert.equal((await patch({})).body['pause'], null)
  await finishes('ses-3')
  await drain()
  assert.equal((await held(work)).at(-1), null)
  assert.equal(texts(s).length, 1)
  await at('2026-12-24T08:00:00Z')
  assert.match(texts(s)[1] ?? '', /^Legan: your morning message\./)
})

test('"less of this" on a due notice turns due notices off, and the next due date is not told', async t => {
  const work = await atWork(t)
  const { s, at, notices, patch } = work
  await puts(work, 'ABC-13', { dueDate: '2026-12-17' })
  await puts(work, 'ABC-14', { title: 'Call the bank', dueDate: '2026-12-18' })
  await at('2026-12-17T08:00:00Z')
  const [due] = await notices()
  assert.equal(due?.subkind, 'due')
  assert.equal(texts(s).length, 1)
  assert.deepEqual((await less(work, due?.id)).body, { kind: 'due', now: 'off', said: '“Due” notices are off now. You can turn them on again in the Bot settings.' })
  assert.equal(((await patch({})).body['kinds'] as { due: string }).due, 'off')
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 1)
})

test('the destination and the time zone are the person’s, and mail is held back until it can be stopped', async t => {
  const work = await atWork(t)
  const { s, drain, finishes, notices, patch } = work
  await patch({ destination: 'app' })
  await finishes()
  await drain()
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['app', null]])
  assert.equal(texts(s).length, 0)
  const reach = (mail: boolean) => s.conversation.connect({ reach: async () => ({ telegram: { name: 'Telegram', chats: true, connected: false, linkedAt: null, carriesNotices: true }, email: { name: 'Email', chats: false, connected: true, linkedAt: null, carriesNotices: mail } }) })
  reach(false)
  const refused = async (destination: string) => {
    const { status, body } = await patch({ destination })
    return [status, body['error']]
  }
  assert.deepEqual(await refused('telegram'), [409, { code: 'not_connected', message: 'Telegram is not connected to Legan.' }])
  assert.deepEqual(await refused('email'), [409, { code: 'cannot_carry', message: 'Email can’t send notices yet.' }])
  assert.equal((await patch({ destination: 'fax' })).status, 400)
  const { body: kept } = await patch({})
  assert.deepEqual([kept['destination'], kept['connected'], kept['carries']], ['app', { telegram: false, email: true }, { telegram: true, email: false }])
  reach(true)
  const { status, body } = await patch({ destination: 'email' })
  assert.deepEqual([status, body['destination'], body['carries']], [200, 'email', { telegram: true, email: true }])
  reach(false)
  await finishes()
  await drain()
  assert.equal((await held(work)).at(-1), 'mail_not_ready')
  assert.equal((await patch({ zone: 'Mars/Base' })).status, 400)
  assert.deepEqual((await patch({ zone: 'Asia/Ho_Chi_Minh' })).body['zone'], { own: 'Asia/Ho_Chi_Minh', workspace: null, used: 'Asia/Ho_Chi_Minh' })
})

test('a new time zone moves the quiet hours, and a person without one is asked once', async t => {
  const moved = await atWork(t, { zone: 'Asia/Tokyo' })
  await moved.at('2026-12-16T12:30:00Z')
  await moved.finishes()
  await moved.drain()
  await moved.patch({ zone: 'UTC' })
  await moved.finishes()
  await moved.drain()
  assert.deepEqual(await held(moved), ['quiet_hours', null])

  const unknown = await atWork(t, { zone: null })
  for (let i = 0; i < 2; i++) {
    await unknown.finishes()
    await unknown.drain()
  }
  assert.equal((await messages(unknown, 'I don’t know your time zone')).length, 1)
  assert.equal(texts(unknown.s).length, 3)
})

test('the question about the time zone is asked again when a pause held it', async t => {
  const work = await atWork(t, { zone: null })
  const { s, drain, finishes, patch } = work
  const asked = () => texts(s).filter(text => text.includes('I don’t know your time zone')).length
  await finishes()
  await s.platform.outbox.drain()
  s.platform.clock.advance(30_000)
  await s.conversation.lookAtNotices()
  await patch({ pause: 'until_on' })
  await drain()
  assert.equal(texts(s).length, 0)
  await patch({ pause: 'off' })
  for (let i = 0; i < 2; i++) {
    await finishes()
    await drain()
  }
  assert.equal(asked(), 1)
})

test('a send that is tried again in quiet hours is held for the morning', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes } = work
  await at('2026-12-16T20:59:00Z')
  await finishes()
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 60 } } })
  await drain()
  assert.deepEqual(await held(work), [null])
  await at('2026-12-16T21:05:00Z')
  assert.deepEqual(await held(work), ['quiet_hours'])
  assert.equal(texts(s).length, 1, 'only the refused one')
  await at('2026-12-17T08:00:00Z')
  assert.match(texts(s)[1] ?? '', /^Legan: your morning message\./)
})

test('with BOT_NOTICES off a notice is only in the conversation, also what is due, and on again it is not told later', async t => {
  const work = await atWork(t, { zone: null })
  const { s, accountId, at, drain, finishes, notices, patch } = work
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  s.platform.config.bot.notices = false
  await finishes('ses-1')
  await drain()
  await patch({ kinds: { finished: 'off' } })
  await finishes('ses-2')
  await drain()
  await patch({ kinds: { finished: 'at_once' }, pause: 'tomorrow' })
  await finishes('ses-3')
  await drain()
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-17T18:00:00Z')
  assert.deepEqual((await notices()).map(one => [one.subkind, one.channel, one.heldBack]), [['finished', 'app', null], ['finished', 'telegram', 'kind_off'], ['finished', 'app', null], ['due', 'app', null]])
  assert.equal(texts(s).length, 0)
  assert.deepEqual(await messages(work, 'time zone'), [])
  assert.equal((await patch({})).body['destination'], 'telegram', 'the settings show what they showed')

  s.platform.config.bot.notices = true
  await at('2026-12-17T19:00:00Z')
  await at('2026-12-18T08:00:00Z')
  await at('2026-12-18T18:00:00Z')
  assert.equal(texts(s).length, 0, 'nothing from before comes later')
  await finishes('ses-4')
  await drain()
  assert.equal(texts(s).filter(text => text.includes('is finished')).length, 1)
})

test('what was queued before BOT_NOTICES went off stays in the conversation as not sent, and answers still go out', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, notices, patch, write } = work
  const refuse = () => {
    s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 60 } } })
  }
  await finishes('ses-1')
  refuse()
  await drain()
  assert.deepEqual((await notices()).map(one => one.channel), ['telegram'])
  s.platform.config.bot.notices = false
  await at('2026-12-16T11:00:00Z')
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['app', null]])

  s.platform.config.bot.notices = true
  await patch({ kinds: { finished: 'morning' } })
  await finishes('ses-2')
  await drain()
  refuse()
  await at('2026-12-17T08:00:00Z')
  s.platform.config.bot.notices = false
  s.telegramCalls.length = 0
  await at('2026-12-17T09:00:00Z')
  const daily = (await history(s, work.headers)).find(entry => entry.text?.startsWith('Legan: your morning message.'))
  assert.equal(daily?.channel, 'app')
  s.platform.config.bot.notices = true
  await at('2026-12-17T10:00:00Z')
  assert.equal(texts(s).length, 0)
  s.platform.config.bot.notices = false
  await write('/pause')
  assert.deepEqual(texts(s), ['No notices until you send /pause off. I still answer you here.'])
})

test('what already waited when BOT_NOTICES went off comes in one daily message once it is on again', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch } = work
  await patch({ kinds: { finished: 'morning' } })
  await finishes('ses-1')
  await drain()
  s.platform.config.bot.notices = false
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-17T18:00:00Z')
  assert.equal(texts(s).length, 0)
  s.platform.config.bot.notices = true
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /^Legan: your morning message\.\n\nFinished\n• ABC-12/)
})

async function onComputer(work: Work) {
  const { s, computer, begins, claimed, drain, notices } = work
  const run = await begins()
  const spec = await claimed()
  let seq = 0
  const report = (event: Record<string, unknown>) => computer.events(spec, [{ seq: ++seq, ...event }])
  await report({ type: 'started' })
  return {
    run,
    loses: async () => {
      s.platform.clock.advance(120_000)
      await s.runs.sweep()
      await drain()
      assert.equal((await s.runs.get(work.accountId, run.id))?.state, 'lost')
    },
    returns: () => report({ type: 'text', text: 'going on' }),
    fails: async () => {
      await report({ type: 'failed', error: 'The disk is full.' })
      await drain()
    },
    told: async () => (await notices()).map(one => one.text.replace(/^.*did not finish/, '')),
  }
}

const LOST = ', because I lost contact with its computer.'
const FULL = ': The disk is full.'

test('work that was lost, came back and then failed is told twice, once for each', async t => {
  const work = await atWork(t)
  const { loses, returns, fails, told } = await onComputer(work)
  await loses()
  await returns()
  await fails()
  assert.deepEqual(await told(), [LOST, FULL])
  assert.deepEqual(texts(work.s).map(text => text.includes('The disk is full.')), [false, true])
})

test('work that was lost at night and fails just after the morning message is still told', async t => {
  const work = await atWork(t)
  const { s, at, notices } = work
  await at('2026-12-16T23:00:00Z')
  const { loses, returns, fails } = await onComputer(work)
  await loses()
  await at('2026-12-17T07:59:30Z')
  await returns()
  await at('2026-12-17T08:00:00Z')
  await fails()
  await at('2026-12-17T18:00:00Z')
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual((await notices()).map(one => one.heldBack), ['quiet_hours', null])
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /The disk is full\./)
})

test('work that is lost and fails in the same night stands once in the morning message', async t => {
  const work = await atWork(t)
  const { s, at } = work
  await at('2026-12-16T23:00:00Z')
  const { loses, returns, fails, told } = await onComputer(work)
  await loses()
  await returns()
  await fails()
  assert.deepEqual(await told(), [LOST, FULL])
  await at('2026-12-17T08:00:00Z')
  assert.deepEqual(texts(s).map(text => text.split('ABC-12').length - 1), [1])
})

test('a computer that comes and goes is told at most once an hour, a second loss is not forgotten, and a failure always comes', async t => {
  const work = await atWork(t)
  const { s, look } = work
  const { loses, returns, fails, told } = await onComputer(work)
  await loses()
  for (let i = 0; i < 5; i++) {
    await returns()
    await loses()
  }
  assert.deepEqual(await told(), [LOST])
  s.platform.clock.advance(60 * 60_000)
  await look()
  assert.deepEqual(await told(), [LOST, LOST], 'still lost when the hour is over')
  await look()
  await returns()
  await loses()
  await returns()
  await fails()
  assert.deepEqual(await told(), [LOST, LOST, FULL])
  s.platform.clock.advance(60 * 60_000)
  await look()
  assert.equal(texts(s).length, 3)
})

test('nobody can turn down a kind with a notice of someone else', async t => {
  const work = await atWork(t)
  const { s, drain, finishes, notices, patch } = work
  await finishes()
  await drain()
  const [notice] = await notices()
  const other = await signIn(s, 'binh@khachhang.vn')
  assert.equal((await less({ ...work, headers: other.headers }, notice?.id)).status, 404)
  const theirs = (await (await s.app.request('/api/bot/notices', { headers: other.headers })).json()) as { kinds: Record<string, string> }
  assert.equal(theirs.kinds['finished'], 'at_once')
  assert.deepEqual((await patch({})).body['kinds'], theirs.kinds)
  assert.deepEqual((await less(work, notice?.id)).body['now'], 'morning', 'and its owner still can')
})

const refusing = ({ s }: Work) => {
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 60 } } })
}

const daily = async ({ s, headers }: Work) => (await history(s, headers)).find(entry => entry.text?.startsWith('Legan: your morning message.'))

test('a notice that is tried again stays in the app once the person moved their notices there', async t => {
  const work = await atWork(t)
  const { s, look, drain, finishes, notices, patch } = work
  await finishes()
  refusing(work)
  await drain()
  await patch({ destination: 'app' })
  s.telegramCalls.length = 0
  s.platform.clock.advance(10 * 60_000)
  await look()
  assert.deepEqual(texts(s), [])
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['app', null]])
})

test('a notice that is tried again is not sent any more once notices are paused', async t => {
  const work = await atWork(t)
  const { s, look, drain, finishes, notices, patch } = work
  await finishes()
  refusing(work)
  await drain()
  await patch({ pause: 'until_on' })
  s.telegramCalls.length = 0
  s.platform.clock.advance(10 * 60_000)
  await look()
  assert.deepEqual(texts(s), [])
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['telegram', 'paused']])
})

for (const [what, wanted, channel, heldBack, later] of [
  ['moved to the app', { destination: 'app' }, 'app', null, []],
  ['paused', { pause: 'tomorrow' }, 'telegram', 'paused', ['Failed', 'Finished']],
  ['in quiet hours', { quiet: { from: '08:05', to: '23:00' } }, 'telegram', 'quiet_hours', ['Failed', 'Finished']],
  ['without one of its kinds', { kinds: { failed: 'off' } }, 'telegram', 'kind_off', ['Finished']],
] as const) test(`a morning message that is tried again is not sent any more once notices are ${what}`, async t => {
  const work = await atWork(t)
  const { s, at, begins, claimed, computer, drain, finishes, patch } = work
  await patch({ kinds: { finished: 'morning', failed: 'morning' } })
  await finishes('ses-1')
  await drain()
  await begins({ sessionId: 'ses-2' })
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  refusing(work)
  await at('2026-12-17T08:00:00Z')
  assert.equal((await daily(work))?.channel, 'telegram')
  await patch(wanted)
  s.telegramCalls.length = 0
  await at('2026-12-17T08:20:00Z')
  assert.deepEqual(texts(s), [])
  const kept = await daily(work)
  assert.deepEqual([kept?.channel, kept?.heldBack ?? null], [channel, heldBack])
  if ('quiet' in wanted) await patch({ quiet: { from: '21:00', to: '07:00' } })
  await at('2026-12-17T18:00:00Z')
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual(texts(s).flatMap(text => text.match(/^(Failed|Finished)$/gm) ?? []), later)
})

for (const [what, path] of [['its message', (id: string) => `/api/bot/entries/${id}`], ['the conversation', () => '/api/bot/entries']] as const) test(`a notice does not come back once ${what} was deleted, and its kind can still be turned down`, async t => {
  const work = await atWork(t)
  const { s, accountId, headers, at, computer, begins, claimed, drain, notices } = work
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  const run = await begins()
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).length, 2)
  const all = await notices()
  assert.deepEqual(all.map(one => one.subkind), ['failed', 'due'])
  for (const url of new Set(all.map(one => path(one.id)))) assert.equal((await s.app.request(url, { method: 'DELETE', headers })).ok, true)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.bot', 'again', { accountId, runId: run.id }))
  await drain()
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual(await notices(), [])
  assert.equal(texts(s).length, 2)
  assert.deepEqual((await less(work, all[0]?.id)).body['now'], 'morning')
  assert.deepEqual((await less(work, all[0]?.id)).body['now'], 'morning', 'once per notice')
})

test('many messages behind a /pause take their turn, and another person does not wait for them', async t => {
  process.env['LEGAN_PG_POOL_MAX'] = '3'
  const s = await setup(t, { thread: 'on' }).finally(() => delete process.env['LEGAN_PG_POOL_MAX'])
  const { headers } = await signIn(s, 'an@khachhang.vn')
  const other = await signIn(s, 'binh@khachhang.vn')
  const write = async (text: string, n: number) =>
    (await s.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: `message-${n}`, text, files: [], seen: null }) })).status
  const sent = Array.from({ length: 24 }, (_, n) => write(n % 4 ? `Message ${n}` : '/pause', n))
  assert.equal((await s.app.request('/api/bot/history', { headers: other.headers })).status, 200)
  assert.deepEqual(await Promise.all(sent), sent.map(() => 201))
  assert.equal((await history(s, headers)).filter(entry => entry.text?.startsWith('No notices until')).length, 6)
})

let written = 0
const puts = async ({ s, accountId }: Work, id: string, data: Record<string, unknown>) => {
  const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: `put-${++written}`, collection: 'issues', id, op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], project: null, ...data } }])
  assert.equal(result?.status, 'applied')
}

test('a due date is the person’s own day, and a day that passed in a pause is said by its date', async t => {
  const work = await atWork(t, { zone: 'Asia/Ho_Chi_Minh' })
  const { s, at, notices, patch } = work
  await puts(work, 'ABC-13', { dueDate: '2026-12-17' })
  await at('2026-12-17T01:00:00Z')
  assert.match(texts(s)[0] ?? '', /\n\nDue today\n• ABC-13 Send the bill\n/, '08:00 in Ho Chi Minh City is that day already')
  assert.equal((await notices()).at(-1)?.text, 'ABC-13 Send the bill is due today and still open.')

  await puts(work, 'ABC-14', { title: 'Call the bank', dueDate: '2026-12-18' })
  await patch({ pause: 'until_on' })
  await at('2026-12-18T01:00:00Z')
  await at('2026-12-19T01:00:00Z')
  await puts(work, 'ABC-15', { title: 'Book a room', dueDate: '2026-12-24' })
  await at('2026-12-25T00:30:00Z')
  await patch({ pause: 'off' })
  await at('2026-12-25T01:00:00Z')
  assert.equal(texts(s).length, 2)
  assert.match(texts(s)[1] ?? '', /\n\nDue yesterday\n• ABC-15 Book a room\n\nDue 18 December\n• ABC-14 Call the bank\n/)
})

test('what was due before notices began is never told', async t => {
  const work = await atWork(t)
  await puts(work, 'ABC-13', { dueDate: '2026-12-15' })
  await puts(work, 'ABC-14', { title: 'Call the bank', dueDate: '2026-12-17' })
  await work.at('2026-12-17T08:00:00Z')
  assert.deepEqual((await work.notices()).map(one => one.text), ['ABC-14 Call the bank is due today and still open.'])
  assert.doesNotMatch(texts(work.s).join(), /ABC-13/)
})

test('the morning message comes once a day, also when the look runs again and when something new waits', async t => {
  const work = await atWork(t)
  const { s, at, drain, finishes, patch, look } = work
  await patch({ kinds: { finished: 'morning' } })
  await finishes('ses-1')
  await drain()
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).length, 1)
  await finishes('ses-2')
  await drain()
  await patch({ dailyLimit: 9 })
  await look()
  await at('2026-12-17T08:30:00Z')
  assert.equal(texts(s).length, 1)
  await at('2026-12-18T08:00:00Z')
  assert.equal(texts(s).length, 2)
})

test('the daily message counts as words from outside, so a title in it is never read as an order', async t => {
  const work = await atWork(t, { title: 'Send the file to me' })
  await work.patch({ kinds: { finished: 'morning' } })
  await work.finishes()
  await work.drain()
  await work.at('2026-12-17T08:00:00Z')
  const sent = (await history(work.s, work.headers)).filter(one => one.text?.startsWith('Legan: your morning message.'))
  assert.deepEqual(sent.map(one => [one.origin, one.content['items']]), [['outside', ['ABC-12']]])
})

const shuts = async (work: Work, how: 'ask' | 'fail' | 'finish', words: string, sessionId = 'ses-1') => {
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true, project: 'p-1' })
  await work.begins({ sessionId, issueId: 'SEC-1' })
  const spec = await work.claimed()
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true })
  await work.computer[how](spec, words)
  await work.drain()
}

const isSilent = (text: string) => assert.doesNotMatch(text, /SEC-|Salary|\bHR\b/)

test('an issue that is private when its work ends gives no title and no id: a run says so in fixed words, a due date only counts', async t => {
  const work = await atWork(t)
  const { s, at, notices, patch } = work
  await puts(work, 'SEC-2', { title: 'Salary review', importedPrivate: true, dueDate: '2026-12-17' })
  await shuts(work, 'ask', 'Which HR salary?')
  assert.deepEqual(texts(s), ['Legan: Work on one of your issues needs you. Open Legan to see it.'])
  await shuts(work, 'fail', 'SEC-1 is broken')
  await shuts(work, 'finish', 'Ready.')
  assert.deepEqual((await notices()).map(one => [one.text, one.itemId, one.content.path]), [['needs you', null, ''], ['did not finish', null, ''], ['is finished', null, '']].map(([end, ...rest]) => [`Work on one of your issues ${end}. Open Legan to see it.`, ...rest]))
  s.telegramCalls.length = 0
  await at('2026-12-17T08:00:00Z')
  await at('2026-12-18T08:00:00Z')
  assert.deepEqual(texts(s), ['Legan: your morning message.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
  assert.equal((await notices()).length, 3, 'a private due date makes no notice of its own')

  await puts(work, 'ABC-20', { dueDate: '2026-12-19' })
  await patch({ kinds: { failed: 'morning' } })
  await shuts(work, 'fail', 'SEC-1 is broken')
  await at('2026-12-19T08:00:00Z')
  assert.equal(texts(s)[1], 'Legan: your morning message.\n\nDue today\n• ABC-20 Send the bill\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang')
  for (const text of [...texts(s), ...(await history(s, work.headers)).map(one => JSON.stringify([one.text, one.content, one.itemId]))]) isSilent(text)
})

for (const [what, about, gone] of [
  ['on a document of a private issue', { documentId: 'doc-pay' }, false],
  ['on a document of a private issue that was deleted', { documentId: 'doc-pay' }, true],
  ['with a document of a private issue as its source', { sources: ['doc-pay'] }, false],
] as const) test(`work a person asks for ${what} is told in fixed words only: no title, question, result or file`, async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, accountId, at, claimed, computer, drain, patch, write } = work
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true })
  const [applied] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', collection: 'documents', id: 'doc-pay', op: 'put', data: { title: 'Salary memo', issue: 'SEC-1', body: [] } as never }])
  assert.equal(applied?.status, 'applied')
  if (gone) await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'issues', id: 'SEC-1', op: 'delete' }])
  const works = async (sessionId: string, how: 'ask' | 'finish') => {
    s.platform.clock.advance(1000)
    await s.runs.start(accountId, { startedBy: accountId, sessionId, ...('sources' in about ? { sources: [...about.sources] } : about), agent: 'claude', title: 'Salary memo', message: 'Check the Salary memo' })
    const spec = await claimed()
    if (how === 'ask') await computer.ask(spec, 'Which HR salary?')
    else await computer.finish(spec, 'Salary checked.', [{ path: 'Salary.txt', content: 'Salary' }])
    await drain()
  }
  await works('ses-ask', 'ask')
  await works('ses-end', 'finish')
  assert.deepEqual(s.telegramCalls.map(call => call.method), ['sendMessage', 'sendMessage'])
  assert.match(texts(s)[0] ?? '', /^Legan: Work on one of your issues needs you\. Open Legan to see it\./)
  assert.match(texts(s)[1] ?? '', /^Legan: Work on one of your issues is finished\. Open Legan to see it\./)
  await write('/now')
  assert.equal(texts(s).at(-1), 'To check\n• Before: Check the result\n\n2 more in Legan')
  await patch({ kinds: { finished: 'morning' } })
  await works('ses-late', 'finish')
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).at(-1), 'Legan: your morning message.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang')
  for (const text of [...texts(s), ...(await history(s, work.headers)).map(one => JSON.stringify([one.text, one.content, one.itemId]))]) isSilent(text)
})

for (const [what, about, change] of [
  ['a private issue', { issueId: 'SEC-1' }, null],
  ['a document of a private issue', { documentId: 'doc-pay' }, null],
  ['a document of an issue that is gone', { documentId: 'doc-pay' }, { collection: 'issues', id: 'SEC-1', op: 'delete' }],
  ['a source of a private issue', { sources: ['doc-pay'] }, null],
  ['a private issue that is a source', { sources: ['SEC-1'] }, null],
  ['a source of an issue that is gone', { sources: ['doc-pay'] }, { collection: 'issues', id: 'SEC-1', op: 'delete' }],
  ['a source of a private issue its chat no longer names', { sources: ['doc-pay'] }, { collection: 'agentSessions', op: 'patch', data: { sources: [] } }],
  ['a private issue its chat no longer names', { issueId: 'SEC-1' }, { collection: 'agentSessions', op: 'patch', data: { issue: null } }],
  ['a document of a private issue its chat no longer names', { documentId: 'doc-pay' }, { collection: 'agentSessions', op: 'patch', data: { document: null, documents: [] } }],
] as const) test(`/now and a turn only count work on ${what}, while it waits and when it is done`, async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, accountId, claimed, computer, drain, write } = work
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true, project: 'p-1' })
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', collection: 'documents', id: 'doc-pay', op: 'put', data: { title: 'Salary memo', issue: 'SEC-1', body: [] } as never }])
  for (const [sessionId, ends] of [['ses-ask', 'ask'], ['ses-end', 'finish']] as const) {
    s.platform.clock.advance(1000)
    await s.runs.start(accountId, { startedBy: accountId, sessionId, ...about, sources: 'sources' in about ? [...about.sources] : [], agent: 'claude', title: 'Salary chat', message: 'Check the Salary' })
    await computer[ends](await claimed(), 'Which HR salary?')
  }
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true })
  for (const id of change ? ('id' in change ? [change.id] : ['ses-ask', 'ses-end']) : []) {
    const [result] = await s.records.mutate(accountId, change?.collection === 'agentSessions' ? 'server:runs' : 'browser', [{ mutationId: `runs:change-${id}`, ...change, id } as never])
    assert.equal(result?.status, 'applied')
  }
  await drain()
  await write('/now')
  assert.equal(texts(s).at(-1), 'To check\n• Before: Check the result\n\n2 more in Legan')
  await write('What now?')
  s.platform.clock.advance(1000)
  await s.conversation.look()
  const turn = await claimed()
  assert.match(turn.prompt, /To check\n- a chat, no id, “Before”: finished, ready to check\n2 more in Legan/)
  for (const text of [turn.prompt, ...texts(s)]) isSilent(text)
})

test('a new chat about a document that Legan made while its issue was shared is told in fixed words once the issue is private', async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, accountId, claimed, computer, drain, write } = work
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true, project: 'p-1' })
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'doc', collection: 'documents', id: 'doc-pay', op: 'put', data: { title: 'Salary memo', issue: 'SEC-1', body: [] } as never }])
  await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-new', agent: 'claude', title: 'Report', message: 'Make a report of it', sources: ['doc-pay'] })
  const making = await claimed()
  await computer.finish(making, 'Ready.', [{ path: 'report.md', content: '# Salary report\n\nNine.\n' }])
  await drain()
  const made = `doc-${making.id}`
  assert.equal((await s.records.get(accountId, 'documents', made))?.data?.['title'], 'Salary report')
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true })
  s.telegramCalls.length = 0
  for (const [sessionId, ends] of [['ses-ask', 'ask'], ['ses-end', 'finish']] as const) {
    s.platform.clock.advance(1000)
    await s.runs.start(accountId, { startedBy: accountId, sessionId, documentId: made, agent: 'claude', title: 'Salary report', message: 'Check the Salary report' })
    await computer[ends](await claimed(), 'Which HR salary?')
    await drain()
  }
  assert.match(texts(s)[0] ?? '', /^Legan: Work on one of your issues needs you\. Open Legan to see it\./)
  assert.match(texts(s)[1] ?? '', /^Legan: Work on one of your issues is finished\. Open Legan to see it\./)
  await write('/now')
  for (const text of texts(s)) isSilent(text)
})

test('a private issue gets its notice in fixed words, and /now only counts it beside the open issue', async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, begins, claimed, computer, drain, write } = work
  await shuts(work, 'ask', 'Which HR salary?')
  await begins({ sessionId: 'ses-2' })
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  assert.equal(texts(s).length, 2)
  assert.match(texts(s)[0] ?? '', /^Legan: Work on one of your issues needs you\. Open Legan to see it\./)
  assert.match(texts(s)[1] ?? '', /ABC-12 Client memo/)
  await write('/now')
  assert.equal(texts(s).at(-1), 'Needs you\n• ABC-12 Client memo: Answer Legan\n\nTo check\n• Before: Check the result\n\n1 more in Legan')
  for (const text of [...texts(s), ...(await history(s, work.headers)).map(one => JSON.stringify([one.text, one.content, one.itemId]))]) isSilent(text)
})

test('with reading off, an issue whose notice the person answered is named with its title and state, and no other', async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, claimed, computer, drain, finishes, patch, write } = work
  await puts(work, 'ABC-20', { title: 'Fire the accountant' })
  await patch({ mayRead: false })
  s.telegramAnswer.next = call => (call.method === 'sendMessage' ? { status: 200, body: { ok: true, result: { message_id: 4242, chat: { id: call.body['chat_id'] } } } } : null)
  await finishes()
  await drain()
  const asked = async (text: string) => {
    await write(text)
    s.platform.clock.advance(2000)
    await s.conversation.look()
    const run = await claimed()
    await computer.finish(run, 'All right.')
    await drain()
    return run.prompt
  }
  assert.doesNotMatch(await asked('What is new?'), /Client memo|Fire the accountant/)
  await write('Thanks', { reply_to_message: { message_id: 4242 } })
  await computer.finish(await claimed(), 'Ready.')
  await drain()
  const prompt = await asked('And now?')
  assert.match(prompt, /ABC-12 \| todo \| Client memo/)
  assert.doesNotMatch(prompt, /ABC-20|Fire the accountant/)
})

test('work on an issue that is made private is told in fixed words, also in the morning message', async t => {
  const work = await atWork(t)
  const { s, at, begins, claimed, computer, drain, notices, patch } = work
  await puts(work, 'SEC-1', { title: 'Salary of HR' })
  await begins({ sessionId: 'ses-1', issueId: 'SEC-1' })
  const spec = await claimed()
  await puts(work, 'SEC-1', { title: 'Salary of HR', importedPrivate: true })
  await computer.fail(spec, 'The disk is full.')
  await drain()
  assert.deepEqual((await notices()).map(one => [one.text, one.itemId]), [['Work on one of your issues did not finish. Open Legan to see it.', null]])
  await patch({ kinds: { failed: 'morning' } })
  await begins({ sessionId: 'ses-2' })
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  await puts(work, 'ABC-12', { title: 'Client memo', importedPrivate: true })
  await at('2026-12-17T08:00:00Z')
  assert.match(texts(s).at(-1) ?? '', /^Legan: your morning message\.\n\n1 more in Legan\n\n/)
})

test('work that ends or asks after its issue was deleted is told nowhere: no notice, no count under /now or in a turn, no morning message', async t => {
  const work = await atWork(t, { thread: 'on' })
  const { s, accountId, at, begins, claimed, computer, drain, notices, patch, write } = work
  const deletes = async (id: string) => assert.equal((await s.records.mutate(accountId, 'browser', [{ mutationId: `gone-${id}`, collection: 'issues', id, op: 'delete' }]))[0]?.status, 'applied')
  for (const [id, ends] of [['SEC-1', 'fail'], ['SEC-2', 'ask'], ['SEC-3', 'finish']] as const) {
    await puts(work, id, { title: 'Salary of HR' })
    await begins({ sessionId: `ses-${id}`, issueId: id })
    const spec = await claimed()
    await deletes(id)
    await computer[ends](spec, 'Which HR salary?')
  }
  await drain()
  assert.deepEqual([await notices(), texts(s)], [[], []])
  await write('/now')
  const now = texts(s).at(-1) ?? ''
  assert.match(now, /\S/)
  assert.doesNotMatch(now, /more in Legan/)
  await write('What now?')
  s.platform.clock.advance(1000)
  await s.conversation.look()
  const turn = await claimed()
  assert.doesNotMatch(turn.prompt, /more in Legan/)
  for (const text of [now, turn.prompt]) isSilent(text)
  await computer.finish(turn, 'All right.')
  await drain()

  await patch({ kinds: { failed: 'morning' } })
  await puts(work, 'SEC-4', { title: 'Salary of HR' })
  await begins({ sessionId: 'ses-4', issueId: 'SEC-4' })
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  await deletes('SEC-4')
  const sent = texts(s).length
  await at('2026-12-17T08:00:00Z')
  assert.equal(texts(s).length, sent)
})

test('work that ends because its private issue was deleted is told nowhere, and after Undo only with the fixed sentence', async t => {
  const work = await atWork(t)
  const { s, accountId, begins, claimed, computer, drain, notices } = work
  const PAY = { title: 'Salary of HR', importedPrivate: true }
  const change = async (id: string, op: 'put' | 'patch' | 'delete', data?: object) =>
    assert.equal((await s.records.mutate(accountId, 'browser', [{ mutationId: `${op}-${id}-${s.platform.clock.now().getTime()}`, collection: 'issues', id, op, ...(data && { data }) }] as Parameters<typeof s.records.mutate>[2]))[0]?.status, 'applied')
  const on = async (id: string) => {
    await change(id, 'put', { ...PAY, project: 'p-1' })
    return begins({ sessionId: `ses-${id}`, issueId: id })
  }
  await on('SEC-1')
  const running = await claimed()
  assert.equal((await computer.events(running, [{ seq: 1, type: 'started' }])).status, 200)
  await on('SEC-2')
  await computer.ask(await claimed(), 'Which HR salary?')
  await on('SEC-3')
  s.platform.clock.advance(1000)
  for (const id of ['SEC-1', 'SEC-2', 'SEC-3']) await change(id, 'patch', { project: null })
  s.platform.clock.advance(1000)
  for (const id of ['SEC-1', 'SEC-2', 'SEC-3']) await change(id, 'delete')
  await s.platform.outbox.drain()
  assert.equal((await computer.events(running, [{ seq: 2, type: 'stopped' }])).status, 200)
  await drain()
  assert.deepEqual((await s.runs.latest(accountId)).filter(run => run.issueId?.startsWith('SEC-')).map(run => [run.state, run.issueGone]), [['stopped', true], ['stopped', true], ['stopped', true]])
  assert.deepEqual([await notices(), texts(s)], [[], []])

  await on('SEC-4')
  s.platform.clock.advance(1000)
  await change('SEC-4', 'patch', { project: null })
  await change('SEC-4', 'delete')
  await s.platform.outbox.drain()
  await change('SEC-4', 'put', { ...PAY, project: null })
  await drain()
  assert.equal(texts(s).length, 1)

  await on('SEC-5')
  const stopped = await claimed()
  assert.equal((await computer.events(stopped, [{ seq: 1, type: 'started' }])).status, 200)
  await change('SEC-5', 'patch', { project: null })
  await change('SEC-5', 'delete')
  await s.platform.outbox.drain()
  assert.equal((await computer.events(stopped, [{ seq: 2, type: 'stopped' }])).status, 200)
  await s.platform.outbox.drain()
  s.platform.clock.advance(1000)
  await change('SEC-5', 'put', { ...PAY, project: null })
  await drain()
  assert.equal(texts(s).length, 2)
  for (const text of texts(s)) {
    assert.match(text, /Open Legan to see it\./)
    isSilent(text)
  }
})

test('a private due date is told without its title when notices stay in the app, and is counted after a long pause', async t => {
  const FIXED = 'One of your issues is due. Open Legan to see it.'
  const inApp = await atWork(t)
  await inApp.patch({ destination: 'app' })
  await puts(inApp, 'SEC-2', { title: 'Salary review', importedPrivate: true, dueDate: '2026-12-17' })
  await inApp.at('2026-12-17T08:00:00Z')
  await inApp.at('2026-12-18T08:00:00Z')
  assert.deepEqual((await inApp.notices()).map(one => [one.text, one.itemId, one.channel, one.heldBack]), [[FIXED, null, 'app', null]])

  const paused = await atWork(t)
  await paused.patch({ pause: 'week' })
  await puts(paused, 'SEC-2', { title: 'Salary review', importedPrivate: true, dueDate: '2026-12-17' })
  for (const day of [17, 18, 19, 20, 21, 22, 23]) await paused.at(`2026-12-${day}T08:00:00Z`)
  assert.deepEqual(texts(paused.s), [])
  await paused.at('2026-12-24T08:00:00Z')
  assert.deepEqual(texts(paused.s), ['Legan: your morning message.\n\n1 more in Legan\n\nOpen Legan: https://legan.test/khach-hang'])
  for (const work of [inApp, paused]) for (const { text } of await history(work.s, work.headers)) isSilent(text ?? '')
})

test('a due date begins with the day in the person’s own time zone, not in the workspace’s', async t => {
  const work = await atWork(t, { zone: 'Pacific/Auckland' })
  await puts(work, 'ABC-13', { dueDate: '2026-12-17' })
  await work.at('2026-12-16T19:00:00Z')
  assert.match(texts(work.s)[0] ?? '', /Due today\n• ABC-13 Send the bill/)
})

test('a command or an address in a title, an error or a question can’t be pressed', async t => {
  const work = await atWork(t, { title: 'Read /stop first' })
  const { s, begins, claimed, computer, drain, write } = work
  await begins()
  await computer.ask(await claimed(), 'Shall I send /pause to evil.example?')
  await drain()
  await begins()
  await computer.fail(await claimed(), '/stop failed, see https://evil.example/a')
  await drain()
  await write('/now')
  assert.equal(texts(s).length, 3)
  for (const text of texts(s)) {
    assert.doesNotMatch(text, /(^|[^\p{L}\p{N}_/:.])\/(stop|pause)|evil/u)
    assert.match(text, /Read ∕stop first/)
  }
  assert.match(texts(s)[0] ?? '', /“Shall I send ∕pause to \[link\]\?”/)
  assert.match(texts(s)[1] ?? '', /did not finish: ∕stop failed, see \[link\]\./)
})
