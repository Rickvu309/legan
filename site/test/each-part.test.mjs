import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGrantsApi } from '../../app/src/lib/remote/grants/grants.ts'
import { answerRequest, openRequest } from '../../app/src/oauth/testing/request.ts'
import { grants } from '../../server/src/modules/grants/index.ts'
import { identity } from '../../server/src/modules/identity/index.ts'
import { workspace } from '../../server/src/modules/workspace/index.ts'
import { loadConfig } from '../../server/src/platform/index.ts'
import { TEST_FACTORY_ORIGIN as FACTORY, TEST_SITE_ORIGIN as HUB, TEST_TASK_ORIGIN as TASK, testApp } from '../../server/src/platform/testing/index.ts'
import { PRODUCTS } from '../../site/products.js'
import worker from '../../site/worker/index.js'

const OFFICE = 'https://office.legan.test'
const LIVE = { task: 'https://task.legan.app', office: 'https://office.legan.app' }
const API = 'https://api.example.test'
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const START = new Date('2026-01-01T00:00:00.000Z')
const NAVIGATES = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-site' }
const UNSENT = '/app/unsent'

const NAMES = {
  'part 2, which names task.': { address: LIVE.task, nextAddress: LIVE.office, oldAddresses: [] },
  'part 3, which names office.': { address: LIVE.office, nextAddress: undefined, oldAddresses: [LIVE.task] },
}
const published = structuredClone(PRODUCTS)
const listAt = name => published.map(product => (product.key === 'task' ? { ...product, ...NAMES[name] } : product))
const atTest = address => address.replace('.legan.app', '.legan.test')

function serverAt(name) {
  const products = listAt(name).map(product => ({ ...product, address: atTest(product.address), nextAddress: product.nextAddress && atTest(product.nextAddress), oldAddresses: product.oldAddresses.map(atTest) }))
  const { taskOrigin, apps, ownOrigins } = loadConfig({ DATABASE_URL: 'postgres://localhost/none', SITE_ORIGIN: HUB }, { site: HUB, products })
  return { taskOrigin, apps, ownOrigins }
}

