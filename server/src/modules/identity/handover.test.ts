import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { TEST_FACTORY_ORIGIN as FACTORY, TEST_SITE_ORIGIN as HUB, TEST_TASK_ORIGIN as TASK, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { safeNext } from './handover.ts'
import { identity } from './index.ts'
import comeBack from './next.json' with { type: 'json' }

const SECOND = 1000
const DAY = 24 * 3600 * SECOND
const START = new Date('2026-01-01T00:00:00.000Z')
const SWITCH = START.getTime() - 1000
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const ROUTE = '/api/auth/handover'
const NAVIGATES = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-site' }
const MARK = '__Host-legan_signed_out'
const SESSION = '__Host-legan_session'
const ROUND = '__Host-legan_handover'
const FAMILY = '__Secure-legan_family'
const OFFICE = 'https://office.legan.test'
const APPS = [['task', TASK, '/acme/inbox?a=b#c'], ['factory', FACTORY, '/acme/factory/p1?a=b#c']] as const
const NEXT = APPS[0][2]
const ALL = [HUB, TASK, FACTORY]

const split = (since = SWITCH) => `site;since=${since}`
const withNext = (address: string, next: string | null) => (next ? `${address}${address.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}` : address)
const begin = (origin: string, next: string | null = NEXT) => withNext(`${origin}${ROUTE}/begin`, next)
const fallback = (origin: string, next: string | null = NEXT) => withNext(`${origin}/login?here`, next)
const hubLogin = (app = 'task', next: string | null = NEXT) => withNext(`${HUB}/login?app=${app}`, next)
const secretOf = (cookie: string | undefined) => cookie?.split('.')[0] ?? ''

async function setup(t: test.TestContext, addresses?: TestPlatformOptions['addresses']) {
  const { app, platform } = await testApp([identity], { taskOrigin: TASK, factoryOrigin: FACTORY, officeOrigin: OFFICE, ...(addresses && { addresses }), edgeSecret: EDGE, start: START })
  t.after(() => platform.close())
  const state: { said: string | undefined } = { said: split() }
  const later = (seconds: number) => platform.clock.advance(seconds * SECOND)
  const mailTo = (email: string) => platform.mail.sent.findLast(sent => sent.to === email)

  function browser() {
    const jars = new Map<string, Map<string, string>>()
    const shared = new Map<string, string>()
    const jar = (origin: string) => jars.get(origin) ?? jars.set(origin, new Map()).get(origin)!
    const ask = (address: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      const url = new URL(address)
      const cookie = [...jar(url.origin), ...shared].map(([name, value]) => `${name}=${value}`).join('; ')
      return app.request(url.pathname + url.search, {
        ...init,
        headers: { 'x-legan-edge': EDGE, 'x-legan-origin': url.origin, ...(state.said === undefined ? {} : { 'x-legan-sign-in': state.said }), ...(cookie ? { cookie } : {}), ...init.headers },
      })
    }
    const take = (origin: string, res: Response) => {
      for (const line of res.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/) ?? []
        assert.ok(name && value !== undefined)
        if (/Domain=legan\.test;/i.test(line)) {
          shared.set(name, value)
          continue
        }
        assert.ok(!/Domain=/i.test(line))
        if (/Max-Age=0/.test(line)) jar(origin).delete(name)
        else jar(origin).set(name, value)
      }
      return res
    }
    const send = async (address: string, init: Parameters<typeof ask>[1] = {}) => take(new URL(address).origin, await ask(address, init))
    const post = (origin: string, path: string, body: unknown, headers: Record<string, string> = {}) => send(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const visit = async (address: string, headers: Record<string, string> = {}) => {
      const res = await send(address, { headers: { ...NAVIGATES, ...headers } })
      assert.equal(res.status, 302)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
      return { res, to: new URL(res.headers.get('location') ?? '', address) }
    }
    return {
      jar,
      shared,
      ask,
      take,
      send,
      post,
      visit,
      async signIn(origin: string, email: string, { workspace = true, wait = 721, headers = {} }: { workspace?: boolean; wait?: number; headers?: Record<string, string> } = {}) {
        later(wait)
        assert.equal((await post(origin, '/api/auth/start', { email })).status, 204)
        const code = mailTo(email)?.text.match(/^(\d{6})$/m)?.[1]
        const res = await post(origin, '/api/auth/verify', { email, code }, headers)
        assert.equal(res.status, 200)
        if (workspace) await post(origin, '/api/auth/workspace', { name: `Studio of ${email.split(/[@.]/)[0]} ${platform.mail.sent.length}` })
        return res
      },
      signOut: (origin: string, named?: string) => post(origin, '/api/auth/sign-out', {}, named === undefined ? {} : { 'x-legan-account': named }),
      async who(origin: string) {
        const res = await send(origin + '/api/auth/session')
        return res.status === 200 ? ((await res.json()) as { account: { email: string } }).account.email : null
      },
      async follow(address: string) {
        const seen: string[] = []
        let at = new URL(address)
        while (at.pathname.startsWith(ROUTE)) {
          seen.push(at.pathname.split('/').at(-1) ?? '')
          at = (await visit(at.href)).to
        }
        return { seen, end: at.href }
      },
    }
  }

  const codes = async () => (await platform.db.query<{ used_at: Date | null }>(`select used_at from identity_handovers`)).rows
  const sessions = async () => (await platform.db.query<{ link_id: string | null; expires_at: Date; signed_in_at: Date; signed_in_origin: string | null }>(`select link_id, expires_at, signed_in_at, signed_in_origin from identity_sessions order by created_at, token_hash`)).rows
  const waiting = async (origin: string = TASK, next: string = NEXT) => {
    const person = browser()
    await person.signIn(HUB, 'ada@example.com')
    const issue = (await person.visit(begin(origin, next))).to
    const finish = (await person.visit(issue.href)).to
    assert.equal(finish.origin + finish.pathname, `${origin}${ROUTE}/finish`)
    return { person, issue, finish }
  }
  return { app, platform, state, later, mailTo, browser, codes, sessions, waiting }
}

test('signed in at legan.app, a person is signed in at every app without typing', async t => {
  const { browser, sessions } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  for (const [app, origin, next] of APPS) {
    const first = await person.visit(begin(origin, next))
    const cookie = first.res.headers.get('set-cookie') ?? ''
    assert.match(cookie, /^__Host-legan_handover=[A-Za-z0-9_-]{43}\.0;/)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=120']) assert.ok(cookie.includes(part), part)
    assert.ok(!/Domain=/i.test(cookie))
    assert.equal(first.to.origin + first.to.pathname, `${HUB}${ROUTE}/issue`)
    assert.equal(first.to.searchParams.get('app'), app)
    assert.equal(first.to.searchParams.get('challenge'), createHash('sha256').update(secretOf(person.jar(origin).get(ROUND))).digest('base64url'))
    const finish = (await person.visit(first.to.href)).to
    const last = await person.visit(finish.href)
    assert.equal(last.to.href, origin + next)
    const session = last.res.headers.getSetCookie().find(line => line.startsWith(SESSION))
    assert.ok(!last.res.headers.getSetCookie().some(line => line.startsWith(FAMILY)))
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=34560000']) assert.ok(session?.includes(part), part)
  }
  for (const origin of ALL) assert.equal(await person.who(origin), 'ada@example.com')
  const rows = await sessions()
  assert.equal(rows.length, 3)
  assert.equal(new Set(rows.map(row => row.link_id)).size, 1)
  assert.deepEqual([...new Set(rows.map(row => row.signed_in_origin))], [HUB])
  assert.equal(new Set(rows.map(row => row.signed_in_at.getTime())).size, 1)
})

test('both addresses of a product sign in on their own: each comes back to the address it began at, with the page that shows the text left there', async t => {
  const { browser, codes } = await setup(t)
  const page = '/app/unsent'
  const person = browser()
  for (const [app, origin] of [['task', TASK], ['office', OFFICE]] as const) {
    assert.equal((await person.follow(begin(origin, page))).end, hubLogin(app, page))
  }
  await person.signIn(HUB, 'ada@example.com')
  for (const origin of [OFFICE, TASK]) {
    assert.equal((await person.follow(begin(origin, page))).end, origin + page)
    assert.equal(await person.who(origin), 'ada@example.com')
  }
  assert.equal((await codes()).length, 2)
  assert.equal((await person.signOut(OFFICE)).status, 204)
  for (const origin of [HUB, TASK, OFFICE]) assert.equal(await person.who(origin), null)
})

test('an app is known by the name the config gives it, whatever its address is called', async t => {
  const { browser } = await setup(t, { taskOrigin: OFFICE, apps: { task: OFFICE }, ownOrigins: [HUB, OFFICE] })
  const person = browser()
  assert.equal((await person.follow(begin(OFFICE))).end, hubLogin('task'))
  await person.signIn(HUB, 'ada@example.com')
  assert.equal((await person.follow(begin(OFFICE))).end, OFFICE + NEXT)
  assert.equal(await person.who(OFFICE), 'ada@example.com')
})

test('an app asks legan.app and nobody else, and legan.app asks nobody', async t => {
  const { browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  await person.follow(begin(TASK))
  assert.equal((await person.visit(begin(HUB))).to.href, fallback(HUB))
  const issue = (await person.visit(begin(FACTORY))).to
  for (const origin of [TASK, FACTORY]) assert.equal((await person.visit(issue.href.replace(HUB, origin))).to.href, fallback(origin))
  assert.equal((await codes()).length, 1)
})

test('without a session at legan.app its sign-in page follows, and the person arrives at the page they asked for', async t => {
  const { browser, codes } = await setup(t)
  for (const [app, origin, next] of APPS) {
    const person = browser()
    const { seen, end } = await person.follow(begin(origin, next))
    assert.deepEqual(seen, ['begin', 'issue'])
    assert.equal(end, hubLogin(app, next))
    await person.signIn(HUB, 'ada@example.com')
    assert.equal((await person.follow(begin(origin, next))).end, origin + next)
    assert.equal(await person.who(origin), 'ada@example.com')
  }
  assert.equal((await codes()).length, 1)
})

test('an account without a workspace stays at legan.app until it has one', async t => {
  const { browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com', { workspace: false })
  assert.equal((await person.follow(begin(TASK))).end, hubLogin())
  assert.deepEqual(await codes(), [])
  assert.equal((await person.post(HUB, '/api/auth/workspace', { name: 'Acme Studio' })).status, 201)
  assert.equal((await person.follow(begin(TASK))).end, TASK + NEXT)
})

test('a member of another workspace with no workspace of their own can hand over to an app', async t => {
  const { platform, browser } = await setup(t)
  const owner = browser()
  await owner.signIn(HUB, 'owner@example.com')
  const ownerId = (await platform.db.query<{ id: string }>(`select id from identity_accounts where email = $1`, ['owner@example.com'])).rows[0]!.id
  const member = browser()
  await member.signIn(HUB, 'member@example.com', { workspace: false })
  const memberId = (await platform.db.query<{ id: string }>(`select id from identity_accounts where email = $1`, ['member@example.com'])).rows[0]!.id
  await platform.db.query(`insert into identity_members (account_id, person_id, role) values ($1, $2, 'Member')`, [ownerId, memberId])
  assert.equal((await member.follow(begin(TASK))).end, TASK + NEXT)
})

test('a standing session redirected back to / stops after three rounds instead of looping', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  await person.follow(begin(TASK, null))
  const seen = []
  for (let i = 0; i < 3; i++) seen.push((await person.visit(begin(TASK, null))).to.href)
  assert.deepEqual(seen, [TASK + '/', TASK + '/', fallback(TASK, null)])
})

test('a session on an app whose account has no workspace goes through issue to legan.app/login instead of bouncing back to /', async t => {
  const { platform, browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  await person.follow(begin(TASK, null))
  await platform.db.query(`delete from identity_members; delete from identity_workspaces`)
  assert.equal((await person.follow(begin(TASK, null))).end, `${HUB}/login?app=task`)
})

test('the server remembers the app and the page with the sign-in request, and the mail holds neither', async t => {
  const { platform, browser, later, mailTo } = await setup(t)
  const stored = async () => (await platform.db.query<{ app: string | null; next: string | null }>(`select app, next from identity_sign_ins order by created_at desc limit 1`)).rows[0]
  const long = '/acme/' + 'x'.repeat(1990)
  const cases = [
    [{ app: 'factory', next: '/acme/factory/secret-plan' }, { app: 'factory', next: '/acme/factory/secret-plan' }],
    [{ app: 'factory' }, { app: 'factory', next: null }],
    [{ app: 'task', next: 'https://evil.example/acme' }, { app: 'task', next: null }],
    [{ app: 'task', next: '//evil.example' }, { app: 'task', next: null }],
    [{ app: 'task', next: long }, { app: 'task', next: long }],
    [{ app: 'task', next: long + 'xxxxx' }, { app: 'task', next: null }],
    [{ app: 'evil', next: '/acme/secret-plan' }, { app: null, next: null }],
    [{ app: 'constructor', next: '/acme/secret-plan' }, { app: null, next: null }],
    [{ app: HUB, next: '/acme/secret-plan' }, { app: null, next: null }],
    [{ app: 7, next: ['/acme/secret-plan'] }, { app: null, next: null }],
    [{ next: '/acme/secret-plan' }, { app: null, next: null }],
  ] as const
  for (const [sent, kept] of cases) {
    later(3601)
    const asker = browser()
    assert.equal((await asker.post(HUB, '/api/auth/start', { email: 'ada@example.com', ...sent })).status, 204)
    assert.deepEqual(await stored(), kept, JSON.stringify(sent))
    const mail = mailTo('ada@example.com')
    const link = mail?.text.match(/https?:\/\/\S+/)?.[0] ?? ''
    assert.match(link, new RegExp(`^${HUB}/login\\?mail#token=[A-Za-z0-9_-]{43}$`))
    for (const word of ['secret-plan', 'evil', 'factory', 'xxxxx', 'next']) assert.ok(!`${mail?.subject} ${mail?.text} ${mail?.html}`.includes(word), word)
    const reader = browser()
    const res = await reader.post(HUB, '/api/auth/verify', { token: link.split('#token=')[1] })
    const { onward } = (await res.json()) as { onward?: string }
    assert.equal(onward, kept.app ? withNext(`/login?open&app=${kept.app}`, kept.next) : undefined)
  }
})

test('in the split people sign in at legan.app and nowhere else', async t => {
  const { platform, browser, state } = await setup(t)
  for (const origin of [TASK, FACTORY]) {
    for (const [path, body] of [['start', { email: 'ada@example.com' }], ['link', { token: 'x'.repeat(43) }], ['verify', { token: 'x'.repeat(43) }]] as const) {
      const res = await browser().post(origin, `/api/auth/${path}`, body)
      assert.equal(res.status, 403)
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'sign_in_elsewhere')
    }
  }
  assert.equal(platform.mail.sent.length, 0)
  state.said = 'anywhere'
  await browser().signIn(TASK, 'ada@example.com')
})

test('a code works once, for 60 seconds, at the app it was made for, in the browser that asked', async t => {
  const { later, browser, codes, waiting } = await setup(t)
  const once = await waiting()
  const secret = once.person.jar(TASK).get(ROUND) ?? ''
  assert.equal((await once.person.visit(once.finish.href)).to.href, TASK + NEXT)
  once.person.jar(TASK).clear()
  once.person.jar(TASK).set(ROUND, secret)
  assert.equal((await once.person.visit(once.finish.href)).to.href, fallback(TASK))
  assert.equal(await once.person.who(TASK), null)

  const inTime = await waiting()
  later(59)
  assert.equal((await inTime.person.visit(inTime.finish.href)).to.href, TASK + NEXT)
  const late = await waiting()
  later(60)
  assert.equal((await late.person.visit(late.finish.href)).to.href, fallback(TASK))

  const wrongApp = await waiting()
  wrongApp.person.jar(FACTORY).set(ROUND, wrongApp.person.jar(TASK).get(ROUND) ?? '')
  assert.equal((await wrongApp.person.visit(wrongApp.finish.href.replace(TASK, FACTORY))).to.href, fallback(FACTORY))
  assert.equal((await wrongApp.person.visit(wrongApp.finish.href)).to.href, fallback(TASK))

  for (const other of ['none', 'its own'] as const) {
    const { person, finish } = await waiting()
    const victim = browser()
    if (other === 'its own') await victim.visit(begin(TASK))
    assert.equal((await victim.visit(finish.href)).to.href, fallback(TASK), other)
    assert.equal(victim.jar(TASK).has(SESSION), false)
    assert.equal((await person.visit(finish.href)).to.href, fallback(TASK), other)
  }
  assert.ok((await codes()).every(code => code.used_at))
})

test('two requests with one code at the same moment make one session', async t => {
  const { sessions, waiting } = await setup(t)
  const { person, finish } = await waiting()
  const answers = await Promise.all(Array.from({ length: 5 }, () => person.ask(finish.href, { headers: NAVIGATES })))
  assert.equal(answers.filter(res => res.headers.get('location') === TASK + NEXT).length, 1)
  assert.equal((await sessions()).length, 2)
})

test('a challenge chosen by someone else gives them nothing', async t => {
  const { browser } = await setup(t)
  const person = browser()
  const attacker = browser()
  await person.signIn(HUB, 'ada@example.com')
  const theirs = (await attacker.visit(begin(TASK))).to
  const finish = (await person.visit(theirs.href)).to
  assert.equal((await person.visit(finish.href)).to.href, fallback(TASK))
  assert.equal((await attacker.visit(finish.href)).to.href, fallback(TASK))
  assert.equal(await attacker.who(TASK), null)
})

test('a code is only made for a page the browser opens, for an app of the list, and never when another site asks', async t => {
  const { app, browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  const issue = (await person.visit(begin(TASK))).to
  const refusals: Array<Record<string, string>> = [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-dest': 'image' }, { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-dest': 'empty' }]
  for (const refused of refusals) assert.equal((await person.visit(issue.href, refused)).to.href, fallback(TASK), JSON.stringify(refused))
  const head = await app.request(issue.pathname + issue.search, { method: 'HEAD', headers: { 'x-legan-edge': EDGE, 'x-legan-origin': HUB, 'x-legan-sign-in': split(), cookie: `${SESSION}=${person.jar(HUB).get(SESSION)}` } })
  assert.equal(head.headers.get('location'), fallback(TASK))
  for (const asked of ['evil', 'https://evil.example', 'legan', '', '__proto__', null]) {
    const url = new URL(issue)
    if (asked === null) url.searchParams.delete('app')
    else url.searchParams.set('app', asked)
    assert.equal((await person.visit(url.href)).to.origin, HUB, String(asked))
  }
  for (const challenge of ['', 'short', 'x'.repeat(200)]) {
    const url = new URL(issue)
    url.searchParams.set('challenge', challenge)
    assert.equal((await person.visit(url.href)).to.href, fallback(TASK))
  }
  assert.deepEqual(await codes(), [])
})

test('begin reached from another site waits on a page of its own, so the next step starts at our address', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  const res = await person.send(begin(TASK) + '&challenge=theirs&token=theirs', { headers: { ...NAVIGATES, 'sec-fetch-site': 'cross-site' } })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('location'), null)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'")
  assert.equal(await res.text(), '<!doctype html><title>Legan</title>')
  const refresh = res.headers.get('refresh') ?? ''
  assert.ok(!refresh.includes(secretOf(person.jar(TASK).get(ROUND))) && !refresh.includes('theirs'))
  const issue = refresh.match(/^0; url=(\S+)$/)?.[1] ?? ''
  assert.equal(new URL(issue).origin, HUB)
  assert.equal((await person.visit((await person.visit(issue)).to.href)).to.href, TASK + NEXT)
  assert.equal(await person.who(TASK), 'ada@example.com')
})

