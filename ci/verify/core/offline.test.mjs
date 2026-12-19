import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { driveSteps } from './drive.mjs'
import { createDriver } from './driver.mjs'
import { parseSteps } from './steps.mjs'

const SECRET = `fake-session-${process.pid}-offline`

const fakeSite = async () => {
  const seen = []
  const records = [{ collection: 'issues', id: 'i1', rev: 1, deleted: false, data: { title: 'Stock note' } }]
  const server = createServer((req, res) => {
    const signed = (req.headers.cookie ?? '').includes(`__Host-legan_session=${SECRET}`)
    seen.push({ path: req.url, signed })
    if (req.url === '/api/sync/snapshot' && signed) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ records }))
    if (req.url === '/api/sync/snapshot') return res.writeHead(401, { 'content-type': 'application/json' }).end(`{"error":"no session"}`)
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise(done => server.close(done)) }
}

const fakePage = (site, session = SECRET) => {
  const page = {
    online: true,
    networkCalls: [],
    widths: [],
    log: { calls: [], errors: [], failed: [], page: [] },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    quiet: async () => {},
    go: async () => {},
    close: async () => {},
    setSession: async () => {},
    session: async () => session,
    resize: async width => { page.widths.push(width) },
    network: async online => {
      page.networkCalls.push(online)
      page.online = online
    },
    js: async expression => {
      if (expression === 'location.origin') return site
      if (expression === 'navigator.onLine') return page.online
      throw new Error(`the fake page cannot run ${expression.slice(0, 40)}`)
    },
  }
  return page
}

const folder = () => mkdtempSync(join(tmpdir(), 'legan-offline-test-'))

const driverOn = (page, site) => createDriver({ page, site, dir: folder(), account: { slug: 's', session: SECRET }, control: null, live: true, timeout: 300 })

test('offline cuts the page network and reports navigator.onLine, and online gives it back', async () => {
  const page = fakePage('http://localhost')
  const driver = driverOn(page, 'http://localhost')
  const [offline, online] = parseSteps(['offline', 'online'])
  assert.deepEqual(await driver.run(offline), { online: false, picked: 'navigator.onLine is false' })
  assert.equal(page.online, false)
  await driver.run(online)
  assert.deepEqual(page.networkCalls, [false, true])
})

test('server and wait run steps still reach the server while the page is offline', async t => {
  const site = await fakeSite()
  t.after(site.close)
  const page = fakePage(site.origin)
  const driver = driverOn(page, site.origin)
  for (const step of parseSteps(['open /s', 'offline', 'server issues has Stock note', 'server new issues has no Stock note'])) await driver.run(step)
  assert.equal(page.online, false)
  assert.ok(site.seen.filter(s => s.path === '/api/sync/snapshot').length >= 3)
  assert.ok(site.seen.every(s => s.signed))
})

test('a failed check names the status and never the session', async t => {
  const site = await fakeSite()
  t.after(site.close)
  const driver = driverOn(fakePage(site.origin, 'not-the-session'), site.origin)
  const [step] = parseSteps(['server issues has Stock note'])
  await assert.rejects(driver.run(step), error => /answered 401/.test(error.message) && !error.message.includes(SECRET) && !String(error.stack).includes(SECRET))
})

const filesUnder = dir => readdirSync(dir, { recursive: true }).map(f => join(dir, f)).filter(f => statSync(f).isFile())

test('a drive that fails while offline ends online and writes the session into no file and no error', async t => {
  const site = await fakeSite()
  t.after(site.close)
  const root = folder()
  const dir = join(root, '01-drive')
  const page = fakePage(site.origin)
  const target = { run: null, live: true, site: site.origin, account: { slug: 's', session: SECRET }, save: () => {} }
  const steps = parseSteps(['open /s', 'offline', 'server issues has Stock note', 'server issues has Other note', 'online'])
  const lines = []
  const done = await driveSteps(target, steps, { dir, timeout: 300, say: line => lines.push(line), open: async () => page })
  assert.equal(done.passed, false)
  assert.deepEqual(done.results.map(r => r.ok), [true, true, true, false])
  assert.equal(page.networkCalls.at(-1), true, 'the drive put the page back online')
  assert.equal(page.online, true)
  const written = filesUnder(root)
  for (const name of ['steps.json', 'meta.json', 'report.json', 'network.jsonl', 'proof.md']) assert.ok(written.some(f => f.endsWith(name)), name)
  for (const file of written) assert.ok(!readFileSync(file, 'utf8').includes(SECRET), file)
  assert.ok(!lines.join('\n').includes(SECRET))
  assert.ok(site.seen.filter(s => s.path === '/api/sync/snapshot').every(s => s.signed))
})

test('a page that never went offline is not touched at the end', async () => {
  const page = fakePage('http://localhost')
  const target = { run: null, live: true, site: 'http://127.0.0.1:9', account: { slug: 's' }, save: () => {} }
  await driveSteps(target, parseSteps(['width 390']), { dir: join(folder(), '01-drive'), timeout: 300, open: async () => page })
  assert.deepEqual(page.networkCalls, [])
})
