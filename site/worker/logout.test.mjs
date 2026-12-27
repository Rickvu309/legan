import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import worker from './index.js'
import { PRODUCTS } from '../products.js'

const SITE = 'https://legan.app'
const [OFFICE, TASK, FACTORY] = ['office', 'task', 'factory'].map(name => `https://${name}.legan.app`)
const API = 'https://api.example.test'
const SIGN_OUT = '/api/auth/sign-out'
const FROM_PAGE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' }
const [A, B] = ['acct_a', 'acct_b']
const [MARK_A, MARK_B] = ['0b8f1c52-6d1e-4a37-9a55-0f6f0a1f9c01', '5a1d7e90-3c44-4f0b-8f2d-7b1c2e3d4f02']
const ASSETS = {
  async fetch(input) {
    const { pathname } = new URL(input instanceof Request ? input.url : input)
    return new Response(pathname === '/assets/app/login' ? '<!doctype html><html><head></head><body data-login></body></html>' : '<!doctype html>', { headers: { 'content-type': 'text/html' } })
  },
}
const STILL_IN = /<meta name="legan-sign-in" content="still-in">/
const env = (move = 'split') => ({ ASSETS, BACKEND_ORIGIN: API, SITE_ORIGIN: SITE, TASK_MOVE: move, SPLIT_SINCE: '1798000000000' })

const today = structuredClone(PRODUCTS)
const real = { fetch: globalThis.fetch, warn: console.warn }
let sessions
let asked
let down
let time

beforeEach(() => {
  sessions = new Map()
  asked = []
  down = false
  time = '1'
  Object.assign(PRODUCTS.find(product => product.key === 'task'), { address: OFFICE, oldAddresses: [TASK] })
  console.warn = () => {}
  globalThis.fetch = async (target, init) => {
    const { pathname } = new URL(target)
    const headers = new Headers(init.headers)
    const token = /__Host-legan_session=([\w-]+)/.exec(headers.get('cookie') ?? '')?.[1]
    if (pathname !== SIGN_OUT) return sessions.has(token) ? Response.json({ account: { id: sessions.get(token) }, workspace: { slug: 'acme', name: 'Acme' } }) : Response.json({}, { status: 401 })
    const named = headers.get('x-legan-account')
    asked.push([headers.get('x-legan-origin'), named])
    if (down) return Response.json({}, { status: 503 })
    if (named && sessions.has(token) && sessions.get(token) !== named) return Response.json({ error: { code: 'another_account' } }, { status: 409 })
    sessions.delete(token)
    return new Response(null, { status: 204, headers: [['set-cookie', '__Host-legan_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax'], ...(time === null ? [] : [['set-cookie', `__Host-legan_signed_out=${time}; Max-Age=9; Path=/; HttpOnly; Secure; SameSite=Lax`]])] })
  }
})

afterEach(() => {
  Object.assign(globalThis, { fetch: real.fetch })
  console.warn = real.warn
  PRODUCTS.forEach((product, i) => Object.assign(product, today[i]))
})

function browser(move) {
  const cookies = new Map()
  const sent = []
  const keep = (address, line) => {
    const { hostname } = new URL(address)
    const [pair, ...rest] = line.split('; ')
    const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]
    const said = Object.fromEntries(rest.map(part => part.split('=')))
    if (said.Domain) assert.ok(hostname === said.Domain || hostname.endsWith('.' + said.Domain), line)
    const key = `${name} ${said.Domain ?? hostname} ${said.Path}`
    if (said['Max-Age'] === '0') cookies.delete(key)
    else cookies.set(key, { name, value, path: said.Path, line, fits: host => (said.Domain ? host === said.Domain || host.endsWith('.' + said.Domain) : host === hostname) })
  }
  async function send(address, init = {}) {
    const { hostname, pathname } = new URL(address)
    const cookie = [...cookies.values()].filter(one => one.fits(hostname) && (one.path === '/' || one.path === pathname)).map(one => `${one.name}=${one.value}`).join('; ')
    sent.push({ address, cookie })
    const res = await worker.fetch(new Request(address, { ...init, headers: { ...init.headers, cookie } }), env(move))
    for (const line of res.headers.getSetCookie()) keep(address, line)
    return res
  }
  return {
    sent,
    signIn(account, origins) {
      for (const origin of origins) {
        const token = `${account}-${sessions.size}`
        sessions.set(token, account)
        keep(origin, `__Host-legan_session=${token}; Path=/`)
      }
    },
    signedIn: () => Object.fromEntries([SITE, OFFICE, TASK, FACTORY].flatMap(origin => {
      const token = [...cookies.values()].find(one => one.name === '__Host-legan_session' && one.fits(new URL(origin).hostname))?.value
      return sessions.has(token) ? [[origin, sessions.get(token)]] : []
    })),
    holds(origin, value) { keep(origin, `__Host-legan_signed_out=${value}; Path=/`) },
    timeAt: origin => [...cookies.values()].find(one => one.name === '__Host-legan_signed_out' && one.fits(new URL(origin).hostname))?.value,
    marks: () => [...cookies.values()].filter(one => one.path === '/logout').map(one => one.line),
    pageAsks: (origin, account, mark) => send(origin + SIGN_OUT, { method: 'POST', body: '{}', headers: { origin, 'content-type': 'application/json', ...(account && { 'x-legan-account': account }), ...(mark && { 'x-legan-leaving': mark }) } }),
    async goes(address) {
      const seen = []
      const referer = new URL(address).origin + '/'
      for (let at = address; ; ) {
        assert.ok(seen.length < 8, seen.join(' -> '))
        seen.push(at)
        const res = await send(at, { headers: { ...FROM_PAGE, referer } })
        if (res.status !== 302) return { seen, body: await res.text() }
        at = res.headers.get('location').split('#')[0]
      }
    },
  }
}

