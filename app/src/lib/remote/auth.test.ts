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
  const { calls, fetch } = recorder(url => (url.endsWith('/verify') ? reply(200, { account: { email: 'a@b.co' } }) : reply(204)))
  const auth = createAuthApi({ fetch })
  await auth.session()
  await auth.start('a@b.co')
  await auth.openLink('t')
  await auth.verify({ token: 't' })
  await auth.verify({ email: 'a@b.co', code: '123456' })
  await auth.workspace({ name: 'Kestrel Co' })
  assert.deepEqual(calls.map(c => [c.method, c.url, c.body?.replace(/,"pageSecret":"[\w-]{43}"/, ',a key')]), [
    ['GET', '/api/auth/session', undefined],
    ['POST', '/api/auth/start', '{"email":"a@b.co"}'],
    ['POST', '/api/auth/link', '{"token":"t"}'],
    ['POST', '/api/auth/verify', '{"token":"t",a key}'],
    ['POST', '/api/auth/verify', '{"email":"a@b.co","code":"123456",a key}'],
    ['POST', '/api/auth/workspace', '{"name":"Kestrel Co"}'],
  ])
  assert.deepEqual(calls[0], { url: '/api/auth/session', method: 'GET', headers: { accept: 'application/json', 'x-legan-page-session': 'open' }, credentials: 'same-origin', cache: 'no-store' })
  assert.equal(calls[1]?.headers['content-type'], 'application/json')
  for (const index of [3, 4]) assert.equal(calls[index]?.headers['x-legan-page-session'], 'open')
})

test('workspace setup names the account that answered the invitation even after a session change', async () => {
  const { fetch, calls } = recorder((_url, init) => init.headers['x-legan-account'] === 'acct_1' ? reply(401) : reply(201))
  const auth = createAuthApi({ fetch })
  const details = { name: 'Studio', slug: 'studio' }
  const result = await auth.workspace(details, 'acct_1')
  assert.equal(result.status, 401)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.headers['x-legan-account'], 'acct_1')
  assert.equal(calls[0]?.headers['x-legan-workspace'], undefined)
  assert.equal(calls[0]?.body, JSON.stringify(details))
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

test('the word in the address says once that something may be left, and the rest of the address stays', () => {
  const before = (['location', 'history'] as const).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  let place = new URL('https://legan.app/login')
  const moves: unknown[] = []
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => place })
  Object.defineProperty(globalThis, 'history', { configurable: true, value: { state: { at: 1 }, replaceState: (state: unknown, _title: string, path: string) => { moves.push(state); place = new URL(path, place) } } })
  try {
    for (const [asked, says, stays] of [
      ['/login?here&left#', true, '/login?here'],
      ['/login?here&left&next=%2Facme%2Finbox&app=office#token=a%26left', true, '/login?here&next=%2Facme%2Finbox&app=office#token=a%26left'],
      ['/login?left', true, '/login'],
      ['/login?here&left=yes', false, '/login?here&left=yes'],
      ['/login?here&next=left#left', false, '/login?here&next=left#left'],
    ] as const) {
      place = new URL(asked, 'https://legan.app')
      moves.length = 0
      const auth = createAuthApi()
      assert.deepEqual([auth.wasBehind(), auth.wasBehind()], [says, false], asked)
      assert.equal(place.pathname + place.search + place.hash, stays)
      assert.deepEqual(moves, says ? [{ at: 1 }] : [])
    }
  } finally {
    for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name)
  }
})

const keyOf = (body: string | undefined) => (JSON.parse(body ?? '{}') as { pageSecret?: string }).pageSecret

test('a code whose answer never came is sent once more with the same key, and every new try has a key of its own', { timeout: 5000 }, async () => {
  const done = reply(200, { account: { email: 'a@b.co' } })
  for (const lost of [
    async () => { throw new TypeError('Failed to fetch') },
    async () => reply(500, { error: { code: 'internal' } }),
    async () => ({ ...reply(200), json: async () => { throw new SyntaxError('Unexpected end of JSON input') } }),
    (_url: string, init: AuthRequest) => new Promise<AuthResponse>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
  ] as AuthFetch[]) {
    const sent: (string | undefined)[] = []
    const auth = createAuthApi({ silentMs: 20, pauseMs: 1, fetch: (url, init) => (sent.push(init.body) === 1 ? lost(url, init) : Promise.resolve(done)) })
    assert.equal((await auth.verify({ email: 'a@b.co', code: '123456' })).ok, true)
    assert.equal(sent.length, 2)
    assert.equal(sent[1], sent[0])
    await auth.verify({ email: 'a@b.co', code: '123456' })
    assert.equal(sent.length, 3)
    assert.notEqual(keyOf(sent[2]), keyOf(sent[0]))
  }
})

