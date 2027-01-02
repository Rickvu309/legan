import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type RequestOptions, type ServerResponse } from 'node:http'
import { createServer as createTlsServer, request as tlsRequest } from 'node:https'
import type { AddressInfo, LookupFunction } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { TLSSocket } from 'node:tls'
import { gzipSync } from 'node:zlib'
import { createLog, startModules, type Module } from '../../platform/index.ts'
import { fixedClock, NO_MIGRATIONS, testPlatform, waitFor } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { createDocuments } from './cimd.ts'
import { createParts, type Parts } from './parts.ts'
import { fetchPinned, type Net } from './pinnedNet.ts'

const HOST = 'agent.example.com'
const ID = `https://${HOST}/oauth/client.json`
const PUBLIC = '93.184.216.34'
const KIB = 1024
const FRESH_MS = 5 * 60_000
const CALLBACK = 'https://agent.example.com/callback'
const DOCUMENT = { client_id: ID, client_name: 'Agent', redirect_uris: [CALLBACK, 'http://localhost/callback'] }
const APP = { name: 'Agent', redirectUris: DOCUMENT.redirect_uris }

type Page = (res: ServerResponse, id: string) => unknown
type Names = readonly string[] | 'silent'

const json = (body: unknown): Page => res => res.end(JSON.stringify(body))
const isText = (text: string) => /\S/.test(text)
const own: Page = (res, id) => res.end(JSON.stringify({ ...DOCUMENT, client_id: id }))

