import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { serverSnapshot, workspaceAt } from './snapshot.mjs'
import { createDriver } from './driver.mjs'
import { parseStep } from './steps.mjs'
import { cookieHeader } from './session.mjs'

const SECRET = `fake-session-${process.pid}-snapshot`

const listen = async handler => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ path: req.url, cookie: req.headers.cookie ?? null, ...(req.headers['x-legan-workspace'] && { workspace: req.headers['x-legan-workspace'] }) })
    handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise(done => server.close(done)) }
}

test('the snapshot is read from the site origin with the session, its tag and live records only', async t => {
  const site = await listen((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ records: [
    { collection: 'issues', id: 'a', rev: 2, deleted: false, data: { title: 'Kept' }, extra: 1 },
    { collection: 'issues', id: 'b', rev: 3, deleted: true, data: { title: 'Gone' } },
  ] })))
  t.after(site.close)
  const rows = await serverSnapshot(`${site.origin}/s/work?x=1`, SECRET)
  assert.deepEqual(rows, [{ collection: 'issues', id: 'a', rev: 2, data: { title: 'Kept' } }])
  assert.deepEqual(site.seen, [{ path: '/api/sync/snapshot', cookie: cookieHeader(SECRET) }])
})

test('a redirect to another origin is not followed and the cookie never reaches it', async t => {
  const elsewhere = await listen((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"records":[]}'))
  const site = await listen((req, res) => res.writeHead(302, { location: `${elsewhere.origin}/api/sync/snapshot` }).end())
  t.after(site.close)
  t.after(elsewhere.close)
  assert.deepEqual(await serverSnapshot(site.origin, SECRET), { status: 302 })
  assert.equal(site.seen.length, 1)
  assert.deepEqual(elsewhere.seen, [])
})

test('with no session it sends no cookie and returns the refusal status', async t => {
  const site = await listen((req, res) => res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"code":"unauthenticated"}}'))
  t.after(site.close)
  assert.deepEqual(await serverSnapshot(site.origin, null), { status: 401 })
  assert.deepEqual(site.seen, [{ path: '/api/sync/snapshot', cookie: null }])
})

const OWN = { id: 'acct_own', slug: 'own', oldSlugs: ['before'], own: true }
const JOINED = { id: 'acct_joined', slug: 'joined' }

const shared = (t, start) => {
  const state = { places: start }
  const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  return listen((req, res) => {
    if (req.url === '/api/auth/workspaces') return state.places ? json(res, 200, { person: OWN.id, workspaces: state.places }) : json(res, 404, {})
    const named = req.headers['x-legan-workspace']
    if (!named && state.places?.length > 1) return json(res, 409, { error: { code: 'workspace_needed' } })
    if (named && !state.places.some(place => place.id === named)) return json(res, 404, {})
    json(res, 200, { records: [{ collection: 'documents', id: 'd', rev: 1, data: { title: named === JOINED.id ? 'Joined notes' : 'Own notes' } }] })
  }).then(site => {
    t.after(site.close)
    return Object.assign(site, { state })
  })
}

test('the workspace of a page is found by its address among several, by an earlier address too', async t => {
  const site = await shared(t, [OWN, JOINED])
  const at = (path, origin = site.origin) => workspaceAt(site.origin, SECRET, `${origin}${path}`)
  assert.equal(await at('/joined/documents?tab=recent'), JOINED.id)
  assert.equal(await at('/own/workspace'), OWN.id)
  assert.equal(await at('/before/workspace'), OWN.id)
  assert.equal(await at('/elsewhere/workspace'), null)
  assert.ok(site.seen.every(call => call.path === '/api/auth/workspaces' && call.cookie === cookieHeader(SECRET)))
  const asked = site.seen.length
  assert.equal(await at('/joined/documents', 'http://localhost:1'), null)
  assert.equal(await at('/'), null)
  assert.equal(await workspaceAt(site.origin, null, `${site.origin}/joined`), null)
  assert.equal(await workspaceAt(site.origin, SECRET, null), null)
  assert.equal(site.seen.length, asked)
})

test('one workspace, a server without the list and an unreadable answer name no workspace', async t => {
  for (const places of [[OWN], [], null]) {
    const site = await shared(t, places)
    assert.equal(await workspaceAt(site.origin, SECRET, `${site.origin}/own/workspace`), null)
  }
  const page = await listen((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>'))
  t.after(page.close)
  assert.equal(await workspaceAt(page.origin, SECRET, `${page.origin}/own`), null)
  assert.equal(await workspaceAt('http://127.0.0.1:9', SECRET, 'http://127.0.0.1:9/own'), null)
})

const driverAt = (site, path) => {
  const tab = { path, link: null }
  const page = {
    log: { calls: [], errors: [], failed: [] },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    session: async () => SECRET,
    js: async expression => {
      if (/^location\.(href|origin \+ location\.pathname)/.test(expression)) return `${site.origin}${tab.path}`
      throw new Error(`the page cannot run ${expression.slice(0, 40)}`)
    },
  }
  return { tab, driver: createDriver({ page, site: site.origin, account: {}, live: true, timeout: 200 }) }
}

test('a server step reads the workspace that the tab shows', async t => {
  const site = await shared(t, [OWN, JOINED])
  const { tab, driver } = driverAt(site, '/joined/documents')
  const run = line => driver.run(parseStep(line))
  await run('server documents has Joined notes')
  await run('server documents has no Own notes')
  assert.ok(site.seen.filter(call => call.path === '/api/sync/snapshot').every(call => call.workspace === JOINED.id))
  tab.path = '/own/documents'
  await run('server documents has Own notes')
  assert.equal(site.seen.at(-1).workspace, OWN.id)
  tab.path = '/elsewhere/documents'
  await assert.rejects(run('server documents has no Own notes'), /answered 409/)
})

test('a server step for a person with one workspace asks for the snapshot by the session alone', async t => {
  for (const places of [[OWN], null]) {
    const site = await shared(t, places)
    await driverAt(site, '/own/documents').driver.run(parseStep('server documents has Own notes'))
    assert.deepEqual(site.seen.filter(call => call.path === '/api/sync/snapshot'), [{ path: '/api/sync/snapshot', cookie: cookieHeader(SECRET) }])
  }
})

test('server-refuses passes on a 404 for the workspace of the link, and only after the drive has read it', async t => {
  const site = await shared(t, [OWN, JOINED])
  const { tab, driver } = driverAt(site, '/joined/workspace')
  const run = line => driver.run(parseStep(line))
  await assert.rejects(run('server-refuses {link}'), /no link yet/)
  await run('copy-link')
  await assert.rejects(run('server-refuses {link}'), /put a server step on one of its pages first/)
  await run('server documents has Joined notes')
  await assert.rejects(run('server-refuses {link}'), /it answered 200/)
  site.state.places = [OWN]
  tab.path = '/own/workspace'
  assert.deepEqual(await run('server-refuses {link}'), { picked: 'the server answered 404' })
  assert.equal(site.seen.at(-1).workspace, JOINED.id)
})
