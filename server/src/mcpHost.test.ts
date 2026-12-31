import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect, type AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { newId, takesUpTo, type AccountId, type Module } from './platform/index.ts'
import { NO_MIGRATIONS, testApp, TEST_SITE_ORIGIN, waitFor, type TestPlatformOptions } from './platform/testing/index.ts'
import { AGENT_ROUTES, AGENTS_HOST as NAME, HEAD_ROUTES, standInAgents, type Heard } from './testing/standInAgents.ts'

const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const RUNNER = 'runner.legan.test'
const ON = { mode: 'on', host: NAME } as const
const OPEN = [...AGENT_ROUTES, ...HEAD_ROUTES]
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const FORGED = { 'x-legan-client-ip': '203.0.113.9', 'x-legan-origin': TEST_SITE_ORIGIN, 'x-legan-edge': EDGE, 'x-legan-account': 'acct_1', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'legan.test', 'x-forwarded-proto': 'https', forwarded: 'for=203.0.113.9', 'cf-connecting-ip': '203.0.113.9', 'true-client-ip': '203.0.113.9' }

type Init = { host?: string; headers?: Record<string, string>; body?: string }

async function setup(t: TestContext, options: TestPlatformOptions = {}, list?: readonly Module[]) {
  const heard: Heard[] = []
  const { app, platform } = await testApp(list ?? [standInAgents(heard)], { edgeSecret: EDGE, mcp: ON, ...options })
  t.after(() => platform.close())
  const ask = async (route: string, { host = NAME, headers = {}, body = '{}' }: Init = {}) => {
    const [method = '', path = ''] = route.split(' ')
    return app.request(path, { method, headers: { host, ...headers }, ...(['GET', 'HEAD'].includes(method) ? {} : { body }) })
  }
  return { app, platform, heard, ask }
}

async function nothing(res: Response, label: string, isHead = false) {
  assert.deepEqual([res.status, await res.text(), res.headers.getSetCookie(), res.headers.get('location')], [404, isHead ? '' : '{"error":{"code":"not_found","message":"Nothing is here."}}', [], null], label)
}

const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code
const AT_SIGN_IN = { error: 'temporarily_unavailable' }

test('at its own name only the addresses an outside agent needs are served, without the secret of the edge', async t => {
  const { ask, heard } = await setup(t)
  const paths = [...new Set(OPEN.map(route => route.split(' ')[1]))]
  for (const path of paths) {
    for (const method of METHODS) {
      const route = `${method} ${path}`
      const res = await ask(route)
      if (OPEN.includes(route)) assert.equal(res.status, 200, route)
      else await nothing(res, route, method === 'HEAD')
    }
  }
  assert.deepEqual(heard.map(({ route }) => route).toSorted(), OPEN.toSorted())
})

test('everything else is 404 there, also what the server serves elsewhere, an odd spelling, or a route nobody listed', async t => {
  const more = ['GET /oauth/authorize', 'POST /mcp/more', 'GET /api/mcp', 'GET /.well-known/openid-configuration']
  const { app, platform, ask } = await setup(t, { edgeSecret: '' }, [...modules, standInAgents([], more)])
  const { cookie } = await testSignIn(app, platform)
  const odd = ['/', '/api', '/api/health', '/api/auth/session', '/api/sync/snapshot', '/api/runner/me', '/api/bot/tools', '/api/mcp', '/mcp/', '//mcp', '/mcp/more', '/MCP', '/Mcp', '/%6dcp', '/mcp%2F', '/mcp%00', '/mcp;x=1', '/mcp.json', '/mcp/../api/health', '/mcp/%2e%2e/api/health', '/oauth', '/oauth/', '/oauth/authorize', '/oauth/token/', '/oauth//token', '/oauth/%74oken', '/oauth%2Ftoken', '/oauth/Token', '/.well-known/', '/.well-known/openid-configuration', '/.well-known/oauth-protected-resource/', '/.well-known/oauth-protected-resource/oauth', '/.well-known/oauth-authorization-server/mcp']
  for (const path of odd) {
    for (const method of METHODS) {
      for (const headers of [{}, { 'x-legan-edge': EDGE }, { cookie, origin: TEST_SITE_ORIGIN }] as Array<Record<string, string>>) await nothing(await ask(`${method} http://${NAME}${path}`, { headers }), `${method} ${path}`, method === 'HEAD')
    }
  }
})