async function release(t, server, site, value, { modules = [identity], mcp } = {}) {
  const { app, platform } = await testApp(modules, { ...(mcp && { mcp }), addresses: serverAt(server), edgeSecret: EDGE, start: START })
  const main = PRODUCTS.find(product => product.key === 'task')
  const today = { ...main }
  const { fetch } = globalThis
  t.after(async () => {
    Object.assign(main, today)
    globalThis.fetch = fetch
    await platform.close()
  })
  Object.assign(main, NAMES[site])
  globalThis.fetch = async (target, init) => {
    assert.equal(target.origin, API)
    return app.request(target.pathname + target.search, init)
  }
  const page = { fetch: async () => new Response('<!doctype html><html><head></head><body></body></html>', { headers: { 'content-type': 'text/html' } }) }
  const env = { ASSETS: page, BACKEND_ORIGIN: API, EDGE_SECRET: EDGE, SITE_ORIGIN: HUB, TASK_MOVE: 'split', SPLIT_SINCE: String(START.getTime() - 1000), ...(value && { NEXT_ADDRESS: value }) }

  function browser() {
    const jars = new Map()
    const jar = name => jars.get(name) ?? jars.set(name, new Map()).get(name)
    async function send(address, init = {}) {
      const { origin } = new URL(address)
      const cookie = [...jar(origin), ...jar('shared')].map(([name, value]) => `${name}=${value}`).join('; ')
      const res = await worker.fetch(new Request(address, { ...init, headers: { ...init.headers, cookie } }), env)
      for (const line of res.headers.getSetCookie()) {
        const [, name = '', value = ''] = line.match(/^([^=]+)=([^;]*)/) ?? []
        const kept = jar(/Domain=/i.test(line) ? 'shared' : origin)
        if (/Max-Age=0/.test(line)) kept.delete(name)
        else kept.set(name, value)
      }
      return res
    }
    const post = (origin, path, body, headers = {}) => send(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    return {
      send,
      timeAt: origin => jar(origin).get('__Host-legan_signed_out'),
      losesSession: origin => jar(origin).delete('__Host-legan_session'),
      holdsTime: (origin, time) => jar(origin).set('__Host-legan_signed_out', time),
      leadsTo: async address => (await send(address, { headers: NAVIGATES })).headers.get('location'),
      asks: address => send(address, { headers: { ...NAVIGATES, referer: new URL(address).origin + '/' } }),
      async open(address, steps = 8) {
        const res = await send(address, { headers: NAVIGATES })
        if (res.status === 200) return address
        assert.equal(res.status, 302, address)
        assert.ok(steps > 0, `goes in a circle at ${address}`)
        return this.open(new URL(res.headers.get('location') ?? '', address).href, steps - 1)
      },
      async logInLink(address) {
        const link = (await (await send(address, { headers: NAVIGATES })).text()).match(/<meta name="legan-sign-in-at" content="([^"]+)">/)?.[1]
        assert.ok(link, address)
        return new URL(link, address).href
      },
      async signIn(email, atTheSameTime, at = HUB, next) {
        platform.clock.advance(721_000)
        assert.equal((await post(at, '/api/auth/start', { email, next })).status, 204)
        const code = platform.mail.sent.findLast(sent => sent.to === email)?.text.match(/^(\d{6})$/m)?.[1]
        await atTheSameTime?.()
        const res = await post(at, '/api/auth/verify', { email, code })
        assert.equal(res.status, 200)
        await post(at, '/api/auth/workspace', { name: `Studio of ${email.split('@')[0]}` })
        return (await res.json()).onward
      },
      async account(origin) {
        const res = await send(origin + '/api/auth/session')
        return res.status === 200 ? (await res.json()).account : null
      },
      async pageSignsOut(origin, account, mark, status = 204) {
        assert.equal((await post(origin, '/api/auth/sign-out', {}, { 'x-legan-account': account, 'x-legan-leaving': mark })).status, status, origin)
      },
      async opensPage(origin) {
        const res = await send(origin + '/api/auth/session', { headers: { 'x-legan-page-session': 'open' } })
        assert.equal(res.status, 200, origin)
        const { account, signIn } = await res.json()
        return { named: signIn !== undefined, logsOut: async () => {
          const mark = '0b8f1c52-6d1e-4a37-9a55-0f6f0a1f9c01'
          const { status } = await post(origin, '/api/auth/sign-out', {}, { 'x-legan-account': account.id, ...(signIn === undefined ? { 'x-legan-leaving': mark } : { 'x-legan-page-session': signIn }) })
          if (status === 204) await this.logOut(`${origin}/logout?${signIn === undefined ? `by=${mark}` : 'ended'}`)
          return status
        } }
      },
      async logOut(address) {
        const referer = new URL(address).origin + '/'
        for (let at = address, steps = 0; steps < 4; steps++) {
          const res = await send(at, { headers: { ...NAVIGATES, referer } })
          if (res.status !== 302) return
          at = new URL(res.headers.get('location') ?? '', at).href
          if (new URL(at).pathname !== '/logout') return
        }
        assert.fail(`${address} asks too many addresses`)
      },
      async saves(origin, email) {
        const res = await send(origin + '/api/auth/session')
        assert.equal(res.status, 200, origin)
        assert.equal((await res.json()).account.email, email)
        assert.equal((await post(origin, '/api/auth/sign-out', {})).status, 204, origin)
      },
    }
  }
  return { app, browser, later: (ms = 1000) => platform.clock.advance(ms), move: to => { env.TASK_MOVE = to } }
}

