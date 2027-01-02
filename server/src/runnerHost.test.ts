import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { request as raw } from 'node:http'
import type { AddressInfo } from 'node:net'
import { connect } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { modules } from './modules.ts'
import { identity, testSignIn } from './modules/identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from './modules/machines/index.ts'
import { workspace } from './modules/workspace/index.ts'
import { loadConfig, newId, type Module } from './platform/index.ts'
import { NO_MIGRATIONS, testApp, TEST_SITE_ORIGIN, type TestPlatformOptions } from './platform/testing/index.ts'

const NAME = 'runner.legan.test'
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const OPEN = { name: NAME, told: false }
const HELD = 'x'.repeat(43)
const WRONG = `lgn_${HELD}`
const FORGED = { 'x-legan-client-ip': '203.0.113.9', 'x-legan-origin': TEST_SITE_ORIGIN, 'x-legan-sign-in': 'anywhere', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'legan.test', 'x-forwarded-proto': 'https', forwarded: 'for=203.0.113.9', 'x-real-ip': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9', 'true-client-ip': '203.0.113.9', 'x-legan-account': 'acct_1' }

const RUN = newId('run')
const SERVED = [
  ['GET', '/api/runner/me', 200],
  ['POST', '/api/runner/poll', 200],
  ['POST', '/api/runner/checks', 400],
  ['GET', '/api/runner/accounts', 200],
  ['DELETE', '/api/runner/accounts/claude', 404],
  ['GET', '/api/runner/hub', 200],
  ['POST', '/api/runner/hub/offer', 400],
  ['POST', '/api/runner/hub/answer', 400],
  ['POST', '/api/runner/hub/moved', 400],
  ['POST', '/api/runner/hub/usage', 400],
  ['POST', '/api/runner/hub/used', 200],
  ['POST', '/api/runner/hub/requests/start', 409],
  ['POST', '/api/runner/hub/requests/answer', 409],
  ['POST', '/api/runner/hub/tailscale', 409],
  ['POST', '/api/runner/connections/start', 403],
  ['POST', '/api/runner/connections/redeem', 403],
  ['POST', '/api/runner/connections/answer', 204],
  ['POST', '/api/runner/code/open', 400],
  ['POST', '/api/runner/code/redeem', 400],
  ['POST', '/api/runner/grants/open', 400],
  ['POST', '/api/runner/grants/redeem', 400],
  ['POST', '/api/runner/grants/beat', 400],
  ['POST', '/api/runner/grants/handover', 400],
  ['POST', '/api/runner/grants/finish', 400],
  ['POST', `/api/runner/runs/${RUN}/events`, 400],
  ['POST', `/api/runner/runs/${RUN}/names`, 400],
  ['POST', `/api/runner/runs/${RUN}/code`, 400],
  ['POST', `/api/runner/runs/${RUN}/factory-access`, 400],
  ['POST', `/api/runner/runs/${RUN}/unfinished`, 400],
  ['POST', `/api/runner/runs/${RUN}/artifacts`, 400],
  ['GET', `/api/runner/runs/${RUN}/inputs/${newId('file')}`, 404],
  ['DELETE', '/api/runner/me', 204],
] as const

type Init = { token?: string; body?: unknown; headers?: Record<string, string>; host?: string | null; signal?: AbortSignal }

async function setup(t: TestContext, options: TestPlatformOptions = {}, list: readonly Module[] = [identity, workspace, machines]) {
  const found: { handle?: MachinesHandle; seen: Headers[] } = { seen: [] }
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      found.handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([...list, probe], { runnerHost: OPEN, edgeSecret: EDGE, ...options })
  t.after(() => platform.close())
  const { handle } = found
  if (!handle) throw new Error('machines did not start')
  setPollHold(platform, 0)
  const ask = (method: string, path: string, { token, body, headers = {}, host = NAME, signal }: Init = {}) =>
    app.request(path, {
      method,
      headers: { ...(host === null ? { 'x-legan-edge': EDGE } : { host }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      ...(signal ? { signal } : {}),
    })
  const pair = async (accountId = newId('acct'), name = 'Laptop') => {
    const { code } = await handle.createPairingCode(accountId)
    const res = await ask('POST', '/api/runner/pair', { host: null, body: { code, name, os: 'Linux' } })
    assert.equal(res.status, 200)
    return { accountId, ...((await res.json()) as { token: string; machineId: ReturnType<typeof newId<'mach'>> }) }
  }
  const idle = { agents: [], running: [] }
  const poll = (token: string, more: Init = {}) => ask('POST', '/api/runner/poll', { token, body: idle, ...more })
  return { app, platform, handle, ask, pair, poll, idle }
}

const told = async (res: Response) => ({ status: res.status, body: await res.text(), signed: res.headers.get('x-legan-answer') })

async function nothing(res: Response, label: string) {
  assert.deepEqual([res.status, await res.text(), res.headers.getSetCookie(), res.headers.get('location')], [404, '{"error":{"code":"not_found","message":"Nothing is here."}}', [], null], label)
}

const fits = (route: string, path: string) => new RegExp(`^${route.replaceAll(/:\w+/g, '[^/]+')}$`).test(path)
const shape = (text: string) => text.replaceAll(/"(machineId|accountsKey|rev)":"[^"]*"/g, '"$1":""')

const bodyOf = (path: string, now: Date) => {
  if (path.endsWith('/poll')) return { agents: [], running: [] }
  const check = `con_${randomUUID()}`
  if (path.endsWith('/connections/start')) return { check }
  if (path.endsWith('/connections/redeem')) return { ticket: `lgc_${HELD}`, mark: 'a'.repeat(64) }
  if (path.endsWith('/connections/answer')) return { check, result: 'unsure' }
  if (path.includes('/hub/requests/')) return { request: `hrq_${randomUUID()}`, done: true }
  if (path.endsWith('/hub/tailscale')) return { request: `hrq_${randomUUID()}`, step: 'joined' }
  if (!path.endsWith('/hub/used')) return {}
  const totals = [{ model: 'claude-opus-5-6', kind: null, fresh: 10, cached: 20, written: 30, output: 40, requests: 1, notCounted: 0 }]
  return { mark: 'guest_anna', name: 'Mira', ledger: 'ledger-one', days: [{ day: now.toISOString().slice(0, 10), totals }] }
}

test('every route a runner uses is served at its own address to a computer that is paired, and to nobody else', async t => {
  const { ask, pair, handle, platform } = await setup(t, { hub: { mode: 'on' } }, modules)
  for (const [method, path, status] of SERVED) {
    const label = `${method} ${path}`
    const { token, accountId, machineId } = await pair()
    const body = bodyOf(path, platform.clock.now())
    for (const [who, init] of Object.entries<Init>({
      'no token': {},
      'a wrong token': { token: WRONG },
      'a token of another shape': { token: 'lgn_short' },
      'a cookie': { token, headers: { cookie: 'a=b' } },
      'an origin': { token, headers: { origin: TEST_SITE_ORIGIN } },
      'the secret instead of a token': { headers: { 'x-legan-edge': EDGE } },
      'a wrong token and the secret': { token: WRONG, headers: { 'x-legan-edge': EDGE } },
    })) await nothing(await ask(method, path, { ...init, body }), `${label}, ${who}`)
    const asked = platform.logs.length
    const answer = await ask(method, path, { token, body })
    assert.deepEqual(platform.logs.slice(asked).filter(line => line['event'] === 'http.request').map(line => line['path']), [path], `${label}, let in`)
    assert.equal(answer.status, status, label)
    const here = await told(answer)
    if (method !== 'DELETE') assert.deepEqual(await told(await ask(method, path, { token, body, host: null })), here, `${label}, as at the old address`)
    await handle.revoke(accountId, machineId)
    await nothing(await ask(method, path, { token, body }), `${label}, a removed computer`)
  }
})

test('nothing else is served there, also to a computer that is paired', async t => {
  const { app, platform, ask, pair } = await setup(t, { edgeSecret: '' }, modules)
  const { token } = await pair()
  const { cookie } = await testSignIn(app, platform)
  const paths = ['/', '/api', '/api/health', '/api/runner', '/api/runner/', '/api/runner/nothing', '/api/runner/pair', '/api/runner/pair/', '/api/runner//pair', '//api/runner/pair', '/api/runner/%70air', '/api/runner/PAIR', '/API/runner/me', '/api/runner/Me', '/api/runner/me/', '/api/runner/poll/', '/api/runner/../auth/session', '/api/runner/me/../../health', '/api/auth/session', '/api/machines', '/api/bot/tools', '/api/sync', '/api/issues', '/router', '/api/runner/runs/a%2Fb/events', '/api/runner/runs/a.b/events']
  for (const path of paths) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const init of [{}, { token }, { token, headers: { 'x-legan-edge': EDGE } }, { headers: { cookie } }] as Init[]) await nothing(await ask(method, `http://${NAME}${path}`, init), `${method} ${path} ${JSON.stringify(Object.keys(init))}`)
    }
  }
  for (const [method, path] of [['HEAD', '/api/runner/me'], ['PUT', '/api/runner/me'], ['GET', '/api/runner/poll'], ['PATCH', '/api/runner/accounts/claude']] as const) assert.equal((await ask(method, path, { token })).status, 404, `${method} ${path}`)
})

