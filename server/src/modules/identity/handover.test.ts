import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { TEST_SITE_ORIGIN as SITE, TEST_TASK_ORIGIN as TASK, testApp } from '../../platform/testing/index.ts'
import { safeNext } from './handover.ts'
import { identity } from './index.ts'

const SECOND = 1000
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const ROUTE = '/api/auth/handover'
const NAVIGATES = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-site' }
const NEXT = '/acme/inbox?a=b#c'
const BOTH = [[SITE, TASK], [TASK, SITE]] as const

const begin = (origin: string, next = NEXT) => `${origin}${ROUTE}/begin?next=${encodeURIComponent(next)}`
const loginAt = (origin: string, next: string | null = NEXT) => `${origin}/login?here${next ? `&next=${encodeURIComponent(next)}` : ''}`

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([identity], { taskOrigin: TASK, edgeSecret: EDGE })
  t.after(() => platform.close())

  function browser() {
    const jars = new Map<string, Map<string, string>>()
    const jar = (origin: string) => jars.get(origin) ?? jars.set(origin, new Map()).get(origin)!
    const send = async (address: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      const url = new URL(address)
      const cookie = [...jar(url.origin)].map(([name, value]) => `${name}=${value}`).join('; ')
      const res = await app.request(url.pathname + url.search, {
        ...init,
        headers: { 'x-legan-edge': EDGE, 'x-legan-origin': url.origin, 'x-legan-sign-in': 'site', ...(cookie ? { cookie } : {}), ...init.headers },
      })
      for (const line of res.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/) ?? []
        assert.ok(name && value !== undefined)
        if (/Max-Age=0/.test(line)) jar(url.origin).delete(name)
        else jar(url.origin).set(name, value)
      }
      return res
    }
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
      send,
      visit,
      async signIn(origin: string, email: string) {
        await post(origin, '/api/auth/start', { email })
        const code = platform.mail.sent.findLast(sent => sent.to === email)?.text.match(/^(\d{6})$/m)?.[1]
        assert.equal((await post(origin, '/api/auth/verify', { email, code })).status, 200)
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
          seen.push(at.href)
          at = (await visit(at.href)).to
        }
        return { seen, end: at.href }
      },
    }
  }

  const codes = async () => (await platform.db.query<{ used_at: Date | null }>(`select used_at from identity_handovers`)).rows
  const waiting = async (here: string, there: string) => {
    const person = browser()
    await person.signIn(there, 'ada@example.com')
    const issue = (await person.visit(begin(here))).to
    const finish = (await person.visit(issue.href)).to
    assert.equal(finish.origin + finish.pathname, `${here}${ROUTE}/finish`)
    return { person, issue, finish }
  }
  return { app, platform, browser, codes, waiting }
}

test('a session at one address signs the same browser in at the other, in both directions', async t => {
  const { platform, browser } = await setup(t)
  for (const [i, [here, there]] of BOTH.entries()) {
    const email = `ada-${i}@example.com`
    const person = browser()
    await person.signIn(there, email)
    const kept = person.jar(there).get('__Host-legan_session')
    assert.equal(await person.who(here), null)

    const first = await person.visit(begin(here))
    const cookie = first.res.headers.get('set-cookie') ?? ''
    assert.match(cookie, /^__Host-legan_handover=[A-Za-z0-9_-]{43};/)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=120']) assert.ok(cookie.includes(part), part)
    assert.ok(!/Domain=/i.test(cookie))
    assert.equal(first.to.origin + first.to.pathname, `${there}${ROUTE}/issue`)
    assert.equal(first.to.searchParams.get('challenge'), createHash('sha256').update(person.jar(here).get('__Host-legan_handover') ?? '').digest('base64url'))

    const finish = (await person.visit(first.to.href)).to
    const last = await person.visit(finish.href)
    assert.equal(last.to.href, here + NEXT)
    const session = last.res.headers.getSetCookie().find(line => line.startsWith('__Host-legan_session='))
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) assert.ok(session?.includes(part), part)
    assert.deepEqual([...person.jar(here).keys()].toSorted(), ['__Host-legan_handover', '__Host-legan_session'])
    assert.equal(await person.who(here), email)
    assert.equal(await person.who(there), email)
    assert.equal(person.jar(there).get('__Host-legan_session'), kept)
    assert.notEqual(person.jar(here).get('__Host-legan_session'), kept)
    platform.clock.advance(61 * SECOND)
  }
})