const NAMED = Object.keys(NAMES)
const isAtOffice = (site, value) => site === NAMED[1] || value === 'on'
for (const server of NAMED) for (const site of NAMED) for (const value of ['on', 'back', undefined]) {
  const [main, other] = isAtOffice(site, value) ? [OFFICE, TASK] : [TASK, OFFICE]
  test(`server at ${server}, and site at ${site}, NEXT_ADDRESS ${value ?? 'not set'}: a person signs in at office. and at task.`, async t => {
    const { browser } = await release(t, server, site, value)
    assert.equal(await browser().leadsTo(`${other}/acme/inbox`), `${main}/acme/inbox`)
    for (const [i, [origin, page]] of ([[main, '/acme/inbox'], [other, UNSENT], [main, UNSENT], [FACTORY, '/acme/factory']]).entries()) {
      const person = browser()
      const email = `ada${i}@example.com`
      const asked = new URL(await person.open(page === UNSENT ? await person.logInLink(origin + page) : origin + page))
      assert.equal(asked.origin + asked.pathname, `${HUB}/login`)
      assert.equal(asked.searchParams.get('next'), page)
      await person.signIn(email)
      const back = `${HUB}/login?open&app=${asked.searchParams.get('app')}&next=${encodeURIComponent(page)}`
      assert.equal((await person.open(back)).replace(/#$/, ''), origin + page)
      await person.saves(origin, email)
    }
  })
}

test('with the real server, a logout ends the sign-in of its own page everywhere, and never keeps someone in who logs out', async t => {
  const { browser } = await release(t, NAMED[1], NAMED[1])
  const mark = '0b8f1c52-6d1e-4a37-9a55-0f6f0a1f9c01'
  const inbox = `${OFFICE}/acme/inbox`
  const person = browser()
  const signIn = async email => {
    await person.open(inbox)
    await person.signIn(email)
    await person.open(`${HUB}/login?open&app=office&next=${encodeURIComponent('/acme/inbox')}`)
    assert.deepEqual([(await person.account(OFFICE))?.email, (await person.account(HUB))?.email], [email, email])
  }
  const signedIn = async () => [(await person.account(OFFICE))?.email, (await person.account(HUB))?.email]
  const first = 'first@example.com'
  const second = 'second@example.com'

  await signIn(first)
  await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, mark)
  assert.deepEqual(await signedIn(), [undefined, undefined])
  await signIn(second)
  await person.logOut(`${OFFICE}/logout?by=${mark}`)
  assert.deepEqual(await signedIn(), [second, second])

  await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, mark)
  await signIn(first)
  await person.logOut(`${OFFICE}/logout`)
  assert.deepEqual(await signedIn(), [undefined, undefined])
})

test('with the real server, a page whose login has ended leads to the login page at the hub, and a newer login stays', async t => {
  const { browser } = await release(t, NAMED[1], NAMED[1])
  const person = browser()
  await person.signIn('newer@example.com')
  for (const [app, origin, path] of [['office', OFFICE, '/acme/inbox'], ['factory', FACTORY, '/acme/factory']]) await person.open(`${HUB}/login?open&app=${app}&next=${encodeURIComponent(path)}`)
  for (const origin of [OFFICE, FACTORY, HUB]) for (const more of ['', '&next=https://elsewhere.example', '&by=0b8f1c52-6d1e-4a37-9a55-0f6f0a1f9c01', '&last']) {
    const answer = await person.asks(`${origin}/logout?ended${more}`)
    assert.deepEqual([answer.status, answer.headers.get('location'), answer.headers.getSetCookie()], [302, `${HUB}/login?here#`, []], origin + more)
  }
  assert.equal(await person.leadsTo(`${TASK}/logout?ended`), `${OFFICE}/logout?ended`)
  for (const origin of [HUB, OFFICE, FACTORY]) assert.equal((await person.account(origin))?.email, 'newer@example.com', origin)
})

const signedInAt = async (person, ...origins) => {
  const seen = []
  for (const origin of origins) seen.push((await person.account(origin))?.email)
  return seen
}

for (const state of ['on', 'back']) for (const from of [OFFICE, HUB]) test(`with the real server, a logout at ${from} ends the login of both addresses while the move is ${state} and each has its own`, async t => {
  const { browser, move } = await release(t, NAMED[1], NAMED[1])
  move(state)
  const person = browser()
  for (const origin of [HUB, OFFICE]) await person.signIn('ada@example.com', undefined, origin)
  assert.deepEqual(await signedInAt(person, HUB, OFFICE), ['ada@example.com', 'ada@example.com'])
  const page = await person.opensPage(from)
  assert.equal(await page.logsOut(), 204)
  assert.deepEqual(await signedInAt(person, HUB, OFFICE), [undefined, undefined])
  assert.equal(page.named, false)
})