const everywhere = account => ({ [SITE]: account, [OFFICE]: account })
const hops = page => page.seen.filter(at => new URL(at).pathname === '/logout')

test('someone else who signs in between the sign-out of a page and its /logout stays signed in, and every address is still asked', async () => {
  for (const from of [OFFICE, TASK, FACTORY]) {
    const person = browser()
    person.signIn(A, [SITE, from])
    assert.equal((await person.pageAsks(from, A, MARK_A)).status, 204)
    person.signIn(B, [SITE, from])
    asked = []
    const page = await person.goes(`${from}/logout?by=${MARK_A}`)
    assert.deepEqual(person.signedIn(), { [SITE]: B, [from]: B })
    const asks = from === TASK ? OFFICE : from
    assert.deepEqual(asked, [[asks, A], [SITE, A]])
    assert.deepEqual(hops(page), [...new Set([from, asks])].map(origin => `${origin}/logout?by=${MARK_A}`).concat(`${SITE}/logout?last&by=${MARK_A}`))
    assert.equal(page.seen[hops(page).length], SITE + '/login?here')
    assert.deepEqual(person.marks(), [])
  }
})

test('a sign-in of the same person that was left at the next address ends, although someone else is signed in at the first', async () => {
  const person = browser()
  person.signIn(A, [OFFICE, SITE])
  await person.pageAsks(OFFICE, A, MARK_A)
  person.signIn(B, [OFFICE])
  assert.deepEqual(person.signedIn(), { [SITE]: A, [OFFICE]: B })
  await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
  assert.deepEqual(person.signedIn(), { [OFFICE]: B })
})

test('what a page of someone else left behind never keeps a person signed in who logs out', async () => {
  for (const query of ['', '?by', '?by=', `?by=${MARK_B}`, '?by=a%3Bb', `?by=${MARK_A.slice(0, -1)}`]) {
    const person = browser()
    person.signIn(A, [SITE, OFFICE])
    await person.pageAsks(OFFICE, A, MARK_A)
    assert.equal(person.marks().length, 1)
    person.signIn(B, [SITE, OFFICE])
    asked = []
    await person.goes(`${OFFICE}/logout${query}`)
    assert.deepEqual(person.signedIn(), {}, query)
    assert.deepEqual(asked, [[OFFICE, null], [SITE, null]], query)
  }
})

test('two pages of two people that log out at the same moment both end', async () => {
  for (const order of [[MARK_A, MARK_B], [MARK_B, MARK_A]]) {
    const person = browser()
    person.signIn(A, [OFFICE])
    person.signIn(B, [SITE, FACTORY])
    await Promise.all([person.pageAsks(OFFICE, A, MARK_A), person.pageAsks(FACTORY, B, MARK_B)])
    assert.equal(person.marks().length, 2)
    const from = { [MARK_A]: OFFICE, [MARK_B]: FACTORY }
    for (const mark of order) await person.goes(`${from[mark]}/logout?by=${mark}`)
    assert.deepEqual([person.signedIn(), person.marks()], [{}, []])
  }
})