test('begin in a frame, in a script or for a picture sets nothing and asks nothing', async t => {
  const { browser } = await setup(t)
  for (const dest of ['iframe', 'image', 'empty']) {
    for (const site of ['same-origin', 'cross-site']) {
      const { res, to } = await browser().visit(begin(TASK), { 'sec-fetch-dest': dest, 'sec-fetch-site': site })
      assert.equal(to.href, fallback(TASK))
      assert.deepEqual(res.headers.getSetCookie(), [])
      assert.equal(res.headers.get('refresh'), null)
    }
  }
})

test('finish reached from another site signs nobody in, and spends the code', async t => {
  const { waiting } = await setup(t)
  const { person, finish } = await waiting()
  assert.equal((await person.visit(finish.href, { 'sec-fetch-site': 'cross-site' })).to.href, fallback(TASK))
  assert.equal((await person.visit(finish.href)).to.href, fallback(TASK))
  assert.equal(await person.who(TASK), null)
})

test('the page to open afterwards stays on this address at every step', async t => {
  const { browser, waiting } = await setup(t)
  for (const next of ['https://evil.example/acme', '//evil.example', '/\\evil.example', '/login', '/api/auth/session', 'javascript:alert(1)', '/a', 'acme']) assert.equal(safeNext(next, TASK), null, next)
  assert.equal(safeNext(NEXT, TASK), NEXT)
  const evil = 'https://evil.example/acme'
  const nobody = browser()
  const first = (await nobody.visit(begin(TASK, evil))).to
  assert.equal(first.searchParams.has('next'), false)
  first.searchParams.set('next', evil)
  assert.equal((await nobody.visit(first.href)).to.href, hubLogin('task', null))
  const { person, issue, finish } = await waiting()
  issue.searchParams.set('next', evil)
  assert.equal((await person.visit(issue.href)).to.searchParams.has('next'), false)
  finish.searchParams.set('next', evil)
  assert.equal((await person.visit(finish.href)).to.href, TASK + '/')
  assert.equal((await person.visit(finish.href)).to.href, TASK + '/')
  finish.searchParams.set('token', 'x'.repeat(43))
  person.jar(TASK).clear()
  assert.equal((await person.visit(finish.href)).to.href, fallback(TASK, null))
})

test('any number of tabs may ask before the sign-in, and every one of them opens after it', async t => {
  const { browser, sessions } = await setup(t)
  for (const [app, origin, next] of APPS) {
    const person = browser()
    const challenges = new Set()
    for (let tab = 0; tab < 30; tab++) {
      const issue = (await person.visit(begin(origin, next))).to
      challenges.add(issue.searchParams.get('challenge'))
      assert.equal((await person.visit(issue.href)).to.href, hubLogin(app, next), `tab ${tab}`)
    }
    assert.equal(challenges.size, 1)
    await person.signIn(HUB, `${app}@example.com`, { wait: 0 })
    for (let tab = 0; tab < 30; tab++) assert.equal((await person.follow(begin(origin, next))).end, origin + next, `tab ${tab}`)
    assert.equal(await person.who(origin), `${app}@example.com`)
  }
  assert.equal((await sessions()).length, 4)
})

test('tabs that come back at the same moment all open, and the count of a session that stands does not grow', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  const finishes = []
  for (let tab = 0; tab < 8; tab++) finishes.push((await person.visit((await person.visit(begin(TASK))).to.href)).to)
  const answers = await Promise.all(finishes.map(finish => person.ask(finish.href, { headers: NAVIGATES })))
  assert.deepEqual([...new Set(answers.map(res => res.headers.get('location')))], [TASK + NEXT])
  for (const res of answers) person.take(TASK, res)
  const count = person.jar(TASK).get(ROUND)
  assert.match(count ?? '', /\.1$/)
  assert.equal((await person.follow(begin(TASK))).end, TASK + NEXT)
  assert.equal(person.jar(TASK).get(ROUND), count)
})

