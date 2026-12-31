import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_MIGRATIONS, TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import type { Module } from '../../platform/index.ts'
import { hiddenAddress } from './confirm.ts'
import { identity, testSignIn, type TestSignIn } from './index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const EMAIL = 'mira@example.com'

const asks: Module = {
  name: 'asks',
  migrations: NO_MIGRATIONS,
  start: (_platform, use) => {
    const { confirmedLately } = use(identity)
    return { routes: app => void app.get('/asks', async c => c.json({ lately: await confirmedLately(c) })) }
  },
}

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([identity, asks])
  t.after(() => platform.close())
  const person = await testSignIn(app, platform, EMAIL)
  platform.clock.advance(HOUR)
  const post = (path: string, body: unknown, as: Pick<TestSignIn, 'headers'>) => app.request(`/api/auth/${path}`, { method: 'POST', headers: as.headers, body: JSON.stringify(body) })
  const ask = (as: Pick<TestSignIn, 'headers'> = person) => post('confirm', {}, as)
  const confirm = (code: string, as: Pick<TestSignIn, 'headers'> = person) => post('confirm/verify', { code }, as)
  const lately = async (as: Pick<TestSignIn, 'headers'> = person) => ((await (await app.request('/api/asks', { headers: as.headers })).json()) as { lately: boolean }).lately
  const mails = () => platform.mail.sent.filter(({ subject }) => subject.startsWith('Confirm'))
  const code = () => /^(\d{6})$/m.exec(mails().at(-1)?.text ?? '')?.[1] ?? ''
  return { app, platform, person, post, ask, confirm, lately, mails, code }
}

const codeOf = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code]
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')
const INVALID = [400, 'auth_code_invalid']
const TRIES = [400, 'auth_too_many_tries']

test('a code from the person’s own mail confirms this session for an hour, and the time of the sign-in stays', async t => {
  const s = await setup(t)
  const before = (await s.platform.db.query('select signed_in_at from identity_sessions')).rows
  assert.equal(await s.lately(), false)
  const asked = await s.ask()
  assert.deepEqual([asked.status, await asked.json(), asked.headers.get('cache-control')], [200, { confirmed: false, to: 'm…@example.com', sent: true, wait: 60 }, 'no-store'])
  assert.deepEqual([s.mails().length, s.mails()[0]?.to, await s.lately()], [1, EMAIL, false])
  assert.equal((await s.confirm(` ${s.code()} `)).status, 204)
  assert.equal(await s.lately(), true)
  assert.deepEqual((await s.platform.db.query('select signed_in_at from identity_sessions')).rows, before)
  s.platform.clock.advance(HOUR - 1)
  assert.equal(await s.lately(), true)
  s.platform.clock.advance(1)
  assert.equal(await s.lately(), false)
})

test('nobody can name another address, and a recent sign-in needs no code', async t => {
  const s = await setup(t)
  await s.post('confirm', { email: 'other@example.com', to: 'other@example.com' }, s.person)
  assert.deepEqual(s.mails().map(({ to }) => to), [EMAIL])
  const fresh = await testSignIn(s.app, s.platform, EMAIL)
  assert.equal(await s.lately(fresh), true)
  assert.deepEqual(await (await s.ask(fresh)).json(), { confirmed: true })
  assert.equal(s.mails().length, 1)
})

test('a code confirms only the session that asked for it', async t => {
  const s = await setup(t)
  const other = await testSignIn(s.app, s.platform, EMAIL)
  const stranger = await testSignIn(s.app, s.platform, 'ben@example.com')
  s.platform.clock.advance(HOUR)
  await s.ask()
  for (const as of [other, stranger]) assert.deepEqual(await codeOf(await s.confirm(s.code(), as)), INVALID)
  assert.equal((await s.confirm(s.code())).status, 204)
  assert.deepEqual([await s.lately(), await s.lately(other), await s.lately(stranger)], [true, false, false])
})

