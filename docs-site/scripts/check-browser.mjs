import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromeForCheck, chromeStopper } from '../../app/scripts/chrome.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
if (!existsSync(join(dist, 'index.html'))) throw new Error('Build the docs first: bun run build')
const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.txt': 'text/plain' }

const pages = []
const walk = dir => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else if (name === 'index.html') pages.push('/' + relative(dist, dir).split(sep).join('/'))
  }
}
walk(dist)
pages.sort()

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let file = join(dist, normalize(path))
  if (file.startsWith(dist) && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  const found = file.startsWith(dist) && existsSync(file)
  const target = found ? file : join(dist, '404.html')
  res.writeHead(found ? 200 : 404, { 'content-type': types[extname(target)] ?? 'application/octet-stream', 'content-security-policy': "default-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'" })
  res.end(readFileSync(target))
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://localhost:${server.address().port}`

const failures = []
const fail = (where, message) => failures.push(`${where}: ${message}`)
const cdp = await launch()

try {
  for (const path of [...pages, '/no-such-page']) {
    for (const width of [390, 1440]) {
      for (const scheme of ['light', 'dark']) {
        const where = `${path} at ${width}px, ${scheme}`
        await cdp.open(origin + path, { width, height: 900 }, scheme)
        await until(where, `document.documentElement.dataset.theme === '${scheme}'`)
        const overflow = await cdp.evaluate('document.documentElement.scrollWidth - innerWidth')
        if (overflow > 0) fail(where, `the page scrolls sideways by ${overflow}px`)
        await axe(where)
        for (const error of cdp.takeErrors()) fail(where, error)
      }
    }
  }
  await checkTheme()
  await checkSidebar()
  await checkInteractive()
} finally {
  await cdp.close()
  server.close()
}

if (failures.length) {
  console.error(`check:browser found ${failures.length} problem(s):\n  ` + failures.join('\n  '))
  process.exit(1)
}
console.log(`check:browser passed on ${pages.length} pages and the 404 page`)

async function checkTheme() {
  const where = 'theme switch'
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  await cdp.evaluate(`document.querySelector('[data-theme-choice="dark"]').click()`)
  await until(where, `document.documentElement.dataset.theme === 'dark'`)
  if ((await cdp.evaluate(`document.querySelector('[data-theme-choice="dark"]').getAttribute('aria-pressed')`)) !== 'true') fail(where, 'Dark is not shown as pressed')
  await cdp.open(origin + '/learn', { width: 1440, height: 900 }, 'light')
  if ((await cdp.evaluate('document.documentElement.dataset.theme')) !== 'dark') fail(where, 'the dark choice is not kept on the next page')
  await cdp.evaluate(`document.querySelector('[data-theme-choice="system"]').click()`)
  await until(where, `document.documentElement.dataset.theme === 'light'`)
  await cdp.open(origin + '/learn', { width: 1440, height: 900 }, 'dark')
  if ((await cdp.evaluate('document.documentElement.dataset.theme')) !== 'dark') fail(where, 'System does not follow a dark system theme')
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkSidebar() {
  const where = 'mobile sidebar'
  await cdp.open(origin + '/', { width: 390, height: 844 }, 'light')
  const shown = `getComputedStyle(document.getElementById('docs-sidebar')).display !== 'none'`
  if (await cdp.evaluate(shown)) fail(where, 'the sidebar shows before the menu button is pressed')
  await cdp.evaluate(`document.querySelector('[data-sidebar-toggle]').click()`)
  await until(where, shown)
  if ((await cdp.evaluate(`document.querySelector('[data-sidebar-toggle]').getAttribute('aria-expanded')`)) !== 'true') fail(where, 'the menu button does not say it is expanded')
  await axe(where + ' open')
  await cdp.key('Escape')
  await until(where, `!(${shown})`)
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  if (!(await cdp.evaluate(shown))) fail(where, 'the sidebar is hidden on desktop')
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkInteractive() {
  const where = 'components'
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  const hasTabs = await cdp.evaluate(`!!document.querySelector('[data-docs-tabs]')`)
  if (hasTabs) {
    await cdp.evaluate(`document.querySelectorAll('[data-docs-tabs] [role=tab]')[1].click()`)
    await until(where + ' tabs', `(() => { const tab = document.querySelectorAll('[data-docs-tabs] [role=tab]')[1]; return tab.getAttribute('aria-selected') === 'true' && !document.getElementById(tab.getAttribute('aria-controls')).hidden })()`)
  }
  await cdp.key('k', { meta: true })
  await until(where + ' search', `document.querySelector('[data-search-dialog]').open`)
  await cdp.key('Escape')
  await until(where + ' search', `!document.querySelector('[data-search-dialog]').open`)
  await cdp.evaluate(`document.querySelector('[data-search-open]').click()`)
  await until(where + ' search button', `document.querySelector('[data-search-dialog]').open`)
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function until(where, expression, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await cdp.evaluate(expression).catch(() => false)) return true
    await new Promise(ok => setTimeout(ok, 50))
  }
  fail(where, `timed out waiting for ${expression}`)
  return false
}

async function axe(where) {
  await cdp.evaluate(axeSource)
  const violations = await cdp.evaluate(`axe.run(document, { resultTypes: ['violations'] })
    .then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => v.id + ': ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')))`)
  for (const v of violations) fail(where, 'axe ' + v)
}

async function launch() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-site-docs-'))
  const proc = spawn(await chromeForCheck(), ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = chromeStopper(proc, userDataDir)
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
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.url?.endsWith('/no-such-page')) errors.push(m.params.entry.text + (m.params.entry.url ? ' ' + m.params.entry.url : ''))
  })
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const id = ++seq
    pending.set(id, { ok, bad })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('securitypolicyviolation', e => console.error('content security policy blocked', e.violatedDirective, e.blockedURI || 'inline', e.sourceFile || ''))` })

  return {
    async open(url, { width, height }, scheme) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 })
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      const loaded = new Promise(ok => waiters.push(ok))
      await send('Page.navigate', { url })
      await loaded
    },
    async key(key, { meta = false } = {}) {
      const codes = { Escape: 27, k: 75 }
      const base = { key, code: key === 'k' ? 'KeyK' : key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key], modifiers: meta ? 4 : 0 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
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
      await stop()
    },
  }
}