test('the name is read from the Host header alone and has to be the whole name', async t => {
  const { ask, heard } = await setup(t)
  for (const host of [NAME, NAME.toUpperCase(), `${NAME}.`, `${NAME}:443`, `${NAME}.:8787`]) assert.equal((await ask('POST /mcp', { host })).status, 200, host)
  const served = heard.length
  for (const host of ['legan.test', 'task.legan.test', RUNNER, `x${NAME}`, `x.${NAME}`, `${NAME}.example`, `${NAME}..`, `${NAME}:443:1`, `${NAME}:`, `${NAME}:x`, `${NAME}, legan.test`, `${NAME}@legan.test`, '']) {
    for (const route of OPEN) {
      for (const headers of [{}, { 'x-legan-edge': EDGE }] as Array<Record<string, string>>) await nothing(await ask(route, { host, headers: { ...headers, 'x-forwarded-host': NAME, forwarded: `host=${NAME}` } }), `${route} at ${host}`, route.startsWith('HEAD'))
    }
  }
  assert.equal(heard.length, served)
})

test('while outside agents are off, or have no name, all of it is 404', async t => {
  for (const mcp of [{}, { mode: 'off', host: NAME }, { mode: 'on', host: null }, { mode: 'list', host: null }] as const) {
    for (const edgeSecret of [EDGE, '']) {
      const { ask, heard } = await setup(t, { mcp, edgeSecret })
      for (const route of OPEN) await nothing(await ask(route), `${route} ${JSON.stringify(mcp)}`, route.startsWith('HEAD'))
      assert.equal(heard.length, 0)
    }
  }
  const { ask } = await setup(t, { mcp: { mode: 'list', host: NAME } })
  assert.equal((await ask('POST /mcp')).status, 200)
})

test('nothing changes at any other name when the door is there', async t => {
  const answers = async (mcp: TestPlatformOptions['mcp']) => {
    const { ask, platform } = await setup(t, { ...(mcp && { mcp }), runnerHost: { name: RUNNER, told: false } }, [...modules, standInAgents()])
    const seen = []
    for (const route of [...OPEN, 'GET /', 'GET /api/health', 'GET /api/auth/session', 'POST /api/auth/start', 'POST /api/runner/poll', 'GET /api/runner/me', 'POST /api/sync/mutations', 'GET /oauth/token', 'GET /mcp%00', 'OPTIONS /mcp']) {
      for (const host of ['legan.test', RUNNER]) {
        for (const more of [{}, { 'x-legan-edge': EDGE }] as Array<Record<string, string>>) {
          for (const headers of [{}, FORGED, { origin: TEST_SITE_ORIGIN }, { origin: 'https://elsewhere.example' }, { cookie: 'a=b' }, { authorization: 'Bearer x' }, { 'content-length': '100000' }, { 'content-length': '300000' }, { 'content-length': '2000000' }] as Array<Record<string, string>>) {
            const res = await ask(route, { host, headers: { ...headers, ...more } })
            seen.push({ ask: `${route} ${host} ${JSON.stringify({ ...headers, ...more })}`, status: res.status, headers: [...res.headers].filter(([name]) => name !== 'x-request-id'), text: await res.text() })
          }
        }
      }
    }
    return { seen, logs: platform.logs.filter(line => line['event'] === 'http.request').map(({ method, path, status }) => ({ method, path, status })) }
  }
  const [off, on] = [await answers({ mode: 'off', host: NAME }), await answers(ON)]
  for (const status of [200, 401, 403, 404, 413]) assert.ok(off.seen.some(one => one.status === status), String(status))
  assert.deepEqual(on, off)
})

test('a web page is refused, and a cookie goes with a read only, where no handler sees it', async t => {
  const { ask, heard } = await setup(t)
  for (const route of OPEN) {
    for (const origin of [TEST_SITE_ORIGIN, `https://${NAME}`, 'null', '']) {
      const res = await ask(route, { headers: { origin } })
      assert.equal(res.status, 403, `${route} from ${origin}`)
      if (!route.startsWith('HEAD')) assert.equal(await codeOf(res), 'origin_refused')
    }
    const before = heard.length
    const res = await ask(route, { headers: { cookie: 'legan_session=one' } })
    const isRead = /^(GET|HEAD) /.test(route)
    assert.equal(res.status, isRead ? 200 : 403, route)
    if (!isRead) assert.equal(await codeOf(res), 'cookie_refused')
    assert.deepEqual(heard.slice(before).map(({ headers }) => headers['cookie']), isRead ? [undefined] : [])
  }
  assert.equal(heard.length, OPEN.filter(route => /^(GET|HEAD) /.test(route)).length)
})

test('a handler gets only the headers an agent needs and the address of the caller', async t => {
  const { ask, heard } = await setup(t)
  const kept = { accept: 'application/json, text/event-stream', authorization: 'Bearer a', 'content-type': 'application/json', 'last-event-id': '4', 'mcp-protocol-version': '2026-07-28', 'mcp-session-id': 'one', 'mcp-method': 'tools/call', 'user-agent': 'agent/1', 'x-real-ip': '198.51.100.7' }
  assert.equal((await ask('POST /mcp', { headers: { ...kept, ...FORGED, 'x-mcp-more': '1', 'accept-language': 'vi' } })).status, 200)
  assert.deepEqual(heard[0]?.headers, { ...kept, host: NAME })
})