test('a code that was refused is not sent again, and two lost answers are told', async () => {
  const refused = recorder(() => reply(400, { error: { code: 'auth_code_invalid' } }))
  await createAuthApi({ fetch: refused.fetch, pauseMs: 1 }).verify({ token: 't' })
  assert.equal(refused.calls.length, 1)
  const down = recorder(() => reply(502))
  assert.equal((await createAuthApi({ fetch: down.fetch, pauseMs: 1 }).verify({ token: 't' })).status, 502)
  assert.equal(down.calls.length, 2)
})

test('signing in is done only with an answer that was read whole', async () => {
  const empty = recorder(() => reply(200))
  assert.deepEqual(await createAuthApi({ fetch: empty.fetch, pauseMs: 1 }).verify({ token: 't' }), { ok: false, status: 0, code: 'network' })
  assert.equal(empty.calls.length, 2)
})

test('the fallback signs out the sign-in of the opening page', async () => {
  const { calls, fetch } = recorder(() => reply(204))
  await createAuthApi({ fetch }).signOut('acct_1', 'first')
  assert.equal(calls[0]?.headers['x-legan-page-session'], 'first')
})

test('a new workspace and a sign-in link need a complete answer', async () => {
  const auth = createAuthApi({ fetch: async () => ({
    ...reply(200),
    json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
  }) })
  const lost = { ok: false, status: 0, code: 'network' }
  assert.deepEqual(await auth.workspace({ name: 'Nguyễn Thị Phương Thảo' }), lost)
  assert.deepEqual(await auth.openLink('t'), lost)
  assert.deepEqual(await auth.session(), lost)
})

test('both attempts to check a code end when no answer comes', async t => {
  const { mock } = t.mock.method(globalThis, 'setTimeout')
  const signals: (AbortSignal | undefined)[] = []
  const fetch: AuthFetch = async (_url, { signal }) => {
    signals.push(signal)
    if (signal) await new Promise(resolve => signal.addEventListener('abort', resolve))
    throw new TypeError('Failed to fetch')
  }
  const auth = createAuthApi({ fetch, silentMs: 1, pauseMs: 1 })
  assert.deepEqual(await auth.verify({ email: 'a@b.co', code: '123456' }), { ok: false, status: 0, code: 'network' })
  assert.deepEqual(signals.map(signal => signal?.aborted), [true, true])
  assert.notEqual(signals[0], signals[1])
  assert.deepEqual(mock.calls.map(call => call.arguments[1]), [1, 1, 2])
})

const code = { email: 'a@b.co', code: '123456' }
const link = { token: 'first' }

for (const [kind, proof] of [['code', code], ['link', link]] as const) {
  test(`the same ${kind} keeps its key after two lost answers until it is accepted or refused`, async () => {
    for (const answer of [reply(200, { account: { email: code.email } }), reply(400, { error: { code: 'auth_code_invalid' } })]) {
      const { calls, fetch } = recorder(() => calls.length <= 2 ? reply(502) : answer)
      const auth = createAuthApi({ fetch, pauseMs: 1 })
      assert.equal((await auth.verify(proof)).status, 502)
      assert.equal((await auth.verify({ ...proof })).status, answer.status)
      await auth.verify(proof)
      const keys = calls.map(call => keyOf(call.body))
      assert.ok(keys[0])
      assert.equal(keys.length, 4)
      assert.equal(keys[1], keys[0])
      assert.equal(keys[2], keys[0])
      assert.notEqual(keys[3], keys[0])
    }
  })
}