test('a browser that loses what a hand-over gives it goes round three times and stops at the page of the app', async t => {
  const { later, browser, codes } = await setup(t)
  for (const lost of ['the session', 'the proof of the browser']) {
    const person = browser()
    await person.signIn(HUB, 'ada@example.com')
    let rounds = 0
    let end = ''
    for (; rounds < 10; rounds++) {
      const issue = (await person.visit(begin(TASK))).to
      if (issue.pathname !== `${ROUTE}/issue`) {
        end = issue.href
        break
      }
      const finish = (await person.visit(issue.href)).to
      if (lost === 'the proof of the browser') finish.searchParams.set('token', 'x'.repeat(43))
      await person.visit(finish.href)
      person.jar(TASK).delete(SESSION)
    }
    assert.equal(rounds, 3, lost)
    assert.equal(end, fallback(TASK), lost)
    const refused = await person.visit(begin(TASK))
    assert.deepEqual(refused.res.headers.getSetCookie(), [], 'a refused round does not make the wait longer')
    assert.equal((await person.follow(begin(FACTORY, APPS[1][2]))).end, FACTORY + APPS[1][2], 'each app has its own count')
    later(121)
    person.jar(TASK).delete(ROUND)
    assert.equal((await person.follow(begin(TASK))).end, TASK + NEXT)
  }
  assert.ok((await codes()).length <= 10)
})

for (const [name, leave] of [['the app', TASK], ['the site', HUB]] as const) {
  test(`a person who signs out at ${name} and in again many times within two minutes reaches the app every time`, async t => {
    const { browser } = await setup(t)
    const person = browser()
    for (let time = 0; time < 6; time++) {
      const email = `ada${time}@example.com`
      await person.signIn(HUB, email, { wait: 1 })
      const { seen, end } = await person.follow(begin(TASK))
      assert.deepEqual(seen, ['begin', 'issue', 'finish'], `time ${time}`)
      assert.equal(end, TASK + NEXT, `time ${time}`)
      assert.equal(await person.who(TASK), email, `time ${time}`)
      assert.equal((await person.signOut(leave)).status, 204)
      assert.equal(await person.who(TASK), null)
    }
  })
}

test('the count starts again only with a session that stands, and keeps the proof of the browser', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  await person.follow(begin(TASK))
  const counted = person.jar(TASK).get(ROUND)
  assert.match(counted ?? '', /\.1$/)
  const session = person.jar(TASK).get(SESSION) ?? ''
  for (const lost of [undefined, 'x'.repeat(43)]) {
    if (lost) person.jar(TASK).set(SESSION, lost)
    else person.jar(TASK).delete(SESSION)
    assert.equal(await person.who(TASK), null)
    assert.equal(person.jar(TASK).get(ROUND), counted)
  }
  person.jar(TASK).set(SESSION, session)
  assert.equal(await person.who(TASK), 'ada@example.com')
  assert.equal(person.jar(TASK).get(ROUND), `${secretOf(counted)}.0`)
  assert.ok(!(await person.send(TASK + '/api/auth/session')).headers.getSetCookie().some(line => line.startsWith(ROUND)))
})

test('a count or a value the server did not write starts a new one, and nothing in an address changes the count', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  for (const forged of ['x', 'x'.repeat(43), 'x'.repeat(43) + '.', 'x'.repeat(43) + '.-1', 'x'.repeat(43) + '.100', 'x'.repeat(43) + '.1e1']) {
    person.jar(TASK).set(ROUND, forged)
    await person.visit(begin(TASK))
    assert.match(person.jar(TASK).get(ROUND) ?? '', /^[A-Za-z0-9_-]{43}\.0$/)
    assert.ok(!person.jar(TASK).get(ROUND)?.startsWith('xxxxx'))
  }
  person.jar(TASK).set(ROUND, 'y'.repeat(43) + '.3')
  for (const more of ['', '&open', '&fresh', '&fresh=1', '&round=0', '&mail', '&app=task']) {
    const { res, to } = await person.visit(begin(TASK) + more)
    assert.equal(to.href, fallback(TASK), more)
    assert.deepEqual(res.headers.getSetCookie(), [], more)
  }
})

test('a browser that keeps no cookies ends at a page after one round trip', async t => {
  const { browser } = await setup(t)
  for (const signedIn of [false, true]) {
    const person = browser()
    if (signedIn) await person.signIn(HUB, 'ada@example.com')
    const steps = []
    let at = new URL(begin(TASK))
    while (at.pathname.startsWith(ROUTE)) {
      steps.push(at.pathname.split('/').at(-1))
      at = (await person.visit(at.href)).to
      person.jar(TASK).clear()
    }
    assert.deepEqual(steps, signedIn ? ['begin', 'issue', 'finish'] : ['begin', 'issue'])
    assert.equal(at.href, signedIn ? fallback(TASK) : hubLogin())
  }
})