async function everywhere(person, email = 'ada@example.com') {
  await person.signIn(email)
  for (const [app, origin, path] of [['office', OFFICE, '/acme/inbox'], ['factory', FACTORY, '/acme/factory']]) await person.open(`${HUB}/login?open&app=${app}&next=${encodeURIComponent(path)}`)
  assert.deepEqual(await signedInAt(person, HUB, OFFICE, FACTORY), [email, email, email])
}

test('with the real server, a page in the split knows its login by name, and its logout ends it at every address', async t => {
  const { browser } = await release(t, NAMED[1], NAMED[1])
  for (const from of [HUB, OFFICE, FACTORY]) {
    const person = browser()
    await everywhere(person)
    const page = await person.opensPage(from)
    assert.equal(page.named, true)
    assert.equal(await page.logsOut(), 204)
    assert.deepEqual(await signedInAt(person, HUB, OFFICE, FACTORY), [undefined, undefined, undefined])
  }
})

for (const state of ['on', 'back']) for (const from of [HUB, OFFICE]) test(`with the real server, a page opened at ${from} in the split reloads after the move is ${state}, and then its logout ends every login`, async t => {
  const { browser, move } = await release(t, NAMED[1], NAMED[1])
  for (const again of [false, true]) {
    move('split')
    const person = browser()
    await everywhere(person)
    const page = await person.opensPage(from)
    move(state)
    if (again) await person.signIn('ada@example.com', undefined, from === HUB ? OFFICE : HUB)
    const before = await signedInAt(person, HUB, OFFICE, FACTORY)
    assert.deepEqual(before.slice(0, 2), ['ada@example.com', 'ada@example.com'])
    assert.equal(await page.logsOut(), 412)
    assert.deepEqual(await signedInAt(person, HUB, OFFICE, FACTORY), before)
    const reloaded = await person.opensPage(from)
    assert.equal(reloaded.named, false)
    assert.equal(await reloaded.logsOut(), 204)
    assert.deepEqual(await signedInAt(person, HUB, OFFICE, FACTORY), [undefined, undefined, undefined], again ? 'with a new login at the other address' : 'with the login of the split')
  }
})

for (const state of ['on', 'back']) for (const from of [HUB, OFFICE]) test(`with the real server, a page opened at ${from} while the move is ${state} logs out everywhere in the split`, async t => {
  const { browser, move } = await release(t, NAMED[1], NAMED[1])
  move(state)
  const person = browser()
  for (const origin of [HUB, OFFICE]) await person.signIn('ada@example.com', undefined, origin)
  const page = await person.opensPage(from)
  move('split')
  await page.logsOut()
  assert.deepEqual(await signedInAt(person, HUB, OFFICE, FACTORY), [undefined, undefined, undefined])
})

const MARK = '0b8f1c52-6d1e-4a37-9a55-0f6f0a1f9c01'
const FIRST = 'first@example.com'
const SECOND = 'second@example.com'
const opens = (origin, path = origin === OFFICE ? '/acme/inbox' : '/acme/factory') => `${HUB}/login?open&app=${origin === OFFICE ? 'office' : 'factory'}&next=${encodeURIComponent(path)}`

async function twoPeople(t) {
  const { browser, later } = await release(t, NAMED[1], NAMED[1])
  const person = browser()
  const at = async (...origins) => {
    const emails = []
    for (const origin of origins) emails.push((await person.account(origin))?.email)
    return emails
  }
  return { person, later, at }
}

