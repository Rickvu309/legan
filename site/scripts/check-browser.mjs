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
const APP_READY = `!!document.querySelector('#root .rail-ws') && location.hash.startsWith('#/')`
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain' }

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

let backendOrigin = ''
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks)
  const request = new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers: req.headers, body })
  const response = await worker.fetch(request, { ASSETS, BACKEND_ORIGIN: backendOrigin })
  res.writeHead(response.status, Object.fromEntries(response.headers))
  if (response.body) Readable.fromWeb(response.body).pipe(res)
  else res.end()
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://127.0.0.1:${server.address().port}`

const backend = await startBackend()

const failures = []
const fail = (where, message) => failures.push(`${where}: ${message}`)

const cdp = await launch()
try {
  for (const width of WIDTHS) await checkLanding(width)
  await checkReducedMotion()
  await checkSignIn()
  await checkApi()
} finally {
  await cdp.close()
  server.close()
  backend.close()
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

async function startBackend() {
  const sessions = new Set()
  const sent = []
  const signOuts = []
  const records = new Map()
  const streams = new Set()
  let seq = 0
  const changeEvent = change => `event: change\ndata: ${JSON.stringify(change)}\n\n`
  const mutate = m => {
    const key = m.collection + '/' + m.id
    const row = records.get(key)
    const rev = row?.rev ?? 0
    if (m.baseRev !== undefined && m.baseRev !== rev) return { mutationId: m.mutationId, status: 'conflict', record: row ? { collection: m.collection, id: m.id, ...row } : null }
    const data = m.op === 'delete' ? null : m.op === 'patch' ? { ...row?.data, ...m.data } : m.data
    const next = { data, rev: rev + 1, deleted: m.op === 'delete' }
    records.set(key, next)
    const change = { seq: ++seq, collection: m.collection, id: m.id, op: m.op, ...next, origin: 'browser', mutationId: m.mutationId }
    for (const stream of streams) stream.write(changeEvent(change))
    return { mutationId: m.mutationId, status: 'applied', seq, record: { collection: m.collection, id: m.id, ...next } }
  }
  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(body === null ? undefined : JSON.stringify(body))
  }
  const refuse = (res, status, code, headers) => json(res, status, { error: { code, message: code } }, headers)
  const stub = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : {}
    const session = /(?:^|; )stub_session=(\w+)/.exec(req.headers.cookie || '')?.[1]
    const signedIn = account => {
      const id = 's' + Math.random().toString(36).slice(2)
      sessions.add(id)
      res.setHeader('set-cookie', `stub_session=${id}; Path=/; HttpOnly; SameSite=Lax`)
      json(res, 200, { account: { id: 'acct_1', email: account } })
    }
    if (req.method === 'POST' && req.headers.origin !== origin) return refuse(res, 403, 'origin_refused')
    if (req.url === '/api/auth/start') {
      sent.push(body.email)
      if (body.email === 'limited@example.com') return refuse(res, 429, 'auth_rate_limited', { 'retry-after': '42' })
      if (body.email === 'down@example.com') return refuse(res, 503, 'mail_failed')
      return json(res, 204, null)
    }
    if (req.url === '/api/auth/verify') {
      if (body.token === 'good-token') return signedIn('link@example.com')
      if (body.code === '123456') return signedIn(body.email)
      if (body.code === '999999') return refuse(res, 400, 'auth_too_many_tries')
      return refuse(res, 400, 'auth_code_invalid')
    }
    if (req.url === '/api/auth/session') return session && sessions.has(session) ? json(res, 200, { account: { id: 'acct_1', email: 'ada@example.com' } }) : refuse(res, 401, 'unauthenticated')
    if (req.url.startsWith('/api/sync/') && !(session && sessions.has(session))) return refuse(res, 401, 'unauthenticated')
    if (req.url === '/api/sync/snapshot') {
      const live = [...records].filter(([, r]) => !r.deleted).map(([key, r]) => ({ collection: key.split('/')[0], id: key.slice(key.indexOf('/') + 1), ...r }))
      return json(res, 200, { seq, records: live })
    }
    if (req.method === 'POST' && req.url === '/api/sync/mutations') return json(res, 200, { results: body.mutations.map(mutate) })
    if (req.url.startsWith('/api/sync/stream')) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      res.write(`event: ready\ndata: ${JSON.stringify({ seq })}\n\n`)
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }
    if (req.url === '/api/auth/sign-out') {
      signOuts.push(session)
      sessions.delete(session)
      return json(res, 204, null, { 'set-cookie': 'stub_session=; Path=/; Max-Age=0' })
    }
    refuse(res, 404, 'not_found')
  })
  await new Promise(ok => stub.listen(0, '127.0.0.1', ok))
  return {
    origin: `http://127.0.0.1:${stub.address().port}`,
    sent,
    signOuts,
    close: () => {
      for (const stream of streams) stream.end()
      stub.closeAllConnections()
      stub.close()
    },
  }
}