test('without a session at the other address, or with an ended one, the sign-in page follows and nothing is made', async t => {
  const { platform, browser, codes } = await setup(t)
  for (const [here, there] of BOTH) {
    const person = browser()
    const { seen, end } = await person.follow(begin(here))
    assert.deepEqual(seen.map(at => new URL(at).pathname), [`${ROUTE}/begin`, `${ROUTE}/issue`])
    assert.equal(end, loginAt(here))
    person.jar(here).clear()
    person.jar(there).set('__Host-legan_session', 'a'.repeat(43))
    assert.equal((await person.follow(begin(here))).end, loginAt(here))
  }
  const late = browser()
  await late.signIn(TASK, 'late@example.com')
  platform.clock.advance(31 * 24 * 3600 * SECOND)
  assert.equal((await late.follow(begin(SITE))).end, loginAt(SITE))
  assert.deepEqual(await codes(), [])
})

test('a code works once', async t => {
  const { platform, waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  const secret = person.jar(SITE).get('__Host-legan_handover') ?? ''
  assert.equal((await person.visit(finish.href)).to.href, SITE + NEXT)
  person.jar(SITE).clear()
  person.jar(SITE).set('__Host-legan_handover', secret)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
  assert.equal(await person.who(SITE), null)
  assert.equal((await platform.db.query(`select 1 from identity_sessions`)).rows.length, 2)
})

test('two requests with one code at the same moment make one session', async t => {
  const { platform, waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  const ends = await Promise.all(Array.from({ length: 5 }, () => person.visit(finish.href)))
  assert.equal(ends.filter(({ to }) => to.href === SITE + NEXT).length, 1)
  assert.equal((await platform.db.query(`select 1 from identity_sessions`)).rows.length, 2)
})

test('a code lasts 60 seconds', async t => {
  const { platform, waiting } = await setup(t)
  const inTime = await waiting(SITE, TASK)
  platform.clock.advance(59 * SECOND)
  assert.equal((await inTime.person.visit(inTime.finish.href)).to.href, SITE + NEXT)
  platform.clock.advance(60 * SECOND)
  const late = await waiting(SITE, TASK)
  platform.clock.advance(60 * SECOND)
  assert.equal((await late.person.visit(late.finish.href)).to.href, loginAt(SITE))
  assert.equal(await late.person.who(SITE), null)
})

test('a code made for one address does not work at the other, and is spent by the attempt', async t => {
  const { codes, waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  person.jar(TASK).clear()
  person.jar(TASK).set('__Host-legan_handover', person.jar(SITE).get('__Host-legan_handover') ?? '')
  assert.equal((await person.visit(finish.href.replace(SITE, TASK))).to.href, loginAt(TASK))
  assert.equal(await person.who(TASK), null)
  assert.ok((await codes()).every(code => code.used_at))
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
})

test('the right code in another browser signs nobody in, and is spent by the attempt', async t => {
  const { platform, browser, waiting } = await setup(t)
  for (const other of ['none', 'its own'] as const) {
    const { person, finish } = await waiting(SITE, TASK)
    const victim = browser()
    if (other === 'its own') await victim.visit(begin(SITE))
    assert.equal((await victim.visit(finish.href)).to.href, loginAt(SITE), other)
    assert.equal(victim.jar(SITE).has('__Host-legan_session'), false)
    assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE), other)
    platform.clock.advance(61 * SECOND)
  }
})

test('a challenge chosen by someone else gives them nothing', async t => {
  const { browser } = await setup(t)
  const person = browser()
  const attacker = browser()
  await person.signIn(TASK, 'ada@example.com')
  const theirs = (await attacker.visit(`${SITE}${ROUTE}/begin`)).to
  const finish = (await person.visit(theirs.href)).to
  assert.equal(finish.origin, SITE)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE, null))
  assert.equal((await attacker.visit(finish.href)).to.href, loginAt(SITE, null))
  assert.equal(await attacker.who(SITE), null)
})

