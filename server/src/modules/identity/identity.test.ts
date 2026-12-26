import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hono } from 'hono'
import { HttpError, type Env, type MailMessage, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, testApp, type TestPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const notes: Module = {
  name: 'notes',
  migrations: NO_MIGRATIONS,
  start: (_platform, use) => {
    const { requireAccount } = use(identity)
    const notesByAccount = new Map<string, string[]>()
    return {
      routes(app) {
        app.post('/notes', async c => {
          const accountId = await requireAccount(c)
          const { text } = (await c.req.json()) as { text: string }
          notesByAccount.set(accountId, [...(notesByAccount.get(accountId) ?? []), text])
          return c.body(null, 204)
        })
        app.get('/notes', async c => c.json({ notes: notesByAccount.get(await requireAccount(c)) ?? [] }))
        app.get('/notes/:owner', async c => {
          const accountId = await requireAccount(c)
          if (c.req.param('owner') !== accountId) throw new HttpError(404, 'not_found', 'Nothing is here.')
          return c.json({ notes: notesByAccount.get(accountId) ?? [] })
        })
      },
    }
  },
}

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([identity, notes])
  t.after(() => platform.close())
  return { app, platform }
}

const browser = { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' }
const post = (app: Hono<Env>, path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method: 'POST', headers: { ...browser, ...headers }, body: JSON.stringify(body) })
const start = (app: Hono<Env>, email: string, headers: Record<string, string> = {}) => post(app, '/api/auth/start', { email }, headers)