test('changing the code, email address or link leaves the old key behind', async () => {
  for (const [first, other] of [
    [code, { ...code, code: '654321' }],
    [code, { ...code, email: 'b@b.co' }],
    [link, { token: 'second' }],
    [code, link],
  ] as const) {
    const { calls, fetch } = recorder(() => reply(502))
    const auth = createAuthApi({ fetch, pauseMs: 1 })
    for (const proof of [first, other, first]) await auth.verify(proof)
    assert.equal(new Set(calls.map(call => keyOf(call.body))).size, 3)
  }
})

test('login and the app chooser follow the requested membership and name it for Factory', async () => {
  const workspaces = [{ id: 'acct_1', name: 'Home', slug: 'home', own: true, oldSlugs: ['past'], role: 'Owner' }, { id: 'acct_2', name: 'Studio', slug: 'studio', role: 'Member' }]
  const { fetch, calls } = recorder((url, init) => {
    if (url.endsWith('/auth/workspaces')) return reply(200, { person: 'acct_1', workspaces })
    if (url.endsWith('/auth/verify')) return reply(200, { account: { id: 'acct_1' }, workspace: workspaces[0] })
    const workspace = workspaces.find(w => w.id === init.headers['x-legan-workspace'])
    return workspace ? reply(200, { account: { id: 'acct_1' }, workspace }) : reply(409, { error: { code: 'workspace_needed' } })
  })
  const auth = createAuthApi({ fetch, slug: () => 'studio' })
  for (const answer of [await auth.session(), await auth.verify({ token: 't' })]) {
    assert.ok(answer.ok)
    assert.deepEqual(answer.data, { account: { id: 'acct_1' }, workspace: workspaces[1] })
  }
  await auth.factory()
  assert.equal(calls.at(-1)?.headers['x-legan-workspace'], 'acct_2')
  assert.equal(calls.at(-1)?.headers['x-legan-account'], 'acct_1')
  assert.ok(calls.filter(c => c.url.endsWith('/auth/workspaces')).every(c => !c.headers['x-legan-workspace']))
})

test('former colleague, departed and unknown links have the same status, title, buttons and message', async () => {
  const workspaces = [{ id: 'acct_1', name: 'Home', slug: 'home', own: true, oldSlugs: ['past'], role: 'Owner' }]
  const { fetch } = recorder(url => url.endsWith('/auth/workspaces') ? reply(200, { person: 'acct_1', workspaces }) : reply(200, { account: { id: 'acct_1' }, workspace: workspaces[0] }))
  const visit = async (slug: string) => {
    const auth = createAuthApi({ fetch, slug: () => slug })
    const answer = await auth.session()
    return { answer, notice: auth.notices.current(), en: auth.notices.link(false), vi: auth.notices.link(true) }
  }
  const unknown = await visit('unknown')
  assert.equal(unknown.notice.missed, true)
  assert.equal(unknown.answer.status, 200)
  assert.equal(unknown.en?.title, 'Legan')
  assert.ok(unknown.en?.onClose && unknown.vi?.onClose)
  assert.match(unknown.en.message, /^This link doesn’t lead/)
  assert.match(unknown.vi.message, /^Liên kết này/)
  assert.deepEqual(await visit('former-colleague'), unknown)
  assert.deepEqual(await visit('departed'), unknown)
  assert.equal((await visit('past')).notice.missed, false)
})