test('a sign-in code never confirms, and a confirmation code never signs anybody in', async t => {
  const s = await setup(t)
  const browser = { headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' } }
  await s.ask()
  const confirmation = s.code()
  assert.equal((await s.post('start', { email: EMAIL }, browser)).status, 204)
  const signIn = /^(\d{6})$/m.exec(s.platform.mail.sent.at(-1)?.text ?? '')?.[1] ?? ''
  assert.notEqual(signIn, confirmation)
  assert.deepEqual(await codeOf(await s.confirm(signIn)), INVALID)
  assert.deepEqual(await codeOf(await s.post('verify', { email: EMAIL, code: confirmation }, browser)), INVALID)
  assert.equal((await s.confirm(confirmation)).status, 204)
  assert.equal((await s.platform.db.query('select 1 from identity_sessions')).rowCount, 1)
  assert.equal((await s.post('verify', { email: EMAIL, code: signIn }, browser)).status, 200)
})

test('five wrong codes end the code, also when they are sent at once, and a code that isn’t six digits costs no try', async t => {
  const s = await setup(t)
  assert.deepEqual(await codeOf(await s.confirm('123456')), INVALID)
  await s.ask()
  for (const typed of ['', '12345', 'abcdef']) assert.deepEqual(await codeOf(await s.confirm(typed)), INVALID)
  const five = await Promise.all(Array.from({ length: 5 }, async () => codeOf(await s.confirm(wrong(s.code())))))
  assert.deepEqual(five.toSorted(), [INVALID, INVALID, INVALID, INVALID, TRIES])
  assert.deepEqual([await codeOf(await s.confirm(s.code())), await s.lately()], [TRIES, false])
  s.platform.clock.advance(MINUTE)
  await s.ask()
  assert.equal((await s.confirm(s.code())).status, 204)
})

test('a code ends after ten minutes, and a newer one ends the one before', async t => {
  const s = await setup(t)
  await s.ask()
  const first = s.code()
  s.platform.clock.advance(MINUTE)
  await s.ask()
  const second = s.code()
  if (first !== second) assert.deepEqual(await codeOf(await s.confirm(first)), INVALID)
  s.platform.clock.advance(10 * MINUTE)
  assert.deepEqual([await codeOf(await s.confirm(second)), await s.lately()], [INVALID, false])
})

test('one person gets at most one mail a minute and five an hour, over all their sessions, and still can sign in', async t => {
  const s = await setup(t)
  const other = await testSignIn(s.app, s.platform, EMAIL)
  s.platform.clock.advance(HOUR)
  const both = await Promise.all([s.ask(), s.ask()])
  assert.deepEqual([both.map(({ status }) => status).includes(200), s.mails().length], [true, 1])
  assert.deepEqual(await (await s.ask()).json(), { confirmed: false, to: 'm…@example.com', sent: false, wait: 60 })
  const refused = await s.ask(other)
  assert.deepEqual([refused.headers.get('retry-after'), await codeOf(refused)], ['60', [429, 'auth_rate_limited']])
  for (let i = 0; i < 8; i++) {
    s.platform.clock.advance(MINUTE)
    await s.ask(i % 2 ? s.person : other)
  }
  assert.equal(s.mails().length, 5)
  assert.equal((await testSignIn(s.app, s.platform, EMAIL)).accountId, s.person.accountId)
  s.platform.clock.advance(HOUR)
  assert.equal(((await (await s.ask()).json()) as { sent: boolean }).sent, true)
})

test('a mail that isn’t sent opens no code, counts for the limits, and leaves the code before it working', async t => {
  const s = await setup(t)
  await s.ask()
  const first = s.code()
  s.platform.clock.advance(MINUTE)
  const { send } = s.platform.mail
  s.platform.mail.send = async message => {
    await send(message)
    throw new Error('no answer')
  }
  assert.deepEqual(await codeOf(await s.ask()), [503, 'mail_failed'])
  s.platform.mail.send = send
  if (s.code() !== first) assert.deepEqual(await codeOf(await s.confirm(s.code())), INVALID)
  assert.equal(((await (await s.ask()).json()) as { sent: boolean }).sent, false)
  assert.equal((await s.confirm(first)).status, 204)
})

test('two tabs share the code, and the second one is told yes once the first has confirmed', async t => {
  const s = await setup(t)
  await s.ask()
  const sent = await Promise.all([s.confirm(s.code()), s.confirm(s.code())])
  assert.deepEqual(sent.map(({ status }) => status), [204, 204])
  assert.deepEqual([(await s.confirm(s.code())).status, await (await s.ask()).json()], [204, { confirmed: true }])
  s.platform.clock.advance(HOUR)
  assert.deepEqual([await codeOf(await s.confirm(s.code())), await s.lately()], [INVALID, false])
})

test('a code that is used, spent or over isn’t offered again', async t => {
  const limited = [429, 'auth_rate_limited']
  const works = async (s: Awaited<ReturnType<typeof setup>>) => ((await (await s.ask()).json()) as { sent: boolean }).sent
  const used = await setup(t)
  await used.ask()
  assert.equal(await works(used), false)
  assert.equal((await used.confirm(used.code())).status, 204)
  await used.platform.db.query('update identity_sessions set confirmed_at = null')
  assert.deepEqual([await codeOf(await used.ask()), await codeOf(await used.confirm(used.code())), await used.lately()], [limited, INVALID, false])
  const spent = await setup(t)
  await spent.ask()
  for (let i = 0; i < 5; i++) await spent.confirm(wrong(spent.code()))
  assert.deepEqual(await codeOf(await spent.ask()), limited)
  const over = await setup(t)
  for (let i = 0; i < 5; i++) {
    assert.equal(await works(over), true)
    over.platform.clock.advance(MINUTE)
  }
  assert.equal(await works(over), false)
  over.platform.clock.advance(9 * MINUTE)
  const last = await over.ask()
  assert.deepEqual((await last.clone().json() as { error: { message: string } }).error.message, 'Too many emails with a code. Try again in 46 minutes.')
  assert.deepEqual(await codeOf(last), limited)
})

test('a session that ends while its code is checked is never confirmed', async t => {
  const s = await setup(t)
  await s.ask()
  const { db } = s.platform
  const tx = db.tx.bind(db)
  t.mock.method(db, 'tx', async (work: Parameters<typeof tx>[0]) => {
    await db.query('update identity_sessions set expires_at = $1', [s.platform.clock.now()])
    return tx(work)
  })
  assert.equal((await s.confirm(s.code())).status, 401)
  assert.deepEqual((await db.query('select confirmed_at, (select used_at from identity_confirmations) as used_at from identity_sessions')).rows, [{ confirmed_at: null, used_at: null }])
})

test('a session whose time is over is asked to log in, also while the server still remembers it', async t => {
  const s = await setup(t)
  await s.ask()
  await s.confirm(s.code())
  assert.equal(await s.lately(), true)
  await s.platform.db.query('update identity_sessions set expires_at = $1', [s.platform.clock.now()])
  assert.deepEqual([(await s.ask()).status, (await s.confirm(s.code())).status, (await s.app.request('/api/asks', { headers: s.person.headers })).status], [401, 401, 401])
})

test('a session that was ended meanwhile can’t be confirmed, and nobody asks without one', async t => {
  const s = await setup(t)
  await s.ask()
  const out = await s.post('sign-out', {}, s.person)
  assert.equal(out.status, 204)
  const none = { headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' } }
  for (const as of [s.person, none]) {
    assert.equal((await s.confirm(s.code(), as)).status, 401)
    assert.equal((await s.ask(as)).status, 401)
  }
  assert.equal(s.mails().length, 1)
})

test('a page of another website can’t ask for a code', async t => {
  const s = await setup(t)
  assert.equal((await s.ask({ headers: { ...s.person.headers, origin: 'https://example.com' } })).status, 403)
  assert.equal(s.mails().length, 0)
})

test('the mail says what the code is for and what to do if it wasn’t them, and has no link', async t => {
  const s = await setup(t)
  await s.ask()
  const [mail] = s.mails()
  assert.ok(mail?.html)
  assert.equal(mail.subject, 'Confirm it’s you in Legan')
  for (const body of [mail.text, mail.html]) {
    assert.match(body, /Use this code to approve a computer in Legan\./)
    assert.match(body, /Didn’t ask for this\?.*end the logins you don’t know in Settings/)
    assert.doesNotMatch(body, /href=|https?:/)
  }
  assert.ok(mail.html.includes(`>${s.code()}</span>`))
})

test('the code is in no log, no answer and no table, and old records are deleted', async t => {
  const s = await setup(t)
  const answers = [await (await s.ask()).text(), await (await s.confirm(wrong(s.code()))).text()]
  const code = s.code()
  const rows = JSON.stringify((await s.platform.db.query('select * from identity_confirmations')).rows)
  assert.equal((await s.confirm(code)).status, 204)
  const logged = JSON.stringify(s.platform.logs)
  assert.match(logged, /identity\.confirm_sent/)
  for (const text of [logged, rows, ...answers]) assert.doesNotMatch(text, new RegExp(`\\b${code}\\b`))
  assert.doesNotMatch(logged, /mira@/)
  s.platform.clock.advance(25 * HOUR)
  await testSignIn(s.app, s.platform, 'ben@example.com')
  assert.equal((await s.platform.db.query('select 1 from identity_confirmations')).rowCount, 0)
})

test('only the first letter and the mail service of an address are shown', () => {
  assert.deepEqual(['mira@example.com', 'a@example.com', '"a@b"@example.com', '𝒜da@example.com'].map(address => hiddenAddress(address)), ['m…@example.com', 'a…@example.com', '"…@example.com', '𝒜…@example.com'])
})