const pieces = (bytes: number) => {
  let left = bytes
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left <= 0) return controller.close()
      const next = Math.min(left, 16 * 1024)
      left -= next
      controller.enqueue(new Uint8Array(next).fill(0x20))
    },
  })
}

test('a request is refused above its size, said or not, and no handler can take more', async t => {
  const greedy: Module = {
    name: 'greedy',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct(app) {
        for (const path of ['/mcp', '/oauth/token']) app.post(path, takesUpTo(50_000_000), async c => c.json({ size: (await c.req.text()).length }))
      },
    }),
  }
  const { app } = await setup(t, {}, [greedy])
  for (const [path, limit] of [['/mcp', 1_000_000], ['/oauth/token', 65_536]] as const) {
    for (const isSaid of [true, false]) {
      const send = (bytes: number) => app.request(path, { method: 'POST', headers: { host: NAME, ...(isSaid ? { 'content-length': String(bytes) } : { 'transfer-encoding': 'chunked' }) }, body: pieces(bytes), duplex: 'half' } as RequestInit)
      const full = await send(limit)
      assert.deepEqual([full.status, await full.json()], [200, { size: limit }], path)
      const over = await send(limit + 1)
      assert.deepEqual([over.status, await codeOf(over)], [413, 'too_large'], path)
    }
  }
})

test('one caller is refused after its share of a minute, no number of others uses up the share of a new one, and each kind of address has shares of its own', { timeout: 120_000 }, async t => {
  const kinds = [['GET /mcp', 1200], ['POST /oauth/token', 300], ['POST /oauth/register', 10]] as const
  for (const [route, each] of kinds) {
    const all = 12_500
    const { ask, platform, heard } = await setup(t)
    const others = kinds.map(([other]) => other).filter(other => other !== route)
    const from = (n: number, asked: string = route) => ask(asked, { headers: { 'x-real-ip': `10.0.${n >> 8}.${n & 255}`, 'x-forwarded-for': `${Math.random()}`, 'x-legan-client-ip': `${Math.random()}` } })
    for (let n = 0; n < each; n++) assert.equal((await from(0)).status, 200)
    platform.clock.advance(20_000)
    const refused = await from(0)
    assert.deepEqual([refused.status, refused.headers.get('retry-after'), await refused.json()], [429, '40', route === 'GET /mcp' ? { error: { code: 'too_many_requests', message: 'Too many requests. Try again in 40 seconds.' } } : AT_SIGN_IN])
    for (const other of others) assert.equal((await from(0, other)).status, 200, `${other} beside ${route}`)
    for (let n = each; n < all; n++) assert.equal((await from(n)).status, 200)
    assert.equal((await from(all)).status, 200, 'a new caller')
    platform.clock.advance(40_000)
    assert.equal((await from(0)).status, 200)
    assert.equal(heard.length, all + 4)
  }
})

test('a clock that is set back does not keep a caller out', async t => {
  const { ask, platform } = await setup(t)
  const register = () => ask('POST /oauth/register', { headers: { 'x-real-ip': '198.51.100.1' } })
  for (let n = 0; n < 10; n++) await register()
  assert.equal((await register()).status, 429)
  platform.clock.advance(-6 * 3_600_000)
  assert.equal((await register()).status, 200)
})

test('a caller is one IPv4 address or one IPv6 network, however it is written, and a handler reads the same', async t => {
  const same = [
    ['198.51.100.7', ['198.51.100.7', '::ffff:198.51.100.7', '::FFFF:c633:6407', '0:0:0:0:0:ffff:c633:6407', '64:ff9b::198.51.100.7', '2002:c633:6407::1', '2002:c633:6407:9::1']],
    ['2001:db8:0:1::', ['2001:db8:0:1::1', '2001:db8:0:1:ffff::', '2001:0DB8:0000:0001:1:2:3:4', '2001:db8::1:0:0:0:9']],
    ['2001:db8:0:2::', ['2001:db8:0:2::1']],
    ['0:0:0:0::', ['::1']],
  ] as const
  const { ask, heard } = await setup(t)
  for (const [caller, written] of same) {
    for (let n = 0; n < 10; n++) assert.equal((await ask('POST /oauth/register', { headers: { 'x-real-ip': written[n % written.length] ?? '' } })).status, 200, `${caller} ${n}`)
    assert.deepEqual([...new Set(heard.splice(0).map(({ headers }) => headers['x-real-ip']))], [caller])
    for (const one of written) assert.equal((await ask('POST /oauth/register', { headers: { 'x-real-ip': one } })).status, 429, one)
  }
})

