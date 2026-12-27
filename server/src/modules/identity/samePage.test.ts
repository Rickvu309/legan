import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { eraseAccount, TEST_SITE_ORIGIN, testApp, testPlatform } from '../../platform/testing/index.ts'
import { startModules } from '../../platform/index.ts'
import { identity } from './index.ts'
import { PAGE_FORGET_EVERY_MS, PAGE_REPEATS_MS } from './secrets.ts'

const TO = 'an@example.com'
const SECOND = 1000
const newKey = () => randomBytes(32).toString('base64url')

async function setup(t: TestContext) {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const { app, platform } = await testApp([identity], { every: (ms, job) => void jobs.push({ ms, job }) })
  t.after(() => platform.close())
  const call = async (method: string, path: string, body?: object, cookie?: string) => {
    const res = await app.request(`/api/auth/${path}`, { method, headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json', ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) })
    const session = res.headers.getSetCookie().map(line => line.split(';')[0] ?? '').find(pair => /^__Host-legan_session=./.test(pair))
    return { status: res.status, text: await res.text(), cookie: session }
  }
  const mail = async (to = TO) => {
    assert.equal((await call('POST', 'start', { email: to })).status, 204)
    const text = platform.mail.sent.at(-1)?.text ?? ''
    const [code, token] = [/^(\d{6})$/m.exec(text)?.[1], /#token=([\w-]+)/.exec(text)?.[1]]
    assert.ok(code && token)
    return { code, token, byCode: { email: to, code }, byLink: { token } }
  }
  const enter = (proof: object, pageSecret?: string) => call('POST', 'verify', { ...proof, ...(pageSecret && { pageSecret }) })
  const refused = async (proof: object, pageSecret: string | undefined, why: string) => {
    const answer = await enter(proof, pageSecret)
    assert.deepEqual([answer.status, answer.cookie, (JSON.parse(answer.text) as { error: { code: string } }).error.code], [400, undefined, 'auth_code_invalid'], why)
  }
  const sessions = async () => (await platform.db.query('select 1 from identity_sessions')).rowCount
  const kept = async () => (await platform.db.query<{ n: number }>('select count(*)::int as n from identity_sign_ins where page_hash is not null or session_seed is not null')).rows[0]?.n
  const loseCommit = () => {
    const { db } = platform
    const { tx } = db
    db.tx = (async (fn: (tx: Tx) => Promise<unknown>) => {
      db.tx = tx
      await tx(fn)
      throw new Error('The answer was lost.')
    }) as typeof tx
  }
  return { app, platform, jobs, call, mail, enter, refused, sessions, kept, loseCommit }
}

for (const by of ['byCode', 'byLink'] as const) {
  test(`the same page gets its own session again when the answer is lost, ${by === 'byCode' ? 'with a code' : 'with a link'}`, async t => {
    const s = await setup(t)
    const { [by]: proof } = await s.mail()
    const key = newKey()
    const first = await s.enter(proof, key)
    assert.equal(first.status, 200)
    s.platform.clock.advance(PAGE_REPEATS_MS - SECOND)
    const again = await s.enter(proof, key)
    assert.deepEqual(again, first)
    assert.equal(await s.sessions(), 1)
    assert.equal((await s.call('GET', 'session', undefined, again.cookie)).status, 200)

    s.platform.clock.advance(60 * SECOND)
    const { [by]: other } = await s.mail()
    s.loseCommit()
    const otherKey = newKey()
    assert.equal((await s.enter(other, otherKey)).status, 500)
    const saved = await s.enter(other, otherKey)
    assert.equal((await s.call('GET', 'session', undefined, saved.cookie)).status, 200)
    assert.equal(await s.sessions(), 2)
  })
}

test('two equal requests at the same moment end as one session', async t => {
  const s = await setup(t)
  for (const by of ['byCode', 'byLink'] as const) {
    const { [by]: proof } = await s.mail()
    const key = newKey()
    const before = Number(await s.sessions())
    const answers = await Promise.all(Array.from({ length: 5 }, () => s.enter(proof, key)))
    assert.deepEqual(answers.map(({ status, cookie }) => [status, cookie]), answers.map(() => [200, answers[0]?.cookie]))
    assert.equal(await s.sessions(), before + 1)
    s.platform.clock.advance(61 * SECOND)
  }
})

test('a used code or link stays used for every other page, for other words and after a minute', async t => {
  const s = await setup(t)
  const { byCode, byLink, code } = await s.mail()
  const key = newKey()
  assert.equal((await s.enter(byCode, key)).status, 200)
  const wrong = code === '000000' ? '000001' : '000000'
  await s.refused(byCode, newKey(), 'another page')
  await s.refused(byCode, undefined, 'no key')
  await s.refused(byCode, 'short', 'a key of another shape')
  await s.refused({ email: TO, code: wrong }, key, 'another code')
  await s.refused({ email: 'binh@example.com', code }, key, 'another address')
  await s.refused(byLink, newKey(), 'the link in another browser')
  await s.refused({ token: newKey() }, key, 'another link')
  s.platform.clock.advance(PAGE_REPEATS_MS)
  await s.refused(byCode, key, 'after a minute')
  assert.equal(await s.sessions(), 1)
})

type Bench = Awaited<ReturnType<typeof setup>>

const ENDS: Record<string, (s: Bench, t: TestContext, cookie: string) => Promise<{ status: number }>> = {
  'signed out': async (s, _t, cookie) => s.call('POST', 'sign-out', {}, cookie),
  'ended from the list of another browser': async s => {
    s.platform.clock.advance(16 * SECOND)
    const { cookie } = await s.enter((await s.mail()).byCode)
    const { sessions } = JSON.parse((await s.call('GET', 'sessions', undefined, cookie)).text) as { sessions: { id: string; current: boolean }[] }
    const other = sessions.find(one => !one.current)
    assert.ok(other)
    return s.call('DELETE', `sessions/${other.id}`, undefined, cookie)
  },
  'ended with its account': async (s, t) => {
    const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
    t.after(() => own.close())
    const { rows } = await own.db.query<{ id: Parameters<typeof eraseAccount>[2] }>('select id from identity_accounts where email = $1', [TO])
    assert.ok(rows[0])
    await eraseAccount({ db: own.db, log: own.log, files: own.files }, startModules([identity], own), rows[0].id, { settleMs: 0, stopMs: 0 })
    return { status: 204 }
  },
}
for (const [how, end] of Object.entries(ENDS)) {
  test(`a session that was ${how} is not given again to the page that had it`, async t => {
    const s = await setup(t)
    const { byCode } = await s.mail()
    s.platform.clock.advance(45 * SECOND)
    const key = newKey()
    const { cookie } = await s.enter(byCode, key)
    assert.ok(cookie)
    assert.equal((await s.enter(byCode, key)).cookie, cookie)
    assert.ok((await end(s, t, cookie)).status < 300)
    await s.refused(byCode, key, how)
  })
}

test('wrong codes count as before, with or without a key, and a repeat never counts against a newer code', async t => {
  const s = await setup(t)
  const tries = async () => (await s.platform.db.query<{ tries: number }>('select tries from identity_sign_ins order by created_at')).rows.map(row => row.tries)
  const old = await s.mail()
  const key = newKey()
  s.platform.clock.advance(30 * SECOND)
  const first = await s.enter(old.byCode, key)
  s.platform.clock.advance(31 * SECOND)
  const newer = await s.mail()
  assert.equal((await s.enter(old.byCode, key)).cookie, first.cookie)
  assert.deepEqual(await tries(), [0, 0])

  const wrong = { email: TO, code: newer.code === '000000' ? '000001' : '000000' }
  for (const [i, given] of [undefined, newKey(), newKey(), undefined].entries()) {
    await s.refused(wrong, given, `wrong ${i + 1}`)
    assert.deepEqual(await tries(), [0, i + 1])
  }
  assert.match((await s.enter(wrong, newKey())).text, /auth_too_many_tries/)
  assert.match((await s.enter(newer.byCode, newKey())).text, /auth_too_many_tries/)
  assert.deepEqual(await tries(), [0, 5])
})

test('what is kept of a page goes with the first clean-up after its minute, also when nobody signs in, and none of it is the key, the code or the session', async t => {
  const s = await setup(t)
  const { byCode, code, token } = await s.mail()
  const key = newKey()
  const { cookie } = await s.enter(byCode, key)
  const session = cookie?.split('=')[1]
  assert.ok(session)
  await s.enter(byCode, key)
  const secrets = [key, session, token]
  const forms = secrets.flatMap(secret => [secret, Buffer.from(secret).toString('hex'), Buffer.from(secret, 'base64url').toString('hex')])
  const { rows } = await s.platform.db.query<{ text: string }>('select row_to_json(i)::text as text from identity_sign_ins i union all select row_to_json(e)::text from identity_sessions e')
  for (const form of forms) for (const { text } of rows) assert.equal(text.includes(form), false)
  assert.equal(rows.some(({ text }) => text.includes(`"${code}"`)), false)

  const said = s.platform.logs.filter(line => line['event'] === 'identity.sign_in_repeated' || line['msg'] === 'identity.sign_in_repeated')
  assert.equal(said.length, 1)
  const lines = JSON.stringify(s.platform.logs)
  for (const secret of [...forms, TO]) assert.equal(lines.includes(secret), false)
  assert.equal(lines.includes(`"${code}"`), false)

  assert.ok(PAGE_REPEATS_MS + PAGE_FORGET_EVERY_MS <= 120 * SECOND, 'a value could be kept longer than two minutes')
  const jobs = s.jobs.filter(({ ms }) => ms === PAGE_FORGET_EVERY_MS)
  assert.equal(jobs.length, 1)
  const cleanUp = async () => { for (const { job } of jobs) await job() }
  s.platform.clock.advance(PAGE_REPEATS_MS - SECOND)
  await cleanUp()
  assert.equal(await s.kept(), 1)
  s.platform.clock.advance(SECOND)
  await cleanUp()
  assert.equal(await s.kept(), 0)
  assert.equal((await s.call('GET', 'session', undefined, cookie)).status, 200)
})

test('a page that sends no key signs in as before, and nothing of it is kept', async t => {
  const s = await setup(t)
  const { byCode } = await s.mail()
  const first = await s.enter(byCode)
  assert.equal((await s.call('GET', 'session', undefined, first.cookie)).status, 200)
  assert.equal(await s.kept(), 0)
  await s.refused(byCode, undefined, 'the same code again')
})

test('the clean-up of what is kept of a page changes no other sign-in, neither one used without a key nor one still open', async t => {
  const s = await setup(t)
  assert.equal((await s.enter((await s.mail()).byCode)).status, 200)
  await s.mail('open@example.com')
  assert.equal((await s.enter((await s.mail('page@example.com')).byCode, newKey())).status, 200)
  const others = async () => (await s.platform.db.query<{ email: string; used: boolean; whole: string }>('select email, closed_at is not null as used, row_to_json(i)::text as whole from identity_sign_ins i where email <> $1 order by email', ['page@example.com'])).rows
  const before = await others()
  assert.deepEqual(before.map(({ email, used }) => [email, used]), [[TO, true], ['open@example.com', false]])
  assert.equal(await s.kept(), 1)

  s.platform.clock.advance(PAGE_REPEATS_MS + SECOND)
  const jobs = s.jobs.filter(({ ms }) => ms === PAGE_FORGET_EVERY_MS)
  assert.equal(jobs.length, 1)
  await jobs[0]?.job()
  assert.equal(await s.kept(), 0)
  assert.deepEqual(await others(), before)
})

test('after a pass of the clean-up that failed, the next pass empties the same rows and changes no others', async t => {
  const s = await setup(t)
  const due = ['first@example.com', 'second@example.com']
  for (const email of due) assert.equal((await s.enter((await s.mail(email)).byCode, newKey())).status, 200)
  assert.equal((await s.enter((await s.mail()).byCode)).status, 200)
  await s.mail('open@example.com')
  s.platform.clock.advance(PAGE_REPEATS_MS)
  assert.equal((await s.enter((await s.mail('recent@example.com')).byCode, newKey())).status, 200)
  const rows = async () => (await s.platform.db.query<{ row: Record<string, unknown> }>('select row_to_json(i) as row from identity_sign_ins i order by email')).rows.map(({ row }) => row)
  const before = await rows()
  assert.equal(before.length, 5)
  assert.equal(await s.kept(), 3)
  const jobs = s.jobs.filter(({ ms }) => ms === PAGE_FORGET_EVERY_MS)
  assert.equal(jobs.length, 1)

  const { db } = s.platform
  const { query } = db
  let refusals = 0
  db.query = (async (sql: string, params?: unknown[]) => {
    if (!sql.startsWith('update identity_sign_ins set page_hash = null')) return query(sql, params)
    refusals++
    throw Object.assign(new Error('The database is not there.'), { code: '08006' })
  }) as typeof query
  await jobs[0]?.job()
  db.query = query
  assert.equal(refusals, 1)
  assert.deepEqual(await rows(), before)
  assert.deepEqual(s.platform.logs.filter(line => line['event'] === 'identity.forget_pages_failed').map(line => line['reason']), ['08006'])

  await jobs[0]?.job()
  assert.deepEqual(await rows(), before.map(row => (due.includes(String(row['email'])) ? { ...row, page_hash: null, session_seed: null } : row)))
  assert.equal(await s.kept(), 1)
})