function lastMail(platform: TestPlatform, to: string) {
  const message = platform.mail.sent.findLast(sent => sent.to === to)
  assert.ok(message, `a mail went to ${to}`)
  const code = message.text.match(/^(\d{6})$/m)?.[1]
  const token = message.text.match(/\/login\?mail#token=([A-Za-z0-9_-]+)/)?.[1]
  assert.ok(code && token)
  return { message, code, token }
}

const cookieOf = (response: Response) => (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

function assertCleared(response: Response) {
  const [mark, session] = response.headers.getSetCookie()
  assert.match(mark ?? '', /^__Host-legan_signed_out=\d+; Max-Age=34560000; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
  assert.match(session ?? '', /^__Host-legan_session=;.*Max-Age=0/)
}

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code
}

function holdMail(platform: TestPlatform & { mail: { send(message: MailMessage): Promise<void> } }) {
  const send = platform.mail.send
  const reached = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<void>()
  platform.mail.send = async message => {
    platform.mail.send = send
    await send(message)
    reached.resolve()
    await answer.promise
  }
  return { reached: reached.promise, answer: () => answer.resolve(), fail: () => answer.reject(new Error('no answer in 10000 ms')) }
}

const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

test('the mail calls the code a sign-in code and the link a log-in, with the code alone on the line under its name', async t => {
  const { app, platform } = await setup(t)
  assert.equal((await start(app, 'ada@example.com')).status, 204)
  const { message, code, token } = lastMail(platform, 'ada@example.com')
  assert.equal(message.subject, 'Sign in to Legan')
  assert.deepEqual(message.text.split('\n'), [
    'Sign in to Legan', '', 'Your sign-in code:', code, '', 'Or log in with this link:', `${TEST_SITE_ORIGIN}/login?mail#token=${token}`, '',
    'The code and link work once and expire in 10 minutes.', 'Don’t share them. If you didn’t request this email, ignore it.',
  ])
  const [body = ''] = message.html?.match(/<body[\s\S]*<\/body>/) ?? []
  assert.deepEqual(body.replace(/<[^>]+>/g, '\n').split('\n').map(line => line.trim()).filter(Boolean), [
    'Legan', 'Your sign-in code', code, 'Log in', 'The code and link work once and expire in 10 minutes.', 'Don’t share them. If you didn’t request this email, ignore it.',
  ])
})

test('a code signs in, creates the account once, and sets a host-only session cookie', async t => {
  const { app, platform } = await setup(t)
  const res = await start(app, '  Ada@Example.COM ')
  assert.equal(res.status, 204)
  assert.equal(platform.mail.sent.length, 1)
  const { message, code, token } = lastMail(platform, 'ada@example.com')
  assert.ok(!message.subject.includes(code))
  assert.match(message.text, new RegExp(`^${TEST_SITE_ORIGIN}/login\\?mail#token=${token}$`, 'm'))
  assert.ok(message.html?.includes(code))
  assert.ok(message.html?.includes(`href="${TEST_SITE_ORIGIN}/login?mail#token=${token}"`))
  for (const body of [message.html ?? '', message.text]) assert.match(body, /expire in 10 minutes/)

  const verified = await post(app, '/api/auth/verify', { email: 'ada@example.com', code })
  assert.equal(verified.status, 200)
  const { account } = (await verified.json()) as { account: { id: string; email: string } }
  assert.match(account.id, /^acct_/)
  assert.equal(account.email, 'ada@example.com')
  const setCookie = verified.headers.get('set-cookie') ?? ''
  assert.match(setCookie, /^__Host-legan_session=[A-Za-z0-9_-]{43};/)
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${(400 * DAY) / 1000}`]) assert.ok(setCookie.includes(part), part)
  assert.ok(!/Domain=/i.test(setCookie))

  const session = await app.request('/api/auth/session', { headers: { cookie: cookieOf(verified) } })
  assert.equal(session.status, 200)
  assert.deepEqual(await session.json(), { account, workspace: null })

  platform.clock.advance(MINUTE)
  const again = await testSignIn(app, platform, 'ADA@example.com')
  assert.equal(again.accountId, account.id)
  const rows = await platform.db.query(`select count(*)::int as n from identity_accounts`)
  assert.equal(rows.rows[0]?.['n'], 1)
})

test('the link token signs in once', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'link@example.com')
  const { token, code } = lastMail(platform, 'link@example.com')
  const first = await post(app, '/api/auth/verify', { token })
  assert.equal(first.status, 200)
  assert.match(cookieOf(first), /^__Host-legan_session=/)
  const second = await post(app, '/api/auth/verify', { token })
  assert.equal(second.status, 400)
  assert.equal(await errorCode(second), 'auth_code_invalid')
  const byCode = await post(app, '/api/auth/verify', { email: 'link@example.com', code })
  assert.equal(await errorCode(byCode), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: 'x'.repeat(43) })), 'auth_code_invalid')
})

test('opening a sign-in link says whose it is as often as it is opened, and only the press uses it', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'open@example.com')
  const { token } = lastMail(platform, 'open@example.com')
  for (let opened = 0; opened < 3; opened++) {
    const res = await post(app, '/api/auth/link', { token })
    assert.equal(res.status, 200)
    assert.deepEqual(res.headers.getSetCookie(), [])
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await res.json(), { email: 'open@example.com' })
  }
  for (const table of ['identity_accounts', 'identity_sessions']) assert.equal((await platform.db.query(`select 1 from ${table}`)).rowCount, 0, table)
  const pressed = await post(app, '/api/auth/verify', { token })
  assert.equal(pressed.status, 200)
  assert.equal(((await pressed.json()) as { account: { email: string } }).account.email, 'open@example.com')
})

test('an unknown, a used, a replaced and an expired link get the same answer when opened', async t => {
  const { app, platform } = await setup(t)
  const linkFor = async (email: string) => {
    assert.equal((await start(app, email)).status, 204)
    return lastMail(platform, email).token
  }
  const used = await linkFor('used@example.com')
  assert.equal((await post(app, '/api/auth/verify', { token: used })).status, 200)
  const replaced = await linkFor('replaced@example.com')
  platform.clock.advance(MINUTE)
  const expired = await linkFor('replaced@example.com')
  const answer = async (token: string) => {
    const res = await post(app, '/api/auth/link', { token })
    return { status: res.status, body: await res.json() }
  }
  const unknown = await answer('x'.repeat(43))
  assert.equal(unknown.status, 400)
  assert.equal((unknown.body as { error: { code: string } }).error.code, 'auth_code_invalid')
  assert.deepEqual(await answer(used), unknown)
  assert.deepEqual(await answer(replaced), unknown)
  assert.equal((await answer(expired)).status, 200)
  platform.clock.advance(10 * MINUTE)
  assert.deepEqual(await answer(expired), unknown)
})

test('a code is single use and its link dies with it', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'once@example.com')
  const { code, token } = lastMail(platform, 'once@example.com')
  assert.equal((await post(app, '/api/auth/verify', { email: 'once@example.com', code })).status, 200)
  const reused = await post(app, '/api/auth/verify', { email: 'once@example.com', code })
  assert.equal(reused.status, 400)
  assert.equal(await errorCode(reused), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token })), 'auth_code_invalid')
})

test('a code and link expire after 10 minutes', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'late@example.com')
  const { code, token } = lastMail(platform, 'late@example.com')
  platform.clock.advance(10 * MINUTE)
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { email: 'late@example.com', code })), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token })), 'auth_code_invalid')
})

test('five wrong codes close the code, the right one included, and the link in the email still signs in', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'guess@example.com')
  const { code, token } = lastMail(platform, 'guess@example.com')
  for (let i = 1; i <= 4; i++) {
    const res = await post(app, '/api/auth/verify', { email: 'guess@example.com', code: wrongCode(code) })
    assert.equal(res.status, 400)
    assert.equal(await errorCode(res), 'auth_code_invalid')
  }
  const fifth = await post(app, '/api/auth/verify', { email: 'guess@example.com', code: wrongCode(code) })
  assert.equal(fifth.status, 400)
  assert.equal(await errorCode(fifth), 'auth_too_many_tries')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { email: 'guess@example.com', code })), 'auth_too_many_tries')
  assert.equal((await post(app, '/api/auth/verify', { token })).status, 200)
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { email: 'guess@example.com', code })), 'auth_code_invalid')
})

test('one email allows five wrong codes, also when they are sent at once, and only a new email allows more', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'limit@example.com')
  const first = lastMail(platform, 'limit@example.com')
  const guess = async () => errorCode(await post(app, '/api/auth/verify', { email: 'limit@example.com', code: wrongCode(lastMail(platform, 'limit@example.com').code) }))
  const answers = await Promise.all(Array.from({ length: 12 }, guess))
  assert.equal(answers.filter(code => code === 'auth_code_invalid').length, 4)
  assert.equal(answers.filter(code => code === 'auth_too_many_tries').length, 8)
  platform.clock.advance(MINUTE)
  assert.equal((await start(app, 'limit@example.com')).status, 204)
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: first.token })), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/link', { token: first.token })), 'auth_code_invalid')
  assert.equal(await guess(), 'auth_code_invalid')
})

test('a malformed code is refused without spending a try', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'typo@example.com')
  const { code } = lastMail(platform, 'typo@example.com')
  for (let i = 0; i < 6; i++) assert.equal(await errorCode(await post(app, '/api/auth/verify', { email: 'typo@example.com', code: '12' })), 'auth_code_invalid')
  assert.equal((await post(app, '/api/auth/verify', { email: 'typo@example.com', code: ` ${code} ` })).status, 200)
})

test('a new start kills the earlier code and link', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'twice@example.com')
  const first = lastMail(platform, 'twice@example.com')
  platform.clock.advance(MINUTE)
  assert.equal((await start(app, 'twice@example.com')).status, 204)
  const second = lastMail(platform, 'twice@example.com')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: first.token })), 'auth_code_invalid')
  if (first.code !== second.code) assert.equal(await errorCode(await post(app, '/api/auth/verify', { email: 'twice@example.com', code: first.code })), 'auth_code_invalid')
  assert.equal((await post(app, '/api/auth/verify', { email: 'twice@example.com', code: second.code })).status, 200)
})

test('one address gets at most 1 email a minute and 5 an hour', async t => {
  const { app, platform } = await setup(t)
  assert.equal((await start(app, 'busy@example.com')).status, 204)
  platform.clock.advance(20_000)
  const early = await start(app, 'busy@example.com')
  assert.equal(early.status, 429)
  assert.equal(early.headers.get('retry-after'), '40')
  assert.equal(await errorCode(early), 'auth_rate_limited')
  assert.equal(platform.mail.sent.length, 1)

  for (let i = 0; i < 4; i++) {
    platform.clock.advance(MINUTE)
    assert.equal((await start(app, 'busy@example.com')).status, 204)
  }
  platform.clock.advance(MINUTE)
  const sixth = await start(app, 'busy@example.com')
  assert.equal(sixth.status, 429)
  assert.equal(sixth.headers.get('retry-after'), String((HOUR - 4 * MINUTE - 20_000 - MINUTE) / 1000))
  assert.equal(platform.mail.sent.length, 5)
  assert.equal((await start(app, 'other@example.com')).status, 204)

  platform.clock.advance(Number(sixth.headers.get('retry-after')) * 1000)
  assert.equal((await start(app, 'busy@example.com')).status, 204)
})

test('one client address gets at most 10 emails a minute and 50 an hour', async t => {
  const { app, platform } = await setup(t)
  const ip = { 'x-legan-client-ip': '203.0.113.7' }
  for (let i = 0; i < 10; i++) assert.equal((await start(app, `a${i}@example.com`, ip)).status, 204)
  const blocked = await start(app, 'a10@example.com', ip)
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.get('retry-after'), '60')
  assert.equal((await start(app, 'a10@example.com', { 'x-legan-client-ip': '203.0.113.8' })).status, 204)

  for (let round = 1; round < 5; round++) {
    platform.clock.advance(MINUTE)
    for (let i = 0; i < 10; i++) assert.equal((await start(app, `r${round}-${i}@example.com`, ip)).status, 204)
  }
  platform.clock.advance(MINUTE)
  const hourly = await start(app, 'late@example.com', ip)
  assert.equal(hourly.status, 429)
  assert.equal(hourly.headers.get('retry-after'), String((HOUR - 5 * MINUTE) / 1000))
  assert.ok(!JSON.stringify(platform.logs).includes('203.0.113.7'))
})

test('a failed send answers 503, opens no code, counts for the limits, and leaves the code before it working', async t => {
  const { app, platform } = await setup(t)
  const ip = { 'x-legan-client-ip': '203.0.113.9' }
  assert.equal((await start(app, 'down@example.com', ip)).status, 204)
  const before = lastMail(platform, 'down@example.com')
  platform.clock.advance(MINUTE)
  const held = holdMail(platform)
  const starting = start(app, 'down@example.com', ip)
  await held.reached
  held.fail()
  const failed = await starting
  assert.equal(failed.status, 503)
  assert.equal(await errorCode(failed), 'mail_failed')
  const unsent = lastMail(platform, 'down@example.com')
  assert.notEqual(unsent.token, before.token)
  assert.equal(await errorCode(await post(app, '/api/auth/link', { token: unsent.token })), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: unsent.token })), 'auth_code_invalid')

  const soon = await start(app, 'down@example.com', ip)
  assert.equal(soon.status, 429)
  assert.equal(soon.headers.get('retry-after'), '60')
  for (let i = 0; i < 9; i++) assert.equal((await start(app, `down${i}@example.com`, ip)).status, 204)
  assert.equal((await start(app, 'down9@example.com', ip)).status, 429)

  assert.equal((await post(app, '/api/auth/verify', { email: 'down@example.com', code: before.code })).status, 200)
  platform.clock.advance(MINUTE)
  assert.equal((await start(app, 'down@example.com', ip)).status, 204)
})

test('until its email is sent, a new code is not checked: wrong codes spend the tries of the code before it, and the new one gets all five', async t => {
  const { app, platform } = await setup(t)
  const to = 'held@example.com'
  await start(app, to)
  const before = lastMail(platform, to)
  platform.clock.advance(MINUTE)
  const held = holdMail(platform)
  const starting = start(app, to)
  await held.reached
  const next = lastMail(platform, to)
  const neither = Array.from({ length: 3 }, (_, i) => String(i).padStart(6, '0')).find(code => code !== before.code && code !== next.code) ?? ''
  assert.equal(await errorCode(await post(app, '/api/auth/link', { token: next.token })), 'auth_code_invalid')
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: next.token })), 'auth_code_invalid')
  const guess = async () => errorCode(await post(app, '/api/auth/verify', { email: to, code: neither }))
  for (let i = 0; i < 4; i++) assert.equal(await guess(), 'auth_code_invalid')
  assert.equal(await guess(), 'auth_too_many_tries')
  held.answer()
  assert.equal((await starting).status, 204)

  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: before.token })), 'auth_code_invalid')
  for (let i = 0; i < 4; i++) assert.equal(await guess(), 'auth_code_invalid')
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: next.code })).status, 200)
})

test('the code before still signs in while the next email is being sent', async t => {
  const { app, platform } = await setup(t)
  const to = 'waiting@example.com'
  await start(app, to)
  const before = lastMail(platform, to)
  platform.clock.advance(MINUTE)
  const held = holdMail(platform)
  const starting = start(app, to)
  await held.reached
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: before.code })).status, 200)
  held.answer()
  assert.equal((await starting).status, 204)
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: lastMail(platform, to).code })).status, 200)
})

test('an email whose answer comes after a newer one was sent opens nothing, and the newer one keeps working', async t => {
  const { app, platform } = await setup(t)
  const to = 'order@example.com'
  const held = holdMail(platform)
  const slow = start(app, to)
  await held.reached
  const older = lastMail(platform, to)
  platform.clock.advance(MINUTE)
  assert.equal((await start(app, to)).status, 204)
  const newer = lastMail(platform, to)
  held.answer()
  assert.equal((await slow).status, 204)
  assert.equal(await errorCode(await post(app, '/api/auth/verify', { token: older.token })), 'auth_code_invalid')
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: newer.code })).status, 200)
})

test('an email whose answer comes after a newer one failed still opens its code', async t => {
  const { app, platform } = await setup(t)
  const to = 'slow@example.com'
  const slow = holdMail(platform)
  const starting = start(app, to)
  await slow.reached
  const older = lastMail(platform, to)
  platform.clock.advance(MINUTE)
  const failing = holdMail(platform)
  const newer = start(app, to)
  await failing.reached
  failing.fail()
  assert.equal((await newer).status, 503)
  slow.answer()
  assert.equal((await starting).status, 204)
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: older.code })).status, 200)
})

test('a clean-up that fails is logged, and the email is sent and its code works', async t => {
  const { app, platform } = await setup(t)
  const to = 'tidy@example.com'
  await platform.db.query(`create function refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'no delete'; end $$`)
  await platform.db.query(`create trigger refuse_delete before delete on identity_sign_ins for each statement execute function refuse_delete()`)
  assert.equal((await start(app, to)).status, 204)
  assert.ok(platform.logs.some(line => line['event'] === 'identity.clean_up_failed'))
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: lastMail(platform, to).code })).status, 200)
})

test('two starts for one address at the same moment send one email, and its code works', async t => {
  const { app, platform } = await setup(t)
  const to = 'both@example.com'
  const answers = await Promise.all([start(app, to), start(app, to)])
  assert.deepEqual(answers.map(res => res.status).toSorted(), [204, 429])
  assert.equal(platform.mail.sent.length, 1)
  assert.equal((await post(app, '/api/auth/verify', { email: to, code: lastMail(platform, to).code })).status, 200)
})

test('a refused start writes nothing, and the next one that is sent cleans up', async t => {
  const { app, platform } = await setup(t)
  const { accountId } = await testSignIn(app, platform, 'old@example.com')
  await platform.db.query(`update identity_sign_ins set created_at = created_at - interval '2 days'`)
  await platform.db.query(`update identity_sessions set expires_at = created_at`)
  await platform.db.query(
    `insert into identity_handovers (token_hash, account_id, source_hash, target, challenge, created_at, expires_at)
     select '\\x01', account_id, token_hash, 'task', '\\x02', created_at, created_at from identity_sessions where account_id = $1`,
    [accountId],
  )
  const tables = ['identity_sign_ins', 'identity_sessions', 'identity_handovers']
  const stored = async () => Promise.all(tables.map(async table => (await platform.db.query(`select xmin::text, * from ${table} order by created_at`)).rows))
  const ip = { 'x-legan-client-ip': '203.0.113.10' }
  const now = platform.clock.now()
  await platform.db.query(
    `insert into identity_sign_ins (id, email, code_hash, token_hash, created_at, expires_at) values ('signin_recent', 'again@example.com', '\\x01', '\\x02', $1, $2)`,
    [now, new Date(now.getTime() + MINUTE)],
  )
  const before = await stored()
  assert.deepEqual(before.map(rows => rows.length), [2, 1, 1])
  assert.equal((await start(app, 'again@example.com', ip)).status, 429)
  assert.deepEqual(await stored(), before)
  assert.equal((await start(app, 'fresh@example.com', ip)).status, 204)
  assert.deepEqual((await stored()).map(rows => rows.length), [2, 0, 0])
})

test('sign-out ends the session at once and clears the cookie', async t => {
  const { app, platform } = await setup(t)
  const { headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/session', { headers })).status, 200)
  const out = await app.request('/api/auth/sign-out', { method: 'POST', headers })
  assert.equal(out.status, 204)
  assertCleared(out)
  const after = await app.request('/api/auth/session', { headers })
  assert.equal(after.status, 401)
  assert.equal(await errorCode(after), 'unauthenticated')
  assert.equal((await app.request('/api/notes', { headers })).status, 401)
})

test('a sign-out from a page of another person is refused, and the session goes on', async t => {
  const { app, platform } = await setup(t)
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  const out = (headers: Record<string, string>) => app.request('/api/auth/sign-out', { method: 'POST', headers })
  const open = async () => (await app.request('/api/auth/session', { headers: b.headers })).status
  const refused = await out({ ...b.headers, 'x-legan-account': a.accountId })
  assert.equal(refused.status, 409)
  assert.equal(refused.headers.get('set-cookie'), null)
  assert.equal(await errorCode(refused), 'another_account')
  assert.equal(await open(), 200)
  assert.equal((await out({ ...b.headers, 'x-legan-account': b.accountId })).status, 204)
  assert.equal(await open(), 401)
  const late = await out({ ...b.headers, 'x-legan-account': a.accountId })
  assert.equal(late.status, 204)
  assertCleared(late)
})

test('the sign-in link opens the address that asked for it, and never one that is not ours', async t => {
  const { app, platform } = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN })
  t.after(() => platform.close())
  const linkFor = async (email: string, headers: Record<string, string>) => {
    assert.equal((await app.request('/api/auth/start', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email }) })).status, 204)
    const { message } = lastMail(platform, email)
    const [link] = message.text.match(/https?:\/\/\S+/) ?? []
    assert.ok(link && message.html?.includes(`href="${link}"`))
    return link.split('/login?mail#token=')[0]
  }
  assert.equal(await linkFor('a@example.com', { origin: TEST_SITE_ORIGIN }), TEST_SITE_ORIGIN)
  assert.equal(await linkFor('b@example.com', { origin: TEST_TASK_ORIGIN }), TEST_TASK_ORIGIN)
  assert.equal(await linkFor('c@example.com', {}), TEST_TASK_ORIGIN)
  assert.equal(await linkFor('d@example.com', { origin: 'https://evil.example', authorization: 'Bearer x', host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-legan-origin': 'https://evil.example' }), TEST_TASK_ORIGIN)
  assert.equal(await linkFor('e@example.com', { origin: TEST_TASK_ORIGIN, 'x-legan-origin': TEST_SITE_ORIGIN }), TEST_TASK_ORIGIN)
})

test('behind the edge, the sign-in link opens the address the Worker names, and an older Worker still gets a right one', async t => {
  const edgeSecret = 'edge-secret-0123456789-abcdefghijkl'
  const { app, platform } = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN, edgeSecret })
  t.after(() => platform.close())
  const linkFor = async (email: string, headers: Record<string, string>) => {
    assert.equal((await start(app, email, { 'x-legan-edge': edgeSecret, 'x-forwarded-host': 'legan-api.up.railway.app', ...headers })).status, 204)
    return lastMail(platform, email).message.text.match(/(https?:\/\/\S+)\/login\?mail#token=/)?.[1]
  }
  for (const [i, origin] of [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN].entries()) {
    assert.equal(await linkFor(`named-${i}@example.com`, { origin, 'x-legan-origin': origin }), origin)
    assert.equal(await linkFor(`older-${i}@example.com`, { origin }), origin)
    assert.equal(await linkFor(`unknown-${i}@example.com`, { origin, 'x-legan-origin': 'https://evil.example' }), origin)
  }
})

test('behind the edge, the Worker can sign a person out at either address, and a page at one cannot do it at the other', async t => {
  const edgeSecret = 'edge-secret-0123456789-abcdefghijkl'
  const { app, platform } = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN, edgeSecret })
  t.after(() => platform.close())
  const from = (origin: string, host = origin) => ({ origin, 'content-type': 'application/json', 'x-legan-edge': edgeSecret, 'x-legan-origin': host, 'x-forwarded-host': 'legan-api.up.railway.app' })
  for (const [i, origin] of [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN].entries()) {
    const email = `out-${i}@example.com`
    const ask = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: from(origin), body: JSON.stringify(body) })
    await ask('/api/auth/start', { email })
    const cookie = cookieOf(await ask('/api/auth/verify', { email, code: lastMail(platform, email).code }))
    const open = async () => (await app.request('/api/auth/session', { headers: { ...from(origin), cookie } })).status
    const other = origin === TEST_SITE_ORIGIN ? TEST_TASK_ORIGIN : TEST_SITE_ORIGIN
    assert.equal((await app.request('/api/auth/sign-out', { method: 'POST', headers: { ...from(other, origin), cookie } })).status, 403)
    assert.equal(await open(), 200)
    const out = await app.request('/api/auth/sign-out', { method: 'POST', headers: { ...from(origin), cookie } })
    assert.equal(out.status, 204)
    assertCleared(out)
    assert.equal(await open(), 401)
    assert.equal((await app.request('/api/auth/sign-out', { method: 'POST', headers: { ...from(origin), cookie } })).status, 204)
  }
})

test('the session slides: it is extended at most once an hour and lasts 30 days from last use', async t => {
  const { app, platform } = await setup(t)
  const { headers } = await testSignIn(app, platform)
  platform.clock.advance(30 * MINUTE)
  const quiet = await app.request('/api/auth/session', { headers })
  assert.equal(quiet.status, 200)
  assert.equal(quiet.headers.get('set-cookie'), null)

  platform.clock.advance(29 * DAY)
  const extended = await app.request('/api/auth/session', { headers })
  assert.equal(extended.status, 200)
  assert.match(extended.headers.get('set-cookie') ?? '', /^__Host-legan_session=[A-Za-z0-9_-]{43};.*Max-Age=34560000/)
  assert.equal((extended.headers.get('set-cookie') ?? '').split(';')[0], headers['cookie'])

  platform.clock.advance(29 * DAY)
  assert.equal((await app.request('/api/auth/session', { headers })).status, 200)
  platform.clock.advance(30 * DAY)
  assert.equal((await app.request('/api/auth/session', { headers })).status, 401)
})

test('last used is the last request, or up to one hour before it', async t => {
  const { app, platform } = await setup(t)
  const { headers } = await testSignIn(app, platform)
  const signedInAt = platform.clock.now().toISOString()
  const seen = async () => ((await (await app.request('/api/auth/sessions', { headers })).json()) as { sessions: { signedInAt: string; lastUsedAt: string }[] }).sessions[0]
  platform.clock.advance(HOUR - 1)
  assert.deepEqual([(await seen())?.signedInAt, (await seen())?.lastUsedAt], [signedInAt, signedInAt])
  platform.clock.advance(1)
  assert.deepEqual([(await seen())?.signedInAt, (await seen())?.lastUsedAt], [signedInAt, platform.clock.now().toISOString()])
})

test("another person's session is not found and not ended, and nobody lists or ends sessions without one", async t => {
  const { app, platform } = await setup(t)
  const [a, b] = [await testSignIn(app, platform), await testSignIn(app, platform)]
  const list = async (headers: Record<string, string>) => ((await (await app.request('/api/auth/sessions', { headers })).json()) as { sessions: { id: string }[] }).sessions
  const [theirs] = await list(b.headers)
  assert.equal((await list(a.headers)).length, 1)
  const end = (id: string, headers: Record<string, string>) => app.request(`/api/auth/sessions${id}`, { method: 'DELETE', headers })
  const foreign = await end(`/${theirs?.id}`, a.headers)
  const unknown = await end(`/sess_${'0'.repeat(32)}`, a.headers)
  assert.equal(foreign.status, 404)
  assert.equal(await errorCode(foreign), 'not_found')
  assert.equal(unknown.status, 404)
  assert.equal((await app.request('/api/auth/session', { headers: b.headers })).status, 200)
  assert.equal((await app.request('/api/auth/sessions', { headers: { cookie: `__Host-legan_session=${theirs?.id}` } })).status, 401)
  assert.equal((await app.request('/api/auth/sessions')).status, 401)
  for (const id of ['', `/${theirs?.id}`]) assert.equal((await end(id, browser)).status, 401)
  assert.equal((await end('', { ...a.headers, origin: 'https://evil.example' })).status, 403)
})

test('requireAccount refuses requests without a valid session', async t => {
  const { app } = await setup(t)
  assert.equal((await app.request('/api/auth/session')).status, 401)
  assert.equal((await app.request('/api/notes', { headers: { cookie: '__Host-legan_session=nope' } })).status, 401)
  assert.equal((await app.request('/api/notes', { headers: { cookie: `__Host-legan_session=${'a'.repeat(43)}` } })).status, 401)
  assert.equal((await app.request('/api/notes', { headers: { cookie: `legan_session=${'a'.repeat(43)}` } })).status, 401)
})

test('account A never sees account B', async t => {
  const { app, platform } = await setup(t)
    const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  assert.notEqual(a.accountId, b.accountId)
  assert.equal((await post(app, '/api/notes', { text: 'a private' }, a.headers)).status, 204)
  assert.deepEqual(await (await app.request('/api/notes', { headers: b.headers })).json(), { notes: [] })
  assert.deepEqual(await (await app.request('/api/notes', { headers: a.headers })).json(), { notes: ['a private'] })
  assert.equal((await app.request(`/api/notes/${a.accountId}`, { headers: b.headers })).status, 404)
  const session = (await (await app.request('/api/auth/session', { headers: b.headers })).json()) as { account: { id: string } }
  assert.equal(session.account.id, b.accountId)
})

test('browser POSTs to auth routes need the site Origin and JSON', async t => {
  const { app, platform } = await setup(t)
  const { headers, cookie } = await testSignIn(app, platform)
  for (const path of ['/api/auth/start', '/api/auth/verify', '/api/auth/sign-out']) {
    const evil = await app.request(path, { method: 'POST', headers: { ...headers, origin: 'https://evil.example' }, body: '{"email":"x@example.com"}' })
    assert.equal(evil.status, 403, path)
    assert.equal(await errorCode(evil), 'origin_refused')
    const noOrigin = await app.request(path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
    assert.equal(noOrigin.status, 403, path)
    const form = await app.request(path, { method: 'POST', headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'text/plain' }, body: '{"email":"x@example.com"}' })
    assert.equal(form.status, 415, path)
  }
  assert.equal((await app.request('/api/auth/session', { headers })).status, 200)
  assert.equal(platform.mail.sent.length, 1)
})

test('the session answer is 401 to a page that names another account than the browser\'s session, and as before to one naming the same or none', async t => {
  const { app, platform } = await setup(t)
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  const asked = (headers: Record<string, string>) => app.request('/api/auth/session', { headers })
  const other = await asked({ ...b.headers, 'x-legan-account': a.accountId })
  assert.equal(other.status, 401)
  assert.equal(await errorCode(other), 'unauthenticated')
  const otherByAddress = await app.request(`/api/auth/session?account=${a.accountId}`, { headers: b.headers })
  assert.equal(otherByAddress.status, 401)
  const same = await asked({ ...b.headers, 'x-legan-account': b.accountId })
  assert.equal(same.status, 200)
  assert.equal(((await same.json()) as { account: { id: string } }).account.id, b.accountId)
  assert.equal((await asked(b.headers)).status, 200)
  const written = await post(app, '/api/notes', { text: 'from A' }, { ...b.headers, 'x-legan-account': a.accountId })
  assert.equal(written.status, 401)
  assert.deepEqual(await (await app.request('/api/notes', { headers: b.headers })).json(), { notes: [] })
})

test('nothing secret reaches the logs', async t => {
  const { app, platform } = await setup(t)
  await start(app, 'quiet@example.com')
  const { code, token } = lastMail(platform, 'quiet@example.com')
  await post(app, '/api/auth/verify', { email: 'quiet@example.com', code: wrongCode(code) })
  assert.equal((await post(app, '/api/auth/link', { token })).status, 200)
  const verified = await post(app, '/api/auth/verify', { email: 'quiet@example.com', code })
  const session = cookieOf(verified).split('=')[1] ?? ''
  await app.request('/api/auth/session', { headers: { cookie: cookieOf(verified) } })
  await app.request('/api/auth/sign-out', { method: 'POST', headers: { ...browser, cookie: cookieOf(verified) } })
  const logged = JSON.stringify(platform.logs)
  assert.ok(platform.logs.some(line => line['event'] === 'identity.signed_in'))
  for (const secret of [code, token, session, 'quiet@example.com']) assert.ok(!logged.includes(secret), 'a secret was logged')
})

test('expired sign-ins and sessions are cleaned up', async t => {
  const { app, platform } = await setup(t)
  await testSignIn(app, platform)
  platform.clock.advance(31 * DAY)
  await start(app, 'sweep@example.com')
  const sessions = await platform.db.query(`select count(*)::int as n from identity_sessions`)
  const signIns = await platform.db.query(`select count(*)::int as n from identity_sign_ins`)
  assert.equal(sessions.rows[0]?.['n'], 0)
  assert.equal(signIns.rows[0]?.['n'], 1)
})

test('account and accountByEmail read an account by id or by its sign-in address', async t => {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const handle = identity.start(platform, () => {
    throw new Error('identity uses no module')
  })
  const { accountId } = await testSignIn(app, platform, 'An@Example.com')
  assert.deepEqual(await handle.account(accountId), { id: accountId, email: 'an@example.com', workspace: null })
  assert.deepEqual(await handle.accountByEmail(' AN@example.com '), { id: accountId, email: 'an@example.com', workspace: null })
  assert.equal(await handle.accountByEmail('nobody@example.com'), null)
  assert.equal(await handle.accountByEmail('not an address'), null)
  assert.equal(await handle.account('acct_01JF8Q0000000000000000000Z' as typeof accountId), null)
})