test('without one plain address of the caller no share is counted, and a handler gets no address', async t => {
  for (const said of [undefined, '', 'unknown', '198.51.100.1, 198.51.100.2', '198.51.100.1, 198.51.100.1', '198.51.100.1:443', '[2001:db8::1]', 'fe80::1%eth0', '198.51.100.256']) {
    const { ask, heard } = await setup(t)
    const register = () => ask('POST /oauth/register', { headers: said === undefined ? {} : { 'x-real-ip': said } })
    for (let n = 0; n < 11; n++) assert.equal((await register()).status, 200, `${said} ${n}`)
    assert.ok(heard.every(({ headers }) => !('x-real-ip' in headers)), said)
  }
})

test('a body in tiny pieces reaches a handler in large ones', async t => {
  const sizes: number[] = []
  const reads: Module = {
    name: 'reads',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct: app => void app.post('/oauth/token', async c => {
        for await (const piece of c.req.raw.body ?? []) sizes.push(piece.byteLength)
        return c.body(null, 204)
      }),
    }),
  }
  const { app } = await setup(t, {}, [reads])
  let left = 40_000
  const body = new ReadableStream<Uint8Array>({ pull: controller => (left-- ? controller.enqueue(new Uint8Array(1)) : controller.close()) })
  assert.equal((await app.request('/oauth/token', { method: 'POST', headers: { host: NAME, 'content-length': '40000' }, body, duplex: 'half' } as RequestInit)).status, 204)
  assert.equal(sizes.reduce((sum, size) => sum + size, 0), 40_000)
  assert.ok(sizes.length <= 5, `${sizes.length} pieces`)
})

async function listening(t: TestContext, app: { fetch: (request: Request) => Response | Promise<Response> }) {
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  t.after(() => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
  })
  return (path: string, ip: string, { host = NAME, headers = ['content-length: 60000'], sent = 'x'.repeat(30_000) }: { host?: string; headers?: readonly string[]; sent?: string } = {}) => {
    const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
    const upload = { text: '', isClosed: false, status: () => Number(upload.text.split(' ')[1] ?? 0), destroy: () => socket.destroy() }
    socket.on('data', piece => { upload.text += String(piece) }).on('error', () => {}).on('close', () => { upload.isClosed = true })
    socket.write([`POST ${path} HTTP/1.1`, `host: ${host}`, `x-real-ip: ${ip}`, `x-legan-edge: ${EDGE}`, ...headers, '', sent].join('\r\n'))
    return upload
  }
}

test('a body that does not arrive in ten seconds is refused, and only so many are waited for: a caller past its share is refused, and past that of all the longest open gives way', async t => {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const reads: Module = {
    name: 'reads',
    migrations: NO_MIGRATIONS,
    start: () => ({ routes: app => void app.post('/read', async c => c.json({ size: (await c.req.text()).length })) }),
  }
  const { app, platform, ask } = await setup(t, { every: (ms, job) => void jobs.push({ ms, job }) }, [standInAgents(), reads])
  const upload = await listening(t, app)
  const started = performance.now()
  const elsewhere = upload('/api/read', '198.51.100.1', { host: 'legan.test' })
  const uploads = (path: string, count: number, ip: (n: number) => string) => Array.from({ length: count }, (_, n) => upload(path, ip(n), n % 2 ? { headers: ['transfer-encoding: chunked'], sent: '2\r\nab\r\n' } : {}))
  const answered = (all: ReturnType<typeof uploads>) => all.filter(one => one.status()).length
  const one = uploads('/mcp', 40, () => '198.51.100.1')
  await waitFor('eight refusals', () => answered(one) === 8)
  assert.deepEqual([...new Set(one.filter(each => each.status()).map(each => each.status()))], [429])
  assert.equal((await ask('POST /mcp', { headers: { 'x-real-ip': '198.51.100.2' } })).status, 200, 'another caller')
  const many = uploads('/oauth/register', 40, n => `10.0.0.${n}`)
  await waitFor('the eight longest open to give way', () => answered(many) === 8)
  assert.equal((await ask('POST /oauth/register', { headers: { 'x-real-ip': '198.51.100.2' } })).status, 200, 'a registration beside them')
  assert.equal((await ask('POST /oauth/token', { headers: { 'x-real-ip': '198.51.100.1' } })).status, 200, 'a renewal beside them')
  assert.ok(performance.now() - started < 9000, 'the uploads were not all open together')
  await waitFor('every upload to be closed', () => [...one, ...many].every(each => each.isClosed), { timeoutMs: 15_000 })
  const took = performance.now() - started
  assert.ok(took > 9900 && took < 14_000, `${took} ms`)
  assert.deepEqual([408, 429].map(status => one.filter(each => each.status() === status).length), [32, 8])
  for (const { text } of many) assert.match(text, /^HTTP\/1.1 503 [^]*retry-after: 10\r\n[^]*"error":"temporarily_unavailable"/i)
  assert.deepEqual([elsewhere.status(), elsewhere.isClosed], [0, false], 'at another name nothing is cut')
  for (const path of ['/mcp', '/oauth/register']) assert.equal((await ask(`POST ${path}`, { headers: { 'x-real-ip': '198.51.100.1' } })).status, 200, `${path} afterwards`)
  for (const { ms, job } of jobs) if (ms === 60_000) await job()
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'http.refused').map(({ count, limited }) => [count, limited]), [[80, 48]])
  assert.equal(platform.logs.filter(line => line['event'] === 'http.request').length, 5)
  assert.equal(platform.logs.filter(line => line['event'] === 'http.error').length, 0)
})