test('every route the server has for runners is open at their own address, or kept from it on purpose', async t => {
  const { app } = await setup(t, {}, modules)
  const kept = ['POST /api/runner/pair']
  const tried = SERVED.map(([method, path]) => ({ method, path }))
  const registered = [...new Set(app.routes.filter(({ path, method }) => path.startsWith('/api/runner') && method !== 'ALL').map(({ method, path }) => `${method} ${path}`))]
  assert.ok(registered.length >= 18)
  const open = registered.filter(route => tried.some(one => fits(route, `${one.method} ${one.path}`)))
  assert.deepEqual(registered.filter(route => !open.includes(route)), kept)
  assert.equal(open.length, SERVED.length)
})

test('a route that only begins like an open one is not served there', async t => {
  const longer: Module = {
    name: 'longer',
    migrations: NO_MIGRATIONS,
    start: () => ({ routes: app => void app.get('/runner/me/more', c => c.json({ more: true })) }),
  }
  const { ask, pair } = await setup(t, {}, [identity, workspace, longer, machines])
  const { token } = await pair()
  assert.equal((await ask('GET', '/api/runner/me/more', { token, host: null })).status, 200)
  await nothing(await ask('GET', '/api/runner/me/more', { token }), 'a longer path')
})

function headerNames(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('testing/'))
    .flatMap(file => [...readFileSync(join(dir, file), 'utf8').matchAll(/(?:req\.header|headers\.get|headers\.has|\bheaders)\(\s*'([a-z0-9-]+)'|'(x-[a-z-]+)'/g)].map(match => match[1] ?? match[2] ?? ''))
}