async function setup(t: TestContext, page: Page = json(DOCUMENT), names: readonly Names[] = [[PUBLIC]]) {
  const reached: { id: string; address: string; headers: IncomingHttpHeaders }[] = []
  const resolved: string[] = []
  const logs: Record<string, unknown>[] = []
  const now = { page }
  const pinned: string[] = []
  const server = createServer((req, res) => {
    const id = `https://${req.headers.host}${req.url}`
    reached.push({ id, address: pinned.at(-1) ?? '', headers: req.headers })
    now.page(res, id)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const resolve: Net['resolve'] = async (host, signal) => {
    const found = names[Math.min(resolved.push(host), names.length) - 1] ?? []
    if (found !== 'silent') return found
    return new Promise((_, stop) => signal.addEventListener('abort', () => stop(signal.reason), { once: true }))
  }
  const again: LookupFunction = (host, _options, found) => void resolve(host, AbortSignal.timeout(1000)).then(([first = '']) => found(null, first, 4))
  const standIn = (url: URL, options: RequestOptions, answered: (res: IncomingMessage) => void) => {
    const lookup: LookupFunction = (_host, { all }, found) => (options.lookup ?? again)(url.hostname, {}, (error, address) => {
      pinned.push(String(address))
      if (error || !all) found(error, '127.0.0.1', 4)
      else found(null, [{ address: '127.0.0.1', family: 4 }])
    })
    return request({ ...options, lookup, protocol: 'http:', host: 'stand-in.invalid', port: (server.address() as AddressInfo).port, path: url.pathname, headers: { ...(options.headers as Record<string, string>), host: url.host } }, answered)
  }
  const net = { resolve, request: standIn as unknown as Net['request'] }
  const clock = fixedClock()
  const documents = createDocuments({ clock, log: createLog({ write: line => logs.push(JSON.parse(line) as Record<string, unknown>) }) }, isText, net)
  const whys = () => logs.map(({ why }) => why)
  const refuses = async (why: string, id = ID) => {
    assert.equal(await documents.read(id), null)
    const { event, host, why: told } = logs.at(-1) ?? {}
    assert.deepEqual([event, host, told], ['grants.app_document_refused', new URL(id).host, why])
  }
  return { server, reached, resolved, now, clock, net, documents, whys, refuses }
}

test('a document gives the name and the return addresses of its app, asked once at the address its name has', async t => {
  const { documents, reached, resolved } = await setup(t)
  assert.deepEqual(await documents.read(ID), APP)
  assert.deepEqual(resolved, [HOST])
  assert.deepEqual(reached, [{ id: ID, address: PUBLIC, headers: { accept: 'application/json', 'accept-encoding': 'identity', connection: 'close', host: HOST, 'user-agent': 'Legan/1' } }])
})

const NOT_PUBLIC = {
  private: ['10.0.0.5', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.168.1.1', '100.64.0.1', 'fc00::1', 'fd12:3456::1', 'fec0::1'],
  loopback: ['127.0.0.1', '127.255.255.254', '0.0.0.0', '::1', '::'],
  'link-local': ['169.254.169.254', '169.254.0.1', 'fe80::1', 'febf::1'],
  'IPv4 inside IPv6': ['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::ffff:93.184.216.34', '::ffff:0:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::7f00:1', '2002:7f00:1::', '2001:0:7f00:1::'],
  'multicast, reserved or documentation': ['192.88.99.1', '224.0.0.1', '255.255.255.255', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', 'ff02::1', '100::1', '2001:db8::1', '3fff::1'],
}

for (const [kind, addresses] of Object.entries(NOT_PUBLIC)) {
  test(`a name with an address that is ${kind} is refused and never reached`, async t => {
    for (const address of addresses) {
      const { refuses, reached } = await setup(t, json(DOCUMENT), [[address]])
      await refuses('private')
      assert.equal(reached.length, 0, address)
    }
  })
}

test('one address that is not public among public ones refuses the name', async t => {
  for (const names of [[PUBLIC, '10.0.0.5'], ['2606:2800:220:1::1', PUBLIC, 'fd00::1']]) {
    const { refuses, reached } = await setup(t, json(DOCUMENT), [names])
    await refuses('private')
    assert.equal(reached.length, 0)
  }
})

test('an address written in place of the name is checked too', async t => {
  const { refuses, reached, resolved } = await setup(t)
  for (const host of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '[::1]', '[fd00::1]', '[::ffff:7f00:1]']) await refuses('private', `https://${host}/client.json`)
  assert.deepEqual([reached, resolved], [[], []])
})

test('a name that changes its address after the check is still asked at the address that was checked', async t => {
  const { documents, reached, resolved } = await setup(t, json(DOCUMENT), [[PUBLIC], ['127.0.0.1']])
  assert.deepEqual(await documents.read(ID), APP)
  assert.deepEqual([resolved, reached.map(({ address }) => address)], [[HOST], [PUBLIC]])
})

test('a redirect is not followed, and an answer other than 200 is refused', async t => {
  for (const status of [301, 302, 303, 307, 308, 201, 204, 404, 500]) {
    const { refuses, reached } = await setup(t, res => res.writeHead(status, { location: `https://${HOST}/other.json` }).end(status === 204 ? '' : JSON.stringify(DOCUMENT)))
    await refuses('status')
    assert.equal(reached.length, 1, String(status))
  }
})

const padded = (bytes: number) => JSON.stringify(DOCUMENT).padEnd(bytes)

test('a document of 64 KB is read and one byte more is refused, said or not', async t => {
  for (const isSaid of [true, false]) {
    const sized = (bytes: number): Page => res => {
      if (isSaid) res.setHeader('content-length', bytes)
      else res.write(' ')
      res.end(padded(isSaid ? bytes : bytes - 1))
    }
    assert.deepEqual(await (await setup(t, sized(64 * KIB))).documents.read(ID), APP)
    await (await setup(t, sized(64 * KIB + 1))).refuses('size')
  }
})

test('an answer without an end is left as soon as it is too large', async t => {
  let sent = 0
  const { refuses } = await setup(t, res => {
    const more = () => {
      while (!res.destroyed && sent < 500_000 * KIB) {
        sent += 16 * KIB
        if (!res.write(Buffer.alloc(16 * KIB, 0x20))) return void res.once('drain', more)
      }
    }
    more()
  })
  await refuses('size')
  assert.ok(sent < 50_000 * KIB, `${sent} bytes were sent`)
})

test('a compressed answer is not unpacked, however large it would become', async t => {
  const packed = gzipSync(padded(20_000 * KIB))
  assert.ok(packed.length < 64 * KIB)
  await (await setup(t, res => res.setHeader('content-encoding', 'gzip').end(packed))).refuses('document')
  await (await setup(t, res => res.setHeader('content-encoding', 'gzip').end(gzipSync(JSON.stringify(DOCUMENT))))).refuses('document')
})

const drops: Page = res => {
  const timer = setInterval(() => res.write(' '), 100)
  res.once('close', () => clearInterval(timer))
}

test('nothing takes longer than 5 seconds: a silent name, a silent server, silence after the headers, or a body in drops', async t => {
  const slow = await Promise.all([setup(t, json(DOCUMENT), ['silent']), setup(t, () => {}), setup(t, res => res.flushHeaders()), setup(t, drops)])
  const start = performance.now()
  await Promise.all(slow.map(async ({ refuses }) => {
    await refuses('late')
    const took = performance.now() - start
    assert.ok(took > 4900 && took < 7000, `${took} ms`)
  }))
  assert.deepEqual(slow.map(({ reached }) => reached.length), [0, 1, 1, 1])
  for (const { server } of slow) await waitFor('the connection to close', () => new Promise<boolean>(resolve => server.getConnections((_, open) => resolve(open === 0))))
})

test('a name nobody has, a connection that breaks and an answer that stops halfway are refused', async t => {
  await (await setup(t, json(DOCUMENT), [[]])).refuses('unreachable')
  await (await setup(t, res => res.destroy())).refuses('unreachable')
  await (await setup(t, res => {
    res.setHeader('content-length', 5000)
    res.write(JSON.stringify(DOCUMENT), () => res.destroy())
  })).refuses('unreachable')
})

const switching: Page = res => res.socket?.write('HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: other\r\n\r\n')

test('a server that changes the protocol or closes without an answer gives its place back', async t => {
  const { documents, now, whys } = await setup(t, switching)
  const many = () => Promise.all(Array.from({ length: 20 }, (_, n) => documents.read(`https://${HOST}/${n}.json`)))
  const start = performance.now()
  assert.deepEqual(await many(), Array.from({ length: 20 }, () => null))
  now.page = res => res.socket?.end()
  assert.deepEqual(await many(), Array.from({ length: 20 }, () => null))
  assert.ok(performance.now() - start < 4000)
  assert.deepEqual([...new Set(whys())], ['unreachable'])
  now.page = json(DOCUMENT)
  assert.deepEqual(await documents.read(ID), APP)
})

const deaf = { on: () => deaf, end: () => deaf }

test('the time limit ends the wait itself, also when a request tells nothing and does not stop', { timeout: 10_000 }, async () => {
  const net = { resolve: async () => [PUBLIC], request: (() => deaf) as unknown as Net['request'] }
  assert.equal(await fetchPinned(new URL(ID), { accept: 'application/json', waitMs: 50, maxBytes: 1 }, net), 'late')
})

test('a refused answer that goes on is left', async t => {
  const { refuses, server } = await setup(t, res => res.writeHead(404).write('a'))
  await refuses('status')
  await waitFor('the connection to close', () => new Promise<boolean>(resolve => server.getConnections((_, open) => resolve(open === 0))))
})

const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe' })

function authority(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-authority-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = (name: string) => join(dir, name)
  const newKey = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes']
  openssl('req', '-x509', ...newKey, '-keyout', at('ca.key'), '-out', at('ca.pem'), '-subj', '/CN=Stand-in authority', '-days', '2')
  const certificate = (host: string, days: number) => {
    openssl('req', ...newKey, '-keyout', at('site.key'), '-out', at('site.csr'), '-subj', '/CN=Stand-in site')
    writeFileSync(at('names'), `subjectAltName=DNS:${host}`)
    openssl('x509', '-req', '-in', at('site.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-extfile', at('names'), '-days', String(days), '-out', at('site.pem'))
    return { key: readFileSync(at('site.key')), cert: readFileSync(at('site.pem')) }
  }
  return { ca: readFileSync(at('ca.pem')), certificate }
}

const toThisComputer: LookupFunction = (_host, { all }, found) => (all ? found(null, [{ address: '127.0.0.1', family: 4 }]) : found(null, '127.0.0.1', 4))

test('a site is read only with a certificate for its own name, in its time and from an authority that is trusted', async t => {
  const { ca, certificate } = authority(t)
  const asked: unknown[] = []
  const read = async (served: { key: Buffer; cert: Buffer }, trusted: Buffer | undefined) => {
    const server = createTlsServer(served, (req, res) => {
      asked.push((req.socket as TLSSocket).servername)
      res.end('{}')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const standIn = (url: URL, options: RequestOptions, answered: (res: IncomingMessage) => void) => {
      return tlsRequest(url, { ...options, lookup: toThisComputer, port, ...(trusted && { ca: trusted }) }, answered)
    }
    try {
      const answer = await fetchPinned(new URL(ID), { accept: 'application/json', waitMs: 5000, maxBytes: 10 }, { resolve: async () => [PUBLIC], request: standIn as unknown as Net['request'] })
      return String(answer)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  }
  assert.equal(await read(certificate(HOST, 2), ca), '{}')
  assert.equal(await read(certificate('other.example.com', 2), ca), 'unreachable')
  assert.equal(await read(certificate(HOST, -1), ca), 'unreachable')
  assert.equal(await read(certificate(HOST, 2), undefined), 'unreachable')
  assert.deepEqual(asked, [HOST])
})

test('many who ask for one document at once cause one request, and at most 20 documents are fetched at once', async t => {
  const held: (() => void)[] = []
  const { documents, reached } = await setup(t, (res, id) => held.push(() => own(res, id)))
  const same = Array.from({ length: 50 }, () => documents.read(ID))
  const others = Array.from({ length: 24 }, (_, n) => documents.read(`https://${HOST}/${n}.json`))
  await waitFor('20 requests', () => held.length === 20)
  assert.deepEqual(await Promise.all(others.slice(19)), Array.from({ length: 5 }, () => 'busy'))
  assert.equal(reached.length, 20)
  for (const answer of held) answer()
  assert.deepEqual(await Promise.all(same), Array.from({ length: 50 }, () => APP))
  assert.deepEqual(await Promise.all(others.slice(0, 19)), Array.from({ length: 19 }, () => APP))
  const next = documents.read(`https://${HOST}/23.json`)
  await waitFor('the next request', () => held.length === 21)
  held.at(-1)?.()
  assert.deepEqual(await next, APP)
})

test('a document is kept for 5 minutes and then asked for again, and a failure is not kept', async t => {
  const { documents, reached, now, clock, refuses } = await setup(t)
  await documents.read(ID)
  now.page = json({ ...DOCUMENT, client_name: 'Renamed' })
  clock.advance(FRESH_MS - 1)
  assert.deepEqual(await documents.read(ID), APP)
  assert.equal(reached.length, 1)
  clock.advance(1)
  assert.deepEqual(await documents.read(ID), { ...APP, name: 'Renamed' })
  clock.advance(FRESH_MS)
  now.page = res => res.writeHead(503).end()
  await refuses('status')
  await refuses('status')
  assert.equal(reached.length, 4)
})

test('at most 200 documents are kept, and the oldest goes first', async t => {
  const { documents, reached } = await setup(t, own)
  const read = async (from: number, to: number) => {
    const before = reached.length
    for (let n = from; n <= to; n++) assert.deepEqual(await documents.read(`https://${HOST}/${n}.json`), APP)
    return reached.length - before
  }
  assert.equal(await read(0, 200), 201)
  assert.equal(await read(1, 200), 0)
  assert.equal(await read(0, 0), 1)
})

test('only a whole https address with a path and nothing more names a document', async t => {
  const { documents, resolved } = await setup(t)
  const wrong = ['http://agent.example.com/client.json', 'https://agent.example.com', 'https://agent.example.com/', 'https://user@agent.example.com/client.json', 'https://user:secret@agent.example.com/client.json', 'https://agent.example.com:8443/client.json', 'https://agent.example.com:443/client.json', `${ID}?v=1`, `${ID}?`, `${ID}#top`, `${ID}#`, 'https://agent.example.com/a/../client.json', 'https://agent.example.com/%2e%2e/client.json', 'https://AGENT.example.com/client.json', 'https://2130706433/client.json', 'https://0x7f.1/client.json', 'https:agent.example.com/client.json', `https://agent.example.com/${'a'.repeat(2048)}`, 'nothing', '']
  for (const id of wrong) assert.equal(await documents.read(id), null, id)
  assert.deepEqual(resolved, [])
})

test('a document has to name its own address, an app, a way to sign in without a secret and a return address', async t => {
  const wrong: Record<string, unknown> = {
    'another address': { ...DOCUMENT, client_id: `https://${HOST}/oauth/other.json` },
    'no address': { ...DOCUMENT, client_id: undefined },
    'no name': { ...DOCUMENT, client_name: undefined },
    'an invisible name': { ...DOCUMENT, client_name: '\u202e\u2066' },
    'a secret': { ...DOCUMENT, client_secret: 'made-up' },
    'a secret that ends': { ...DOCUMENT, client_secret_expires_at: 0 },
    'a sign-in with a secret': { ...DOCUMENT, token_endpoint_auth_method: 'client_secret_basic' },
    'a sign-in with a key': { ...DOCUMENT, token_endpoint_auth_methods_supported: ['private_key_jwt'] },
    'no code grant': { ...DOCUMENT, grant_types: ['client_credentials'] },
    'no code answer': { ...DOCUMENT, response_types: ['token'] },
    'no return address': { ...DOCUMENT, redirect_uris: [] },
    'only bad return addresses': { ...DOCUMENT, redirect_uris: ['http://agent.example.com/cb'] },
    'a list': [DOCUMENT],
    'a text': 'document',
  }
  for (const [what, body] of Object.entries(wrong)) {
    const { documents, whys } = await setup(t, json(body))
    assert.deepEqual([await documents.read(ID), whys()], [null, ['document']], what)
  }
  await (await setup(t, res => res.end('<html></html>'))).refuses('document')
})

test('the name in a document has to be one that can be seen, by the rule for the names of workspaces', async t => {
  const { net, now, reached } = await setup(t, json({ ...DOCUMENT, client_name: '\u3164' }))
  const platform = await testPlatform()
  t.after(() => platform.close())
  const made: { parts?: Parts } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      made.parts = createParts({ platform, identity: use(identity), records: use(workspace) }, net)
      return {}
    },
  }
  startModules([identity, workspace, probe], platform)
  assert.equal(await made.parts?.apps.known(ID, CALLBACK), 'unknown_app')
  now.page = json({ ...DOCUMENT, client_name: 'My\u3164 agent' })
  assert.deepEqual(await made.parts?.apps.known(ID, CALLBACK), { agent: 'My agent' })
  assert.equal(reached.length, 2)
})

test('a document that prefers a key but also signs in without one is read, and its bad return addresses are dropped', async t => {
  const { documents } = await setup(t, json({
    ...DOCUMENT,
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
    response_types: ['code'],
    redirect_uris: ['javascript:alert(1)', CALLBACK],
  }))
  assert.deepEqual(await documents.read(ID), { name: 'Agent', redirectUris: [CALLBACK] })
})

const askOutside = () => fetchPinned(new URL(ID), { accept: 'application/json', waitMs: 100, maxBytes: 1 })
const nobody = () => Promise.reject(new Error('no such name'))

test('outside a test the name is asked in both families, one private answer is enough to refuse it, and the wait ends the question', async t => {
  const answers: { four: () => Promise<string[]>; six: () => Promise<string[]> } = { four: async () => [PUBLIC], six: async () => ['fd00::1'] }
  t.mock.method(Resolver.prototype, 'resolve4', () => answers.four())
  t.mock.method(Resolver.prototype, 'resolve6', () => answers.six())
  assert.equal(await askOutside(), 'private')
  answers.four = nobody
  assert.equal(await askOutside(), 'private')
  answers.six = nobody
  assert.equal(await askOutside(), 'unreachable')
  const silent = Promise.withResolvers<string[]>()
  answers.four = () => silent.promise
  t.mock.method(Resolver.prototype, 'cancel', () => silent.reject(new Error('cancelled')))
  assert.equal(await askOutside(), 'late')
})
