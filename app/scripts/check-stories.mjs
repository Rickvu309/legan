// Renders every Storybook story in a real headless browser over CDP and fails on render errors or failing play() tests.
//   npm run test:stories   (builds Storybook first)
import { createServer } from 'node:http'
import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { extname, join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'

const root = resolve(process.argv[2] || 'storybook-static')
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png',
}

function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME
  const cache = join(homedir(), '.cache', 'ms-playwright')
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).sort().reverse()) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell', 'chrome-linux64/chrome']) {
        const p = join(cache, dir, rel)
        if (existsSync(p)) return p
      }
    }
  }
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(p)) return p
  }
  throw new Error('No headless Chromium binary found; set CHROME=/path/to/chrome')
}

async function launchCdp() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-stories-'))
  const proc = spawn(findChrome(), [
    '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`, '--window-size=1440,900', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const wsUrl = await new Promise((ok, bad) => {
    let buf = ''
    const onD = d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) }
    proc.stderr.on('data', onD)
    proc.stdout.on('data', onD)
    proc.once('exit', c => bad(new Error(`chrome exited early (${c})`)))
    setTimeout(() => bad(new Error('chrome CDP timeout')), 15000)
  })
  const base = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '')
  const targets = await (await fetch(base + '/json/list')).json()
  const page = targets.find(t => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok, bad) => {
    ws.addEventListener('open', ok, { once: true })
    ws.addEventListener('error', bad, { once: true })
  })
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      const { ok, bad } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? bad(new Error(m.error.message)) : ok(m.result)
    }
  })
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const id = ++seq
    pending.set(id, { ok, bad })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const evalJS = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || r.exceptionDetails.exception?.description || 'eval failed')
    return r.result?.value
  }
  const close = async () => {
    try { await send('Browser.close') } catch {}
    try { ws.close() } catch {}
    setTimeout(() => { try { proc.kill('SIGKILL') } catch {} }, 1500).unref()
    rmSync(userDataDir, { recursive: true, force: true })
  }
  return { send, evalJS, close }
}

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(root, path === '/' ? 'index.html' : path)
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404); res.end()
  }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const port = server.address().port

const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
const stories = Object.values(index.entries).filter(e => e.type === 'story')

const probe = id => `new Promise(done => {
  const ch = window.__STORYBOOK_ADDONS_CHANNEL__, out = {}
  const finish = () => setTimeout(() => done(JSON.stringify(out)), 300)
  ch.on('storyThrewException', e => { out.error = String(e && (e.message || e)) })
  ch.on('storyErrored', e => { out.error = (e && (e.title + ': ' + e.description)) || 'errored' })
  ch.on('playFunctionThrewException', e => { out.play = String(e && (e.message || e)) })
  ch.on('storyRendered', finish)
  ch.emit('forceRemount', { storyId: ${JSON.stringify(id)} })
  setTimeout(() => { out.timeout = true; done(JSON.stringify(out)) }, 10000)
})`

const cdp = await launchCdp()
const failed = []
try {
  for (const s of stories) {
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/iframe.html?id=${s.id}&viewMode=story` })
    let r
    const deadline = Date.now() + 12000
    while (!r) {
      try {
        const ready = await cdp.evalJS(`new URLSearchParams(location.search).get('id') === ${JSON.stringify(s.id)} && !!window.__STORYBOOK_ADDONS_CHANNEL__`)
        if (ready) {
          r = JSON.parse(await cdp.evalJS(probe(s.id)))
          break
        }
      } catch (e) {
        if (Date.now() >= deadline) { r = { error: 'could not run: ' + e.message }; break }
      }
      if (Date.now() >= deadline) { r = { timeout: true }; break }
      await new Promise(ok => setTimeout(ok, 80))
    }
    if (r.error || r.play || r.timeout) failed.push({ id: s.id, ...r })
    process.stdout.write(r.error || r.play || r.timeout ? 'x' : '.')
  }
} finally {
  await cdp.close()
  server.close()
}
console.log(`\n${stories.length - failed.length}/${stories.length} stories passed`)
for (const f of failed) console.error(`  ${f.id}: ${f.error || f.play || 'timed out'}`)
process.exit(failed.length ? 1 : 0)