test('a header that somebody else writes never gets past the door: only the ones a runner needs do', async t => {
  const seen: string[][] = []
  const echo: Module = {
    name: 'echo',
    migrations: NO_MIGRATIONS,
    start: () => ({
      routes(app) {
        app.use('/runner/me', async (c, next) => {
          seen.push([...c.req.raw.headers.keys()])
          return next()
        })
      },
    }),
  }
  const { ask, pair } = await setup(t, {}, [identity, workspace, echo, machines])
  const { token } = await pair()
  const names = new Set([...headerNames(import.meta.dirname), ...Object.keys(FORGED)])
  for (const name of ['cookie', 'origin']) names.delete(name)
  assert.ok(names.has('x-legan-sign-in') && names.has('x-legan-client-ip') && names.has('sec-fetch-site') && names.has('idempotency-key'))
  const headers = Object.fromEntries([...names].filter(name => !['host', 'authorization', 'content-length', 'content-type', 'transfer-encoding', 'connection'].includes(name)).map(name => [name, 'forged']))
  assert.equal((await ask('GET', '/api/runner/me', { token, headers })).status, 200)
  assert.deepEqual(seen.at(-1)?.toSorted(), ['accept', 'accept-encoding', 'authorization', 'host', 'user-agent'])
})

test('the name is read from the Host header alone, and anything but an exact match meets the old guard', async t => {
  const { ask, pair } = await setup(t)
  const { token } = await pair()
  for (const host of [NAME, NAME.toUpperCase(), `${NAME}.`, `${NAME}:443`, `${NAME}.:8787`]) assert.equal((await ask('GET', '/api/runner/me', { token, host })).status, 200, host)
  for (const host of ['legan.test', `x${NAME}`, `x.${NAME}`, `${NAME}.example`, `${NAME}..`, `${NAME}:443:1`, `${NAME}, legan.test`, `${NAME}@legan.test`]) {
    const shown = { 'x-forwarded-host': NAME, forwarded: `host=${NAME}` }
    await nothing(await ask('GET', '/api/runner/me', { token, host, headers: shown }), host)
    assert.equal((await ask('GET', '/api/runner/me', { token, host, headers: { ...shown, 'x-legan-edge': EDGE } })).status, 200, `${host} with the secret`)
  }
})