test('a page that sends no mark, or no account, leaves nothing behind and logs out as before', async () => {
  for (const [account, mark] of [[A, null], [null, MARK_A], [null, null], [A, 'short'], [A, 'a;b=c-0123456789'], ['a b;', MARK_A]]) {
    const person = browser()
    person.signIn(A, [SITE, OFFICE])
    await person.pageAsks(OFFICE, account === A ? A : null, mark)
    if (account === 'a b;') await person.pageAsks(OFFICE, account, mark)
    assert.deepEqual(person.marks(), [], `${account} ${mark}`)
    person.signIn(A, [SITE, OFFICE])
    const page = await person.goes(OFFICE + '/logout')
    assert.deepEqual([page.seen, person.signedIn()], [[OFFICE + '/logout', SITE + '/logout?last', SITE + '/login?here'], {}])
  }
})

test('the account goes to /logout alone, in no address, and is kept for a minute', async () => {
  const person = browser()
  person.signIn(A, [SITE, OFFICE])
  await person.pageAsks(OFFICE, A, MARK_A)
  assert.deepEqual(person.marks(), [`__Secure-legan_leaving_${MARK_A}=${A}.1; Max-Age=60; Domain=legan.app; Path=/logout; HttpOnly; Secure; SameSite=Lax`])
  await person.goes(OFFICE + '/acme')
  await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
  for (const { address, cookie } of person.sent) {
    assert.ok(!address.includes(A), address)
    assert.equal(cookie.includes('legan_leaving'), new URL(address).pathname === '/logout', address)
  }
})

test('with one address, the account stays at that address', async () => {
  const person = browser('off')
  person.signIn(A, [OFFICE])
  await person.pageAsks(OFFICE, A, MARK_A)
  assert.doesNotMatch(person.marks()[0], /Domain/)
  person.signIn(B, [OFFICE])
  await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
  assert.deepEqual([person.signedIn(), person.marks()], [{ [OFFICE]: B }, []])
})

test('a refused or failed sign-out of the page leaves nothing behind', async () => {
  const person = browser()
  person.signIn(B, [OFFICE])
  assert.equal((await person.pageAsks(OFFICE, A, MARK_A)).status, 409)
  down = true
  assert.equal((await person.pageAsks(OFFICE, B, MARK_B)).status, 503)
  assert.deepEqual(person.marks(), [])
})

test('when the server does not answer at /logout, the page says so, and Try again ends the sign-in that is there', async () => {
  const person = browser()
  person.signIn(A, [SITE, OFFICE])
  await person.pageAsks(OFFICE, A, MARK_A)
  person.signIn(A, [SITE, OFFICE])
  down = true
  assert.match((await person.goes(`${OFFICE}/logout?by=${MARK_A}`)).body, STILL_IN)
  assert.deepEqual(person.signedIn(), everywhere(A))
  down = false
  await person.goes(OFFICE + '/logout')
  assert.deepEqual(person.signedIn(), {})
})

test('every address remembers when the page logged out, by the time the server gave, and keeps a later time of its own', async () => {
  const soon = String(Date.now() + 86_400_000)
  for (const [held, kept] of [[null, '500'], ['499', '500'], ['500', '500'], ['501', '501'], ['', '500'], ['5x', '500'], [soon, '500']]) {
    const person = browser()
    person.signIn(A, [SITE, OFFICE])
    if (held !== null) person.holds(SITE, held)
    time = '500'
    await person.pageAsks(OFFICE, A, MARK_A)
    time = '900'
    await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
    assert.deepEqual([person.timeAt(OFFICE), person.timeAt(SITE), person.signedIn()], ['500', kept, {}], held)
  }
})

test('a time that the server did not give, or that is no past time, is passed to no address', async () => {
  for (const given of [null, '', '5x', '-5', '1.5', String(Date.now() + 86_400_000)]) {
    const person = browser()
    person.signIn(A, [SITE, OFFICE])
    time = given
    await person.pageAsks(OFFICE, A, MARK_A)
    assert.match(person.marks()[0], new RegExp(`=${A};`), given)
    time = '900'
    await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
    assert.deepEqual([person.timeAt(SITE), person.signedIn(), person.marks()], [undefined, {}, []], given)
  }
})

test('an address whose server gives no logout time, or does not answer, gets none', async () => {
  for (const ends of [() => { time = null }, () => { down = true }]) {
    const person = browser()
    person.signIn(A, [SITE, OFFICE])
    time = '500'
    await person.pageAsks(OFFICE, A, MARK_A)
    ends()
    await person.goes(`${OFFICE}/logout?by=${MARK_A}`)
    assert.deepEqual([person.timeAt(OFFICE), person.timeAt(SITE), person.signedIn()], ['500', undefined, down ? { [SITE]: A } : {}])
    down = false
  }
})