test('a code is only made for a page the browser opens, never one that another site sends it to', async t => {
  const { app, browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  const issue = (await person.visit(begin(SITE))).to.href
  const refusals: Array<Record<string, string>> = [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-dest': 'image' }, { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-dest': 'empty' }]
  for (const refused of refusals) {
    assert.equal((await person.visit(issue, refused)).to.href, loginAt(SITE), JSON.stringify(refused))
  }
  const cookie = `__Host-legan_session=${person.jar(TASK).get('__Host-legan_session')}`
  const head = await app.request(issue.replace(TASK, ''), { method: 'HEAD', headers: { 'x-legan-edge': EDGE, 'x-legan-origin': TASK, 'x-legan-sign-in': 'site', cookie } })
  assert.equal(head.headers.get('location'), loginAt(SITE))
  assert.deepEqual(await codes(), [])
  const plain = await person.send(issue)
  assert.equal(new URL(plain.headers.get('location') ?? '').pathname, `${ROUTE}/finish`)
})

test('a code goes to a trusted address only', async t => {
  const { browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  const issue = (await person.visit(begin(SITE))).to
  for (const to of ['https://evil.example', 'https://legan.test.evil.example', 'http://legan.test', 'https://legan.test/', 'https://docs.legan.test', TASK, '', null]) {
    const asked = new URL(issue)
    if (to === null) asked.searchParams.delete('to')
    else asked.searchParams.set('to', to)
    const { to: end } = await person.visit(asked.href)
    assert.equal(end.origin + end.pathname, `${TASK}/login`, String(to))
  }
  for (const challenge of ['', 'short', 'x'.repeat(200), '%00']) {
    const asked = new URL(issue)
    asked.searchParams.set('challenge', challenge)
    assert.equal((await person.visit(asked.href)).to.pathname, '/login')
  }
  assert.deepEqual(await codes(), [])
})

test('begin reached from another site waits on a page of its own, so the next step starts at our address', async t => {
  const { browser } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  const res = await person.send(begin(SITE) + '&challenge=theirs&token=theirs', { headers: { ...NAVIGATES, 'sec-fetch-site': 'cross-site' } })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('location'), null)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'")
  const secret = person.jar(SITE).get('__Host-legan_handover') ?? ''
  const page = await res.text()
  assert.equal(page, '<!doctype html><title>Legan</title>')
  const refresh = res.headers.get('refresh') ?? ''
  assert.ok(secret && !refresh.includes(secret) && !refresh.includes('theirs'))
  const issue = refresh.match(/^0; url=(\S+)$/)?.[1] ?? ''
  assert.equal(new URL(issue).origin, TASK)

  assert.equal((await person.visit(issue, { 'sec-fetch-site': 'cross-site' })).to.href, loginAt(SITE))
  const finish = (await person.visit(issue)).to
  assert.equal((await person.visit(finish.href)).to.href, SITE + NEXT)
  assert.equal(await person.who(SITE), 'ada@example.com')
})