test('the door also stands on a server without a secret', async t => {
  const { ask, pair } = await setup(t, { edgeSecret: '' })
  const { token } = await pair()
  assert.equal((await ask('GET', '/api/runner/me', { token })).status, 200)
  await nothing(await ask('GET', '/api/runner/me', { token, headers: { origin: TEST_SITE_ORIGIN } }), 'an origin')
  await nothing(await ask('GET', '/api/health'), 'health')
  assert.equal((await ask('GET', '/api/health', { host: 'legan.test' })).status, 200)
})

test('a token of another shape costs no read of the database, a wrong one costs one, and neither a log line each', async t => {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const { platform, ask, pair } = await setup(t, { every: (ms, job) => void jobs.push({ ms, job }) })
  const { token } = await pair()
  const { db } = platform
  const query = db.query.bind(db)
  let reads = 0
  db.query = ((...args: Parameters<typeof query>) => {
    reads++
    return query(...args)
  }) as typeof db.query
  const before = platform.logs.length
  for (const bad of ['', 'x', 'lgn_', HELD, `lgn_${HELD}y`, `LGN_${HELD}`, `lgn_${'!'.repeat(43)}`]) await nothing(await ask('GET', '/api/runner/me', { headers: { authorization: `Bearer ${bad}` } }), bad)
  await nothing(await ask('GET', '/api/runner/nothing', { token: WRONG }), 'no route')
  assert.equal(reads, 0)
  for (let i = 0; i < 5; i++) await nothing(await ask('POST', '/api/runner/poll', { token: WRONG }), 'wrong')
  assert.equal(reads, 5)
  assert.equal(platform.logs.length, before)
  for (const { ms, job } of jobs) if (ms === 60_000) await job()
  for (const { ms, job } of jobs) if (ms === 60_000) await job()
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'http.refused').map(line => line['count']), [13])
  assert.equal((await ask('GET', '/api/runner/me', { token })).status, 200)
  assert.equal(platform.logs.at(-1)?.['event'], 'http.request')
})

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

function strangers({ platform, ask }: Pick<Awaited<ReturnType<typeof setup>>, 'platform' | 'ask'>, count: number) {
  const tokens = Array.from({ length: count }, () => `lgn_${randomBytes(32).toString('base64url')}`)
  const hashes = new Set<unknown>(tokens.map(sha256))
  const { promise: held, resolve: open } = Promise.withResolvers<void>()
  const { db } = platform
  const query = db.query.bind(db)
  const reads = { now: 0, most: 0, all: 0 }
  db.query = (async (...args: Parameters<typeof query>) => {
    if (!hashes.has(args[1]?.[0])) return query(...args)
    reads.all++
    reads.most = Math.max(reads.most, ++reads.now)
    await held
    reads.now--
    return query(...args)
  }) as typeof db.query
  const settled: number[] = []
  const answers = tokens.map(async (token, i) => {
    const res = await ask('GET', '/api/runner/me', { token })
    settled.push(i)
    return res
  })
  return { answers, settled, reads, open }
}

