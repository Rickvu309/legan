import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAuthApi } from './auth.ts'

type AuthFetch = NonNullable<NonNullable<Parameters<typeof createAuthApi>[0]>['fetch']>
type AuthRequest = Parameters<AuthFetch>[1]
type AuthResponse = Awaited<ReturnType<AuthFetch>>

function recorder(answer: (url: string, init: AuthRequest) => AuthResponse) {
  const calls: (AuthRequest & { url: string })[] = []
  const fetch = async (url: string, init: AuthRequest) => {
    calls.push({ url, ...init })
    return answer(url, init)
  }
  return { calls, fetch }
}

const reply = (status: number, body?: unknown, headers: Record<string, string> = {}): AuthResponse => ({
  status, ok: status >= 200 && status < 300,
  json: async () => body,
  headers: { get: (name: string) => headers[name] ?? null },
})

test('each step sends the request the server expects', async () => {
  const { calls, fetch } = recorder(() => reply(204))
  const auth = createAuthApi({ fetch })
  await auth.session()
  await auth.start('a@b.co')
  await auth.openLink('t')
  await auth.verify({ token: 't' })
  await auth.verify({ email: 'a@b.co', code: '123456' })
  await auth.workspace({ name: 'Kestrel Co' })
  assert.deepEqual(calls.map(c => [c.method, c.url, c.body]), [
    ['GET', '/api/auth/session', undefined],
    ['POST', '/api/auth/start', '{"email":"a@b.co"}'],
    ['POST', '/api/auth/link', '{"token":"t"}'],
    ['POST', '/api/auth/verify', '{"token":"t"}'],
    ['POST', '/api/auth/verify', '{"email":"a@b.co","code":"123456"}'],
    ['POST', '/api/auth/workspace', '{"name":"Kestrel Co"}'],
  ])
  assert.deepEqual(calls[0], { url: '/api/auth/session', method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
  assert.equal(calls[1]?.headers['content-type'], 'application/json')
})

test('an answer becomes ok with data, a refusal keeps its code, and no network says so', async () => {
  const ok = createAuthApi({ fetch: async () => reply(200, { account: { email: 'a@b.co' } }) })
  assert.deepEqual(await ok.session(), { ok: true, status: 200, data: { account: { email: 'a@b.co' } } })
  const limited = createAuthApi({ fetch: async () => reply(429, { error: { code: 'auth_rate_limited', message: 'Wait' } }, { 'retry-after': '30' }) })
  assert.deepEqual(await limited.start('a@b.co'), { ok: false, status: 429, code: 'auth_rate_limited', retryAfter: 30, message: 'Wait', suggestion: null })
  const offline = createAuthApi({ fetch: async () => { throw new TypeError('Failed to fetch') } })
  assert.deepEqual(await offline.session(), { ok: false, status: 0, code: 'network' })
})

test('a logout without the code for the question names the account, so nobody else is signed out', async () => {
  const { calls, fetch } = recorder(() => reply(409, { error: { code: 'another_account' } }))
  const answer = await createAuthApi({ fetch }).signOut('acct_1')
  assert.deepEqual([answer.ok, answer.status, calls[0]!.url, calls[0]!.headers['x-legan-account']], [false, 409, '/api/auth/sign-out', 'acct_1'])
})

test('a logout without the code for the question gives up after ten seconds without an answer', async t => {
  const limit = new AbortController()
  const { mock } = t.mock.method(AbortSignal, 'timeout', () => limit.signal)
  const fetch = (_url: string, { signal }: { signal?: AbortSignal }) => new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
  const answer = createAuthApi({ fetch }).signOut('acct_1')
  assert.deepEqual(mock.calls.map(call => call.arguments), [[10_000]])
  limit.abort()
  assert.deepEqual(await answer, { ok: false, status: 0, code: 'network' })
})

test('that something may be left is said once, as a plain yes', () => {
  const stored = new Map<string, string>()
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) } })
  try {
    const auth = createAuthApi()
    assert.equal(auth.wasBehind(), false)
    auth.behind()
    assert.deepEqual([...stored], [['legan.may-be-left', 'yes']])
    assert.deepEqual([auth.wasBehind(), auth.wasBehind()], [true, false])
  } finally {
    if (before) Object.defineProperty(globalThis, 'sessionStorage', before)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
})