test('fallback logout forgets the two last choices and recovered text for this account alone', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const keys = ['legan.choose.last.acct_1', 'legan.workspace.last.acct_1', 'legan.unsent.acct_1.text', 'legan.workspace.last.acct_10']
  const saved = new Set(keys)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return saved.size },
    key: (i: number) => [...saved][i] ?? null,
    removeItem: (name: string) => saved.delete(name),
  } })
  try {
    await createAuthApi({ fetch: async () => reply(204) }).signOut('acct_1')
    assert.deepEqual([...saved], ['legan.workspace.last.acct_10'])
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('a new sign-in without a workspace still opens setup when the list cannot be read', async () => {
  const data = { account: { id: 'acct_1' }, workspace: null, onward: '/app' }
  for (const list of [reply(404), reply(503), reply(200, null)]) {
    const auth = createAuthApi({ fetch: async url => url.endsWith('/auth/workspaces') ? list : reply(200, data) })
    assert.deepEqual(await auth.verify({ token: 't' }), { ok: true, status: 200, data })
  }
})

test('a membership list for a different person cannot open the original session', async () => {
  const data = { account: { id: 'acct_1' }, workspace: { slug: 'home' } }
  const auth = createAuthApi({ slug: () => 'studio', fetch: async url => reply(200, url.endsWith('/auth/workspaces') ? { person: 'acct_2', workspaces: [] } : data) })
  assert.equal((await auth.session()).ok, false)
})

test('Factory is asked beside the session, and once more only when a workspace had to be named', async () => {
  const workspaces = [{ id: 'acct_1', name: 'Home', slug: 'home', own: true, oldSlugs: [], role: 'Owner' }, { id: 'acct_2', name: 'Studio', slug: 'studio', role: 'Member' }]
  for (const slug of ['home', 'studio']) {
    const answered = Promise.withResolvers<void>()
    const asked: (string | undefined)[] = []
    const requests: string[] = []
    const auth = createAuthApi({ slug: () => slug, fetch: async (url, init) => {
      const name = init.headers['x-legan-workspace']
      requests.push(new URL(url, 'https://example.com').pathname.replace(/^\/api/, ''))
      if (url.endsWith('/factory')) {
        asked.push(name)
        return reply(200, { enabled: name === 'acct_2' })
      }
      if (url.endsWith('/auth/workspaces')) return reply(200, { person: 'acct_1', workspaces })
      if (!name) await answered.promise
      return reply(200, { account: { id: 'acct_1' }, workspace: workspaces.find(w => w.id === name) ?? workspaces[0] })
    } })
    const session = auth.session()
    const factory = auth.factory()
    assert.deepEqual(asked, [undefined])
    answered.resolve()
    assert.equal((await session).ok, true)
    assert.deepEqual(await factory, { ok: true, status: 200, data: { enabled: slug === 'studio' } })
    assert.deepEqual(asked, slug === 'studio' ? [undefined, 'acct_2'] : [undefined])
    assert.deepEqual(requests, slug === 'studio'
      ? ['/auth/session', '/factory', '/auth/workspaces', '/auth/session', '/factory']
      : ['/auth/session', '/factory'])
  }
})

test('fresh verification follows the last joined choice and only asks for the list when needed', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const account = { id: 'acct_1' }
  const home = { id: account.id, name: 'Home', slug: 'home', own: true, oldSlugs: [], role: 'Owner' }
  const joined = { id: 'acct_2', name: 'Studio', slug: 'studio', role: 'Member' }
  const key = 'legan.workspace.last.' + account.id
  const saved = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return saved.size },
    key: (i: number) => [...saved.keys()][i] ?? null,
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, value: string) => saved.set(k, value),
    removeItem: (k: string) => saved.delete(k),
  } })
  try {
    for (const last of [null, home.id, joined.id]) {
      if (last) saved.set(key, last)
      const { calls, fetch } = recorder((url, init) => {
        if (url.endsWith('/auth/workspaces')) return reply(200, { person: account.id, workspaces: [home, joined] })
        return reply(200, { account, workspace: init.headers['x-legan-workspace'] === joined.id ? joined : home })
      })
      const result = await createAuthApi({ fetch, slug: () => '' }).verify({ token: 't' })
      assert.ok(result.ok)
      assert.deepEqual(result.data, { account, workspace: last === joined.id ? joined : home })
      assert.deepEqual(calls.map(c => c.url), last === joined.id ? ['/api/auth/verify', '/api/auth/workspaces', '/api/auth/session'] : ['/api/auth/verify'])
    }
    const other = 'legan.workspace.last.acct_10'
    saved.set(key, joined.id)
    saved.set(other, joined.id)
    const { fetch } = recorder(() => reply(200, { account, workspace: home }))
    const direct = createAuthApi({ fetch, slug: () => home.slug })
    assert.ok((await direct.session()).ok)
    assert.equal(saved.get(key), home.id)
    assert.equal(saved.get(other), joined.id)
    saved.delete(key)
    assert.ok((await direct.session()).ok)
    assert.equal(saved.has(key), false)
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