for (const [where, opened] of Object.entries({ 'only at the hub': [], 'with the Factory opened': [FACTORY], 'with Office opened': [OFFICE] })) {
  test(`with the real server, the second person signed in ${where} after the page of the first signed out, stays signed in and can open every app`, async t => {
    const { person, later, at } = await twoPeople(t)
    await person.signIn(FIRST)
    await person.open(opens(OFFICE))
    await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, MARK)
    later()
    await person.signIn(SECOND)
    for (const origin of opened) await person.open(opens(origin))
    later()
    await person.logOut(`${OFFICE}/logout?by=${MARK}`)
    later()
    assert.deepEqual(await at(HUB, ...opened), [SECOND, ...opened.map(() => SECOND)])
    assert.ok(Number(person.timeAt(OFFICE)) > 0)
    await person.open(opens(OFFICE))
    await person.open(opens(FACTORY))
    assert.deepEqual(await at(HUB, OFFICE, FACTORY), [SECOND, SECOND, SECOND])
  })
}

for (const [page, target] of [[OFFICE, FACTORY], [FACTORY, OFFICE], [HUB, OFFICE], [HUB, FACTORY]]) for (const isLate of [false, true]) for (const next of [null, SECOND]) {
  test(`with the real server, a hand-over of the first person to ${target} that was on its way at the logout signs nobody in ${isLate ? 'after' : 'before'} /logout${next ? ', with someone else signed in at the hub' : ''}`, async t => {
    const { person, later, at } = await twoPeople(t)
    const onItsWay = async () => {
      let step = opens(target)
      while (!step.includes('/handover/finish')) step = new URL(await person.leadsTo(step), step).href
      return step
    }
    await person.signIn(FIRST)
    if (page !== HUB) await person.open(opens(page))
    const { id } = await person.account(page)
    const finish = await onItsWay()
    later()
    await person.pageSignsOut(page, id, MARK)
    if (next) await person.signIn(next)
    if (isLate) await person.logOut(`${page}/logout?by=${MARK}`)
    later()
    await person.leadsTo(finish)
    assert.deepEqual(await at(target), [undefined])
    if (!isLate) await person.logOut(`${page}/logout?by=${MARK}`)
    assert.deepEqual(await at(HUB, target), [next ?? undefined, undefined])
    if (page !== HUB) assert.deepEqual(await at(page), [undefined])
  })
}

test('with the real server, a hand-over that is on its way signs its person in when nobody logs out', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  let step = opens(FACTORY)
  while (!step.includes('/handover/finish')) step = new URL(await person.leadsTo(step), step).href
  later()
  await person.leadsTo(step)
  assert.deepEqual(await at(FACTORY), [FIRST])
})

test('with the real server, the next address remembers a logout by the time of the page, and the second person who signs in after it can open every app', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, MARK)
  const time = person.timeAt(OFFICE)
  later()
  await person.logOut(`${OFFICE}/logout?by=${MARK}`)
  assert.deepEqual([Number(time) > 0, person.timeAt(OFFICE), person.timeAt(HUB)], [true, time, time])
  await person.signIn(SECOND)
  await person.open(opens(OFFICE))
  await person.open(opens(FACTORY))
  assert.deepEqual(await at(HUB, OFFICE, FACTORY), [SECOND, SECOND, SECOND])
})

test('with the real server, an address keeps a later logout time of its own', async t => {
  const { person, later } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, MARK)
  const last = String(Number(person.timeAt(OFFICE)) + 500)
  person.holdsTime(HUB, last)
  later()
  await person.logOut(`${OFFICE}/logout?by=${MARK}`)
  assert.equal(person.timeAt(HUB), last)
})

test('with the real server, the logout wins over a sign-in of the same millisecond when an app opens', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  const { id } = await person.account(OFFICE)
  await person.signIn(SECOND, () => person.pageSignsOut(OFFICE, id, MARK))
  await person.logOut(`${OFFICE}/logout?by=${MARK}`)
  assert.deepEqual(await at(HUB), [SECOND])
  later()
  await person.open(opens(OFFICE))
  assert.deepEqual(await at(HUB, OFFICE), [undefined, undefined])
})