test('a known computer is answered while many others ask, and only a few of those are looked up at once', async t => {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const s = await setup(t, { every: (ms, job) => void jobs.push({ ms, job }) })
  const { token } = await s.pair()
  assert.equal((await s.ask('GET', '/api/runner/me', { token })).status, 200)
  const many = strangers(s, 600)
  for (let i = 0; i < 20; i++) assert.equal((await s.ask('GET', '/api/runner/me', { token })).status, 200)
  assert.deepEqual([many.reads.all, many.reads.now], [3, 3])
  await Promise.all(many.answers.slice(3))
  assert.deepEqual(many.settled.slice(0, 97).toSorted((a, b) => a - b), Array.from({ length: 97 }, (_, i) => 503 + i), 'who finds every place to wait taken is answered at once')
  many.open()
  for (const answer of await Promise.all(many.answers)) await nothing(answer, 'a token nobody has')
  assert.deepEqual(many.reads, { now: 0, most: 3, all: 3 })
  for (const { ms, job } of jobs) if (ms === 60_000) await job()
  assert.deepEqual(s.platform.logs.filter(line => line['event'] === 'http.refused').map(({ count, crowded }) => [count, crowded]), [[600, 597]])
})

test('every token that waits is looked up in its turn when the others are answered', async t => {
  const s = await setup(t)
  const many = strangers(s, 40)
  many.open()
  for (const answer of await Promise.all(many.answers)) await nothing(answer, 'a token nobody has')
  assert.deepEqual([many.reads.all, many.reads.most <= 3], [40, true])
})

test('a computer that is removed is refused at its next request, also when it was just let in', async t => {
  const { ask, pair, handle } = await setup(t)
  const { token, accountId, machineId } = await pair()
  for (let i = 0; i < 3; i++) assert.equal((await ask('GET', '/api/runner/me', { token })).status, 200)
  await handle.revoke(accountId, machineId)
  for (let i = 0; i < 3; i++) await nothing(await ask('GET', '/api/runner/me', { token }), 'removed')
})

test('a computer that finds no place while many others ask is answered at the usual address, and at its own afterwards', async t => {
  const s = await setup(t)
  const { token } = await s.pair()
  const many = strangers(s, 10)
  await nothing(await s.poll(token), 'no place')
  assert.equal((await s.poll(token, { host: null })).status, 200)
  many.open()
  await Promise.all(many.answers)
  assert.equal((await s.poll(token)).status, 200)
})

test('after a restart, when no computer is known yet, all of them that ask at once are let in', async t => {
  const first = await setup(t)
  const accountId = newId('acct')
  const tokens: string[] = []
  for (let i = 0; i < 12; i++) tokens.push((await first.pair(accountId)).token)
  const second = await setup(t, { database: first.platform.database })
  const answers = await Promise.all(tokens.map(token => second.poll(token)))
  assert.deepEqual(answers.map(({ status }) => status), tokens.map(() => 200))
})

test('a lookup that fails gives its place back', async t => {
  const { platform, ask, pair } = await setup(t)
  const { token } = await pair()
  const { db } = platform
  const { query } = db
  db.query = (() => Promise.reject(new Error('The database is away.'))) as typeof db.query
  for (let i = 0; i < 5; i++) assert.equal((await ask('GET', '/api/runner/me', { token })).status, 500)
  db.query = query
  assert.equal((await ask('GET', '/api/runner/me', { token })).status, 200)
})

const refusal = async (res: Response) => [res.status, res.headers.get('x-legan-answer'), ((await res.json()) as { error: { code: string } }).error.code]

const LARGEST = [
  ['/api/runner/poll', 8_000_000, 'too_large'],
  ['/api/runner/hub/usage', 8_000_000, 'too_large'],
  ['/api/runner/checks', 256 * 1024, 'too_large'],
  [`/api/runner/runs/${RUN}/events`, 4 * 1024 * 1024, 'events_too_large'],
  [`/api/runner/runs/${RUN}/artifacts`, 50 * 1024 * 1024 + 64 * 1024, 'file_too_large'],
] as const