async function until(where, expression, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try {
      if (await Promise.race([cdp.evaluate(expression), new Promise(ok => setTimeout(ok, 1000, false))])) return true
    } catch {}
    await new Promise(ok => setTimeout(ok, 50))
  }
  fail(where, `timed out waiting for ${expression}`)
  return false
}

function visible(step) {
  return `!!document.querySelector('[data-step="${step}"]:not([hidden])')`
}
function text(id) {
  return `document.getElementById('${id}').textContent`
}
function typeInto(id, value) {
  return `(() => { const el = document.getElementById('${id}'); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new InputEvent('input', { bubbles: true })); return true })()`
}
function submit(id) {
  return `(document.getElementById('${id}').requestSubmit(), true)`
}
function pageErrors() {
  return cdp.takeErrors().filter(error => !/Failed to load resource: the server responded with a status of (4\d\d|5\d\d)/.test(error))
}

async function layout(where) {
  const page = await cdp.evaluate(`({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, h1: [...document.querySelectorAll('h1')].filter(h => h.checkVisibility()).length })`)
  if (page.scroll > page.view) fail(where, `scrolls horizontally (${page.scroll} > ${page.view})`)
  if (page.h1 !== 1) fail(where, `shows ${page.h1} headings instead of one`)
}

async function checkSignIn() {
  backendOrigin = backend.origin
  for (const width of [390, 1440]) {
    const where = `/login at ${width}px`
    await cdp.open(origin + '/login', { width, height: 900 })
    await until(where, `document.activeElement?.id === 'email'`)
    await layout(where)
    await axe(where)

    await cdp.evaluate(submit('email-form'))
    if (!/Enter your email/.test(await cdp.evaluate(text('email-error')))) fail(where, 'an empty email is not named')
    await cdp.evaluate(typeInto('email', 'limited@example.com'))
    await cdp.evaluate(submit('email-form'))
    await until(where, `/Try again in 42 seconds/.test(${text('email-error')})`)
    await cdp.evaluate(typeInto('email', 'down@example.com'))
    await cdp.evaluate(submit('email-form'))
    await until(where, `/couldn’t send the email/.test(${text('email-error')})`)

    await cdp.evaluate(typeInto('email', 'Ada@Example.com'))
    await cdp.evaluate(submit('email-form'))
    await until(where, visible('code'))
    await until(where, `document.activeElement?.id === 'code'`)
    if (await cdp.evaluate(text('sent-to')) !== 'ada@example.com') fail(where, 'the code step does not name the address')
    if (!(await cdp.evaluate(`document.getElementById('resend').disabled && /Resend code in \\d+s/.test(${text('resend')})`))) fail(where, 'Resend is not locked after sending')
    const input = await cdp.evaluate(`(() => { const el = document.getElementById('code'); return [el.inputMode, el.autocomplete] })()`)
    if (input[0] !== 'numeric' || input[1] !== 'one-time-code') fail(where, `the code input is ${input.join(', ')}`)
    await layout(where + ' code step')
    await axe(where + ' code step')

    await cdp.evaluate(typeInto('code', '111111'))
    await until(where, `/wrong or has expired/.test(${text('code-error')})`)
    if (await cdp.evaluate(`document.getElementById('code').getAttribute('aria-invalid')`) !== 'true') fail(where, 'a wrong code does not mark the field invalid')
    await cdp.evaluate(typeInto('code', '999999'))
    await until(where, `/Too many wrong codes/.test(${text('code-error')})`)
    await cdp.evaluate(typeInto('code', ' 123-456 '))
    await until(where, `location.pathname === '/app'`)
    await until(`/app at ${width}px`, APP_READY, 20000)
    if (await cdp.evaluate(`document.querySelectorAll('.rail-ws').length`) !== 1) fail(`/app at ${width}px`, 'the workspace is not drawn')

    await cdp.open(origin + '/login', { width, height: 900 })
    await until(where, `location.pathname === '/app'`)
    await until(`/app at ${width}px`, APP_READY, 20000)

    await cdp.open(origin + '/app/#/projects', { width, height: 900 })
    await until(`/app/#/projects at ${width}px`, APP_READY, 20000)
    await cdp.evaluate('(location.reload(), true)')
    await new Promise(ok => setTimeout(ok, 300))
    await until(`/app/#/projects reloaded at ${width}px`, APP_READY, 20000)
    if (await cdp.evaluate('location.pathname + location.hash') !== '/app/#/projects') fail(`/app/#/projects at ${width}px`, `a reload moved to ${await cdp.evaluate('location.pathname + location.hash')}`)

    await cdp.open(origin + '/app/projects/launch-plan', { width, height: 900 })
    await until(`/app/projects/launch-plan at ${width}px`, APP_READY, 20000)
    if (await cdp.evaluate(`document.title`) !== 'Legan') fail('/app/projects/launch-plan', 'did not load the app')

    const signOutsBefore = backend.signOuts.length
    await cdp.evaluate(`(document.querySelector('.rail-ws').click(), true)`)
    await until(where, `[...document.querySelectorAll('[role=menuitem]')].some(item => item.textContent.trim() === 'Log out')`)
    await cdp.evaluate(`([...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim() === 'Log out').click(), true)`)
    await until(where, `location.pathname === '/login'`, 10000)
    if (backend.signOuts.length !== signOutsBefore + 1) fail(where, 'Log out in the app did not end the session on the server')

    await cdp.evaluate(`(sessionStorage.removeItem('legan-rendered'), true)`)
    await cdp.open(origin + '/app/#/projects', { width, height: 900 })
    await until(`signed-out /app at ${width}px`, `location.pathname === '/login'`, 10000)
    const flashed = await cdp.evaluate(`sessionStorage.getItem('legan-rendered')`)
    if (flashed) fail(`signed-out /app at ${width}px`, `the app drew itself at ${flashed} before going to /login`)
    for (const error of pageErrors()) fail(where, error)
  }

  await cdp.open(origin + '/', { width: 390, height: 900 })
  await cdp.open(origin + '/login#token=good-token', { width: 390, height: 900 })
  await until('/login#token', `location.pathname === '/app'`)
  const steps = await cdp.evaluate(`[history.length, location.hash]`)
  if (steps[1]) fail('/login#token', 'the token stays in the address')
  await cdp.evaluate(`fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(() => true)`)

  await cdp.open(origin + '/', { width: 390, height: 900 })
  await cdp.open(origin + '/login#token=used-token', { width: 390, height: 900 })
  await until('/login#token=used', `/used or has expired/.test(${text('email-error')})`)
  if (await cdp.evaluate('location.hash')) fail('/login#token=used', 'the token stays in the address')
  for (const error of pageErrors()) fail('/login#token', error)

  backendOrigin = ''
  await cdp.open(origin + '/login', { width: 390, height: 900 })
  await cdp.evaluate(typeInto('email', 'ada@example.com'))
  await cdp.evaluate(submit('email-form'))
  await until('/login without a backend', `/can’t be reached/.test(${text('email-error')})`)
  await cdp.evaluate(`(sessionStorage.removeItem('legan-rendered'), true)`)
  await cdp.open(origin + '/app/#/projects', { width: 390, height: 900 })
  await until('/app without a backend', `/can’t be reached/.test(document.body.innerText)`, 15000)
  if (await cdp.evaluate('location.pathname') !== '/app/') fail('/app without a backend', 'left the app page')
  if (await cdp.evaluate(`document.querySelectorAll('.rail-ws').length`)) fail('/app without a backend', 'drew the workspace')
  backendOrigin = backend.origin
  await cdp.evaluate(`([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Try again').click(), true)`)
  await until('/app retry with the backend back', `location.pathname === '/login'`, 15000)
  backendOrigin = ''
  for (const error of pageErrors()) fail('without a backend', error)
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    addEventListener('securitypolicyviolation', e => console.error('content security policy blocked', e.violatedDirective, e.blockedURI || 'inline', e.sourceFile || ''))
    new MutationObserver(() => {
      const root = document.getElementById('root')
      if (root && root.childElementCount && location.pathname.startsWith('/app')) sessionStorage.setItem('legan-rendered', location.pathname + location.hash)
    }).observe(document, { childList: true, subtree: true })
  ` })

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