test('a body that has arrived gives its place back while its handler still works', async t => {
  const gate = Promise.withResolvers<void>()
  t.after(() => gate.resolve())
  let read = 0
  const works: Module = {
    name: 'works',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct: app => void app.post('/mcp', async c => {
        await c.req.text()
        read++
        await gate.promise
        return c.body(null, 204)
      }),
    }),
  }
  const { ask } = await setup(t, {}, [works])
  const send = async () => (await ask('POST /mcp', { headers: { 'x-real-ip': '198.51.100.1' } })).status
  const answers = Array.from({ length: 32 }, send)
  await waitFor('every body to be read', () => read === 32)
  const next = send()
  assert.equal(await Promise.race([next, waitFor('one more body to be read', () => read === 33)]), undefined)
  answers.push(next)
  gate.resolve()
  assert.deepEqual([...new Set(await Promise.all(answers))], [204])
})

test('open bodies of many callers keep nobody out: the one that has been open for longest gives way', async t => {
  for (const [route, all, given] of [['/oauth/register', 32, 503], ['/mcp', 1024, 408], ['/oauth/token', 1024, 503]] as const) {
    const { app, ask, heard } = await setup(t)
    const open: ReadableStreamDefaultController<Uint8Array>[] = []
    const answers = Array.from({ length: all }, async (_, n) => {
      const body = new ReadableStream<Uint8Array>({ start: controller => void open.push(controller) })
      return (await app.request(route, { method: 'POST', headers: { host: NAME, ...(n % 2 && { 'x-real-ip': networkOf(n) }) }, body, duplex: 'half' } as RequestInit)).status
    })
    await settled()
    for (const headers of [{}, { 'x-real-ip': '198.51.100.1' }] as Array<Record<string, string>>) assert.equal((await ask(`POST ${route}`, { headers })).status, 200, `${route} ${JSON.stringify(headers)}`)
    assert.equal(heard.length, 2)
    for (const controller of open) controller.close()
    assert.deepEqual((await Promise.all(answers)).toSorted(), [...Array<number>(all - 1).fill(200), given], route)
  }
})

test('uploads broken off are counted in the line of the minute and give their places back', async t => {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const { app, platform, ask } = await setup(t, { every: (ms, job) => void jobs.push({ ms, job }) })
  const upload = await listening(t, app)
  const minute = async () => { for (const { ms, job } of jobs) if (ms === 60_000) await job() }
  const taken = async (count: number) => {
    platform.clock.advance(60_000)
    return Promise.all(Array.from({ length: count }, async () => (await ask('POST /oauth/token', { headers: { 'x-real-ip': '198.51.100.1' } })).status))
  }
  const before = platform.logs.length
  for (let round = 0; round < 3; round++) {
    const uploads = Array.from({ length: 32 }, () => upload('/oauth/token', '198.51.100.1'))
    await waitFor('every place to be taken', async () => (await taken(1))[0] === 503)
    for (const one of uploads) one.destroy()
    await waitFor('every place to be free', async () => (await taken(32)).every(status => status === 200))
  }
  await minute()
  const told = platform.logs.slice(before)
  assert.deepEqual([...new Set(told.map(line => line['event']))].toSorted(), ['http.refused', 'http.request'])
  assert.deepEqual([...new Set(told.filter(line => line['event'] === 'http.request').map(line => line['status']))], [200])
  const [line] = told.filter(({ event }) => event === 'http.refused')
  assert.equal(Number(line?.['count']) - Number(line?.['limited']), 96)
})

test('a handler that answers without reading is not held up by a slow body, and the place is free again', async t => {
  const refuses: Module = {
    name: 'refuses',
    migrations: NO_MIGRATIONS,
    start: () => ({ direct: app => void app.post('/mcp', c => c.body(null, 401)) }),
  }
  const { app, platform } = await setup(t, {}, [refuses])
  const upload = await listening(t, app)
  for (let round = 0; round < 3; round++) {
    const uploads = Array.from({ length: 30 }, () => upload('/mcp', '198.51.100.1'))
    await waitFor('every answer', () => uploads.every(one => one.isClosed), { timeoutMs: 5000 })
    assert.deepEqual([...new Set(uploads.map(one => one.status()))], [401])
  }
  assert.equal(platform.logs.filter(line => line['event'] === 'http.request').length, 90)
})

const SECRETS = { access_token: 'held-access', refresh_token: 'held-refresh', code: 'held-code', code_verifier: 'held-verifier', client_secret: 'held-secret', Authorization: 'Bearer held-bearer' }