test('begin in a frame, in a script or for a picture sets nothing and asks nothing', async t => {
  const { browser } = await setup(t)
  const refusals: Array<Record<string, string>> = [{ 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-dest': 'image' }, { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }]
  for (const refused of refusals) {
    for (const site of ['same-origin', 'cross-site']) {
      const person = browser()
      const { res, to } = await person.visit(begin(SITE), { ...refused, 'sec-fetch-site': site })
      assert.equal(to.href, loginAt(SITE))
      assert.equal(res.headers.get('set-cookie'), null)
      assert.equal(res.headers.get('refresh'), null)
    }
  }
})

test('a session that is already there when finish arrives stays, and the code is spent', async t => {
  const { platform, codes, waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  await person.signIn(SITE, 'ben@example.com')
  const own = person.jar(SITE).get('__Host-legan_session')
  const { res, to } = await person.visit(finish.href)
  assert.equal(to.href, SITE + NEXT)
  assert.equal(res.headers.get('set-cookie'), null)
  assert.equal(person.jar(SITE).get('__Host-legan_session'), own)
  assert.equal(await person.who(SITE), 'ben@example.com')
  assert.equal(await person.who(TASK), 'ada@example.com')
  assert.ok((await codes()).every(code => code.used_at))
  assert.equal((await platform.db.query(`select 1 from identity_sessions where link_id is not null`)).rows.length, 0)
  await person.signOut(SITE)
  assert.equal(await person.who(TASK), 'ada@example.com')
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
})

test('finish reached from another site signs nobody in, and spends the code', async t => {
  const { waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  assert.equal((await person.visit(finish.href, { 'sec-fetch-site': 'cross-site' })).to.href, loginAt(SITE))
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
  assert.equal(await person.who(SITE), null)
})

test('two tabs that begin at once: one signs in, the other gets the sign-in page and finds that session', async t => {
  const { platform, browser } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  const first = (await person.visit(begin(SITE))).to
  const shared = person.jar(SITE).get('__Host-legan_handover')
  person.jar(SITE).delete('__Host-legan_handover')
  const second = (await person.visit(begin(SITE))).to
  assert.notEqual(person.jar(SITE).get('__Host-legan_handover'), shared)
  const firstFinish = (await person.visit(first.href)).to
  const secondFinish = (await person.visit(second.href)).to
  assert.equal((await person.visit(firstFinish.href)).to.href, loginAt(SITE))
  assert.equal(await person.who(SITE), null)
  assert.equal((await person.visit(secondFinish.href)).to.href, SITE + NEXT)
  assert.equal(await person.who(SITE), 'ada@example.com')
  assert.equal((await platform.db.query(`select 1 from identity_sessions`)).rows.length, 2)
})

test('the page to open afterwards stays on this address at every step', async t => {
  const { platform, browser, waiting } = await setup(t)
  const bad = ['https://evil.example/acme', '//evil.example', '/\\evil.example', '/login', '/api/auth/session', 'javascript:alert(1)', '/a', 'acme']
  for (const next of bad) assert.equal(safeNext(next, SITE), null, next)
  assert.equal(safeNext(NEXT, SITE), NEXT)
  assert.equal(safeNext('/app/#/inbox', SITE), '/app/#/inbox')
  const evil = 'https://evil.example/acme'
  const nobody = browser()
  const first = (await nobody.visit(begin(SITE, evil))).to
  assert.equal(first.searchParams.has('next'), false)
  first.searchParams.set('next', evil)
  assert.equal((await nobody.visit(first.href)).to.href, loginAt(SITE, null))

  const { person, issue, finish } = await waiting(SITE, TASK)
  issue.searchParams.set('next', evil)
  assert.equal((await person.visit(issue.href)).to.searchParams.has('next'), false)
  finish.searchParams.set('next', evil)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE, null))
  assert.equal(await person.who(SITE), 'ada@example.com')
  platform.clock.advance(61 * SECOND)
  const again = await waiting(SITE, TASK)
  again.finish.searchParams.set('next', '//evil.example')
  again.finish.searchParams.set('token', 'x'.repeat(43))
  assert.equal((await again.person.visit(again.finish.href)).to.href, loginAt(SITE, null))
})

test('a browser that keeps no cookies ends at the sign-in page after one round trip', async t => {
  const { browser } = await setup(t)
  for (const signedInThere of [false, true]) {
    const person = browser()
    if (signedInThere) await person.signIn(TASK, 'ada@example.com')
    const steps = []
    let at = new URL(begin(SITE))
    while (at.pathname.startsWith(ROUTE)) {
      steps.push(at.pathname.split('/').at(-1))
      at = (await person.visit(at.href)).to
      person.jar(SITE).clear()
    }
    assert.deepEqual(steps, signedInThere ? ['begin', 'issue', 'finish'] : ['begin', 'issue'])
    assert.equal(at.href, loginAt(SITE))
    assert.ok(at.searchParams.has('here'))
  }
})

test('one attempt: a hand-over cookie or a session at this address ends at the sign-in page', async t => {
  const { browser } = await setup(t)
  const person = browser()
  assert.equal((await person.follow(begin(SITE))).end, loginAt(SITE))
  const secret = person.jar(SITE).get('__Host-legan_handover')
  assert.ok(secret)
  const second = await person.visit(begin(SITE))
  assert.equal(second.to.href, loginAt(SITE))
  assert.equal(person.jar(SITE).get('__Host-legan_handover'), secret)

  const signedIn = browser()
  await signedIn.signIn(SITE, 'ada@example.com')
  await signedIn.signIn(TASK, 'ben@example.com')
  assert.equal((await signedIn.visit(begin(SITE))).to.href, loginAt(SITE))
  assert.equal(await signedIn.who(SITE), 'ada@example.com')
})

test('one session makes at most five codes a minute, also when asked at once', async t => {
  const { platform, browser, codes } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  const issue = `${TASK}${ROUTE}/issue?${new URLSearchParams({ to: SITE, challenge: 'x'.repeat(43), next: NEXT })}`
  const ends = await Promise.all(Array.from({ length: 9 }, () => person.visit(issue)))
  assert.equal(ends.filter(({ to }) => to.pathname === `${ROUTE}/finish`).length, 5)
  assert.equal(ends.filter(({ to }) => to.href === loginAt(SITE)).length, 4)
  assert.equal((await codes()).length, 5)
  platform.clock.advance(60 * SECOND)
  assert.equal((await person.visit(issue)).to.pathname, `${ROUTE}/finish`)
})

test('signing out at one address ends the linked session at the other at once, and no other session of the account', async t => {
  const { platform, browser, waiting } = await setup(t)
  const phone = browser()
  await phone.signIn(TASK, 'ada@example.com')
  for (const from of [SITE, TASK]) {
    platform.clock.advance(61 * SECOND)
    const { person, finish } = await waiting(SITE, TASK)
    await person.visit(finish.href)
    for (const origin of [SITE, TASK]) assert.equal(await person.who(origin), 'ada@example.com')
    assert.equal((await person.signOut(from)).status, 204)
    const other = from === SITE ? TASK : SITE
    assert.ok(person.jar(other).has('__Host-legan_session'))
    assert.equal(await person.who(other), null)
    assert.equal(await phone.who(TASK), 'ada@example.com')
  }
})

test('a sign-out from a page of another person ends nothing, at either address', async t => {
  const { platform, browser, waiting } = await setup(t)
  await browser().signIn(SITE, 'ben@example.com')
  const { person, finish } = await waiting(SITE, TASK)
  await person.visit(finish.href)
  const ids = new Map((await platform.db.query<{ id: string; email: string }>(`select id, email from identity_accounts`)).rows.map(row => [row.email, row.id]))
  for (const from of [SITE, TASK]) {
    const refused = await person.signOut(from, ids.get('ben@example.com'))
    assert.equal(refused.status, 409)
    assert.deepEqual(refused.headers.getSetCookie(), [])
    assert.equal(person.jar(from).has('__Host-legan_signed_out'), false)
    for (const origin of [SITE, TASK]) assert.equal(await person.who(origin), 'ada@example.com')
  }
  assert.equal((await platform.db.query(`select 1 from identity_sessions`)).rows.length, 3)
  assert.equal((await person.signOut(SITE, ids.get('ada@example.com'))).status, 204)
  assert.equal(await person.who(TASK), null)
})

const MARK = '__Host-legan_signed_out'

async function cutOff(t: test.TestContext) {
  const stage = await setup(t)
  const person = stage.browser()
  await person.signIn(TASK, 'ada@example.com')
  stage.platform.clock.advance(61 * SECOND)
  await person.signIn(SITE, 'ada@example.com')
  stage.platform.clock.advance(SECOND)
  assert.equal((await person.signOut(SITE)).status, 204)
  assert.equal(await person.who(TASK), 'ada@example.com')
  const visit = async () => {
    person.jar(SITE).delete('__Host-legan_handover')
    return (await person.follow(begin(SITE))).end
  }
  return { ...stage, person, visit }
}

test('a logout holds at its address while an older session lives on at the other, now and later', async t => {
  const { platform, person, visit } = await cutOff(t)
  const mark = Number(person.jar(SITE).get(MARK))
  assert.equal(mark, platform.clock.now().getTime())
  for (const wait of [0, 121, 40 * 24 * 3600]) {
    platform.clock.advance(wait * SECOND)
    if (wait > 1000) await platform.db.query(`update identity_sessions set expires_at = $1`, [new Date(platform.clock.now().getTime() + 3600 * SECOND)])
    assert.equal(await visit(), loginAt(SITE))
    assert.equal(await person.who(SITE), null)
    assert.equal(Number(person.jar(SITE).get(MARK)), mark)
  }
})

test('signing in again at the other address after a logout is handed over', async t => {
  const { platform, person, visit } = await cutOff(t)
  platform.clock.advance(61 * SECOND)
  await person.signIn(TASK, 'ada@example.com')
  assert.equal(await visit(), SITE + NEXT)
  assert.equal(await person.who(SITE), 'ada@example.com')
})

test('a sign-in at the very time of the logout does not count as later', async t => {
  const { platform, person, visit } = await cutOff(t)
  platform.clock.advance(61 * SECOND)
  await person.signIn(TASK, 'ada@example.com')
  person.jar(SITE).set(MARK, String(platform.clock.now().getTime()))
  assert.equal(await visit(), loginAt(SITE))
  person.jar(SITE).set(MARK, String(platform.clock.now().getTime() - 1))
  assert.equal(await visit(), SITE + NEXT)
})

test('a copy made by a hand-over keeps the time of the real sign-in, so an old session does not return through it', async t => {
  const { platform, browser } = await setup(t)
  const person = browser()
  await person.signIn(TASK, 'ada@example.com')
  await platform.db.query(`update identity_sessions set signed_in_at = null`)
  const signedIn = platform.clock.now().getTime()
  platform.clock.advance(60 * SECOND)
  const loggedOut = platform.clock.now().getTime()
  platform.clock.advance(60 * SECOND)
  assert.equal((await person.follow(begin(SITE))).end, SITE + NEXT)
  const copies = await platform.db.query<{ signed_in_at: Date }>(`select signed_in_at from identity_sessions where signed_in_at is not null`)
  assert.deepEqual(copies.rows.map(row => row.signed_in_at.getTime()), [signedIn])
  person.jar(TASK).clear()
  person.jar(TASK).set(MARK, String(loggedOut))
  assert.equal((await person.follow(begin(TASK))).end, loginAt(TASK))
  assert.equal(await person.who(TASK), null)
})

test('a logout while a hand-over is under way wins over it', async t => {
  const { platform, person } = await cutOff(t)
  person.jar(SITE).clear()
  const finish = (await person.visit((await person.visit(begin(SITE))).to.href)).to
  platform.clock.advance(SECOND)
  await person.signIn(SITE, 'ben@example.com')
  platform.clock.advance(SECOND)
  await person.signOut(SITE)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
  assert.equal(await person.who(SITE), null)
})

test('a mark that cannot be read or lies in the future refuses once and becomes now, so a later sign-in is handed over', async t => {
  const { platform, person, visit } = await cutOff(t)
  for (const broken of ['', 'soon', '-1', '1e3', '9'.repeat(16), String(platform.clock.now().getTime() + 1000 * 24 * 3600 * SECOND)]) {
    platform.clock.advance(61 * 60 * SECOND)
    await person.signIn(TASK, 'ada@example.com')
    platform.clock.advance(SECOND)
    person.jar(SITE).set(MARK, broken)
    assert.equal(await visit(), loginAt(SITE), broken)
    assert.equal(Number(person.jar(SITE).get(MARK)), platform.clock.now().getTime(), broken)
    platform.clock.advance(61 * SECOND)
    await person.signIn(TASK, 'ada@example.com')
    assert.equal(await visit(), SITE + NEXT, broken)
    person.jar(SITE).delete('__Host-legan_session')
  }
})

test('signing in keeps the mark, so the older session does not count again when the new one is gone', async t => {
  const { platform, person, visit } = await cutOff(t)
  const mark = person.jar(SITE).get(MARK)
  platform.clock.advance(61 * SECOND)
  await person.signIn(SITE, 'ada@example.com')
  assert.equal(person.jar(SITE).get(MARK), mark)
  person.jar(SITE).delete('__Host-legan_session')
  assert.equal(await visit(), loginAt(SITE))
})

test('signing out at the other address before the code is used leaves the code useless', async t => {
  const { platform, waiting } = await setup(t)
  const { person, finish } = await waiting(SITE, TASK)
  await person.signOut(TASK)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
  assert.equal(await person.who(SITE), null)
  assert.equal((await platform.db.query(`select 1 from identity_sessions`)).rows.length, 0)
})

const spellings = (step: string) => [`${ROUTE}/${step}`, `/api/auth/%68andover/${step}`, `/api/%61uth/handover/${step}`, `/api/auth/handover/%${step.charCodeAt(0).toString(16)}${step.slice(1)}`, `/api/auth/handover%2F${step}`, `/api//auth/handover/${step}`, `/api/auth/handover/${step}/`]

test('outside the split every hand-over route does nothing, however its address is written', async t => {
  const { app, platform, codes, waiting } = await setup(t)
  const { person, issue, finish } = await waiting(SITE, TASK)
  const before = await codes()
  const sessions = async () => (await platform.db.query(`select token_hash, link_id, extended_at from identity_sessions order by token_hash`)).rows
  const held = await sessions()
  const cookies = [...person.jar(SITE), ...person.jar(TASK)].map(([name, value]) => `${name}=${value}`).join('; ')
  for (const said of ['anywhere', '', 'Site', 'sites', 'on', 'split', ' ', 'anywhere;site', undefined]) {
    for (const origin of [SITE, TASK]) {
      for (const [step, search] of [['begin', `?next=${encodeURIComponent(NEXT)}`], ['issue', issue.search], ['finish', finish.search]] as const) {
        for (const path of spellings(step)) {
          for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS']) {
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
  assert.equal((await person.visit(finish.href)).to.href, SITE + NEXT)
})

test('without an edge secret the server cannot know the address, so it shows the sign-in page', async t => {
  const { app, platform } = await testApp([identity], { taskOrigin: TASK })
  t.after(() => platform.close())
  for (const step of ['begin', 'issue', 'finish']) {
    const res = await app.request(`${ROUTE}/${step}?to=${SITE}&challenge=${'x'.repeat(43)}&token=${'x'.repeat(43)}&next=%2Facme`, { headers: { 'x-legan-origin': TASK } })
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), '/login?here&next=%2Facme')
    assert.equal(res.headers.get('set-cookie'), null)
  }
})

test('an error on the way shows the sign-in page, and the log holds neither the code nor the secret of the browser', async t => {
  const { platform, waiting } = await setup(t)
  const { person, issue, finish } = await waiting(SITE, TASK)
  const secrets = [finish.searchParams.get('token'), issue.searchParams.get('challenge'), person.jar(SITE).get('__Host-legan_handover'), person.jar(TASK).get('__Host-legan_session')]
  await person.visit(finish.href)
  secrets.push(person.jar(SITE).get('__Host-legan_session'))
  await person.visit(finish.href)
  await platform.db.query(`alter table identity_handovers rename to identity_gone`)
  assert.equal((await person.visit(finish.href)).to.href, loginAt(SITE))
  assert.equal((await person.visit(issue.href)).to.href, loginAt(SITE))
  const events = platform.logs.map(line => line['event'])
  for (const event of ['identity.handover_issued', 'identity.handover_finished', 'identity.handover_refused', 'identity.handover_failed']) assert.ok(events.includes(event), event)
  const logged = JSON.stringify(platform.logs)
  for (const secret of secrets) {
    assert.ok(secret)
    assert.ok(!logged.includes(secret), 'a secret was logged')
  }
})