test('with the real server, the same person who signs in again after a logout keeps the new sign-in in every app', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  await person.pageSignsOut(OFFICE, (await person.account(OFFICE)).id, MARK)
  await person.logOut(`${OFFICE}/logout?by=${MARK}`)
  later()
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  await person.open(opens(FACTORY))
  assert.deepEqual(await at(HUB, OFFICE, FACTORY), [FIRST, FIRST, FIRST])
})

for (const [when, wait] of Object.entries({ 'is still open': 1000, 'was left open until its sign-in ran out': 31 * 86_400_000 })) {
  for (const [where, opened] of Object.entries({ 'only at the hub': [], 'with the Factory opened': [FACTORY], 'with Office opened': [OFFICE] })) {
    test(`with the real server, a page of the first person that ${when} logs out after the second signed in ${where}, and the second stays signed in and can open every app`, async t => {
      const { person, later, at } = await twoPeople(t)
      await person.signIn(FIRST)
      await person.open(opens(OFFICE))
      const { id } = await person.account(OFFICE)
      later(wait)
      await person.signIn(SECOND)
      for (const origin of opened) await person.open(opens(origin))
      later()
      const isTheirs = opened.some(origin => origin === OFFICE)
      await person.pageSignsOut(OFFICE, id, MARK, isTheirs ? 409 : 204)
      later()
      if (!isTheirs) await person.logOut(`${OFFICE}/logout?by=${MARK}`)
      assert.deepEqual(await at(HUB, ...opened), [SECOND, ...opened.map(() => SECOND)])
      assert.deepEqual([HUB, OFFICE, FACTORY].map(person.timeAt), [undefined, undefined, undefined])
      await person.open(opens(OFFICE))
      await person.open(opens(FACTORY))
      assert.deepEqual(await at(HUB, OFFICE, FACTORY), [SECOND, SECOND, SECOND])
    })
  }
}

const ENDS = {
  'ended on another page': person => person.account(FACTORY).then(({ id }) => person.pageSignsOut(FACTORY, id, MARK)),
  'ran out': (_, later) => later(31 * 86_400_000),
  'was replaced by a new one of the same person': person => person.signIn(FIRST),
}
for (const [how, ends] of Object.entries(ENDS)) {
  test(`with the real server, a page whose sign-in ${how} logs out, and nobody is left signed in or can be`, async t => {
    const { person, later, at } = await twoPeople(t)
    await person.signIn(FIRST)
    await person.open(opens(OFFICE))
    await person.open(opens(FACTORY))
    const { id } = await person.account(OFFICE)
    await ends(person, later)
    later()
    await person.pageSignsOut(OFFICE, id, MARK)
    later()
    assert.deepEqual(await at(HUB), [undefined])
    await person.logOut(`${OFFICE}/logout?by=${MARK}`)
    later()
    assert.deepEqual(await at(HUB, OFFICE, FACTORY), [undefined, undefined, undefined])
    for (const origin of [OFFICE, FACTORY]) assert.equal(new URL(await person.open(opens(origin))).pathname, '/login')
    assert.deepEqual(await at(HUB, OFFICE, FACTORY), [undefined, undefined, undefined])
  })
}

test('with the real server, a page that was spared someone else and goes to /logout without its mark ends everyone, as an older Worker does', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(OFFICE))
  const { id } = await person.account(OFFICE)
  await person.signIn(SECOND)
  await person.open(opens(FACTORY))
  later()
  await person.pageSignsOut(OFFICE, id, MARK)
  await person.logOut(`${OFFICE}/logout`)
  assert.deepEqual(await at(HUB, OFFICE, FACTORY), [undefined, undefined, undefined])
})

test('with the real server, a hand-over of the first person that was on its way when the second signed in signs nobody in after an old page logged out', async t => {
  const { person, later, at } = await twoPeople(t)
  await person.signIn(FIRST)
  await person.open(opens(FACTORY))
  const { id } = await person.account(FACTORY)
  let step = opens(OFFICE)
  while (!step.includes('/handover/finish')) step = new URL(await person.leadsTo(step), step).href
  await person.signIn(SECOND)
  await person.pageSignsOut(FACTORY, id, MARK)
  later()
  await person.leadsTo(step)
  await person.logOut(`${FACTORY}/logout?by=${MARK}`)
  assert.deepEqual(await at(HUB, OFFICE, FACTORY), [SECOND, undefined, undefined])
})