test('no log line holds a secret of the sign-in, whichever way the request ends', async t => {
  const says: Module = {
    name: 'says',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct(app) {
        app.post('/oauth/token', async c => {
          c.get('log').info('grants.asked', { given: Object.fromEntries(new URLSearchParams(await c.req.text())), headers: Object.fromEntries(c.req.raw.headers) })
          return c.json({ ok: true })
        })
        app.post('/oauth/register', async c => c.json((await c.req.json()) as object))
        app.post('/oauth/revoke', () => { throw new Error('The database is away.') })
      },
    }),
  }
  const { ask, platform } = await setup(t, {}, [says])
  const body = new URLSearchParams({ grant_type: 'authorization_code', ...SECRETS }).toString()
  const statuses = []
  for (const headers of [{}, { origin: 'https://elsewhere.example' }, { cookie: 'a=held-cookie' }, { 'content-length': '70000' }] as Array<Record<string, string>>) {
    for (const path of ['/oauth/token', '/oauth/register', '/oauth/revoke', '/mcp', '/oauth/none']) statuses.push((await ask(`POST ${path}?${body}`, { headers: { authorization: SECRETS.Authorization, 'proxy-authorization': 'held-proxy', ...headers }, body })).status)
  }
  assert.deepEqual([...new Set(statuses)].toSorted((a, b) => a - b), [200, 400, 403, 404, 413, 500])
  platform.log.info('named', SECRETS)
  const told = JSON.stringify(platform.logs)
  assert.match(told, /grants\.asked/)
  assert.match(told, /authorization_code/)
  assert.doesNotMatch(told, /held-/)
})

test('refusals are counted in one line a minute and write none of their own', async t => {
  const jobs: Array<{ ms: number; job: () => unknown }> = []
  const { ask, platform } = await setup(t, { every: (ms, job) => void jobs.push({ ms, job }) })
  const minute = async () => { for (const { ms, job } of jobs) if (ms === 60_000) await job() }
  const before = platform.logs.length
  await ask('GET /api/health')
  await ask('POST /mcp', { headers: { origin: 'null' } })
  await ask('POST /mcp', { headers: { cookie: 'a=b' } })
  assert.equal(platform.logs.length, before)
  for (let n = 0; n < 302; n++) await ask('POST /oauth/token', { headers: { 'x-real-ip': '198.51.100.1' } })
  await minute()
  await minute()
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'http.refused').map(({ host, count, limited }) => ({ host, count, limited })), [{ host: NAME, count: 5, limited: 2 }])
  assert.equal(platform.logs.filter(line => line['event'] === 'http.request').length, 300)
})

test('over a real connection the same doors are open and shut, whatever the request line says', async t => {
  const { app, heard } = await setup(t, {}, [...modules, standInAgents()])
  const { app: alone, heard: got } = await setup(t)
  assert.equal(heard.length, 0)
  const status = async (served: typeof app, first: string, headers: readonly string[], body = '') => {
    const server = serve({ fetch: served.fetch, port: 0, hostname: '127.0.0.1' })
    await once(server, 'listening')
    try {
      return await new Promise<number>((resolve, reject) => {
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
        let text = ''
        socket.on('data', piece => { text += String(piece) }).on('error', reject).on('close', () => resolve(Number(text.split(' ')[1])))
        socket.write([`${first} HTTP/1.1`, ...headers, 'connection: close', '', body].join('\r\n'))
      })
    } finally {
      server.close()
    }
  }
  const here = `host: ${NAME}`
  const forged = Object.entries(FORGED).map(one => one.join(': '))
  for (const extra of [['content-length: 2'], ['transfer-encoding: chunked']]) {
    const body = extra[0]?.startsWith('content') ? '{}' : '2\r\n{}\r\n0\r\n\r\n'
    assert.equal(await status(alone, 'POST /mcp', [here, ...forged, 'x-real-ip: 198.51.100.7', ...extra], body), 200)
    const { headers, body: read } = got.at(-1) ?? {}
    assert.deepEqual([Object.keys(headers ?? {}).toSorted(), read], [['connection', extra[0]?.split(':')[0], 'host', 'x-real-ip'].toSorted(), '{}'])
  }
  assert.equal(await status(alone, 'HEAD /mcp', [here]), 200)
  for (const path of ['/api/health', '/mcp/../api/health', '//api/health', '/%6dcp', '/mcp/', '//mcp', '/api/health?x=/mcp', 'http://legan.test/api/health']) assert.equal(await status(app, `GET ${path}`, [here]), 404, path)
  assert.equal(await status(app, `GET http://${NAME}/mcp`, ['host: legan.test']), 404)
  assert.equal(await status(app, 'POST /mcp', [here, 'cookie: a=b', 'content-length: 2'], '{}'), 403)
  assert.equal(await status(app, 'POST /mcp', [here, 'origin: null', 'content-length: 2'], '{}'), 403)
  for (const hosts of [[NAME, 'legan.test'], ['legan.test', NAME]]) assert.notEqual(await status(app, 'GET /mcp', hosts.map(host => `host: ${host}`)), 200)
})