test('a request has the same size limit and the same refusal at both addresses, whether it names its size or not, and an unknown computer hears nothing of it', async t => {
  const { ask, pair, app } = await setup(t, {}, modules)
  const { token } = await pair()
  const chunked = (path: string, bytes: number, host: string | null) => {
    let left = bytes
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (left <= 0) return controller.close()
        const next = Math.min(left, 256 * 1024)
        left -= next
        controller.enqueue(new Uint8Array(next).fill(0x20))
      },
    })
    return app.request(path, { method: 'POST', headers: { ...(host === null ? { 'x-legan-edge': EDGE } : { host }), authorization: `Bearer ${token}`, 'content-type': 'application/json', 'transfer-encoding': 'chunked' }, body, duplex: 'half' } as RequestInit)
  }
  for (const [path, limit, code] of LARGEST) {
    const over = { 'content-length': String(limit + 1) }
    await nothing(await ask('POST', path, { token: WRONG, headers: over }), `${path}, a wrong token`)
    for (const host of [NAME, null]) {
      const label = `${path} at ${host ?? 'the usual address'}`
      assert.deepEqual(await refusal(await ask('POST', path, { token, host, headers: over })), [413, '1', code], label)
      if (code === 'file_too_large') continue
      assert.deepEqual(await refusal(await chunked(path, limit + 1, host)), [413, '1', code], `${label}, without its size`)
      assert.equal((await chunked(path, limit, host)).status, 400, `${label}, at the limit`)
    }
  }
})

test('a poll with fifty repositories in long names fits', async t => {
  const { ask, pair, idle } = await setup(t, {}, modules)
  const { token } = await pair()
  const fifty = { ...idle, repos: Array.from({ length: 50 }, (_, i) => ({ key: `github.com/a/r${i}`, name: '中'.repeat(100), checks: Array.from({ length: 10 }, () => ({ name: '中'.repeat(80), command: '中'.repeat(500) })), tests: Array.from({ length: 10 }, () => '中'.repeat(200)) })) }
  assert.ok(Buffer.byteLength(JSON.stringify(fifty)) > 1_000_000)
  assert.equal((await ask('POST', '/api/runner/poll', { token, body: fifty })).status, 200)
})

test('a held poll beats at their own address, and ends when another server process removes the computer', async t => {
  const first = await setup(t)
  setPollHold(first.platform, 60_000, 50)
  const second = await setup(t, { database: first.platform.database })
  const { token, accountId, machineId } = await first.pair()
  const held = await first.poll(token)
  assert.deepEqual([held.status, held.headers.get('x-legan-poll-beat'), held.headers.get('content-encoding')], [200, '50', null])
  const reader = held.body?.getReader()
  const read = async () => new TextDecoder().decode((await reader?.read())?.value)
  assert.deepEqual([await read(), await read()], [' ', ' '])
  assert.equal(await second.handle.revoke(accountId, machineId), true)
  let rest = ''
  for (let next = await read(); next; next = await read()) rest += next
  assert.deepEqual(JSON.parse(rest), { commands: [] })
  await nothing(await first.poll(token), 'the next poll')
})

test('a computer is told of the address by its polls at the old one, only while that is on', async t => {
  const address = `https://${NAME}`
  for (const [runnerHost, expected] of [[null, undefined], [OPEN, undefined], [{ name: NAME, told: true }, address]] as const) {
    const { pair, poll, platform } = await setup(t, { runnerHost })
    const { token } = await pair()
    const at = async (host: string | null) => {
      const res = await poll(token, { host })
      return res.status === 200 ? ((await res.json()) as { runnerAddress?: string }).runnerAddress : res.status
    }
    assert.equal(await at(null), expected)
    assert.equal(await at(NAME), runnerHost ? undefined : 404)
    if (!expected) continue
    setPollHold(platform, 200, 50)
    assert.equal(await at(null), expected, 'after beats')
  }
})

