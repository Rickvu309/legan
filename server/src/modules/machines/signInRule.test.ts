import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { TEST_FACTORY_ORIGIN, TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold } from './index.ts'

const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const ORIGINS = [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, TEST_FACTORY_ORIGIN]
const SESSION = '__Host-legan_session'

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([identity, workspace, machines], { taskOrigin: TEST_TASK_ORIGIN, factoryOrigin: TEST_FACTORY_ORIGIN, edgeSecret: EDGE })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  const state: { said: string | undefined } = { said: 'anywhere' }
  const ask = (method: string, path: string, { origin = TEST_SITE_ORIGIN, body, ...headers }: { origin?: string; body?: unknown; authorization?: string; cookie?: string } = {}) =>
    app.request(path, {
      method,
      headers: { 'x-legan-edge': EDGE, 'x-legan-origin': origin, ...(state.said === undefined ? {} : { 'x-legan-sign-in': state.said }), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(headers.cookie ? { origin } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const signIn = async (email: string, origin = TEST_SITE_ORIGIN, held = '') => {
    platform.clock.advance(721_000)
    const post = (path: string, body: unknown) => ask('POST', path, { origin, body, cookie: held || 'none=1' })
    assert.equal((await post('/api/auth/start', { email })).status, 204)
    const code = platform.mail.sent.at(-1)?.text.match(/^(\d{6})$/m)?.[1]
    const res = await post('/api/auth/verify', { email, code })
    assert.equal(res.status, 200)
    const { account } = (await res.json()) as { account: { id: AccountId } }
    return { accountId: account.id, cookie: res.headers.getSetCookie().find(line => line.startsWith(SESSION))?.split(';')[0] ?? '' }
  }
  const pair = async (cookie: string) => {
    const made = await ask('POST', '/api/machines/pairing', { cookie, body: {} })
    assert.equal(made.status, 200)
    const { code } = (await made.json()) as { code: string }
    const res = await ask('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04' } })
    assert.equal(res.status, 200)
    return ((await res.json()) as { token: string }).token
  }
  const asked = [
    ['GET', '/api/runner/me', undefined],
    ['POST', '/api/runner/poll', { agents: [], running: [] }],
    ['GET', '/api/runner/accounts', undefined],
    ['POST', '/api/runner/grants/beat', {}],
    ['GET', '/api/machines/poll', undefined],
    ['POST', '/api/machines/poll', { agents: [], running: [] }],
  ] as const
  const answers = async (token: string, cookie?: string) => {
    const seen: Array<{ path: string; status: number; text: string }> = []
    for (const origin of ORIGINS) {
      for (const [method, path, body] of asked) {
        const res = await ask(method, path, { origin, authorization: `Bearer ${token}`, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { body }) })
        const text = await res.text()
        const label = `${state.said}, ${method} ${origin}${path}`
        assert.notEqual(res.status, 401, label)
        assert.ok(res.status < 300 || res.status >= 400, label)
        assert.equal(res.headers.get('location'), null, label)
        assert.ok(!(res.headers.get('content-type') ?? '').includes('text/html'), label)
        assert.deepEqual(res.headers.getSetCookie(), [], label)
        seen.push({ path: `${method} ${path}`, status: res.status, text: res.status === 200 && path === '/api/runner/me' ? text : '' })
      }
    }
    return seen
  }
  const states = () => {
    const now = platform.clock.now().getTime()
    return ['anywhere', `site;since=${now}`, undefined, 'site', 'site;since=', 'site;since=soon', `site;since=${now + 3_600_000}`, 'anywhere', undefined, `site;since=${now}`]
  }
  return { platform, state, ask, signIn, pair, answers, states }
}

test('a computer connected before the switch gets the same answers in every state, whatever the sign-in header says', async t => {
  const { state, signIn, pair, answers, states } = await setup(t)
  const { cookie } = await signIn('ada@example.com')
  const token = await pair(cookie)
  const before = await answers(token)
  assert.equal(before.filter(answer => answer.status === 200).length, 9)
  for (const said of states()) {
    state.said = said
    assert.deepEqual(await answers(token), before, String(said))
  }
})

test('a device token sent with a session cookie is refused as it always was, never as a revoked computer, and never answered by the session', async t => {
  const { state, ask, signIn, pair, answers, states } = await setup(t)
  const ada = await signIn('ada@example.com', TEST_TASK_ORIGIN)
  const ben = await signIn('ben@example.com', TEST_TASK_ORIGIN)
  const token = await pair(ada.cookie)
  const before = await answers(token)
  const mixed = await answers(token, ada.cookie)
  assert.deepEqual([...new Set(mixed.map(({ path, status }) => `${path.includes('/api/runner') ? 'runner' : 'none'} ${status}`))].toSorted(), ['none 404', 'runner 403'])
  for (const said of states()) {
    state.said = said
    for (const cookie of [ada.cookie, ben.cookie, `${SESSION}=${'x'.repeat(43)}`, '__Secure-legan_family=none', `${ada.cookie}; __Secure-legan_family=${'x'.repeat(43)}`]) assert.deepEqual(await answers(token, cookie), mixed, String(said))
    assert.deepEqual(await answers(token), before, String(said))
  }
  assert.equal((await ask('GET', '/api/machines', { cookie: ada.cookie, origin: TEST_TASK_ORIGIN })).status, 401)
})

test('a computer is never asked whose browser it is: without a family cookie it gets every answer it got before', async t => {
  const { platform, state, ask, signIn, pair, answers } = await setup(t)
  state.said = `site;since=${platform.clock.now().getTime()}`
  const ada = await signIn('ada@example.com')
  assert.equal((await ask('POST', '/api/auth/workspace', { cookie: ada.cookie, body: { name: 'Studio' } })).status, 201)
  const token = await pair(ada.cookie)
  const before = await answers(token)
  assert.equal(before.filter(answer => answer.status === 200).length, 9)
  await signIn('ben@example.com', TEST_SITE_ORIGIN, ada.cookie)
  assert.deepEqual(await answers(token), before)
})

test('ending the sessions of an account neither ends nor refuses its computers', async t => {
  const { platform, state, ask, signIn, pair, answers } = await setup(t)
  const old = await signIn('ada@example.com', TEST_TASK_ORIGIN)
  const token = await pair(old.cookie)
  const before = await answers(token)
  state.said = `site;since=${platform.clock.now().getTime()}`
  const first = await signIn('ada@example.com')
  assert.deepEqual(await answers(token), before, 'a first sign-in after the switch')
  const second = await signIn('ada@example.com', TEST_SITE_ORIGIN, first.cookie)
  assert.equal((await ask('GET', '/api/machines', { cookie: first.cookie })).status, 401)
  assert.deepEqual(await answers(token), before, 'a new sign-in that ends the earlier one')
  const listed = (await (await ask('GET', '/api/machines', { cookie: second.cookie })).json()) as { computers: unknown[] }
  assert.equal(listed.computers.length, 1)
  assert.equal((await ask('POST', '/api/auth/sign-out', { cookie: second.cookie, body: {} })).status, 204)
  assert.deepEqual(await answers(token), before, 'a logout')
  state.said = 'anywhere'
  assert.equal((await ask('GET', '/api/machines', { cookie: old.cookie, origin: TEST_TASK_ORIGIN })).status, 401)
  assert.deepEqual(await answers(token), before, 'the old sign-in ended with the logout')
})