const tokenOf = (n: number) => String(n).padStart(43, 't')
const networkOf = (n: number) => `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}`

async function signingIn(t: TestContext, look?: (n: number) => Promise<void>) {
  const holders = new Map<string, { id: string; person: AccountId }>()
  let looks = 0
  const signs: Module = {
    name: 'signs',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct(app) {
        app.get('/.well-known/oauth-protected-resource', c => c.json({}))
        app.post('/mcp', async c => {
          const token = c.get('token')
          const holder = token && (await c.get('found')(async () => {
            looks++
            await look?.(Number(token.replace(/^t+/, '')))
            return holders.get(token) ?? null
          }))
          if (!holder) return c.body(null, 401)
          if (c.req.header('mcp-early')) {
            c.req.text().catch(() => {})
            return c.body(null, 202)
          }
          await c.req.text()
          return c.body(null, 202)
        })
      },
    }),
  }
  const { ask, app, platform } = await setup(t, {}, [signs])
  const give = (n: number, person = newId('acct'), id: string = newId('grant')) => {
    holders.set(tokenOf(n), { id, person })
    return { person, id }
  }
  const use = async (n: number, network: string, header = `Bearer ${tokenOf(n)}`) => (await ask('POST /mcp', { headers: { 'x-real-ip': network, authorization: header } })).status
  const strange = async (network: string) => (await ask('POST /mcp', { headers: { 'x-real-ip': network } })).status
  const fill = async (network: string) => {
    for (let n = 0; n < 1200; n++) await strange(network)
    assert.equal(await strange(network), 429)
  }
  return { ask, app, platform, holders, give, use, strange, fill, looked: () => looks }
}

const settled = () => new Promise(resolve => setTimeout(resolve, 50))

test('200 people who send slowly leave room for one more, a person has four bodies on the way and each connection two of them, and one that does not keep its pace is cut', async t => {
  const { app, give, use } = await signingIn(t)
  const length = 400_000
  const send = async (n: number, body: ReadableStream<Uint8Array>, size = length) =>
    (await app.request('/mcp', { method: 'POST', headers: { host: NAME, 'x-real-ip': networkOf(n), authorization: `Bearer ${tokenOf(n)}`, 'content-length': String(size) }, body, duplex: 'half' } as RequestInit)).status
  const started = performance.now()
  for (let n = 0; n <= 201; n++) give(300 + n, give(n).person)
  let opened = 0
  const slow = Array.from({ length: 800 }, (_, n) => send((n % 200) + (n < 400 ? 0 : 300), new ReadableStream({ pull: () => { opened++; return new Promise(() => {}) } }, { highWaterMark: 0 })))
  let left = 80
  const steady = send(200, new ReadableStream({
    async pull(controller) {
      await new Promise(resolve => setTimeout(resolve, 50))
      controller.enqueue(new Uint8Array(length / 80).fill(0x20))
      if (!--left) controller.close()
    },
  }, { highWaterMark: 0 }))
  await waitFor('every slow body to be on its way', () => opened === 800)
  let fifth: number | undefined
  const next = use(0, networkOf(0)).then(status => { fifth = status; return status })
  assert.equal(await use(201, networkOf(201)), 202)
  await settled()
  assert.equal(fifth, undefined, 'a fifth body of one person waits')
  assert.deepEqual([...new Set(await Promise.all(slow))], [408])
  assert.ok(performance.now() - started < 8000, 'the slow ones were cut early')
  assert.ok([202, 429].includes(await next))
  assert.equal(await steady, 202)
  assert.equal(await use(0, networkOf(0)), 202)
})

test('a token that holds is remembered by itself, also at a discovery address, until it is found to have ended', async t => {
  const { ask, holders, give, use, strange, fill } = await signingIn(t)
  give(1)
  assert.equal(await use(1, networkOf(1)), 202)
  const discovery = async (network: string) => (await ask('GET /.well-known/oauth-protected-resource', { headers: { authorization: `Bearer ${tokenOf(1)}`, 'x-real-ip': network } })).status
  assert.equal(await discovery(networkOf(1)), 200)
  await fill(networkOf(9))
  for (const header of [`Bearer ${tokenOf(1)}`, `bearer   ${tokenOf(1)}`]) assert.equal(await use(1, networkOf(9), header), 202)
  assert.equal(await discovery(networkOf(9)), 429, 'a discovery address counts with its network, whoever asks')
  for (const header of [`Bearer ${tokenOf(1).slice(1)}`, `Bearer ${tokenOf(1)} x`, `Basic ${tokenOf(1)}`]) assert.equal(await use(1, networkOf(9), header), 429, header)
  holders.clear()
  assert.deepEqual([await use(1, networkOf(9)), await use(1, networkOf(9)), await strange(networkOf(8))], [401, 429, 401])
})