test('no sign-in rule reaches a computer’s token, at either address', async t => {
  const { platform, ask, pair } = await setup(t)
  const { token } = await pair()
  const now = platform.clock.now().getTime()
  for (const said of ['anywhere', 'site', `site;since=${now}`, `site;since=${now + 3_600_000}`, 'nobody', '']) {
    for (const host of [null, NAME]) {
      for (const [method, path] of [['GET', '/api/runner/me'], ['POST', '/api/runner/poll'], ['GET', '/api/runner/accounts']] as const) {
        const res = await ask(method, path, { token, host, body: bodyOf(path, platform.clock.now()), headers: { 'x-legan-sign-in': said } })
        assert.equal(res.status, 200, `${said} ${host} ${path}`)
      }
    }
  }
})

test('with the settings empty the name is a stranger, and with them set the old address answers as before', async t => {
  const [off, on] = [await setup(t, { runnerHost: null }, modules), await setup(t, { runnerHost: OPEN }, modules)]
  const [a, b] = [await off.pair(), await on.pair()]
  await nothing(await off.ask('GET', '/api/runner/me', { token: a.token }), 'the name while it is off')
  const answers = async ({ ask, platform }: typeof off, token: string) => {
    const seen = []
    for (const [method, path] of [...SERVED, ['GET', '/api/health'], ['GET', '/api/auth/session'], ['POST', '/api/runner/pair'], ['GET', '/api/runner/nothing'], ['GET', '/']] as const) {
      for (const headers of [{}, FORGED, { origin: TEST_SITE_ORIGIN }, { cookie: 'a=b' }] as Array<Record<string, string>>) {
        for (const init of [{}, { token: WRONG }, ...(path === '/api/runner/me' && method === 'DELETE' ? [] : [{ token }])]) {
          for (const host of [null, 'legan.test']) {
            const res = await ask(method, path, { ...init, headers, host, body: bodyOf(path, platform.clock.now()) })
            const kept = [...res.headers].filter(([name]) => name !== 'x-request-id' && name !== 'content-length')
            seen.push({ ask: `${method} ${path}`, status: res.status, headers: kept, text: shape(await res.text()) })
          }
        }
      }
    }
    return seen
  }
  const [before, after] = [await answers(off, a.token), await answers(on, b.token)]
  assert.ok(before.some(one => one.status === 200) && before.some(one => one.status === 401) && before.some(one => one.status === 403))
  assert.deepEqual(after, before)
})