test('one session makes at most twenty codes a minute, also when asked at once, and the limit ends at the page of the app', async t => {
  const { later, browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  const issue = `${HUB}${ROUTE}/issue?${new URLSearchParams({ app: 'task', challenge: 'x'.repeat(43), next: NEXT })}`
  const ends = await Promise.all(Array.from({ length: 25 }, () => person.visit(issue)))
  assert.equal(ends.filter(({ to }) => to.pathname === `${ROUTE}/finish`).length, 20)
  assert.equal(ends.filter(({ to }) => to.href === fallback(TASK)).length, 5)
  assert.equal((await codes()).length, 20)
  later(60)
  assert.equal((await person.visit(issue)).to.pathname, `${ROUTE}/finish`)
})

test('a session that is already there when finish arrives stays, and the code is spent', async t => {
  const { codes, waiting } = await setup(t)
  const { person, issue, finish } = await waiting()
  const other = (await person.visit(issue.href)).to
  await person.visit(finish.href)
  const own = person.jar(TASK).get(SESSION)
  const { res, to } = await person.visit(other.href)
  assert.equal(to.href, TASK + NEXT)
  assert.deepEqual(res.headers.getSetCookie(), [])
  assert.equal(person.jar(TASK).get(SESSION), own)
  assert.ok((await codes()).every(code => code.used_at))
})

for (const delay of [0.5, 10, 59]) {
  test(`a new sign-in at legan.app ends every earlier session and code of that browser's family, ${delay} s into a hand-over`, async t => {
    const { later, browser, codes, waiting, sessions } = await setup(t)
    for (const order of ['the answer is late', 'the request is late'] as const) {
      const { person, finish } = await waiting()
      const otherApp = await person.follow(begin(FACTORY, APPS[1][2]))
      assert.equal(otherApp.end, FACTORY + APPS[1][2])
      const early = person.jar(TASK).get(ROUND)
      const answered = order === 'the answer is late' ? await person.ask(finish.href, { headers: NAVIGATES }) : null
      const hub = person.jar(HUB).get(SESSION)
      later(delay)
      await person.signIn(HUB, 'ben@example.com', { wait: 0 })
      assert.ok((await codes()).every(code => code.used_at), 'no code of the earlier family is left')
      assert.notEqual(person.jar(HUB).get(SESSION), hub)
      const res = answered ?? (await person.ask(finish.href, { headers: { ...NAVIGATES, cookie: `${ROUND}=${early}` } }))
      person.take(TASK, res)
      assert.equal(await person.who(TASK), null, order)
      assert.equal(await person.who(FACTORY), null, order)
      assert.equal(await person.who(HUB), 'ben@example.com')
      person.jar(TASK).delete(ROUND)
      assert.equal((await person.follow(begin(TASK))).end, TASK + NEXT)
      assert.equal(await person.who(TASK), 'ben@example.com', order)
    }
    assert.ok((await sessions()).length > 0)
    assert.equal(await browser().who(TASK), null)
  })
}

test('signing out anywhere ends the whole family at once, and no other session of the account', async t => {
  const { browser, sessions } = await setup(t)
  const phone = browser()
  await phone.signIn(HUB, 'ada@example.com')
  for (const from of ALL) {
    const person = browser()
    await person.signIn(HUB, 'ada@example.com')
    for (const [, origin, next] of APPS) await person.follow(begin(origin, next))
    for (const origin of ALL) assert.equal(await person.who(origin), 'ada@example.com')
    assert.equal((await person.signOut(from)).status, 204)
    for (const origin of ALL) assert.equal(await person.who(origin), null)
    assert.equal(await phone.who(HUB), 'ada@example.com')
    assert.equal((await sessions()).length, 1)
  }
})

test('a link for another account, opened by someone who is signed in, names its own account and changes nothing before the press', async t => {
  const { browser, mailTo, later, sessions } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  for (const [, origin, next] of APPS) await person.follow(begin(origin, next))
  const everywhere = () => Promise.all(ALL.map(origin => person.who(origin)))
  later(61)
  assert.equal((await browser().post(HUB, '/api/auth/start', { email: 'ben@example.com' })).status, 204)
  const token = mailTo('ben@example.com')?.text.match(/#token=(\S+)/)?.[1]
  const before = await sessions()
  const opened = await person.post(HUB, '/api/auth/link', { token })
  assert.deepEqual(await opened.json(), { email: 'ben@example.com' })
  assert.deepEqual(opened.headers.getSetCookie(), [])
  assert.deepEqual(await sessions(), before)
  assert.deepEqual(await everywhere(), ALL.map(() => 'ada@example.com'))
  assert.equal((await person.post(HUB, '/api/auth/verify', { token })).status, 200)
  assert.deepEqual(await everywhere(), ['ben@example.com', null, null])
  assert.equal((await sessions()).length, 1)
})

type Entry = { id: string; current: boolean; browser: string | null; signedInAt: string; lastUsedAt: string }
const LAPTOP = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' }

async function twoPlaces(t: test.TestContext) {
  const stage = await setup(t)
  const [laptop, phone] = [stage.browser(), stage.browser()]
  await phone.signIn(HUB, 'ada@example.com')
  await laptop.signIn(HUB, 'ada@example.com', { headers: LAPTOP })
  const everywhere = async (person: typeof laptop) => {
    for (const [, origin, next] of APPS) await person.follow(begin(origin, next))
  }
  await everywhere(phone)
  const list = async (person: typeof laptop, origin: string = HUB) => {
    const res = await person.send(origin + '/api/auth/sessions')
    assert.equal(res.status, 200)
    return ((await res.json()) as { sessions: Entry[] }).sessions
  }
  const end = (person: typeof laptop, origin: string, id = '') => person.send(`${origin}/api/auth/sessions${id && '/' + id}`, { method: 'DELETE', headers: { origin, 'content-type': 'application/json' } })
  const at = (person: typeof laptop) => Promise.all(ALL.map(origin => person.who(origin)))
  return { ...stage, laptop, phone, everywhere, list, end, at }
}
const EVERYWHERE = ALL.map(() => 'ada@example.com')
const NOWHERE = ALL.map(() => null)

test('one sign-in is one row at every address it covers, the same row before and after an app joins, and current at each of them', async t => {
  const { laptop, phone, everywhere, list, later } = await twoPlaces(t)
  const [before] = await list(laptop)
  later(1)
  await everywhere(laptop)
  for (const origin of ALL) {
    const [mine, other, ...more] = await list(laptop, origin)
    assert.deepEqual([mine?.id, mine?.current, mine?.browser], [before?.id, true, 'Chrome on Linux'], origin)
    assert.deepEqual([other?.current, other?.browser, more.length], [false, null, 0], origin)
  }
  const [theirs, ours] = await list(phone, FACTORY)
  assert.deepEqual([theirs?.current, ours?.id], [true, before?.id])
})

test('the list says nothing that opens, finds or names a session elsewhere', async t => {
  const { laptop, phone, everywhere, platform } = await twoPlaces(t)
  await everywhere(laptop)
  const text = await (await laptop.send(HUB + '/api/auth/sessions')).text()
  for (const entry of (JSON.parse(text) as { sessions: Entry[] }).sessions) assert.deepEqual(Object.keys(entry).toSorted(), ['browser', 'current', 'id', 'lastUsedAt', 'signedInAt'])
  const rows = (await platform.db.query<{ token_hash: Buffer; link_id: string; family_mark: Buffer }>(`select token_hash, link_id, family_mark from identity_sessions`)).rows
  const secrets = rows.flatMap(row => [row.link_id, ...[row.token_hash, row.family_mark].flatMap(value => [value.toString('hex'), value.toString('base64url')])])
  for (const person of [laptop, phone]) for (const origin of ALL) secrets.push(person.jar(origin).get(SESSION) ?? '')
  assert.ok(secrets.length > 20 && secrets.every(Boolean))
  for (const secret of secrets) assert.ok(!text.includes(secret))
})

test('ending a session from any address ends it at every address it covers, and the current one stays', async t => {
  const { laptop, phone, everywhere, list, end, at } = await twoPlaces(t)
  await everywhere(laptop)
  for (const from of ALL) {
    assert.deepEqual(await at(phone), EVERYWHERE)
    const other = (await list(laptop, from)).find(entry => !entry.current)
    assert.equal((await end(laptop, from, other?.id)).status, 204)
    assert.deepEqual(await at(phone), NOWHERE)
    assert.deepEqual(await at(laptop), EVERYWHERE)
    assert.equal((await list(laptop, from)).length, 1)
    assert.equal((await end(laptop, from, other?.id)).status, 404)
    await phone.signIn(HUB, 'ada@example.com')
    await everywhere(phone)
  }
})

test('a sign-in without a browser name gets one when it is next extended, at every address, and a name it has is never replaced', async t => {
  const { laptop, phone, everywhere, list, later } = await twoPlaces(t)
  await everywhere(laptop)
  const use = (person: typeof laptop, browser: string) => person.send(TASK + '/api/auth/session', { headers: { 'user-agent': browser } })
  const names = async () => (await list(laptop)).map(entry => entry.browser)
  const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
  await use(phone, iPhone)
  assert.deepEqual(await names(), ['Chrome on Linux', null])
  later(3600)
  await use(laptop, iPhone)
  await use(phone, 'Worker')
  assert.deepEqual(await names(), ['Chrome on Linux', null])
  later(3600)
  await use(phone, iPhone)
  assert.deepEqual(await names(), ['Chrome on Linux', 'Safari on iPhone'])
  later(3600)
  await use(phone, LAPTOP['user-agent'])
  assert.deepEqual((await list(phone, FACTORY)).find(entry => entry.current)?.browser, 'Safari on iPhone')
})

test('the current session is ended by logging out alone, from whichever address the list is asked', async t => {
  const { laptop, everywhere, list, end, at } = await twoPlaces(t)
  await everywhere(laptop)
  for (const origin of ALL) {
    const mine = (await list(laptop, origin)).find(entry => entry.current)
    const res = await end(laptop, origin, mine?.id)
    assert.equal(res.status, 409)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'current_session')
  }
  assert.deepEqual(await at(laptop), EVERYWHERE)
})

for (const joined of [false, true]) {
  test(`ending all others keeps the current sign-in at every address and no other person's, ${joined ? 'with' : 'without'} an app of its own`, async t => {
    const { laptop, phone, everywhere, list, end, at, browser, later } = await twoPlaces(t)
    const [tablet, ben] = [browser(), browser()]
    await tablet.signIn(HUB, 'ada@example.com')
    await ben.signIn(HUB, 'ben@example.com')
    const onItsWay = (await tablet.visit((await tablet.visit(begin(TASK))).to.href)).to
    if (joined) await everywhere(laptop)
    later(1)
    assert.equal((await end(laptop, joined ? TASK : HUB)).status, 204)
    assert.deepEqual(await at(phone), NOWHERE)
    assert.equal((await tablet.visit(onItsWay.href)).to.href, fallback(TASK))
    assert.equal(await tablet.who(HUB), null)
    assert.equal(await ben.who(HUB), 'ben@example.com')
    assert.deepEqual(await at(laptop), joined ? EVERYWHERE : ['ada@example.com', null, null])
    assert.deepEqual((await list(laptop)).map(entry => entry.current), [true])
  })
}

test('in the split the list leaves out a sign-in that no longer counts, and ending all others ends it too', async t => {
  const stage = await setup(t)
  const old = await oldSession(stage, TASK)
  stage.platform.clock.advance(1000)
  stage.state.said = split(stage.platform.clock.now().getTime())
  const person = stage.browser()
  await person.signIn(HUB, 'ada@example.com')
  const { sessions } = (await (await person.send(HUB + '/api/auth/sessions')).json()) as { sessions: Entry[] }
  assert.deepEqual(sessions.map(entry => entry.current), [true])
  assert.equal((await person.send(HUB + '/api/auth/sessions', { method: 'DELETE', headers: { origin: HUB, 'content-type': 'application/json' } })).status, 204)
  stage.state.said = 'anywhere'
  assert.equal(await old.who(TASK), null)
  assert.equal(await person.who(HUB), 'ada@example.com')
})

test('a sign-out from a page of another person ends nothing, at any address', async t => {
  const { platform, browser, waiting } = await setup(t)
  await browser().signIn(HUB, 'ben@example.com')
  const { person, finish } = await waiting()
  await person.visit(finish.href)
  const ids = new Map((await platform.db.query<{ id: string; email: string }>(`select id, email from identity_accounts`)).rows.map(row => [row.email, row.id]))
  for (const from of [HUB, TASK]) {
    const refused = await person.signOut(from, ids.get('ben@example.com'))
    assert.equal(refused.status, 409)
    assert.deepEqual(refused.headers.getSetCookie(), [])
    for (const origin of [HUB, TASK]) assert.equal(await person.who(origin), 'ada@example.com')
  }
  assert.equal((await person.signOut(TASK, ids.get('ada@example.com'))).status, 204)
  assert.equal(await person.who(HUB), null)
})

test('using one app keeps the whole family alive, with one write an hour', async t => {
  const { platform, later, browser, sessions } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  await person.follow(begin(TASK))
  await person.follow(begin(FACTORY, APPS[1][2]))
  for (let day = 0; day < 40; day += 20) {
    platform.clock.advance(20 * DAY)
    assert.equal(await person.who(TASK), 'ada@example.com')
  }
  const now = platform.clock.now().getTime()
  assert.deepEqual((await sessions()).map(row => row.expires_at.getTime()), Array.from({ length: 3 }, () => now + 30 * DAY))
  later(1800)
  person.jar(FACTORY).delete(ROUND)
  const quiet = await person.send(FACTORY + '/api/auth/session')
  assert.deepEqual(quiet.headers.getSetCookie(), [])
  assert.deepEqual((await sessions()).map(row => row.expires_at.getTime()), Array.from({ length: 3 }, () => now + 30 * DAY))
  for (const origin of ALL) assert.equal(await person.who(origin), 'ada@example.com')
  platform.clock.advance(30 * DAY)
  for (const origin of ALL) assert.equal(await person.who(origin), null)
})

async function cutOff(t: test.TestContext) {
  const stage = await setup(t)
  const { person, finish } = await stage.waiting()
  await person.visit(finish.href)
  stage.later(1)
  const mark = stage.platform.clock.now().getTime()
  person.jar(TASK).clear()
  person.jar(TASK).set(MARK, String(mark))
  const visit = async () => {
    person.jar(TASK).delete(ROUND)
    return (await person.follow(begin(TASK))).end
  }
  return { ...stage, person, mark, visit }
}

test('a logout that was cut off is completed by the next visit: the older session ends everywhere, and legan.app asks for a sign-in', async t => {
  const { later, browser, sessions, person, mark, visit } = await cutOff(t)
  const phone = browser()
  await phone.signIn(HUB, 'ada@example.com')
  await person.follow(begin(FACTORY, APPS[1][2]))
  assert.equal(await person.who(FACTORY), 'ada@example.com')
  assert.equal(await visit(), withNext(TASK + '/login', NEXT))
  for (const origin of ALL) assert.equal(await person.who(origin), null)
  assert.equal(await phone.who(HUB), 'ada@example.com')
  assert.equal((await sessions()).length, 1)
  assert.equal(await visit(), hubLogin())
  assert.equal(Number(person.jar(TASK).get(MARK)), mark)
  later(1)
  await person.signIn(HUB, 'ada@example.com')
  assert.equal(await visit(), TASK + NEXT)
  assert.equal(Number(person.jar(TASK).get(MARK)), mark)
})

test('a logout completed by a later visit also ends the sign-ins of that person from before the split', async t => {
  const stage = await setup(t)
  const { platform, state, later } = stage
  const laptop = await oldSession(stage, TASK)
  const ben = await oldSession(stage, TASK, 'ben@example.com')
  later(1)
  state.said = split(platform.clock.now().getTime())
  const person = stage.browser()
  await person.signIn(HUB, 'ada@example.com')
  later(1)
  person.jar(TASK).set(MARK, String(platform.clock.now().getTime()))
  assert.equal((await person.follow(begin(TASK))).end, withNext(TASK + '/login', NEXT))
  state.said = 'anywhere'
  assert.equal(await laptop.who(TASK), null)
  assert.equal(await person.who(HUB), null)
  assert.equal(await ben.who(TASK), 'ben@example.com')
})

test('a sign-in at the very time of the logout does not count as later', async t => {
  const { platform, person, visit } = await cutOff(t)
  await person.signIn(HUB, 'ada@example.com')
  person.jar(TASK).set(MARK, String(platform.clock.now().getTime()))
  assert.equal(await visit(), withNext(TASK + '/login', NEXT))
  await person.signIn(HUB, 'ada@example.com')
  person.jar(TASK).set(MARK, String(platform.clock.now().getTime() - 1))
  assert.equal(await visit(), TASK + NEXT)
})

test('a mark that cannot be read or lies in the future counts as now and is rewritten, so a later sign-in is handed over', async t => {
  const { platform, later, person, visit } = await cutOff(t)
  for (const broken of ['', 'soon', '-1', '1e3', '9'.repeat(16), String(platform.clock.now().getTime() + 1000 * DAY)]) {
    later(3601)
    await person.signIn(HUB, 'ada@example.com')
    later(1)
    person.jar(TASK).set(MARK, broken)
    assert.equal(await visit(), withNext(TASK + '/login', NEXT), broken)
    assert.equal(Number(person.jar(TASK).get(MARK)), platform.clock.now().getTime(), broken)
    await person.signIn(HUB, 'ada@example.com')
    assert.equal(await visit(), TASK + NEXT, broken)
    person.jar(TASK).delete(SESSION)
  }
})

test('outside the split, or without a readable switch time, every hand-over route does nothing, however its address is written', async t => {
  const { app, state, platform, codes, sessions, waiting } = await setup(t)
  const { person, issue, finish } = await waiting()
  const before = await codes()
  const held = await sessions()
  const cookies = [...person.jar(HUB), ...person.jar(TASK)].map(([name, value]) => `${name}=${value}`).join('; ')
  const future = `site;since=${platform.clock.now().getTime() + 60 * SECOND}`
  for (const said of ['anywhere', 'site', 'site;', 'site;since=', 'site;since=soon', 'site;since=-1', ` ${split()}x`, 'on', '', future, undefined]) {
    for (const origin of ALL) {
      for (const [step, search] of [['begin', `?next=${encodeURIComponent(NEXT)}`], ['issue', issue.search], ['finish', finish.search]] as const) {
        for (const path of [`${ROUTE}/${step}`, `/api/auth/%68andover/${step}`, `/api/%61uth/handover/${step}`, `/api/auth/handover%2F${step}`, `${ROUTE}/${step}/`]) {
          for (const method of ['GET', 'HEAD', 'POST']) {
            const res = await app.request(path + search, { method, headers: { ...NAVIGATES, 'x-legan-edge': EDGE, 'x-legan-origin': origin, origin, 'content-type': 'application/json', cookie: cookies, ...(said === undefined ? {} : { 'x-legan-sign-in': said }) } })
            assert.deepEqual(res.headers.getSetCookie(), [], `${said}, ${method} ${path}`)
            if (res.status === 302) assert.ok(res.headers.get('location')?.startsWith(`${origin}/login?here`), `${said}, ${method} ${path}`)
            else assert.equal(res.status, 404, `${said}, ${method} ${path}`)
          }
        }
      }
    }
  }
  assert.deepEqual(await codes(), before)
  assert.deepEqual(await sessions(), held)
  state.said = split()
  assert.equal((await person.visit(finish.href)).to.href, TASK + NEXT)
})

test('without an edge secret the server cannot know the address, so it shows the sign-in page', async t => {
  const { app, platform } = await testApp([identity], { taskOrigin: TASK, factoryOrigin: FACTORY })
  t.after(() => platform.close())
  for (const step of ['begin', 'issue', 'finish']) {
    const res = await app.request(`${ROUTE}/${step}?app=task&challenge=${'x'.repeat(43)}&token=${'x'.repeat(43)}&next=%2Facme`, { headers: { 'x-legan-origin': TASK, 'x-legan-sign-in': split() } })
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), '/login?here&next=%2Facme')
    assert.deepEqual(res.headers.getSetCookie(), [])
  }
})