test('a connection has three remembered tokens, all together 10,000, and the one unused for longest goes first', async t => {
  const { give, use, fill } = await signingIn(t)
  const full = networkOf(65_535)
  await fill(full)
  const one = give(1)
  for (const n of [2, 3, 4]) give(n, one.person, one.id)
  for (const n of [1, 2, 3]) assert.equal(await use(n, networkOf(n)), 202)
  assert.equal(await use(1, full), 202)
  assert.equal(await use(4, networkOf(4)), 202)
  assert.deepEqual([await use(1, full), await use(2, full), await use(3, full), await use(4, full)], [202, 429, 202, 202])
  for (let n = 5; n <= 10_001; n++) {
    give(n)
    await use(n, networkOf(n))
  }
  assert.equal(await use(1, full), 202, 'all 10,000 fit')
  give(10_002)
  await use(10_002, networkOf(10_002))
  assert.deepEqual([await use(1, full), await use(3, full), await use(4, full), await use(10_002, full)], [202, 429, 202, 202])
})

test('two slow bodies of one app leave room for another app of the same person', async t => {
  const { app, give, use } = await signingIn(t)
  const { person } = give(1)
  give(2, person)
  let opened = 0
  const slow = Array.from({ length: 4 }, async () => (await app.request('/mcp', { method: 'POST', headers: { host: NAME, authorization: `Bearer ${tokenOf(1)}`, 'content-length': '9' }, body: new ReadableStream({ pull: () => { opened++; return new Promise(() => {}) } }, { highWaterMark: 0 }), duplex: 'half' } as RequestInit)).status)
  await waitFor('two bodies on their way', () => opened === 2)
  assert.equal(await use(2, networkOf(2)), 202)
  assert.equal(opened, 2)
  assert.deepEqual([...new Set(await Promise.all(slow))].filter(status => status !== 429), [408])
})

test('an app takes only its own 600 calls of a minute, and a token is remembered only when its person still has calls left', async t => {
  const { platform, give, use, fill, looked } = await signingIn(t)
  const { person } = give(1)
  give(2, person)
  give(3, person)
  for (let n = 0; n < 600; n++) await use(1, networkOf(1))
  assert.equal(looked(), 600)
  assert.equal(await use(1, networkOf(1)), 429)
  assert.equal(looked(), 600, 'a known connection past its limit is refused before a look-up')
  for (let n = 0; n < 600; n++) assert.equal(await use(2, networkOf(2)), 202, 'another app of the same person')
  assert.equal(await use(3, networkOf(3)), 429)
  platform.clock.advance(60_000)
  await fill(networkOf(9))
  assert.deepEqual([await use(1, networkOf(9)), await use(2, networkOf(9)), await use(3, networkOf(9))], [202, 202, 429])
})

test('four look-ups of one network and eight of all run at once, and the others wait their turn', async t => {
  const gate = Promise.withResolvers<void>()
  const looked: number[] = []
  const { use, give } = await signingIn(t, async n => {
    looked.push(n)
    await gate.promise
  })
  give(30)
  const answers = [...Array.from({ length: 10 }, (_, n) => use(n, networkOf(1))), ...Array.from({ length: 6 }, (_, n) => use(10 + n, networkOf(2))), use(30, networkOf(3))]
  await settled()
  assert.deepEqual(looked, [0, 1, 2, 3, 10, 11, 12, 13])
  gate.resolve()
  assert.deepEqual(await Promise.all(answers), [...Array<number>(16).fill(401), 202])
})

test('a request that is answered while its body waits for a place takes none when its turn comes', async t => {
  const { app, give, use } = await signingIn(t)
  give(1)
  let opened = 0
  const slow = () => app.request('/mcp', { method: 'POST', headers: { host: NAME, 'x-real-ip': networkOf(1), authorization: `Bearer ${tokenOf(1)}`, 'content-length': '9' }, body: new ReadableStream({ pull: () => { opened++; return new Promise(() => {}) } }, { highWaterMark: 0 }), duplex: 'half' } as RequestInit)
  const early = () => app.request('/mcp', { method: 'POST', headers: { host: NAME, 'x-real-ip': networkOf(1), authorization: `Bearer ${tokenOf(1)}`, 'mcp-early': '1' }, body: '{}' })
  const first = Array.from({ length: 2 }, slow)
  await waitFor('two bodies on their way', () => opened === 2)
  await new Promise(resolve => setTimeout(resolve, 1000))
  assert.deepEqual((await Promise.all(Array.from({ length: 4 }, early))).map(({ status }) => status), [202, 202, 202, 202])
  assert.deepEqual((await Promise.all(first)).map(({ status }) => status), [408, 408])
  await settled()
  assert.equal(await use(1, networkOf(1)), 202)
})