test('over a real connection the same doors are open and shut, whatever the request line says', async t => {
  const seen: string[][] = []
  const echo: Module = {
    name: 'echo',
    migrations: NO_MIGRATIONS,
    start: () => ({
      routes(app) {
        app.use('/runner/*', async (c, next) => {
          seen.push([...c.req.raw.headers.keys()].toSorted())
          return next()
        })
      },
    }),
  }
  const { app, pair } = await setup(t, {}, [identity, workspace, echo, machines])
  const { token } = await pair()
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  t.after(() => void server.close())
  await new Promise(resolve => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const line = (first: string, headers: readonly string[], body = '') => new Promise<number>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1')
    let text = ''
    socket.on('data', piece => { text += String(piece) }).on('error', reject).on('close', () => resolve(Number(text.split(' ')[1])))
    socket.write([`${first} HTTP/1.1`, ...headers, 'connection: close', '', body].join('\r\n'))
  })
  const known = [`host: ${NAME}`, `authorization: Bearer ${token}`]
  assert.equal(await line('GET /api/runner/me', known), 200)
  const forged = Object.entries(FORGED).map(one => one.join(': '))
  assert.equal(await line('GET /api/runner/me', [...known, ...forged]), 200)
  assert.deepEqual(seen.at(-1), ['authorization', 'connection', 'host'])
  for (const path of ['/api/runner/%70air', '/api/runner//pair', '/api/runner/pair/', '/api/runner/../auth/session', '/api/runner/me/../../health', '//api/health', '/api/health', '/api/health?x=/api/runner/me', `http://legan.test/api/health`]) assert.equal(await line(`GET ${path}`, known), 404, path)
  assert.equal(await line('GET http://legan.test/api/runner/me', ['host: legan.test', `authorization: Bearer ${token}`]), 404)
  assert.equal(await line('GET /api/runner/me', [`host: ${NAME}`, 'cookie: a=b', `authorization: Bearer ${token}`]), 404)
  const body = '{"agents":[],"running":[]}'
  assert.equal(await line('POST /api/runner/poll', [...known, 'content-type: application/json', `content-length: ${body.length}`], body), 200)
  assert.equal(await line('POST /api/runner/poll', [...known, 'content-type: application/json', 'transfer-encoding: chunked'], `${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`), 200)
  const sent = [...known, ...forged, 'x-legan-client-ip: 198.51.100.7', 'content-type: application/json']
  assert.equal(await line('POST /api/runner/poll', [...sent, `content-length: ${body.length}`], body), 200)
  assert.deepEqual(seen.at(-1), ['authorization', 'connection', 'content-length', 'content-type', 'host'])
  assert.equal(await line('POST /api/runner/poll', [...sent, 'transfer-encoding: chunked'], `${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`), 200)
  assert.deepEqual(seen.at(-1), ['authorization', 'connection', 'content-type', 'host', 'transfer-encoding'])
  for (const hosts of [[NAME, 'legan.test'], ['legan.test', NAME]]) assert.notEqual(await line('GET /api/runner/me', [...hosts.map(host => `host: ${host}`), `authorization: Bearer ${token}`]), 200)
  const length = await new Promise(resolve => {
    const req = raw({ port, host: '127.0.0.1', path: '/api/runner/poll', method: 'POST', headers: { host: NAME, authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': String(9 * 1024 * 1024) } }, res => {
      res.resume()
      resolve(res.statusCode)
      req.destroy()
    })
    req.on('error', () => {})
    req.write('{')
  })
  assert.equal(length, 413)
})

test('the name is refused at start when it is an address of Legan’s, or the one the site calls', () => {
  const base = { DATABASE_URL: 'postgres://legan@127.0.0.1/legan', SITE_ORIGIN: 'https://legan.app', BACKEND_ORIGIN: 'https://api-one.up.railway.app' }
  const load = (more: Record<string, string | undefined>) => loadConfig({ ...base, ...more }).runnerHost
  assert.deepEqual([load({}), load({ RUNNER_HOST: '', RUNNER_HOST_TOLD: '' }), load({ RUNNER_HOST: ' ' })], [null, null, null])
  assert.deepEqual(load({ RUNNER_HOST: 'runner.legan.app' }), { name: 'runner.legan.app', told: false })
  assert.deepEqual(load({ RUNNER_HOST: 'runner.legan.app', RUNNER_HOST_TOLD: 'on' }), { name: 'runner.legan.app', told: true })
  for (const name of ['legan.app', 'task.legan.app', 'office.legan.app', 'factory.legan.app', 'router.legan.app', 'bot.legan.app', 'www.legan.app', 'docs.legan.app', 'design.legan.app', 'in.legan.app', 'my-runner.legan.app', 'https://runner.legan.app', 'runner.legan.app:443', 'runner.legan.app.', 'Runner.legan.app', 'runner', 'evil-legan.app', 'legan.app.evil.example', 'api-one.up.railway.app']) assert.throws(() => load({ RUNNER_HOST: name }), /RUNNER_HOST: /, name)
  assert.throws(() => load({ RUNNER_HOST: 'api.legan.app', BACKEND_ORIGIN: 'https://api.legan.app' }), /RUNNER_HOST: .*BACKEND_ORIGIN/)
  assert.throws(() => load({ RUNNER_HOST: 'runner.legan.app', BACKEND_ORIGIN: undefined }), /RUNNER_HOST: needs BACKEND_ORIGIN/)
  assert.throws(() => load({ RUNNER_HOST_TOLD: 'on' }), /RUNNER_HOST_TOLD: needs RUNNER_HOST/)
  assert.throws(() => load({ RUNNER_HOST: 'runner.legan.app', RUNNER_HOST_TOLD: 'yes' }), /RUNNER_HOST_TOLD/)
})