test('an error on the way shows the page of the app, and the log holds neither the code nor the secret of the browser', async t => {
  const { platform, waiting } = await setup(t)
  const { person, issue, finish } = await waiting()
  const secrets = [finish.searchParams.get('token'), issue.searchParams.get('challenge'), secretOf(person.jar(TASK).get(ROUND)), person.jar(HUB).get(SESSION)]
  await person.visit(finish.href)
  secrets.push(person.jar(TASK).get(SESSION))
  person.jar(TASK).delete(SESSION)
  await person.visit(finish.href)
  await platform.db.query(`alter table identity_handovers rename to identity_gone`)
  assert.equal((await person.visit(finish.href)).to.href, fallback(TASK))
  assert.equal((await person.visit(issue.href)).to.href, fallback(TASK))
  const events = platform.logs.map(line => line['event'])
  for (const event of ['identity.handover_issued', 'identity.handover_finished', 'identity.handover_refused', 'identity.handover_failed']) assert.ok(events.includes(event), event)
  const logged = JSON.stringify(platform.logs)
  for (const secret of secrets) {
    assert.ok(secret)
    assert.ok(!logged.includes(secret), 'a secret was logged')
  }
})

const oldSession = async (stage: Awaited<ReturnType<typeof setup>>, origin: string, email = 'ada@example.com') => {
  const person = stage.browser()
  stage.state.said = 'anywhere'
  await person.signIn(origin, email)
  return person
}

test('in the split only a sign-in at legan.app after the switch counts, and going back to on brings every old session back at once', async t => {
  const stage = await setup(t)
  const { platform, state, later, browser } = stage
  const old = new Map<string, ReturnType<typeof browser>>()
  for (const origin of ALL) old.set(origin, await oldSession(stage, origin, `${new URL(origin).hostname}@example.com`))
  const kept = await stage.sessions()
  later(1)
  const since = platform.clock.now().getTime()
  for (const origin of ALL) assert.ok(await old.get(origin)!.who(origin), 'the answer is remembered')
  state.said = split(since)
  for (const origin of ALL) {
    assert.equal(await old.get(origin)!.who(origin), null, origin)
    assert.equal((await old.get(origin)!.send(origin + '/api/auth/workspace', { method: 'PATCH', headers: { origin, 'content-type': 'application/json' }, body: '{"name":"X"}' })).status, 401)
  }
  assert.equal((await old.get(HUB)!.follow(begin(TASK))).end, hubLogin())
  assert.deepEqual(await stage.sessions(), kept)
  state.said = 'anywhere'
  for (const origin of ALL) assert.equal(await old.get(origin)!.who(origin), `${new URL(origin).hostname}@example.com`)
})

test('the switch time is part of an answer from memory, in both directions', async t => {
  const stage = await setup(t)
  const { platform, state, browser } = stage
  const old = await oldSession(stage, HUB)
  const change = (person: ReturnType<typeof browser>) => person.send(HUB + '/api/auth/workspace', { method: 'PATCH', headers: { origin: HUB, 'content-type': 'application/json' }, body: '{"slug":"x"}' })
  assert.equal((await change(old)).status, 400)
  state.said = split(platform.clock.now().getTime())
  assert.equal((await change(old)).status, 401)
  state.said = 'anywhere'
  assert.equal((await change(old)).status, 400)
})

test('a lost header counts nobody once a split has been seen, and changes nothing before that', async t => {
  const stage = await setup(t)
  const { platform, state, browser } = stage
  const old = await oldSession(stage, TASK)
  state.said = undefined
  assert.equal(await old.who(TASK), 'ada@example.com')
  await browser().signIn(TASK, 'ben@example.com')
  state.said = split(platform.clock.now().getTime())
  const fresh = browser()
  await fresh.signIn(HUB, 'ada@example.com')
  const good = state.said
  for (const lost of [undefined, 'site', 'site;since=', 'site;since=soon', 'elsewhere', split(platform.clock.now().getTime() + 6 * SECOND)]) {
    state.said = lost
    assert.equal(await old.who(TASK), null, String(lost))
    assert.equal(await fresh.who(HUB), null, String(lost))
    assert.equal((await browser().post(HUB, '/api/auth/start', { email: 'cy@example.com' })).status, 503)
    state.said = good
    assert.equal(await fresh.who(HUB), 'ada@example.com')
  }
})

test('a second server that shares the database gives the same answers, also when it has not heard of the switch', async t => {
  const stage = await setup(t)
  const { platform } = stage
  const old = await oldSession(stage, TASK)
  const { createApp } = await import('../../platform/index.ts')
  const second = createApp([identity], platform)
  const token = `${SESSION}=${old.jar(TASK).get(SESSION)}`
  const asks = async (server: typeof second, said: string | undefined) => (await server.request('/api/auth/session', { headers: { 'x-legan-edge': EDGE, 'x-legan-origin': TASK, cookie: token, ...(said === undefined ? {} : { 'x-legan-sign-in': said }) } })).status
  const since = split(platform.clock.now().getTime())
  for (const [said, status] of [['anywhere', 200], [undefined, 200], [since, 401], [undefined, 401], ['anywhere', 200], [since, 401]] as const) {
    assert.deepEqual([await asks(stage.app, said), await asks(second, said)], [status, status], String(said))
  }
})

test('split, on, split: a new switch time asks everyone to sign in again, and a logout in the split holds after going back', async t => {
  const stage = await setup(t)
  const { platform, state, later, browser } = stage
  const ada = await oldSession(stage, TASK)
  const ben = await oldSession(stage, TASK, 'ben@example.com')
  const other = await oldSession(stage, TASK)
  later(1)
  state.said = split(platform.clock.now().getTime())
  await ada.signIn(HUB, 'ada@example.com')
  await ada.follow(begin(FACTORY, APPS[1][2]))
  await ben.signIn(HUB, 'ben@example.com')
  assert.equal((await ada.signOut(FACTORY)).status, 204)
  state.said = 'anywhere'
  assert.equal(await ada.who(TASK), null)
  assert.equal(await other.who(TASK), null)
  assert.equal(await ben.who(TASK), 'ben@example.com')
  assert.equal(await ben.who(HUB), 'ben@example.com')
  later(1)
  state.said = split(platform.clock.now().getTime())
  for (const origin of ALL) assert.equal(await ben.who(origin), null)
  assert.equal((await ben.follow(begin(TASK))).end, hubLogin())
  assert.equal(await browser().who(HUB), null)
})

test('in the split a session made at an app address counts at no address, whenever it was made', async t => {
  const stage = await setup(t)
  const { platform, state, later, browser } = stage
  const since = START.getTime() + 2000 * SECOND
  for (const when of ['before the switch', 'after it']) {
    for (const [app, origin, next] of APPS) {
      if (when === 'after it' && platform.clock.now().getTime() <= since) later(3600)
      state.said = 'anywhere'
      const person = browser()
      await person.signIn(origin, `${app}@example.com`, { wait: 3601 })
      const token = person.jar(origin).get(SESSION) ?? ''
      state.said = split(when === 'after it' ? since : platform.clock.now().getTime())
      for (const at of ALL) {
        person.jar(at).set(SESSION, token)
        assert.equal(await person.who(at), null, `${app}, ${when}, at ${at}`)
        assert.equal((await person.post(at, '/api/auth/workspace', { name: 'Another' })).status, 401)
      }
      for (const at of [TASK, FACTORY]) assert.equal(new URL((await person.follow(begin(at, null))).end).origin, HUB)
      assert.equal((await person.follow(begin(origin, next))).end, hubLogin(app, next))
    }
  }
})

test('a logout at legan.app signs every app out without a visit to it, and leaves nobody else out', async t => {
  const { browser, sessions } = await setup(t)
  const person = browser()
  const other = browser()
  for (const [who, email] of [[person, 'ada@example.com'], [other, 'ben@example.com']] as const) {
    await who.signIn(HUB, email)
    for (const [, origin, next] of APPS) await who.follow(begin(origin, next))
  }
  assert.equal((await person.signOut(HUB)).status, 204)
  for (const [, origin] of APPS) {
    assert.ok(person.jar(origin).has(SESSION))
    assert.equal((await person.send(origin + '/api/auth/session')).status, 401)
    assert.equal((await person.post(origin, '/api/auth/workspace', { name: 'Another' })).status, 401)
  }
  for (const origin of ALL) assert.equal(await other.who(origin), 'ben@example.com')
  assert.equal((await sessions()).length, 3)
})

