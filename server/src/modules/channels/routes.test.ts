import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BOT_NAME, BOT_TOKEN, fixture, linkBot, OTHER_TOKEN, postTo, postUpdate, privateMessage, sendEmail, setup, signIn, startCodeOf, webhookOf, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')

const call = (s: Setup, path: string, headers: Record<string, string>, method = 'GET', body?: unknown) =>
  s.app.request(`/api/channels${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

test('browser routes need a session', async t => {
  const s = await setup(t)
  assert.equal((await s.app.request('/api/channels')).status, 401)
})

test('the sign-in address is allowed from the start, and stays removed once removed', async t => {
  const s = await setup(t)
  const { headers } = await signIn(s, 'an@khachhang.vn')
  const res = await call(s, '', headers)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), {
    email: { available: true, address: 'task@in.legan.app', senders: [{ address: 'an@khachhang.vn', status: 'allowed' }] },
    telegram: { available: true, bot: null },
  })
  assert.equal((await call(s, '/email/senders/an%40khachhang.vn', headers, 'DELETE')).status, 204)
  assert.deepEqual(((await (await call(s, '', headers)).json()) as { email: { senders: unknown[] } }).email.senders, [])
  const held = await sendEmail(s, NEW)
  assert.deepEqual(await held.json(), { ok: true, duplicate: false, status: 'held', reason: 'unknown_sender' })
})

test('the first email from a sign-in address is trusted without opening settings', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  assert.equal((await sendEmail(s, NEW)).status, 202)
  assert.equal((await s.handle.claimNextInbound())?.accountId, accountId)
})

test('adding an address shows its verify address once, and another account cannot touch it', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  const b = await signIn(s, 'b@example.com')
  const added = await call(s, '/email/senders', a.headers, 'POST', { address: 'Work@Example.com' })
  assert.equal(added.status, 201)
  const { sender } = (await added.json()) as { sender: { address: string; status: string; verifyAddress: string } }
  assert.equal(sender.address, 'work@example.com')
  assert.equal(sender.status, 'pending')
  assert.match(sender.verifyAddress, /^task\+v-[a-z2-7]{16}@in\.legan\.app$/)
  const listed = (await (await call(s, '', a.headers)).json()) as { email: { senders: Array<Record<string, string>> } }
  assert.equal(listed.email.senders.find(x => x['address'] === 'work@example.com')?.['verifyAddress'], undefined)

  const bView = (await (await call(s, '', b.headers)).json()) as { email: { senders: Array<{ address: string }> } }
  assert.deepEqual(bView.email.senders.map(x => x.address), ['b@example.com'])
  const foreign = await call(s, '/email/senders/work%40example.com', b.headers, 'DELETE')
  assert.equal(foreign.status, 404)
  assert.equal(((await foreign.json()) as { error: { code: string } }).error.code, 'not_found')

  const bad = await call(s, '/email/senders', a.headers, 'POST', { address: 'two@a.com, three@b.com' })
  assert.equal(bad.status, 400)
  assert.equal((await call(s, '/email/senders', { ...a.headers, origin: 'https://evil.example' }, 'POST', { address: 'x@example.com' })).status, 403)
})

const errorOf = async (res: Response) => ({ status: res.status, code: ((await res.json()) as { error: { code: string } }).error.code })

test('connecting a bot from the browser answers its Start link; Start links the chat; disconnect answers 404 the second time', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  const made = await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })
  assert.equal(made.status, 201)
  const { bot } = (await made.json()) as { bot: { username: string; connectedAt: string; linked: null; startUrl: string } }
  assert.deepEqual(Object.keys(bot).toSorted(), ['connectedAt', 'linked', 'startUrl', 'username'])
  assert.equal(bot.username, BOT_NAME)
  const listed = (await (await call(s, '', a.headers)).json()) as { telegram: unknown }
  assert.deepEqual(listed.telegram, { available: true, bot })

  const hook = webhookOf(s)
  const telegramLike = await s.app.request(hook.path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret }, body: JSON.stringify(privateMessage({ id: 42, username: 'an' }, { text: `/start ${startCodeOf(bot.startUrl)}` })) })
  assert.equal(telegramLike.status, 200, 'Telegram sends no cookie and no Origin')
  const state = (await (await call(s, '', a.headers)).json()) as { telegram: { bot: { linked: { username: string } | null; startUrl: string | null } } }
  assert.equal(state.telegram.bot.linked?.username, 'an')
  assert.equal(state.telegram.bot.startUrl, null)

  assert.equal((await call(s, '/telegram/bot', a.headers, 'DELETE')).status, 204)
  assert.equal((await call(s, '/telegram/bot', a.headers, 'DELETE')).status, 404)
  assert.equal((await postTo(s, hook, privateMessage({ id: 42 }, { text: 'late' }))).status, 404)
})

test('the browser gets an error it can act on for each way connecting fails', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  const b = await signIn(s, 'b@example.com')
  assert.deepEqual(await errorOf(await call(s, '/telegram/bot', a.headers, 'POST', { token: 'not a token' })), { status: 400, code: 'token_invalid' })
  s.rejected.add(OTHER_TOKEN)
  assert.deepEqual(await errorOf(await call(s, '/telegram/bot', a.headers, 'POST', { token: OTHER_TOKEN })), { status: 400, code: 'token_rejected' })
  s.telegramAnswer.next = () => ({ status: 502, body: { ok: false, error_code: 502, description: 'Bad Gateway' } })
  assert.deepEqual(await errorOf(await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })), { status: 503, code: 'telegram_unreachable' })
  assert.equal((await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })).status, 201)
  assert.deepEqual(await errorOf(await call(s, '/telegram/bot', b.headers, 'POST', { token: BOT_TOKEN })), { status: 409, code: 'bot_taken' })
  assert.equal((await call(s, '/telegram/bot', b.headers, 'DELETE')).status, 404)
  assert.equal((await call(s, '/telegram/bot', { ...a.headers, origin: 'https://evil.example' }, 'POST', { token: BOT_TOKEN })).status, 403)
  assert.equal((await s.app.request('/api/channels/telegram/bot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: BOT_TOKEN }) })).status, 401)
  const text = JSON.stringify(s.platform.logs)
  for (const token of [BOT_TOKEN, OTHER_TOKEN]) assert.equal(text.includes(token.split(':')[1] ?? ''), false)
  await postUpdate(s, privateMessage({ id: 42 }, { text: 'hi' }))
})

test('with no channel settings the browser sees both channels as not available', async t => {
  const s = await setup(t, { email: false, telegram: false })
  const a = await signIn(s, 'a@example.com')
  assert.deepEqual(await (await call(s, '', a.headers)).json(), { email: { available: false }, telegram: { available: false } })
  const add = await call(s, '/email/senders', a.headers, 'POST', { address: 'x@example.com' })
  assert.equal(add.status, 404)
  assert.equal(((await add.json()) as { error: { code: string } }).error.code, 'channel_unavailable')
  assert.deepEqual(await errorOf(await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })), { status: 404, code: 'channel_unavailable' })
})

const pointsOf = async (s: Setup, headers: Record<string, string>) => ((await (await call(s, '/telegram/bot/points', headers)).json()) as { points: string }).points
const looksAt = (s: Setup) => s.telegramCalls.filter(one => one.method === 'getWebhookInfo').map(one => one.token)
const AWAY = '/their/own/address'

for (const where of ['another service', 'nowhere']) test(`a bot that points to ${where} is told apart until it is connected again, and Legan does not take it back`, async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })
  assert.equal(await pointsOf(s, a.headers), 'here')
  if (where === 'nowhere') s.webhooks.delete(BOT_TOKEN)
  else s.webhooks.set(BOT_TOKEN, { path: AWAY, secret: 'theirs' })
  assert.equal(await pointsOf(s, a.headers), 'here', 'an answer is kept for a minute')
  assert.equal(looksAt(s).length, 1)
  s.platform.clock.advance(60_000)
  const res = await call(s, '/telegram/bot/points', a.headers)
  assert.deepEqual(await res.json(), { points: 'elsewhere' })
  assert.equal(s.telegramCalls.filter(one => one.method === 'setWebhook').length, 1)
  assert.equal(s.webhooks.get(BOT_TOKEN)?.path, where === 'nowhere' ? undefined : AWAY)
  assert.equal(JSON.stringify(s.platform.logs).includes(AWAY), false)
  await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })
  assert.equal(await pointsOf(s, a.headers), 'here', 'the earlier answer does not outlive the earlier connection')
})

test('when Telegram refuses or does not answer, where the bot points is unknown, and the token stays out of the answer and the log', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })
  s.telegramAnswer.next = () => ({ status: 502, body: null })
  assert.equal(await pointsOf(s, a.headers), 'unknown')
  s.platform.clock.advance(60_000)
  s.telegramAnswer.next = () => 'hang'
  const asked = performance.now()
  assert.equal(await pointsOf(s, a.headers), 'unknown')
  assert.ok(performance.now() - asked < 8000, 'it gives up long before connecting would')
  assert.equal(s.platform.logs.filter(line => line['event'] === 'channels.telegram_look_failed').length, 2)
  assert.equal(JSON.stringify(s.platform.logs).includes(BOT_TOKEN), false)
})

test('an account learns only where its own bot points', async t => {
  const s = await setup(t)
  const [a, b] = [await signIn(s, 'a@example.com'), await signIn(s, 'b@example.com')]
  await call(s, '/telegram/bot', a.headers, 'POST', { token: BOT_TOKEN })
  s.webhooks.set(BOT_TOKEN, { path: AWAY, secret: 'theirs' })
  assert.equal(await pointsOf(s, b.headers), 'unknown')
  assert.deepEqual(looksAt(s), [])
  await call(s, '/telegram/bot', b.headers, 'POST', { token: OTHER_TOKEN })
  assert.deepEqual([await pointsOf(s, a.headers), await pointsOf(s, b.headers)], ['elsewhere', 'here'])
  assert.deepEqual(looksAt(s), [BOT_TOKEN, OTHER_TOKEN])
  assert.equal((await s.app.request('/api/channels/telegram/bot/points')).status, 401)
})

for (const status of [401, 404]) test(`a linked bot has to be connected again when its token no longer works (${status})`, async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  await linkBot(s, a.accountId, { id: 42 })
  assert.equal(await pointsOf(s, a.headers), 'here')
  s.platform.clock.advance(60_000)
  s.telegramAnswer.next = () => ({ status, body: { ok: false, error_code: status } })
  assert.equal(await pointsOf(s, a.headers), 'elsewhere')
  assert.equal(JSON.stringify(s.platform.logs).includes(BOT_TOKEN), false)
})