for (const name of NAMED) test(`with the real server, and site at ${name}, a person signed in at an app and not at the hub signs in there and ends at the consent page`, async t => {
  const { browser } = await release(t, name, name)
  const [app, key] = name === NAMED[1] ? [OFFICE, 'office'] : [TASK, 'task']
  const asked = `/oauth/authorize?ask=${'Ab0_-'.padEnd(43, 'x')}`
  const login = `${HUB}/login?next=${encodeURIComponent(asked)}`
  const email = 'ada@example.com'
  const person = browser()
  await person.signIn(email)
  await person.open(`${HUB}/login?open&app=${key}&next=${encodeURIComponent('/acme/inbox')}`)
  person.losesSession(HUB)
  assert.deepEqual([(await person.account(app))?.email, await person.account(HUB)], [email, null])

  assert.equal(await person.open(login), login)
  const onward = await person.signIn(email, undefined, HUB, asked)
  assert.equal((await person.open(HUB + onward)).replace(/#$/, ''), HUB + asked)
  assert.equal((await person.account(HUB))?.email, email)
})

const AGENTS = { host: 'mcp.legan.test', callback: 'https://agent.example.com/callback' }
for (const state of ['on', 'back', 'split', undefined]) for (const isIn of [false, true]) {
  test(`with the real server and TASK_MOVE ${state ?? 'not set'}, a person ${isIn ? 'with an older session' : 'not signed in'} at legan.app is asked to log in at most once for one request to connect`, async t => {
    const { app, browser, move, later } = await release(t, NAMED[0], NAMED[0], undefined, { modules: [identity, workspace, grants], mcp: { mode: 'on', host: AGENTS.host } })
    const email = 'ada@example.com'
    const person = browser()
    move(undefined)
    if (isIn) await person.signIn(email)
    move(state)
    later()

    const registered = await app.request('/oauth/register', { method: 'POST', headers: { host: AGENTS.host, 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Agent', redirect_uris: [AGENTS.callback] }) })
    const { client_id: clientId } = await registered.json()
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: AGENTS.callback, code_challenge: 'c'.repeat(43), code_challenge_method: 'S256', state: 'one', scope: 'legan:read', resource: `https://${AGENTS.host}/mcp` })
    const kept = new Map()
    let at = `${HUB}/oauth/authorize?${query}`
    let left = null
    const env = {
      ...createGrantsApi((path, init) => person.send(HUB + path, { ...init, headers: { ...init.headers, origin: HUB } })),
      search: () => new URL(at).search,
      show: path => { at = HUB + path },
      leave: address => { left = new URL(address, HUB).href },
      storage: () => ({ getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) }),
    }
    let logins = 0
    let shown
    for (let steps = 0; steps < 6; steps++) {
      at = await person.open(at)
      assert.equal(new URL(at).origin + new URL(at).pathname, `${HUB}/oauth/authorize`)
      left = null
      shown = await openRequest(env)
      if (!left) break
      const login = new URL(await person.open(left))
      if (login.pathname === '/login') {
        logins++
        const onward = await person.signIn(email, undefined, login.origin, login.searchParams.get('next'))
        at = await person.open(new URL(onward, login).href)
      } else at = login.href
    }
    const isHeard = isIn && state !== 'split'
    assert.deepEqual([shown.state, logins], state === 'on' && !isIn ? ['signed-out', 1] : ['open', isHeard ? 0 : 1])
    if (shown.state !== 'open') return
    assert.deepEqual(await answerRequest(env, shown.ask, { workspace: shown.request.workspace, level: 'read', projects: 'all', repositories: 'all' }), { state: 'left', as: 'allowed' })
    assert.match(left, /^https:\/\/agent\.example\.com\/callback\?code=[^&]+&state=one&iss=https%3A%2F%2Fmcp\.legan\.test$/)
  })
}