test('in the split an app address gives out a session in one way only, and that one is linked to a sign-in at legan.app', async t => {
  const { platform, browser, later, sessions, mailTo } = await setup(t)
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  later(3601)
  await browser().post(HUB, '/api/auth/start', { email: 'ada@example.com' })
  const mail = mailTo('ada@example.com')?.text ?? ''
  const token = mail.match(/#token=([A-Za-z0-9_-]{43})/)?.[1]
  const code = mail.match(/^(\d{6})$/m)?.[1]
  assert.ok(token && code)
  for (const [, origin, next] of APPS) {
    const visitor = browser()
    const answers: Response[] = [
      await visitor.post(origin, '/api/auth/start', { email: 'ada@example.com' }),
      await visitor.post(origin, '/api/auth/verify', { token }),
      await visitor.post(origin, '/api/auth/verify', { email: 'ada@example.com', code }),
      await visitor.post(origin, '/api/auth/workspace', { name: 'Another' }),
      await visitor.send(origin + '/api/auth/session'),
      await visitor.send(`${origin}${ROUTE}/issue?app=task&challenge=${'x'.repeat(43)}`),
      await visitor.send(`${origin}${ROUTE}/finish?token=${'x'.repeat(43)}`),
      await visitor.send(begin(origin, next)),
    ]
    assert.deepEqual(answers.flatMap(res => res.headers.getSetCookie()).filter(line => line.startsWith(SESSION)), [])
    assert.equal((await sessions()).length, origin === TASK ? 1 : 2)
    await person.follow(begin(origin, next))
  }
  const rows = await platform.db.query<{ n: number }>(`select count(*)::int as n from identity_sessions where link_id = (select link_id from identity_sessions order by created_at limit 1) and signed_in_origin = $1`, [HUB])
  assert.equal(rows.rows[0]?.n, 3)
  assert.equal((await browser().post(HUB, '/api/auth/verify', { token })).status, 200)
})

const familyOf = async (stage: Awaited<ReturnType<typeof setup>>, size: number) => {
  const rows = await stage.sessions()
  assert.equal(rows.length, size)
  assert.equal(new Set(rows.map(row => row.expires_at.getTime())).size, Math.min(size, 1), 'a family ends together')
  const extended = await stage.platform.db.query<{ n: number }>(`select count(distinct extended_at)::int as n from identity_sessions`)
  assert.equal(extended.rows[0]?.n, Math.min(size, 1))
  return rows[0]?.expires_at.getTime() ?? null
}

test('every session of a family has the same end, from the sign-in to the last day', async t => {
  const stage = await setup(t)
  const { platform, browser } = stage
  const day = (n: number) => platform.clock.advance(n * DAY)
  const now = () => platform.clock.now().getTime()
  const person = browser()
  await person.signIn(HUB, 'ada@example.com')
  let end = await familyOf(stage, 1)
  day(4)
  await person.visit((await person.visit((await person.visit(begin(TASK))).to.href)).to.href)
  assert.equal(await familyOf(stage, 2), end)
  assert.equal(await person.who(TASK), 'ada@example.com')
  assert.equal(await familyOf(stage, 2), (end = now() + 30 * DAY))
  day(9)
  const finish = (await person.visit((await person.visit(begin(FACTORY, APPS[1][2]))).to.href)).to
  assert.equal(await familyOf(stage, 2), end)
  await person.visit(finish.href)
  assert.equal(await familyOf(stage, 3), end)
  assert.equal(await person.who(FACTORY), 'ada@example.com')
  assert.equal(await familyOf(stage, 3), (end = now() + 30 * DAY))
  for (let used = 0; used < 3; used++) {
    day(20)
    assert.equal(await person.who(TASK), 'ada@example.com')
    assert.equal(await familyOf(stage, 3), (end = now() + 30 * DAY))
  }
  stage.later(1800)
  assert.equal(await person.who(FACTORY), 'ada@example.com')
  assert.equal(await familyOf(stage, 3), end)
  platform.clock.set(new Date(end - 1))
  await browser().post(HUB, '/api/auth/start', { email: 'cleaner@example.com' })
  assert.equal(await familyOf(stage, 3), end)
  platform.clock.set(new Date(end))
  for (const origin of ALL) assert.equal(await person.who(origin), null)
  stage.later(3600)
  await browser().post(HUB, '/api/auth/start', { email: 'cleaner@example.com' })
  assert.equal(await familyOf(stage, 0), null)
})

for (const used of [true, false]) {
  test(`an app opened first on day 29 ends with the sign-in it came from, ${used ? 'and using it moves both' : 'also when nobody uses it again'}, so the next person never lands in it`, async t => {
    const stage = await setup(t)
    const { platform, browser } = stage
    const [, , factoryPage] = APPS[1]
    const shared = browser()
    await shared.signIn(HUB, 'ada@example.com')
    await shared.follow(begin(TASK))
    platform.clock.advance(29 * DAY)
    assert.equal((await shared.follow(begin(FACTORY, factoryPage))).end, FACTORY + factoryPage)
    if (used) assert.equal(await shared.who(FACTORY), 'ada@example.com')
    platform.clock.advance(6 * DAY)
    const [hub, factory] = [await shared.who(HUB), await shared.who(FACTORY)]
    assert.deepEqual([hub, factory], used ? ['ada@example.com', 'ada@example.com'] : [null, null])
    await shared.signIn(HUB, 'ben@example.com')
    assert.notEqual(await shared.who(FACTORY), 'ada@example.com')
    assert.equal((await shared.follow(begin(FACTORY, factoryPage))).end, FACTORY + factoryPage)
    for (const origin of [HUB, FACTORY]) assert.equal(await shared.who(origin), 'ben@example.com')
  })
}

test('a hand-over and an extension at the same moment leave one end', async t => {
  const stage = await setup(t)
  const { platform, browser } = stage
  for (let round = 0; round < 8; round++) {
    const person = browser()
    await platform.db.query(`delete from identity_sessions`)
    await person.signIn(HUB, `ada-${round}@example.com`, { wait: 3601 })
    stage.later(3601)
    const issue = (await person.visit(begin(TASK))).to
    platform.clock.advance(0)
    const finish = (await person.visit(issue.href)).to
    await Promise.all([person.ask(finish.href, { headers: NAVIGATES }), person.ask(HUB + '/api/auth/session'), person.ask(HUB + '/api/auth/session')])
    await familyOf(stage, 2)
  }
})

const other = async (stage: Awaited<ReturnType<typeof setup>>, email: string) => {
  const person = stage.browser()
  await person.signIn(HUB, email)
  for (const [, origin, next] of APPS) await person.follow(begin(origin, next))
  return person
}

test('the family cookie goes to every name under legan.app, opens nothing by itself, and the database holds only its hash', async t => {
  const stage = await setup(t)
  const { platform, browser, state } = stage
  const person = browser()
  const signedIn = await person.signIn(HUB, 'ada@example.com')
  const line = signedIn.headers.getSetCookie().find(cookie => cookie.startsWith(FAMILY)) ?? ''
  assert.match(line, /^__Secure-legan_family=[A-Za-z0-9_-]{43};/)
  for (const part of ['Domain=legan.test', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=34560000']) assert.ok(line.includes(part), part)
  const tag = person.shared.get(FAMILY) ?? ''
  const issued = await person.send((await person.visit(begin(TASK))).to.href, { headers: NAVIGATES })
  assert.deepEqual(issued.headers.getSetCookie(), [], 'a hand-over never writes it')
  await person.follow(begin(TASK))
  const stored = JSON.stringify((await platform.db.query(`select encode(token_hash, 'hex') as a, encode(family_mark, 'hex') as b, link_id, account_id from identity_sessions`)).rows)
  const token = person.jar(HUB).get(SESSION) ?? ''
  for (const secret of [tag, token]) {
    assert.ok(!stored.includes(secret) && !stored.includes(Buffer.from(secret, 'base64url').toString('hex')))
    assert.ok(!JSON.stringify(platform.logs).includes(secret))
  }
  assert.notEqual(tag, token)
  const thief = browser()
  thief.shared.set(FAMILY, tag)
  for (const origin of ALL) {
    assert.equal(await thief.who(origin), null)
    thief.jar(origin).set(SESSION, tag)
    assert.equal(await thief.who(origin), null)
    thief.jar(origin).clear()
  }
  assert.equal((await thief.follow(begin(TASK))).end, hubLogin())
  state.said = 'anywhere'
  const plain = await browser().signIn(TASK, 'ben@example.com')
  assert.ok(!plain.headers.getSetCookie().some(cookie => cookie.startsWith(FAMILY)), 'only in the split')
})

test('signing in as someone else gives them their own account at every address, however they get there', async t => {
  const stage = await setup(t)
  for (const cleared of ['the site data of legan.app', 'its own cookie only', 'nothing']) {
    const shared = await other(stage, `ada-${cleared.length}@example.com`)
    if (cleared !== 'nothing') shared.jar(HUB).clear()
    if (cleared === 'the site data of legan.app') shared.shared.clear()
    const email = `ben-${cleared.length}@example.com`
    await shared.signIn(HUB, email)
    for (const [, origin, next] of APPS) {
      assert.equal(await shared.who(origin), null, `${cleared}, typed ${origin}`)
      assert.equal((await shared.follow(begin(origin, next))).end, origin + next)
      assert.equal(await shared.who(origin), email)
    }
    assert.equal((await shared.signOut(HUB)).status, 204)
    for (const origin of ALL) assert.equal(await shared.who(origin), null, `${cleared}, after the logout`)
  }
})

test('a family cookie that is wrong signs out at every address and ends at the sign-in page, and never signs anyone in', async t => {
  const stage = await setup(t)
  const ben = await other(stage, 'ben@example.com')
  const gone = await other(stage, 'cy@example.com')
  const old = gone.shared.get(FAMILY) ?? ''
  await gone.signOut(HUB)
  const wrong = { 'of someone else': ben.shared.get(FAMILY), 'an old one': old, garbage: 'x', 'garbage that looks right': 'x'.repeat(43), 'of nobody': 'none', empty: '', missing: undefined }
  for (const [what, value] of Object.entries(wrong)) {
    const ada = await other(stage, 'ada@example.com')
    if (value === undefined) ada.shared.delete(FAMILY)
    else ada.shared.set(FAMILY, value)
    const held = ALL.map(origin => ada.jar(origin).get(SESSION))
    for (const origin of ALL) {
      assert.equal(await ada.who(origin), null, `${what}, ${origin}`)
      assert.equal((await ada.post(origin, '/api/auth/workspace', { name: 'Another' })).status, 401)
    }
    for (const [app, origin, next] of APPS) {
      const { seen, end } = await ada.follow(begin(origin, next))
      assert.deepEqual([seen, end], [['begin', 'issue'], hubLogin(app, next)], what)
    }
    assert.deepEqual(ALL.map(origin => ada.jar(origin).get(SESSION)), held, 'no session changes hands')
    assert.equal(ada.shared.get(FAMILY), value)
    await ada.signIn(HUB, 'ada@example.com')
    for (const [, origin, next] of APPS) assert.equal((await ada.follow(begin(origin, next))).end, origin + next)
    assert.deepEqual(await peopleAt(ada), ALL.map(() => 'ada@example.com'), `${what}, signed in again`)
    if (what === 'of someone else') {
      assert.deepEqual(await peopleAt(ben), [null, null, null], 'the sign-in ended the family its marker named')
      await ben.signIn(HUB, 'ben@example.com')
      for (const [, origin, next] of APPS) await ben.follow(begin(origin, next))
    }
    assert.deepEqual(await peopleAt(ben), ALL.map(() => 'ben@example.com'), what)
  }
})

test('two sign-ins at legan.app at the same moment leave the browser with one person everywhere', async t => {
  const stage = await setup(t)
  const { browser, later, mailTo } = stage
  for (const last of ['ada', 'ben']) {
    const person = browser()
    later(3601)
    const proofs = []
    for (const name of ['ada', 'ben']) {
      const email = `${name}@example.com`
      await person.post(HUB, '/api/auth/start', { email })
      proofs.push({ name, body: { email, code: mailTo(email)?.text.match(/^(\d{6})$/m)?.[1] } })
    }
    const answers = await Promise.all(proofs.map(async ({ name, body }) => ({ name, res: await person.ask(HUB + '/api/auth/verify', { method: 'POST', headers: { origin: HUB, 'content-type': 'application/json' }, body: JSON.stringify(body) }) })))
    for (const { name, res } of answers.toSorted((a, b) => Number(a.name === last) - Number(b.name === last))) {
      assert.equal(res.status, 200, name)
      person.take(HUB, res)
    }
    await person.post(HUB, '/api/auth/workspace', { name: `Studio of ${last}` })
    assert.equal(await person.who(HUB), `${last}@example.com`)
    for (const [, origin, next] of APPS) {
      assert.equal((await person.follow(begin(origin, next))).end, origin + next)
      assert.equal(await person.who(origin), `${last}@example.com`)
    }
  }
})

test('the answer to a logout that arrives after a new sign-in signs out, and never brings the first person back', async t => {
  const stage = await setup(t)
  for (const from of ALL) {
    const shared = await other(stage, 'ada@example.com')
    const answer = await shared.ask(from + '/api/auth/sign-out', { method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body: '{}' })
    assert.equal(answer.status, 204)
    await shared.signIn(HUB, 'ben@example.com')
    shared.take(from, answer)
    for (const origin of ALL) assert.notEqual(await shared.who(origin), 'ada@example.com', `${from}, ${origin}`)
    for (const [, origin, next] of APPS) {
      const { end } = await shared.follow(begin(origin, next))
      assert.ok([origin + next, HUB].some(place => end.startsWith(place)), end)
      assert.notEqual(await shared.who(origin), 'ada@example.com')
    }
  }
})

for (const delay of [0.5, 10, 59]) {
  test(`a hand-over that comes back ${delay} s late, after legan.app forgot the first person, leaves the second one in their own account`, async t => {
    const { later, waiting } = await setup(t)
    const { person, finish } = await waiting()
    person.jar(HUB).clear()
    person.shared.clear()
    later(delay)
    await person.signIn(HUB, 'ben@example.com', { wait: 0 })
    await person.visit(finish.href)
    assert.equal(await person.who(TASK), null)
    assert.equal((await person.follow(begin(TASK))).end, TASK + NEXT)
    assert.equal(await person.who(TASK), 'ben@example.com')
  })
}

test('outside the split sessions count without the family cookie, and going back to on needs none', async t => {
  const stage = await setup(t)
  const { state } = stage
  const old = await oldSession(stage, TASK)
  state.said = split(stage.platform.clock.now().getTime())
  const person = await other(stage, 'ben@example.com')
  state.said = 'anywhere'
  for (const value of [undefined, 'none', 'x'.repeat(43)]) {
    for (const who of [person, old]) {
      if (value === undefined) who.shared.delete(FAMILY)
      else who.shared.set(FAMILY, value)
    }
    assert.equal(await old.who(TASK), 'ada@example.com')
    for (const origin of ALL) assert.equal(await person.who(origin), 'ben@example.com')
  }
  assert.ok(!(await person.signOut(TASK)).headers.getSetCookie().some(line => line.startsWith(FAMILY)))
})

test('a logout that is refused leaves the family cookie, and a confirmed one says nobody', async t => {
  const stage = await setup(t)
  const ada = await other(stage, 'ada@example.com')
  const tag = ada.shared.get(FAMILY)
  assert.equal((await ada.signOut(TASK, 'acct_01JF8Q0000000000000000000Z')).status, 409)
  assert.equal(ada.shared.get(FAMILY), tag)
  assert.equal((await ada.signOut(TASK)).status, 204)
  assert.equal(ada.shared.get(FAMILY), 'none')
})

test('a session from before the cookie existed counts nowhere in the split, and one sign-in puts it right', async t => {
  const stage = await setup(t)
  const { platform } = stage
  const ada = await other(stage, 'ada@example.com')
  await platform.db.query(`update identity_sessions set family_mark = null`)
  for (const tag of [undefined, ada.shared.get(FAMILY)]) {
    if (tag === undefined) ada.shared.clear()
    else ada.shared.set(FAMILY, tag)
    assert.deepEqual(await peopleAt(ada), [null, null, null])
    assert.equal((await ada.follow(begin(TASK))).end, hubLogin())
  }
  await ada.signIn(HUB, 'ada@example.com')
  assert.equal((await ada.follow(begin(TASK))).end, TASK + NEXT)
  assert.equal(await ada.who(TASK), 'ada@example.com')
})

test('the family tag is its own value: never what the database looks a session up by, and unrelated between two sessions', async t => {
  const { platform, browser } = await setup(t)
  const seen = new Set<string>()
  for (let round = 0; round < 4; round++) {
    const person = browser()
    await person.signIn(HUB, 'ada@example.com')
    const token = person.jar(HUB).get(SESSION) ?? ''
    const tag = person.shared.get(FAMILY) ?? ''
    const digests = [token, `legan family tag${token}`].map(text => createHash('sha256').update(text).digest())
    for (const known of [token, ...digests.flatMap(digest => [digest.toString('base64url'), digest.toString('hex')])]) assert.notEqual(tag, known)
    const row = (await platform.db.query<{ token_hash: Buffer; family_mark: Buffer }>(`select token_hash, family_mark from identity_sessions where token_hash = $1`, [createHash('sha256').update(token).digest()])).rows[0]
    assert.ok(row)
    assert.ok(!row.token_hash.equals(row.family_mark))
    assert.ok(!Buffer.from(tag, 'base64url').equals(row.token_hash) && !Buffer.from(tag, 'base64url').equals(row.family_mark))
    assert.ok(row.family_mark.equals(createHash('sha256').update(tag).digest()))
    for (const value of [token, tag, row.token_hash.toString('hex'), row.family_mark.toString('hex')]) {
      assert.ok(!seen.has(value))
      seen.add(value)
    }
  }
})

test('in the split only a sign-in and a logout write the marker, and only they and the end of a hand-over write a session cookie', async t => {
  const stage = await setup(t)
  const { platform } = stage
  const person = stage.browser()
  const writes: string[] = []
  const sessionWrites: string[] = []
  const note = (what: string, res: Response) => {
    const names = res.headers.getSetCookie().map(line => line.split('=')[0])
    if (names.includes(SESSION)) sessionWrites.push(what)
    if (names.includes(FAMILY)) {
      writes.push(what)
      assert.ok(names.includes(SESSION), what)
    }
  }
  note('sign-in', await person.signIn(HUB, 'ada@example.com'))
  for (const [, origin, next] of APPS) {
    let at = begin(origin, next)
    while (new URL(at).pathname.startsWith(ROUTE)) {
      const { res, to } = await person.visit(at)
      note(new URL(at).pathname.split('/').at(-1) ?? '', res)
      at = to.href
    }
  }
  platform.clock.advance(2 * 3600 * SECOND)
  for (const origin of ALL) {
    const res = await person.send(origin + '/api/auth/session')
    note(`${origin} session`, res)
    platform.clock.advance(2 * 3600 * SECOND)
  }
  platform.clock.advance(2 * 3600 * SECOND)
  note('a new name', await person.send(HUB + '/api/auth/workspace', { method: 'PATCH', headers: { origin: HUB, 'content-type': 'application/json' }, body: '{"name":"Another studio"}' }))
  note('a refused logout', await person.signOut(TASK, 'acct_01JF8Q0000000000000000000Z'))
  note('logout', await person.signOut(TASK))
  assert.deepEqual(writes, ['sign-in', 'logout'])
  assert.deepEqual(sessionWrites, ['sign-in', 'finish', 'finish', 'logout'])
})

test('the tag of a browser and the hash on its family stay the same through a month of use, until a real sign-in or a logout', async t => {
  const stage = await setup(t)
  const { platform, later } = stage
  const person = stage.browser()
  await person.signIn(HUB, 'ada@example.com', { workspace: false })
  const token = person.jar(HUB).get(SESSION)
  const tag = person.shared.get(FAMILY)
  const mark = createHash('sha256').update(tag ?? '').digest('hex')
  const same = async (step: string) => {
    assert.equal(person.shared.get(FAMILY), tag, step)
    assert.equal(person.jar(HUB).get(SESSION), token, step)
    const marks = await platform.db.query<{ mark: string }>(`select distinct encode(family_mark, 'hex') as mark from identity_sessions`)
    assert.deepEqual(marks.rows.map(row => row.mark), [mark], step)
  }
  await same('the sign-in')
  assert.equal((await person.post(HUB, '/api/auth/workspace', { name: 'Studio' })).status, 201)
  await same('the first workspace')
  assert.equal((await person.send(HUB + '/api/auth/workspace', { method: 'PATCH', headers: { origin: HUB, 'content-type': 'application/json' }, body: '{"name":"Another studio"}' })).status, 200)
  await same('a new name for it')
  let moved = 0
  for (const [, origin] of APPS) person.jar(origin).set(MARK, String(START.getTime()))
  for (let day = 1; day <= 31; day++) {
    platform.clock.advance(DAY)
    const [, origin, next] = APPS[day % 2]!
    if (day % 3 === 0) {
      const end = Math.max(...(await stage.sessions()).map(row => row.expires_at.getTime()))
      assert.equal((await person.send(HUB + '/api/auth/session')).status, 200)
      moved += Number(Math.max(...(await stage.sessions()).map(row => row.expires_at.getTime())) > end)
      await same(`day ${day}, a visit to legan.app`)
    }
    if (day % 5 === 0) person.jar(origin).delete(SESSION)
    person.jar(origin).delete(ROUND)
    const { end } = await person.follow(begin(origin, next))
    assert.equal(end, origin + next)
    await same(`day ${day}, ${origin}`)
    assert.equal(await person.who(origin), 'ada@example.com')
    later(1800)
    assert.equal(await person.who(origin), 'ada@example.com')
    await same(`day ${day}, used`)
  }
  assert.ok(moved > 3, 'the visits did extend the family')
  await person.signIn(HUB, 'ada@example.com')
  assert.notEqual(person.shared.get(FAMILY), tag, 'a real sign-in starts a new family')
  await person.signOut(HUB)
  assert.equal(person.shared.get(FAMILY), 'none')
})

type Person = ReturnType<Awaited<ReturnType<typeof setup>>['browser']>
const verifyLater = (person: Person, email: string, code: string | undefined) =>
  person.ask(HUB + '/api/auth/verify', { method: 'POST', headers: { origin: HUB, 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) })
const peopleAt = async (person: Person) => {
  const seen: Array<string | null> = []
  for (const origin of ALL) {
    const res = await person.ask(origin + '/api/auth/session')
    seen.push(res.status === 200 ? ((await res.json()) as { account: { email: string } }).account.email : null)
  }
  return seen
}

async function proofsFor(stage: Awaited<ReturnType<typeof setup>>, person: Person, names: readonly string[]) {
  stage.later(3601)
  const codes = new Map<string, string | undefined>()
  for (const name of names) {
    const email = `${name}@example.com`
    await person.post(HUB, '/api/auth/start', { email })
    codes.set(email, stage.mailTo(email)?.text.match(/^(\d{6})$/m)?.[1])
  }
  return codes
}

async function withWorkspaces(stage: Awaited<ReturnType<typeof setup>>, names: readonly string[]) {
  for (const name of names) await stage.browser().signIn(HUB, `${name}@example.com`)
}

test('two sign-ins that race and a hand-over of the first whose answer comes last leave one person at every address', async t => {
  const stage = await setup(t)
  await withWorkspaces(stage, ['ada', 'ben'])
  for (const late of ['the answer of legan.app', 'the answer of the app']) {
    const person = stage.browser()
    const codes = await proofsFor(stage, person, ['ada', 'ben'])
    const [first, second] = await Promise.all([...codes].map(([email, code]) => verifyLater(person, email, code)))
    assert.ok(first && second)
    person.take(HUB, first)
    const issue = (await person.visit(begin(TASK))).to
    const issued = await person.ask(issue.href, { headers: NAVIGATES })
    const finish = issued.headers.get('location') ?? ''
    if (late === 'the answer of the app') {
      person.take(HUB, issued)
      const finished = await person.ask(finish, { headers: NAVIGATES })
      person.take(HUB, second)
      person.take(TASK, finished)
    } else {
      person.take(HUB, second)
      person.take(HUB, issued)
      await person.visit(finish)
    }
    assert.deepEqual([...new Set((await peopleAt(person)).filter(Boolean))], ['ben@example.com'], late)
    for (const [, origin, next] of APPS) assert.equal((await person.follow(begin(origin, next))).end, origin + next)
    assert.deepEqual(await peopleAt(person), ALL.map(() => 'ben@example.com'), late)
  }
})

test('answers of three people in any order never leave two of them in one browser', async t => {
  const stage = await setup(t)
  const names = ['ada', 'ben', 'cy'] as const
  await withWorkspaces(stage, names)
  let seed = 20261223
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return Math.floor((seed / 0x80000000) * below)
  }
  const met = { nobody: 0, someone: 0, inAnApp: 0 }
  for (let round = 0; round < 120; round++) {
    const person = stage.browser()
    const codes = await proofsFor(stage, person, names)
    const waiting: Array<{ origin: string; res: Response }> = []
    const proofs = [...codes]
    const signedIn = new Set<string>()
    const walk: string[] = []
    for (let step = 0; step < 22; step++) {
      const what = random(10)
      if (what < 2 && proofs.length) {
        const [email, code] = proofs.splice(random(proofs.length), 1)[0]!
        waiting.push({ origin: HUB, res: await verifyLater(person, email, code) })
        signedIn.add(email)
        walk.push(`sign-in ${email}`)
      } else if (what < 5) {
        const [, origin, next] = APPS[random(APPS.length)]!
        const begun = await person.visit(begin(origin, next))
        if (begun.to.pathname === `${ROUTE}/issue`) {
          const issued = await person.ask(begun.to.href, { headers: NAVIGATES })
          waiting.push({ origin: HUB, res: issued })
          const finish = new URL(issued.headers.get('location') ?? '')
          if (finish.pathname === `${ROUTE}/finish`) waiting.push({ origin, res: await person.ask(finish.href, { headers: NAVIGATES }) })
        }
        walk.push(`hand-over ${origin}`)
      } else if (what < 6) {
        const origin = ALL[random(ALL.length)]!
        waiting.push({ origin, res: await person.ask(origin + '/api/auth/sign-out', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' }) })
        walk.push(`logout ${origin}`)
      } else if (what < 7) {
        const origin = ALL[random(ALL.length)]!
        await stage.platform.db.query(`update identity_sessions set extended_at = extended_at - interval '2 hours'`)
        waiting.push({ origin, res: await person.ask(origin + '/api/auth/session') })
        walk.push(`extension ${origin}`)
      } else if (waiting.length) {
        const { origin, res } = waiting.splice(random(waiting.length), 1)[0]!
        person.take(origin, res)
        walk.push(`answer at ${origin}`)
      }
      const [atHub, ...inApps] = await peopleAt(person)
      const people = [...new Set([atHub, ...inApps].filter(email => typeof email === 'string'))]
      met[people.length ? 'someone' : 'nobody']++
      if (inApps.some(email => email !== null)) met.inAnApp++
      assert.ok(people.length <= 1, `round ${round}: ${people.join(' and ')} after ${walk.join(', ')}`)
      for (const email of people) assert.ok(signedIn.has(email), email)
    }
  }
  assert.ok(met.nobody > 100 && met.someone > 500 && met.inAnApp > 50, JSON.stringify(met))
})

test('two different markers in one request count nobody at any address, and a sign-in ends every family they name', async t => {
  const stage = await setup(t)
  const { browser, platform } = stage
  const ada = await other(stage, 'ada@example.com')
  const ben = await other(stage, 'ben@example.com')
  const tags = [ada.shared.get(FAMILY) ?? '', ben.shared.get(FAMILY) ?? '']
  const carrying = (origin: string, ...values: string[]) => ({ headers: { cookie: [`${SESSION}=${ada.jar(origin).get(SESSION)}`, ...values.map(value => `${FAMILY}=${value}`)].join('; ') } })
  const unclear = () => platform.logs.filter(line => line['event'] === 'identity.family_unclear').length
  for (const origin of ALL) {
    const status = async (...values: string[]) => (await ada.ask(origin + '/api/auth/session', carrying(origin, ...values))).status
    assert.equal(await status(tags[0]!), 200, origin)
    assert.equal(await status(tags[0]!, tags[0]!), 200, 'the same one twice names one family')
    const before = unclear()
    for (const more of [tags[1]!, 'none', 'x'.repeat(43), 'garbage', '']) {
      assert.equal(await status(tags[0]!, more), 401, `${origin}, ${more}`)
      assert.equal(await status(more, tags[0]!), 401, `${origin}, ${more}`)
    }
    assert.equal(unclear(), before + 10, 'one line in the log for each')
  }
  const cy = browser()
  const codes = await proofsFor(stage, cy, ['cy'])
  const [email, code] = [...codes][0]!
  const res = await cy.ask(HUB + '/api/auth/verify', { method: 'POST', headers: { origin: HUB, 'content-type': 'application/json', cookie: tags.map(tag => `${FAMILY}=${tag}`).join('; ') }, body: JSON.stringify({ email, code }) })
  assert.equal(res.status, 200)
  assert.equal((await stage.sessions()).length, 1)
  for (const tag of tags) assert.ok(!JSON.stringify(platform.logs).includes(tag))
})

test('a late answer to a request that extended the first person leaves the one who signed in since signed in everywhere', async t => {
  const stage = await setup(t)
  const { platform } = stage
  await withWorkspaces(stage, ['ben'])
  for (const [method, path, body] of [['GET', '/api/auth/session', undefined], ['PATCH', '/api/auth/workspace', '{"name":"Another studio"}']] as const) {
    for (const at of ALL) {
      const person = await other(stage, 'ada@example.com')
      platform.clock.advance(2 * 3600 * SECOND)
      const before = (await stage.sessions()).map(row => row.expires_at.getTime())
      const late = await person.ask(at + path, { method, headers: { origin: at, 'content-type': 'application/json' }, ...(body ? { body } : {}) })
      assert.equal(late.status, 200)
      assert.ok(Math.max(...(await stage.sessions()).map(row => row.expires_at.getTime())) > Math.max(...before), 'the family did move')
      await person.signIn(HUB, 'ben@example.com')
      for (const [, origin, next] of APPS) await person.follow(begin(origin, next))
      person.take(at, late)
      assert.deepEqual(await peopleAt(person), ALL.map(() => 'ben@example.com'), `${method} ${at}${path}`)
    }
  }
})

test('outside the split an extension still sends the session cookie again, for 400 days', async t => {
  const stage = await setup(t)
  for (const origin of ALL) {
    const person = await oldSession(stage, origin, `${new URL(origin).hostname}@example.com`)
    const token = person.jar(origin).get(SESSION)
    stage.platform.clock.advance(2 * 3600 * SECOND)
    const lines = (await person.send(origin + '/api/auth/session')).headers.getSetCookie()
    assert.equal(lines.length, 1)
    assert.ok(lines[0]?.startsWith(`${SESSION}=${token}; Max-Age=34560000;`), lines[0])
    assert.deepEqual((await person.send(origin + '/api/auth/session')).headers.getSetCookie(), [])
  }
})

for (const next of ['ada@example.com', 'ben@example.com']) {
  test(`sign-out follows the page's sign-in across addresses: ${next === 'ada@example.com' ? 'the same' : 'another'} account`, async t => {
    const stage = await setup(t)
    const person = await other(stage, 'ada@example.com')
    const session = async (origin: string) => (await (await person.send(origin + '/api/auth/session', { headers: { 'x-legan-page-session': 'open' } })).json()) as { account: { id: string }; signIn: string }
    const first = await session(TASK)
    assert.equal(typeof first.signIn, 'string')
    assert.equal((await session(HUB)).signIn, first.signIn)
    const end = (name: string) => person.ask(TASK + '/api/auth/sign-out', { method: 'POST', headers: { origin: TASK, 'content-type': 'application/json', 'x-legan-account': first.account.id, 'x-legan-page-session': name }, body: '{}' })
    for (const name of ['', 'unknown']) assert.equal((await end(name)).status, 412)
    const late = await end(first.signIn)
    assert.equal(late.status, 204)
    assert.deepEqual(await peopleAt(person), [null, null, null])
    assert.equal((await end(first.signIn)).status, 401)
    await person.signIn(HUB, next)
    await person.follow(begin(TASK))
    person.take(TASK, late)
    assert.equal((await end(first.signIn)).status, next === 'ada@example.com' ? 412 : 409)
    assert.equal(await person.who(TASK), next)
    assert.notEqual((await session(TASK)).signIn, first.signIn)
  })
}

test('a page that names its login is asked to reload where each address has its own, and every login stays', async t => {
  const stage = await setup(t)
  const { state } = stage
  const person = await other(stage, 'ada@example.com')
  const session = async (origin: string) => (await (await person.ask(origin + '/api/auth/session', { headers: { 'x-legan-page-session': 'open' } })).json()) as { account: { id: string }; signIn?: string }
  const opened = await session(TASK)
  assert.equal(typeof opened.signIn, 'string')
  state.said = 'anywhere'
  for (const origin of ALL) {
    const answer = await person.ask(origin + '/api/auth/sign-out', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-legan-account': opened.account.id, 'x-legan-page-session': opened.signIn! }, body: '{}' })
    assert.deepEqual([answer.status, answer.headers.getSetCookie()], [412, []], origin)
    assert.equal((await session(origin)).signIn, undefined, origin)
  }
  assert.deepEqual(await peopleAt(person), ALL.map(() => 'ada@example.com'))
})

test('after a logout every address refuses the session cookie the browser still holds', async t => {
  const stage = await setup(t)
  const { browser, state } = stage
  const person = browser()
  const apps = [...APPS, ['office', OFFICE, '/acme/inbox']] as const
  const everywhere = [...ALL, OFFICE]
  await person.signIn(HUB, 'ada@example.com')
  for (const [, origin, next] of apps) await person.follow(begin(origin, next))
  const held = everywhere.map(origin => person.jar(origin).get(SESSION))
  assert.ok(held.every(Boolean))
  const opened = (await (await person.send(TASK + '/api/auth/session', { headers: { 'x-legan-page-session': 'open' } })).json()) as { account: { id: string }; signIn: string }
  assert.equal((await person.post(TASK, '/api/auth/sign-out', {}, { 'x-legan-account': opened.account.id, 'x-legan-page-session': opened.signIn })).status, 204)
  assert.deepEqual(everywhere.map(origin => person.jar(origin).get(SESSION)), held)
  for (const [, origin, next] of apps) assert.equal((await person.follow(begin(origin, next))).end.split('?')[0], `${HUB}/login`)
  assert.deepEqual(everywhere.map(origin => person.jar(origin).get(SESSION)), held)
  for (const said of [state.said, 'anywhere']) {
    state.said = said
    for (const origin of everywhere) {
      for (const path of ['/api/auth/session', '/api/auth/sessions']) assert.equal((await person.ask(origin + path)).status, 401, origin + path)
      assert.equal((await person.ask(origin + '/api/auth/workspace', { method: 'PATCH', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'New name' }) })).status, 401, origin)
    }
  }
})

for (const mode of ['linked', 'anywhere']) {
  test(`a new setup page cannot end a later sign-in to the same account with ${mode} sessions`, async t => {
    const { state, browser } = await setup(t)
    if (mode === 'anywhere') state.said = mode
    const person = browser()
    const email = 'setup@example.test'
    const headers = { 'x-legan-page-session': 'open' }
    const verify = async () => (await (await person.signIn(HUB, email, { workspace: false, headers })).json()) as { account: { id: string }; signIn: string }
    const first = await verify()
    assert.equal(typeof first.signIn, 'string')
    const session = await person.send(HUB + '/api/auth/session', { headers })
    assert.equal((await session.json() as { signIn: string }).signIn, first.signIn)
    const next = await verify()
    assert.notEqual(first.signIn, next.signIn)
    const leave = (signIn: string) => person.post(HUB, '/api/auth/sign-out', {}, { 'x-legan-page-session': signIn, 'x-legan-account': first.account.id })
    assert.equal((await leave(first.signIn)).status, 412)
    assert.equal(await person.who(HUB), email)
    const ended = await person.ask(HUB + '/api/auth/sign-out', {
      method: 'POST', headers: { origin: HUB, 'content-type': 'application/json', 'x-legan-page-session': next.signIn, 'x-legan-account': next.account.id }, body: '{}',
    })
    assert.equal(ended.status, 204)
    assert.equal(await person.who(HUB), null)
    const latest = await verify()
    person.take(HUB, ended)
    assert.equal(await person.who(HUB), email)
    assert.deepEqual(ended.headers.getSetCookie(), [])
    assert.equal((await leave(latest.signIn)).status, 204)
  })
}

const CONSENT = comeBack.accepted[0]!

test('the consent page is a page to come back to with exactly one ask, and nothing that only looks like it is', () => {
  for (const origin of ALL) {
    for (const next of comeBack.accepted) assert.equal(safeNext(next, origin), next, next)
    for (const next of comeBack.refused) assert.equal(safeNext(next, origin), null, next)
  }
})

for (const way of ['code', 'link', 'link in another browser'] as const) for (const isNew of [false, true]) {
  test(`${isNew ? 'a new person' : 'a person'} on the way to the consent page is led back to it after signing in by ${way}`, async t => {
    const { browser, later, mailTo } = await setup(t)
    const email = 'ada@example.com'
    if (!isNew) await browser().signIn(HUB, email)
    later(3601)
    const asker = browser()
    assert.equal((await asker.post(HUB, '/api/auth/start', { email, next: CONSENT })).status, 204)
    const mail = mailTo(email)
    const token = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/)?.[1]
    const code = mail?.text.match(/^(\d{6})$/m)?.[1]
    assert.ok(token && code)
    assert.ok(!`${mail?.subject} ${mail?.text} ${mail?.html}`.includes('oauth'))
    const reader = way === 'link in another browser' ? browser() : asker
    const res = await reader.post(HUB, '/api/auth/verify', way === 'code' ? { email, code } : { token })
    const { workspace, onward } = (await res.json()) as { workspace: object | null; onward?: string }
    assert.equal(workspace === null, isNew)
    assert.equal(onward, withNext('/login?open', CONSENT))
    assert.equal(await reader.who(HUB), email)
  })
}

test('a consent address with anything more or less is not remembered with a sign-in', async t => {
  const { platform, browser, later } = await setup(t)
  for (const next of comeBack.refused) {
    later(3601)
    assert.equal((await browser().post(HUB, '/api/auth/start', { email: 'ada@example.com', next })).status, 204)
  }
  const kept = await platform.db.query<{ n: number }>(`select count(*)::int as n from identity_sign_ins where app is not null or next is not null`)
  assert.equal(kept.rows[0]?.n, 0)
})

test('an app opened at the consent address keeps it, with a session of its own and without one', async t => {
  const { browser } = await setup(t)
  for (const [app, origin] of APPS) {
    const person = browser()
    assert.equal((await person.follow(begin(origin, CONSENT))).end, hubLogin(app, CONSENT))
    await person.signIn(HUB, 'ada@example.com')
    assert.deepEqual(await person.follow(begin(origin, CONSENT)), { seen: ['begin', 'issue', 'finish'], end: origin + CONSENT })
    assert.deepEqual(await person.follow(begin(origin, CONSENT)), { seen: ['begin'], end: origin + CONSENT })
  }
})
