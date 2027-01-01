import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, extname, join, normalize, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHROME_ARGS, chromeForCheck, chromeStopper } from '../../app/scripts/chrome.mjs'
import { decodePart } from '../../app/scripts/page-request.mjs'
import { FREE_FILES } from '../worker/headers.js'
import worker from '../worker/index.js'
import { readConfig, serveLikeCloudflare } from './routing.mjs'
import { checkWorstCase, worstCasePages } from './worst-case.mjs'
import { PAGE_SHARDS, pagesOf } from './browser-parts.mjs'

const part = process.argv[2]
const shard = part?.match(/^([1-9]\d?)\/([1-9]\d?)$/)
if (process.argv.length > 3 || (part !== undefined && part !== 'frame' && !(shard && Number(shard[2]) === PAGE_SHARDS && Number(shard[1]) <= PAGE_SHARDS))) {
  console.error('Usage: node scripts/check-browser.mjs [1/3|2/3|3/3|frame]')
  process.exit(2)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
if (!existsSync(join(dist, 'index.html'))) throw new Error('Build the docs first: bun run build')
const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8')
const A11Y_WORLD = 'legan-docs-accessibility'
const STARTUP_TIMEOUT = 15000
const CDP_TIMEOUT = 60000
const LOAD_TIMEOUT = 30000
const CLEAR_EVERY = 25
const TABS = Math.max(1, Math.min(4, availableParallelism()))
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

const ASSETS = {
  async fetch(request) {
    const path = decodePart(new URL(request.url).pathname)
    if (path === null) return new Response(null, { status: 400 })
    const file = [path, path + '.html', join(path, 'index.html')].map(name => join(dist, normalize(name))).find(name => name.startsWith(dist) && existsSync(name) && statSync(name).isFile())
    return file ? new Response(readFileSync(file), { headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream' } }) : new Response(null, { status: 404 })
  },
}
const answer = serveLikeCloudflare({ rules: readConfig(root).assets.run_worker_first, free: FREE_FILES, headers: readFileSync(join(dist, '_headers'), 'utf8'), assets: ASSETS, worker })
let made = new Map()
const server = createServer(async (req, res) => {
  const page = made.get(new URL(req.url, 'http://localhost').pathname)
  if (page) return res.writeHead(200, { 'content-type': page.type, 'cache-control': 'no-store' }).end(page.body)
  const response = await answer(new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers: req.headers }))
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://localhost:${server.address().port}`

const failures = []
const fail = (where, message) => failures.push(`${where}: ${message}`)
const browser = await launch()

try {
  const matrix = []
  const checked = pagesOf(pages, part)
  for (const path of part === 'frame' || !part ? [...checked, '/no-such-page'] : checked) {
    for (const width of [390, 1440]) {
      for (const scheme of ['light', 'dark']) {
        matrix.push({ path, width, scheme })
      }
    }
  }
  const tabs = []
  const tabCount = Math.max(1, Math.min(TABS, Math.max(matrix.length, 1)))
  for (let i = 0; i < tabCount; i++) tabs.push(await browser.openTab())

  const matrixFailures = matrix.map(() => [])
  let next = 0
  await Promise.all(tabs.map(async tab => {
    for (let ran = 1; next < matrix.length; ran++) {
      const index = next++
      const { path, width, scheme } = matrix[index]
      const where = `${path} at ${width}px, ${scheme}`
      const record = (at, message) => matrixFailures[index].push(`${at}: ${message}`)
      tab.takeErrors()
      await tab.open(origin + path, { width, height: 900 }, scheme)
      await until(tab, where, `document.documentElement.dataset.theme === '${scheme}'`, 5000, record)
      const overflow = await tab.evaluate('document.documentElement.scrollWidth - innerWidth')
      if (overflow > 0) record(where, `the page scrolls sideways by ${overflow}px`)
      await axe(tab, where, record)
      for (const error of tab.takeErrors()) record(where, error)
      if (ran % CLEAR_EVERY === 0) await tab.send('HeapProfiler.collectGarbage')
    }
  }))
  for (const list of matrixFailures) failures.push(...list)

  if (!part || part === 'frame') {
    made = await worstCasePages({ root, dist, origin })
    tabs[0].takeErrors()
    await checkWorstCase({ cdp: tabs[0], origin, fail, until: (where, expression, timeout) => until(tabs[0], where, expression, timeout) })
    await checkPrint(tabs[0])
    made = new Map()

    const interactiveChecks = [checkTheme, checkSidebar, checkInteractive, checkSearch]
    const interactiveFailures = interactiveChecks.map(() => [])
    let nextInteractive = 0
    await Promise.all(tabs.map(async tab => {
      while (nextInteractive < interactiveChecks.length) {
        const index = nextInteractive++
        const record = (at, message) => interactiveFailures[index].push(`${at}: ${message}`)
        tab.takeErrors()
        await interactiveChecks[index](tab, record)
      }
    }))
    for (const list of interactiveFailures) failures.push(...list)
  }
} finally {
  await browser.close()
  server.close()
}

if (failures.length) {
  console.error(`check:browser found ${failures.length} problem(s):\n  ` + failures.join('\n  '))
  process.exit(1)
}
console.log(part && part !== 'frame' ? `check:browser passed on ${pagesOf(pages, part).length} pages` : `check:browser passed on ${pages.length} pages and the 404 page`)

async function checkPrint(cdp) {
  for (const [path, width] of [['/__worst/names', 500], ['/your-computer/install', 1280]]) {
    const where = 'print ' + path
    await cdp.open(origin + path, { width, height: 900 }, 'dark')
    try {
      await cdp.send('Emulation.setEmulatedMedia', { media: 'print', features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      const problems = await cdp.evaluate(`(async () => {
        await document.fonts.ready
        const out = []
        const one = selector => document.querySelector(selector)
        const all = selector => [...document.querySelectorAll(selector)]
        const visible = el => el?.getBoundingClientRect().height > 0
        if (!matchMedia('print').matches || document.documentElement.dataset.theme !== 'dark') out.push('expected print from dark mode')
        if (!visible(one('.docs-title')) || !visible(one('.docs-body p'))) out.push('missing title or text')
        if (getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)' || getComputedStyle(one('.docs-title')).color !== 'rgb(0, 0, 0)') out.push('expected black on white')
        if (all('.docs-header, .docs-sidebar, .docs-outline, .docs-actions, .docs-pager, .cblock-copy, .mdx-tabs-list').some(visible)) out.push('navigation or controls still visible')
        if (${path === '/__worst/names'}) {
          if (getComputedStyle(one('.cards-item')).transitionDuration !== '0s') out.push('card still fades in print')
          const link = one('.mdx-link-external')
          if (!getComputedStyle(link, '::after').content.includes(link.href)) out.push('missing external address')
          if (!visible(one('.mdx-accordion-body')) || getComputedStyle(one('.mdx-accordion-panel .collapse')).opacity !== '1') out.push('missing accordion answer')
          for (const selector of ['.mdx-table', '.cblock-pre']) {
            const box = one(selector)
            if (!visible(box) || box.scrollWidth > box.clientWidth + 1 || box.getBoundingClientRect().right > innerWidth + 1) out.push(selector + ' missing or clipped')
          }
          const line = one('.cblock-line')
          if (line.offsetHeight < 1.5 * parseFloat(getComputedStyle(line).lineHeight)) out.push('command did not wrap')
        } else {
          if (!visible(one('.mdx-shot img'))) out.push('missing screenshot')
          const panels = all('.mdx-tab-panel')
          if (!panels.length || panels.some(el => !visible(el) || !getComputedStyle(el, '::before').content.includes(el.dataset.value))) out.push('missing tab content or label')
        }
        return out
      })()`)
      for (const problem of [...problems, ...cdp.takeErrors()]) fail(where, problem)
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { media: '' })
    }
  }
}

async function checkTheme(cdp, record = fail) {
  const where = 'theme switch'
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  await cdp.evaluate(`document.querySelector('[data-theme-choice="dark"]').click()`)
  await until(cdp, where, `document.documentElement.dataset.theme === 'dark'`, 5000, record)
  if ((await cdp.evaluate(`document.querySelector('[data-theme-choice="dark"]').getAttribute('aria-pressed')`)) !== 'true') record(where, 'Dark is not shown as pressed')
  await cdp.open(origin + '/learn', { width: 1440, height: 900 }, 'light')
  if ((await cdp.evaluate('document.documentElement.dataset.theme')) !== 'dark') record(where, 'the dark choice is not kept on the next page')
  await cdp.evaluate(`document.querySelector('[data-theme-choice="system"]').click()`)
  await until(cdp, where, `document.documentElement.dataset.theme === 'light'`, 5000, record)
  await cdp.open(origin + '/learn', { width: 1440, height: 900 }, 'dark')
  if ((await cdp.evaluate('document.documentElement.dataset.theme')) !== 'dark') record(where, 'System does not follow a dark system theme')
  for (const error of cdp.takeErrors()) record(where, error)
}

async function checkSidebar(cdp, record = fail) {
  const where = 'mobile sidebar'
  await cdp.open(origin + '/', { width: 390, height: 844 }, 'light')
  const shown = `getComputedStyle(document.getElementById('docs-sidebar')).display !== 'none'`
  if (await cdp.evaluate(shown)) record(where, 'the sidebar shows before the menu button is pressed')
  await cdp.evaluate(`document.querySelector('[data-sidebar-toggle]').click()`)
  await until(cdp, where, shown, 5000, record)
  if ((await cdp.evaluate(`document.querySelector('[data-sidebar-toggle]').getAttribute('aria-expanded')`)) !== 'true') record(where, 'the menu button does not say it is expanded')
  await axe(cdp, where + ' open', record)
  await cdp.key('Escape')
  await until(cdp, where, `!(${shown})`, 5000, record)
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  if (!(await cdp.evaluate(shown))) record(where, 'the sidebar is hidden on desktop')
  for (const error of cdp.takeErrors()) record(where, error)
}

async function checkInteractive(cdp, record = fail) {
  const where = 'components'
  await cdp.open(origin + '/', { width: 1440, height: 900 }, 'light')
  const hasTabs = await cdp.evaluate(`!!document.querySelector('[data-docs-tabs]')`)
  if (hasTabs) {
    await cdp.evaluate(`document.querySelectorAll('[data-docs-tabs] [role=tab]')[1].click()`)
    await until(cdp, where + ' tabs', `(() => { const tab = document.querySelectorAll('[data-docs-tabs] [role=tab]')[1]; return tab.getAttribute('aria-selected') === 'true' && !document.getElementById(tab.getAttribute('aria-controls')).hidden })()`, 5000, record)
  }
  const dialog = `!!document.querySelector('.docs-search[role=dialog]')`
  await cdp.key('k', { meta: true })
  await until(cdp, where + ' search', dialog, 5000, record)
  await cdp.key('Escape')
  await until(cdp, where + ' search', `!${dialog}`, 5000, record)
  await cdp.evaluate(`document.querySelector('[data-search-open]').click()`)
  await until(cdp, where + ' search button', dialog, 5000, record)
  for (const error of cdp.takeErrors()) record(where, error)
}

function bodyOnlyWord() {
  const words = html => new Set((html.toLowerCase().split(/<[^>]+>/).join(' ').replace(/&[#\w]+;/g, ' ').match(/[a-z]{6,}/g) ?? []))
  const article = path => readFileSync(join(dist, path, 'index.html'), 'utf8').match(/<article[\s\S]*?<\/article>/)?.[0] ?? ''
  const texts = pages.map(path => {
    const html = article(path)
    const headings = words((html.match(/<h[1-6][\s\S]*?<\/h[1-6]>/g) ?? []).join(' ') + (html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? ''))
    const title = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1].split(/<[^>]+>/).join('').trim() ?? ''
    return { path, title, all: words(html), headings }
  })
  for (const page of texts) {
    for (const word of page.all) {
      if (page.headings.has(word)) continue
      if (texts.some(other => other !== page && [...other.all].some(w => w.slice(0, 5) === word.slice(0, 5)))) continue
      return { path: page.path, title: page.title, word }
    }
  }
  return null
}

async function checkSearch(cdp, record = fail) {
  const where = 'search'
  const target = bodyOnlyWord()
  if (!target) return record(where, 'no page has a word that only appears in its body')
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
  await cdp.open(origin + (target.path === '/learn' ? '/' : '/learn'), { width: 390, height: 844 }, 'light')
  cdp.takeRequests()
  await cdp.key('k', { meta: true })
  await until(cdp, where, `document.activeElement?.classList.contains('cmdm-input')`, 5000, record)
  await cdp.type(target.word)
  const href = target.path === '/' ? '/' : target.path
  await until(cdp, where + ` for "${target.word}" to find "${target.title}"`, `[...document.querySelectorAll('.docs-search .docs-search-title')].some(title => title.textContent === ${JSON.stringify(target.title)})`, 10000, record)
  await axe(cdp, where + ' open', record)
  const bytes = cdp.takeRequests().map(url => new URL(url)).filter(url => url.origin === origin).reduce((sum, url) => {
    const path = decodePart(url.pathname)
    if (path === null) return sum
    const file = join(dist, normalize(path))
    return sum + (existsSync(file) && statSync(file).isFile() ? gzipSync(readFileSync(file)).length : 0)
  }, 0)
  console.log(`search: "${target.word}" (only in the body of ${target.path}) downloaded ${(bytes / 1024).toFixed(1)} KB gzipped, budget 300 KB`)
  if (bytes > 300 * 1024) record(where, `a query downloaded ${(bytes / 1024).toFixed(1)} KB, over the 300 KB budget`)
  const steps = await cdp.evaluate(`[...document.querySelectorAll('.docs-search [role=option]')].findIndex(option => option.querySelector('.docs-search-title')?.textContent === ${JSON.stringify(target.title)})`)
  for (let i = 0; i < Math.max(steps, 0); i++) await cdp.key('ArrowDown')
  const first = await cdp.evaluate(`document.querySelector('.docs-search [role=option][aria-selected=true] .docs-search-title')?.textContent ?? ''`)
  if (first !== target.title) record(where, `the arrow keys selected "${first}", expected "${target.title}"`)
  const loaded = cdp.nextLoad()
  await cdp.key('Enter')
  await Promise.race([loaded, new Promise(ok => setTimeout(ok, 5000))])
  const landed = await cdp.evaluate('location.pathname')
  if (landed.replace(/\/$/, '') !== href.replace(/\/$/, '')) record(where, `Enter on "${first}" opened ${landed}, expected ${href}`)
  for (const error of cdp.takeErrors()) record(where, error)
}

async function until(cdp, where, expression, timeout = 5000, record = fail) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await cdp.evaluate(expression).catch(() => false)) return true
    await new Promise(ok => setTimeout(ok, 50))
  }
  record(where, `timed out waiting for ${expression}`)
  return false
}

async function axe(cdp, where, record = fail) {
  const { frameTree } = await cdp.send('Page.getFrameTree')
  const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: A11Y_WORLD })
  const violations = await cdp.evaluate(`axe.run(document, { resultTypes: ['violations'] })
    .then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => v.id + ': ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')))`, executionContextId)
  for (const v of violations) record(where, 'axe ' + v)
}

async function launch() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-site-docs-'))
  const proc = spawn(await chromeForCheck(), [...CHROME_ARGS, '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${userDataDir}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = chromeStopper(proc, userDataDir)
  let ws
  try {
    const wsUrl = await new Promise((ok, bad) => {
      let buf = ''
      let settled = false
      const done = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        proc.stderr.off('data', onData)
        proc.stdout.off('data', onData)
        proc.off('exit', onExit)
        fn(value)
      }
      const onData = d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) done(ok, m[1]) }
      const onExit = code => done(bad, new Error(`Chromium exited early (${code})`))
      const timer = setTimeout(() => done(bad, new Error('Chromium did not open a debugging port')), STARTUP_TIMEOUT)
      proc.stderr.on('data', onData)
      proc.stdout.on('data', onData)
      proc.once('exit', onExit)
    })
    ws = new WebSocket(wsUrl)
    await new Promise((ok, bad) => {
      let settled = false
      const done = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn(value)
      }
      const timer = setTimeout(() => done(bad, new Error('Chromium WebSocket did not open')), STARTUP_TIMEOUT)
      ws.addEventListener('open', () => done(ok), { once: true })
      ws.addEventListener('error', () => done(bad, new Error('Chromium WebSocket error')), { once: true })
    })
  } catch (error) {
    try { ws?.close() } catch {}
    await stop()
    throw error
  }

  let seq = 0
  const pending = new Map()
  const sessions = new Map()
  const contexts = []
  const rejectAll = message => {
    const error = new Error(message)
    for (const { bad, timer } of pending.values()) {
      clearTimeout(timer)
      bad(error)
    }
    pending.clear()
    const seen = new Set(sessions.values())
    for (const state of seen) {
      for (const waiter of state.waiters) waiter.fail(error)
      state.waiters.clear()
    }
  }
  ws.addEventListener('close', () => rejectAll('Chromium connection closed'))
  ws.addEventListener('message', event => {
    const m = JSON.parse(event.data)
    if (m.id && pending.has(m.id)) {
      const { ok, bad, timer } = pending.get(m.id)
      pending.delete(m.id)
      clearTimeout(timer)
      return m.error ? bad(new Error(m.error.message)) : ok(m.result)
    }
    const state = m.sessionId ? sessions.get(m.sessionId) : null
    if (!state) return
    if (m.method === 'Network.requestWillBeSent') state.requests.push(m.params.request.url)
    if (m.method === 'Target.attachedToTarget') {
      const childSessionId = m.params.sessionId
      sessions.set(childSessionId, state)
      state.children.add(childSessionId)
      send('Network.enable', {}, childSessionId).catch(() => {})
      send('Runtime.runIfWaitingForDebugger', {}, childSessionId).catch(() => {})
    }
    if (m.method === 'Target.detachedFromTarget') {
      const childSessionId = m.params.sessionId
      if (state.children.delete(childSessionId)) sessions.delete(childSessionId)
    }
    if (m.method === 'Page.loadEventFired') {
      for (const waiter of state.waiters) waiter.done()
      state.waiters.clear()
    }
    if (m.method === 'Runtime.exceptionThrown') state.errors.push('uncaught ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0])
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') state.errors.push('console.error ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.url?.endsWith('/no-such-page')) state.errors.push(m.params.entry.text + (m.params.entry.url ? ' ' + m.params.entry.url : ''))
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, bad) => {
    if (ws.readyState !== WebSocket.OPEN) return bad(new Error('Chromium connection closed'))
    const id = ++seq
    const timer = setTimeout(() => {
      if (!pending.delete(id)) return
      bad(new Error(`CDP command timed out after ${CDP_TIMEOUT}ms: ${method}`))
    }, CDP_TIMEOUT)
    pending.set(id, { ok, bad, timer })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

  async function openTab() {
    const { browserContextId } = await send('Target.createBrowserContext')
    contexts.push(browserContextId)
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: 1440, height: 900, browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const state = { errors: [], waiters: new Set(), requests: [], children: new Set() }
    sessions.set(sessionId, state)
    const tabSend = (method, params = {}) => send(method, params, sessionId)
    await tabSend('Page.enable')
    await tabSend('Runtime.enable')
    await tabSend('Log.enable')
    await tabSend('Network.enable')
    await tabSend('Emulation.setFocusEmulationEnabled', { enabled: true })
    await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('securitypolicyviolation', e => console.error('content security policy blocked', e.violatedDirective, e.blockedURI || 'inline', e.sourceFile || ''))` })
    await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: axeSource, worldName: A11Y_WORLD })

    const waitForLoad = label => {
      let waiter
      const promise = new Promise((ok, bad) => {
        const timer = setTimeout(() => {
          state.waiters.delete(waiter)
          bad(new Error(`Page load timed out after ${LOAD_TIMEOUT}ms: ${label}`))
        }, LOAD_TIMEOUT)
        waiter = {
          done: () => { clearTimeout(timer); ok() },
          fail: error => { clearTimeout(timer); bad(error) },
          cancel: () => { clearTimeout(timer); state.waiters.delete(waiter); ok() },
        }
        state.waiters.add(waiter)
      })
      return { promise, cancel: () => waiter.cancel() }
    }

    return {
      async open(url, { width, height }, scheme) {
        await tabSend('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 })
        await tabSend('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
        const loaded = waitForLoad(url)
        try {
          await tabSend('Page.navigate', { url })
        } catch (error) {
          loaded.cancel()
          throw error
        }
        await loaded.promise
      },
      async key(key, { meta = false } = {}) {
        const codes = { Escape: 27, k: 75, ArrowDown: 40, ArrowUp: 38, Enter: 13 }
        const base = { key, code: key === 'k' ? 'KeyK' : key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key], modifiers: meta ? 4 : 0 }
        await tabSend('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) })
        await tabSend('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      },
      async type(text) {
        await tabSend('Input.insertText', { text })
      },
      nextLoad: () => waitForLoad('navigation').promise,
      takeRequests: () => state.requests.splice(0),
      async evaluate(expression, contextId) {
        const r = await tabSend('Runtime.evaluate', { expression, ...(contextId ? { contextId } : {}), returnByValue: true, awaitPromise: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
        return r.result?.value
      },
      send: tabSend,
      async shot(name) {
        const dir = process.env.CI_ARTIFACTS_DIR
        if (!dir) return
        mkdirSync(dir, { recursive: true })
        const { data } = await tabSend('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(dir, `docs-worst-${name}.png`), Buffer.from(data, 'base64'))
      },
      takeErrors: () => [...new Set(state.errors.splice(0))],
    }
  }

  return {
    openTab,
    async close() {
      await Promise.race([Promise.allSettled(contexts.splice(0).map(browserContextId => send('Target.disposeBrowserContext', { browserContextId }))), new Promise(ok => setTimeout(ok, 1500))])
      try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
      try { ws.close() } catch {}
      await stop()
    },
  }
}
