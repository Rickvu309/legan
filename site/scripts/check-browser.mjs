import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { findChrome } from '../../app/scripts/chrome.mjs'
import worker from '../worker/index.js'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(site, 'dist')
const axeSource = readFileSync(join(site, 'node_modules/axe-core/axe.min.js'), 'utf8')
const WIDTHS = [320, 390, 768, 1440, 1920]
const types = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain' }

const ASSETS = {
  async fetch(input) {
    const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
    const candidates = path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html']
    for (const candidate of candidates) {
      const file = join(dist, normalize(candidate))
      if (file.startsWith(dist) && existsSync(file) && extname(file)) {
        return new Response(readFileSync(file), { headers: { 'content-type': types[extname(file)] || 'application/octet-stream' } })
      }
    }
    return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': types['.html'] } })
  },
}

const server = createServer(async (req, res) => {
  const request = new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers: req.headers })
  const response = await worker.fetch(request, { ASSETS, BACKEND_ORIGIN: '' })
  res.writeHead(response.status, Object.fromEntries(response.headers))
  if (response.body) Readable.fromWeb(response.body).pipe(res)
  else res.end()
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://127.0.0.1:${server.address().port}`

const failures = []
const fail = (where, message) => failures.push(`${where}: ${message}`)

const cdp = await launch()
try {
  for (const width of WIDTHS) await checkLanding(width)
  await checkReducedMotion()
  await checkProductRoute()
  await checkApi()
} finally {
  await cdp.close()
  server.close()
}

if (failures.length) {
  console.error(`\n${failures.length} site check failure(s):\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log(`Site checks passed at ${WIDTHS.join(', ')} px.`)

async function checkLanding(width) {
  const where = `/ at ${width}px`
  await cdp.open(origin + '/', { width, height: 900 })
  const result = await cdp.evaluate(`(async () => {
    await document.fonts.ready
    await new Promise(ok => setTimeout(ok, 400))
    let shift = 0
    new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) shift += e.value })
      .observe({ type: 'layout-shift', buffered: true })
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    const actions = [...document.querySelectorAll('a')].filter(a => /^(Get started|Log in)$/.test(a.textContent.trim()))
    return {
      scroll: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
      shift,
      font: document.fonts.check('500 16px "Inter Variable"') && [...document.fonts].some(f => f.family === 'Inter Variable' && f.status === 'loaded'),
      bodyFont: getComputedStyle(document.body).fontFamily,
      primary: [...document.querySelectorAll('[data-primary]')].map(a => new URL(a.href).pathname),
      actions: actions.map(a => [a.textContent.trim(), new URL(a.href).pathname]),
      h1: document.querySelectorAll('h1').length,
    }
  })()`)
  if (result.scroll > result.view) fail(where, `scrolls horizontally (${result.scroll} > ${result.view})`)
  if (result.shift > 0.001) fail(where, `layout shift ${result.shift.toFixed(4)} on load`)
  if (!result.font || !result.bodyFont.startsWith('"Inter Variable"')) fail(where, 'Inter Variable did not load')
  if (!result.primary.length || result.primary.some(p => p !== '/login')) fail(where, `primary action leads to ${result.primary.join(', ') || 'nothing'}`)
  for (const [label, path] of result.actions) if (path !== '/login') fail(where, `${label} leads to ${path}`)
  if (result.h1 !== 1) fail(where, `expected one h1, found ${result.h1}`)
  if (width === 390 || width === 1440) await axe(where)
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkReducedMotion() {
  const where = '/ with reduced motion'
  await cdp.open(origin + '/', { width: 390, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
  const running = await cdp.evaluate(`document.getAnimations()
    .filter(a => a.timeline instanceof DocumentTimeline && a.playState === 'running')
    .map(a => a.animationName || a.constructor.name)`)
  if (running.length) fail(where, `animations still run: ${running.join(', ')}`)
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkProductRoute() {
  for (const path of ['/login', '/app/projects']) {
    const where = path
    await cdp.open(origin + path, { width: 390, height: 900 })
    const page = await cdp.evaluate(`({ h1: document.querySelector('h1')?.textContent, home: [...document.links].some(a => new URL(a.href).pathname === '/'),
      scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth })`)
    if (!/opening soon/i.test(page.h1 || '')) fail(where, `shows "${page.h1}" instead of the sign-in placeholder`)
    if (!page.home) fail(where, 'has no link back home')
    if (page.scroll > page.view) fail(where, 'scrolls horizontally')
    if (path === '/login') await axe(where)
    for (const error of cdp.takeErrors()) fail(where, error)
  }
}

async function checkApi() {
  const res = await fetch(origin + '/api/health')
  const body = await res.json().catch(() => null)
  if (res.status !== 503 || body?.error?.code !== 'backend_unavailable') fail('/api/health', `answered ${res.status} ${JSON.stringify(body)}`)
  const missing = await fetch(origin + '/no-such-page')
  if (missing.status !== 404) fail('/no-such-page', `answered ${missing.status}`)
}

async function axe(where) {
  await cdp.evaluate(axeSource)
  const violations = await cdp.evaluate(`axe.run(document, { resultTypes: ['violations'] })
    .then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => v.id + ': ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')))`)
  for (const v of violations) fail(where, 'axe ' + v)
}

async function launch() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-site-'))
  const proc = spawn(findChrome(), ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const wsUrl = await new Promise((ok, bad) => {
    let buf = ''
    const onData = d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) }
    proc.stderr.on('data', onData)
    proc.stdout.on('data', onData)
    proc.once('exit', code => bad(new Error(`Chromium exited early (${code})`)))
    setTimeout(() => bad(new Error('Chromium did not open a debugging port')), 15000)
  })
  const base = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '')
  const target = (await (await fetch(base + '/json/list')).json()).find(t => t.type === 'page')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok, bad) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', bad, { once: true }) })

  let seq = 0
  const pending = new Map()
  const errors = []
  const waiters = []
  ws.addEventListener('message', event => {
    const m = JSON.parse(event.data)
    if (m.id && pending.has(m.id)) {
      const { ok, bad } = pending.get(m.id)
      pending.delete(m.id)
      return m.error ? bad(new Error(m.error.message)) : ok(m.result)
    }
    if (m.method === 'Page.loadEventFired') waiters.splice(0).forEach(ok => ok())
    if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0])
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + (m.params.entry.url ? ' ' + m.params.entry.url : ''))
  })
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const id = ++seq
    pending.set(id, { ok, bad })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')

  return {
    async open(url, { width, height }, features = []) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await send('Emulation.setEmulatedMedia', { features })
      const loaded = new Promise(ok => waiters.push(ok))
      await send('Page.navigate', { url })
      await loaded
    },
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result?.value
    },
    takeErrors: () => [...new Set(errors.splice(0))],
    async close() {
      try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
      ws.close()
      if (proc.exitCode == null && proc.signalCode == null) await new Promise(ok => { proc.once('exit', ok); setTimeout(() => { proc.kill('SIGKILL'); ok() }, 2000) })
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 })
    },
  }
}
