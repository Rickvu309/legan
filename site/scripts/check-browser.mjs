import { AsyncLocalStorage } from 'node:async_hooks'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { Readable } from 'node:stream'
import { CHROME_ARGS, chromeForCheck, chromeStopper } from '../../app/scripts/chrome.mjs'
import { PRODUCTS, SITE, STEPS } from '../products.js'
import worker from '../worker/index.js'
import { nodeHeaders } from './node-headers.mjs'
import { serveSite } from './serve.mjs'
import { hashOf } from './pages.mjs'
import { PAGES, pathOf } from './product-pages.mjs'
import { PUBLISHED } from './published.mjs'
import { pageWithTasks } from './show-product-pages.mjs'
import { unusedFiles } from './unused.mjs'
import { decodePart } from '../../app/scripts/page-request.mjs'

const GROUPS = ['public', 'app']
const group = process.argv[2]
if (process.argv.length > 3 || (group !== undefined && !GROUPS.includes(group))) {
  console.error(`Usage: node scripts/check-browser.mjs [${GROUPS.join('|')}]`)
  process.exit(2)
}

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(site, 'dist')
const axeSource = readFileSync(join(site, 'node_modules/axe-core/axe.min.js'), 'utf8')
const WIDTHS = [320, 390, 768, 1440, 1920]
const A11Y_WORLD = 'legan-site-accessibility'
const STARTUP_TIMEOUT = 15000
const PAINT_TIMEOUT = 10000
const CDP_TIMEOUT = 60000
const LOAD_TIMEOUT = 30000
const CLEAR_EVERY = 15
const TABS = Math.max(1, Math.min(4, availableParallelism()))
const APP_READY = `!!document.querySelector('#root .rail-ws') && !location.hash`
const appAt = slug => `${APP_READY} && location.pathname.split('/')[1] === ${JSON.stringify(slug)}`
const types = { '.pdf': 'application/pdf', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.png': 'image/png', '.webp': 'image/webp', '.xml': 'application/xml; charset=utf-8' }

let missing = () => false
let unreachable = () => false
const HOME_WEIGHT = 460
const PRODUCT_PATHS = PRODUCTS.map(({ key }) => pathOf(key))
const LICENCES = '/assets/app/licences.txt'
const WHEN = `(test, act = () => {}) => new Promise(done => {
  const finish = seen => {
    watch.disconnect()
    clearTimeout(timer)
    done(seen)
  }
  const take = () => {
    if (!test()) return
    act()
    finish(true)
  }
  const watch = new MutationObserver(take)
  watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  const timer = setTimeout(finish, 15000, false)
  take()
})`

const PAINTED = `new Promise(done => new PerformanceObserver((list, watch) => {
  const paint = list.getEntriesByName('first-contentful-paint')[0]
  if (!paint) return
  watch.disconnect()
  setTimeout(done, Math.max(0, paint.startTime - performance.now()) + 50)
}).observe({ type: 'paint', buffered: true }))`

const SHIFT_ON_LOAD = `(async () => {
  await document.fonts.ready
  await new Promise(ok => setTimeout(ok, 400))
  let total = 0
  const shifted = []
  const box = r => r ? Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) : '?'
  const describe = node => !node ? 'a removed node' : node.nodeType !== 1 ? '#text in ' + describe(node.parentElement)
    : node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className.trim() ? '.' + node.className.trim().split(/\\s+/).slice(0, 3).join('.') : '')
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue
      total += e.value
      for (const source of e.sources || []) shifted.push(describe(source.node) + ' ' + box(source.previousRect) + ' -> ' + box(source.currentRect) + ' (' + e.value.toFixed(4) + ')')
    }
  }).observe({ type: 'layout-shift', buffered: true })
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  const font = performance.getEntriesByType('resource').find(e => e.name.endsWith('.woff2'))
  return { total, shifted: shifted.slice(0, 6), fontAt: font ? font.responseEnd : -1, paintAt: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1 }
})()`
const served = []
const ASSETS = {
  async fetch(input) {
    const path = decodePart(new URL(input instanceof Request ? input.url : input).pathname)
    if (path === null) return new Response(null, { status: 400 })
    served.push(path)
    if (missing(path)) return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': types['.html'] } })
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

const answer = serveSite(worker, ASSETS)
let backendOrigin = ''
let move = {}
const asked = []
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  asked.push(path)
  if (unreachable(path)) return req.socket.destroy()
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks)
  const request = new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers: req.headers, body })
  const response = await answer(request, { BACKEND_ORIGIN: backendOrigin, ...move })
  res.writeHead(response.status, nodeHeaders(response))
  if (response.body) Readable.fromWeb(response.body).pipe(res)
  else res.end()
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://localhost:${server.address().port}`
const oldOrigin = `http://legan.localhost:${server.address().port}`
const [{ address: mainAddress }] = PRODUCTS.filter(product => product.pages === '*')
const localOf = address => `http://${new URL(address).host.replace(/\.app$/, '.localhost')}:${server.address().port}`
const taskOrigin = localOf(mainAddress)

async function serveLab() {
  const serving = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    const file = join(site, 'dist-lab', normalize(path === '/' ? '/index.html' : path))
    const found = existsSync(file)
    res.writeHead(found ? 200 : 404, { 'content-type': types[found ? extname(file) : '.html'] })
    res.end(readFileSync(found ? file : join(site, 'dist-lab/404.html')))
  })
  await new Promise(ok => serving.listen(0, '127.0.0.1', ok))
  return serving
}
const lab = await serveLab()
const labOrigin = `http://localhost:${lab.address().port}`

async function serveBuild(folder, draw = () => null) {
  const files = {
    async fetch(input) {
      const url = new URL(input instanceof Request ? input.url : input)
      const path = decodePart(url.pathname)
      if (path === null) return new Response(null, { status: 400 })
      const drawn = url.searchParams.has('tasks') && draw(path, Number(url.searchParams.get('tasks')))
      if (drawn) return new Response(drawn, { headers: { 'content-type': types['.html'] } })
      const found = [path === '/' ? '/index.html' : path, path + '.html'].map(name => join(site, folder, normalize(name))).find(file => existsSync(file) && extname(file))
      return new Response(readFileSync(found ?? join(site, folder, '404.html')), { status: found ? 200 : 404, headers: { 'content-type': types[found ? extname(found) : '.html'] ?? 'application/octet-stream' } })
    },
  }
  const answerBuild = serveSite(worker, files)
  const serving = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const response = await answerBuild(new Request(url, { method: req.method, headers: req.headers }))
    res.writeHead(response.status, nodeHeaders(response))
    const body = Buffer.from(await response.arrayBuffer())
    if (!url.searchParams.has('parts')) return res.end(body)
    for (const part of openingParts(body.toString())) {
      res.write(part)
      await new Promise(ok => setTimeout(ok, 60))
    }
    res.end()
  })
  await new Promise(ok => serving.listen(0, '127.0.0.1', ok))
  return serving
}

function openingParts(html) {
  const body = html.indexOf('<body')
  const hero = html.indexOf('field--hero', body)
  const end = hero > 0 ? Math.min(...['</section>', '</main>'].map(tag => html.indexOf(tag, hero)).filter(at => at > 0)) : html.indexOf('</header>')
  return [html.slice(0, body), ...html.slice(body, end).split(/(?<=<\/(?!path|svg|span|b>|i>)\w+>)/), html.slice(end)]
}
const open = await serveBuild('dist-open', pageWithTasks)
const former = await serveBuild('dist-former')
const openOrigin = `http://localhost:${open.address().port}`
const formerOrigin = `http://localhost:${former.address().port}`

const backend = await startBackend()

const checkContext = new AsyncLocalStorage()
const failures = []
const fail = (where, message) => {
  const box = checkContext.getStore()
  if (box) box.failures.push(`${where}: ${message}`)
  else failures.push(`${where}: ${message}`)
}
const currentTab = () => {
  const store = checkContext.getStore()
  if (!store?.tab) throw new Error('No active browser tab in check context')
  return store.tab
}
const cdp = {
  open: (...args) => currentTab().open(...args),
  key: (...args) => currentTab().key(...args),
  press: (...args) => currentTab().press(...args),
  type: (...args) => currentTab().type(...args),
  evaluate: (...args) => currentTab().evaluate(...args),
  send: (...args) => currentTab().send(...args),
  holdFonts: (...args) => currentTab().holdFonts(...args),
  takeErrors: () => currentTab().takeErrors(),
  screenshot: name => currentTab().screenshot(name),
}

const browser = await launch()
try {
  const publicChecks = [...WIDTHS.flatMap(width => [[`landing-${width}`, () => checkLanding(width)], [`landing-late-font-${width}`, () => checkLateFont(width, formerOrigin, 'the former page ')]]),
    ['reduced-motion', checkReducedMotion],
    ...WIDTHS.flatMap(width => [[`home-${width}`, () => checkHome(width)], [`home-late-font-${width}`, () => checkLateFont(width, openOrigin, 'with every page published, ')]]),
    ...[390, 1440].map(width => [`home-demos-${width}`, () => checkHomeDemos(width)]), ['home-switches-reduced-motion', () => checkHomeSwitches('the switches of the new home page with reduced motion', 390, 'reduce')],
    ...[320, 390, 1440, 1920].map(width => [`home-contrast-${width}`, () => checkHomeContrast(width)]),
    ...[320, 390, 768, 1440].flatMap(width => [[`lab-${width}`, () => checkLab(width)], [`lab-late-font-${width}`, () => withLateFont(() => checkLab(width, labOrigin, true))]]),
    ...[320, 390, 768, 1440].flatMap(width => [[`legal-${width}`, () => checkLegal(width)], [`legal-late-font-${width}`, () => withLateFont(() => checkLegal(width, openOrigin, true))]]),
    ...[320, 390, 768, 1440].flatMap(width => [[`products-${width}`, () => checkProducts(width)], [`products-late-font-${width}`, () => withLateFont(() => checkReading(openOrigin, 'with every page published, ', PRODUCT_PATHS, width, true))]]),
    ...[390, 1440].map(width => [`products-keyboard-${width}`, () => checkProductKeys(width)]),
    ...[320, 390, 1440].map(width => [`opening-in-parts-${width}`, () => checkOpeningInParts(width)]),
    ['share-cards', checkCards],
    ['held-pages', checkHeld]]
  const appChecks = [['sign-in', checkSignIn], ['api', checkApi], ['connect-agent', checkConnectAgent], ['deploy-skew', checkDeploySkew], ['page-parts', checkPageParts], ['move', checkMove]]
  const checks = { public: publicChecks, app: appChecks }
  const publicSet = new Set(publicChecks)
  const FOREGROUND_ONLY = new Set(['landing-1440', 'home-demos-390', 'home-demos-1440'])
  const parallel = []
  const sequential = []
  let index = 0
  for (const item of group ? checks[group] : Object.values(checks).flat()) {
    const entry = { index: index++, name: item[0], check: item[1] }
    ;(publicSet.has(item) && !FOREGROUND_ONLY.has(entry.name) ? parallel : sequential).push(entry)
  }
  const weight = name => {
    if (/^products-\d+$/.test(name)) return 3
    if (name.startsWith('products-late-font-')) return 2
    if (name.startsWith('home-contrast-')) return 1
    return 0
  }
  parallel.sort((a, b) => weight(b.name) - weight(a.name) || a.index - b.index)
  const recorded = new Map()
  const runOne = async (tab, { index: at, name, check }) => {
    const own = []
    recorded.set(at, own)
    tab.takeErrors()
    try {
      await checkContext.run({ tab, failures: own }, check)
    } catch (error) {
      await tab.screenshot(name)
      throw error
    }
    if (own.length) await tab.screenshot(name)
  }
  const tabCount = parallel.length ? Math.max(1, Math.min(TABS, parallel.length)) : 1
  const tabs = []
  for (let i = 0; i < tabCount; i++) tabs.push(await browser.openTab())
  if (parallel.length) {
    let next = 0
    await Promise.all(tabs.map(async tab => {
      for (let ran = 1; next < parallel.length; ran++) {
        await runOne(tab, parallel[next++])
        if (ran % CLEAR_EVERY === 0) await tab.send('HeapProfiler.collectGarbage')
      }
    }))
  }
  for (const extra of tabs.slice(1)) await extra.close()
  if (sequential.length) await tabs[0].send('Page.bringToFront')
  for (const entry of sequential) await runOne(tabs[0], entry)
  for (let i = 0; i < index; i++) {
    const own = recorded.get(i)
    if (own) failures.push(...own)
  }
} finally {
  await browser.close()
  server.close()
  lab.close()
  open.close()
  former.close()
  backend.close()
}

if (failures.length) {
  console.error(`\n${failures.length} site check failure(s):\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log(`Site checks passed${group ? ` for the ${group} group` : ` at ${WIDTHS.join(', ')} px`}.`)

async function checkLanding(width) {
  const where = `the former page / at ${width}px`
  await cdp.open(formerOrigin + '/', { width, height: 900 })
  const shift = await cdp.evaluate(SHIFT_ON_LOAD)
  if (shift.total > 0.001) fail(where, shiftMessage(shift))
  const result = await cdp.evaluate(`(() => {
    const actions = [...document.querySelectorAll('a')].filter(a => /^(Get started|Log in)$/.test(a.textContent.trim()))
    return {
      scroll: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
      font: document.fonts.check('500 16px "Inter Variable"') && [...document.fonts].some(f => f.family === 'Inter Variable' && f.status === 'loaded'),
      bodyFont: getComputedStyle(document.body).fontFamily,
      primary: [...document.querySelectorAll('[data-primary]')].map(a => new URL(a.href).pathname),
      actions: actions.map(a => [a.textContent.trim(), new URL(a.href).pathname]),
      h1: document.querySelectorAll('h1').length,
    }
  })()`)
  if (result.scroll > result.view) fail(where, `scrolls horizontally (${result.scroll} > ${result.view})`)
  if (!result.font || !result.bodyFont.startsWith('"Inter Variable"')) fail(where, 'Inter Variable did not load')
  if (!result.primary.length || result.primary.some(p => p !== '/signup')) fail(where, `primary action leads to ${result.primary.join(', ') || 'nothing'}`)
  for (const [label, path] of result.actions) if (path !== (label === 'Log in' ? '/login' : '/signup')) fail(where, `${label} leads to ${path}`)
  if (result.h1 !== 1) fail(where, `expected one h1, found ${result.h1}`)
  if (width === 390 || width === 1440) {
    await axe(where)
    if (width === 1440) {
      await checkLinks(where, formerOrigin)
      await checkAutoplay(where)
    }
    await checkDemos(where)
  }
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkLinks(where, from) {
  const paths = await cdp.evaluate("[...new Set([...document.querySelectorAll('a[href^=\"/\"]')].map(a => a.getAttribute('href')))]")
  for (const path of ['/login', '/signup', LICENCES]) if (!paths.includes(path)) fail(where, `has no link to ${path}`)
  for (const path of paths) {
    const res = await fetch((path === '/login' || path === '/signup' || path === LICENCES ? origin : from) + path, { redirect: 'manual' })
    if (res.status !== 200) fail(where, `links to ${path}, which answers ${res.status}`)
    else if (path === LICENCES && !/^docx \S+: MIT$/m.test(await res.text())) fail(where, `links to ${path}, which does not name docx, the package of the Word export`)
  }
}

function shown(id) {
  return `document.getElementById('${id}').checkVisibility({ visibilityProperty: true })`
}

async function listenFor(selector, text) {
  await cdp.evaluate(`window.said = (${WHEN})(() => document.querySelector(${JSON.stringify(selector)}).textContent === ${JSON.stringify(text)}); true`)
}

async function heard(where, text) {
  const said = await cdp.evaluate('window.said')
  if (!said) fail(where, `never said ${text}`)
  return said
}

function hasFocus(selector) {
  return `document.activeElement === document.querySelector('${selector}')`
}

async function expect(where, what, expression) {
  if (!await until(where, expression, 5000)) fail(where, what)
}

async function checkHomeSwitches(where, width, motion = 'no-preference') {
  await cdp.open(openOrigin + '/', { width, height: 900 }, [{ name: 'prefers-reduced-motion', value: motion }])
  if (width === 1440) {
    const drag = (type, x) => cdp.send('Input.dispatchMouseEvent', { type, x, y: 220, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
    await drag('mousePressed', 1220)
    await drag('mouseMoved', 650)
    await expect(where, 'dragging does not reveal the next photograph', `(() => {
      const next = document.querySelector('.scene .frame[aria-hidden] .pic')
      return next?.dataset.photo === 'mobile' && next.parentElement.style.clipPath.startsWith('inset(')
    })()`)
    await drag('mouseMoved', 1220)
    await drag('mouseReleased', 1220)
    await expect(where, 'reversing a drag leaves the next product visible', `document.querySelector('.hero').dataset.i === '0' && document.querySelectorAll('.scene img').length === 1`)
  }
  await cdp.press('.tab[data-show="1"]')
  await expect(where, 'the second product does not open', "document.querySelector('.hero').dataset.i === '1'")
  await cdp.key('ArrowLeft')
  await expect(where, 'the left arrow does not select the first product', `document.querySelector('.hero').dataset.i === '0' && ${hasFocus('.tab')}`)
  await cdp.key('ArrowRight')
  await expect(where, 'the right arrow does not select the second product', `document.querySelector('.hero').dataset.i === '1' && ${hasFocus('.tab[data-show="1"]')}`)
  await cdp.press('[data-explore]')
  await expect(where, 'opens the wrong product details', shown('product-1'))
  await expect(where, 'the product panel has no photograph', "document.querySelector('#product-1 .panorama img')?.naturalWidth > 0")
  await expect(where, 'the selected photograph does not settle after a quick reversal', `(() => {
    const photos = document.querySelectorAll('.scene img')
    return photos.length === 1 && photos[0].naturalWidth > 0 &&
      photos[0].dataset.photo === document.querySelector('.tab[aria-pressed="true"]').dataset.photo
  })()`)
  if (await cdp.evaluate("document.querySelector('.hero').scrollTop !== 0")) fail(where, 'the photograph scrolls inside the hero')
  await cdp.key('Escape')
  await cdp.press('.actions [data-tour]')
  await expect(where, 'the tour does not reach the selected product', "document.querySelector('#s1').getAttribute('aria-expanded') === 'true'")
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkHomeDemos(width) {
  const where = `the product tour and drafts at ${width}px`
  await checkHomeSwitches(where, width)
  await cdp.evaluate('new Promise(ok => setTimeout(ok, 1200))')
  for (const index of [2, 3, 0]) {
    await cdp.press('#s' + index)
    await expect(where, 'the tour does not show product ' + index, `document.querySelector('.model').dataset.active === '${index}' && ${shown('e' + index)}`)
    await cdp.evaluate('new Promise(ok => setTimeout(ok, 650))')
  }
  for (const doc of ['Meeting brief', 'Client memo', 'Project proposal']) {
    await cdp.press('.sample-foot button')
    await expect(where, 'cannot read ' + doc, `${shown('reader')} && document.querySelector('#reader-title').textContent === '${doc}' && [...document.querySelectorAll('.reader-pages img')].filter(img => img.naturalWidth > 0).length === 2`)
    const url = await cdp.evaluate("document.querySelector('#save-doc').href")
    const response = await fetch(url)
    if (!response.ok || Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString() !== '%PDF-') fail(where, doc + ' has no PDF')
    await cdp.key('Escape')
    await expect(where, 'Escape does not return to the gallery', hasFocus('.sample-foot button'))
    await cdp.press('[aria-label="Next document"]')
  }
  if (width <= 900) {
    await cdp.press('.menu')
    await expect(where, 'the menu does not open', shown('navigation'))
    await cdp.key('Escape')
    await expect(where, 'Escape does not close the menu and give the focus back', `!${shown('navigation')} && ${hasFocus('.menu')}`)
  }
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function checkHomeContrast(width) {
  const where = `the texts over photographs on the new home page at ${width}px`
  await cdp.open(openOrigin + '/', { width, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
  const height = await cdp.evaluate(`document.fonts.ready.then(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    window.texts = []
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement
      if (!walker.currentNode.data.trim() || !parent.closest('.field') || parent.closest('.btn') || !parent.checkVisibility()) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      const style = getComputedStyle(parent)
      const size = parseFloat(style.fontSize)
      window.texts.push({
        text: walker.currentNode.data.trim().slice(0, 40),
        color: style.color.match(/[\\d.]+/g).map(Number),
        needs: size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5,
        boxes: [...range.getClientRects()].map(r => [r.x + scrollX, r.y + scrollY, r.width, r.height].map(Math.round)),
      })
    }
    const hide = document.createElement('style')
    hide.textContent = '.field :not(.btn, .btn *) { color: transparent !important; }'
    document.head.append(hide)
    return document.documentElement.scrollHeight
  })`)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } })
  const measured = await cdp.evaluate(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), char => char.charCodeAt(0))
    const picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(picture.width, picture.height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(picture, 0, 0)
    const linear = value => value / 255 <= .04045 ? value / 255 / 12.92 : ((value / 255 + .055) / 1.055) ** 2.4
    const light = ([r, g, b]) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b)
    const BLOCK = 3
    return window.texts.map(({ text, color, needs, boxes }) => {
      const [r, g, b, alpha = 1] = color
      let lowest = 21
      for (const [x, y, w, h] of boxes) {
        const pixels = context.getImageData(x, y, Math.max(w, 1), Math.max(h, 1))
        for (let top = 0; top + BLOCK <= pixels.height; top += BLOCK) for (let left = 0; left + BLOCK <= pixels.width; left += BLOCK) {
          const behind = [0, 0, 0]
          for (let i = 0; i < BLOCK * BLOCK; i++) {
            const at = ((top + Math.floor(i / BLOCK)) * pixels.width + left + i % BLOCK) * 4
            for (let c = 0; c < 3; c++) behind[c] += pixels.data[at + c] / (BLOCK * BLOCK)
          }
          const front = [r, g, b].map((value, c) => value * alpha + behind[c] * (1 - alpha))
          const [low, high] = [light(front), light(behind)].sort((one, two) => one - two)
          lowest = Math.min(lowest, (high + .05) / (low + .05))
        }
      }
      return { text, needs, lowest: Math.round(lowest * 100) / 100 }
    })
  })()`)
  if (measured.length < 10) fail(where, `only ${measured.length} texts were found`)
  for (const { text, needs, lowest } of measured) if (lowest < needs) fail(where, `"${text}" has ${lowest}:1 at its weakest spot and needs ${needs}:1`)
  for (const needs of [3, 4.5]) {
    const weakest = measured.filter(one => one.needs === needs).sort((one, two) => one.lowest - two.lowest)[0]
    if (weakest) console.log(`At ${width}px the weakest ${needs === 3 ? 'large text' : 'text'} over a photograph has ${weakest.lowest}:1, "${weakest.text}".`)
  }
}

async function checkLab(width, from = labOrigin, late = false) {
  await checkReading(from, "the Lab's ", ['/', '/missing'], width, late)
}

async function checkLegal(width, from = openOrigin, late = false) {
  await checkReading(from, 'with every page published, ', ['/privacy', '/terms'], width, late)
  const links = await cdp.evaluate("[...document.querySelectorAll('.site-footer a')].map(a => a.getAttribute('href')).join(' ')")
  if (links !== '/privacy /terms /assets/app/licences.txt https://docs.legan.app #top') fail(`the footer of /terms at ${width}px`, `links to ${links}`)
}

async function checkProducts(width) {
  await checkReading(openOrigin, 'with every page published, ', PRODUCT_PATHS.flatMap(path => [path, `${path}?tasks=1`, `${path}?tasks=3`]), width)
  for (const { key, name, stage, open } of PRODUCTS) {
    const where = `${pathOf(key)} at ${width}px`
    await cdp.open(openOrigin + pathOf(key), { width, height: 900 })
    const seen = await cdp.evaluate(`(() => {
      const box = node => { const { left, right } = node.getBoundingClientRect(); return left >= 0 && right <= document.documentElement.clientWidth }
      return {
        title: document.querySelector('h1').innerText.replace(/\\s+/g, ' ').trim(),
        buttons: document.querySelectorAll('main .actions .button').length,
        samples: [...document.querySelectorAll('figure')].filter(node => /\\bSample\\b/.test(node.innerText)).length,
        hides: [...document.querySelectorAll('.shot--end')].some(node => node.querySelector('img').getBoundingClientRect().right > node.getBoundingClientRect().right + 1),
        cut: [...document.querySelectorAll('.site-header a, .site-header button, main h1, main h2, main .actions a, main li')].filter(node => node.checkVisibility() && !box(node)).map(node => node.textContent.trim()),
      }
    })()`)
    if (seen.title !== `Legan ${name} ${stage}`) fail(where, `is headed ${seen.title}`)
    if (seen.buttons !== Number(open)) fail(where, `has ${seen.buttons} buttons to an address that is ${open ? 'open' : 'not open'}`)
    if (seen.samples !== (PAGES[key].shot ? 1 : 0)) fail(where, `has ${seen.samples} pictures that say Sample`)
    if (seen.hides) fail(where, 'cuts the open document off the picture')
    if (seen.cut.length) fail(where, `cuts off ${seen.cut.join(', ')}`)
    if (width === 1440) await checkLinks(where, openOrigin)
    for (const error of cdp.takeErrors()) fail(where, error)
  }
}

async function checkProductKeys(width) {
  for (const { key } of PRODUCTS) {
    const where = `${pathOf(key)} by keyboard at ${width}px`
    await cdp.open(openOrigin + pathOf(key), { width, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await cdp.key('Tab')
    await expect(where, 'the first stop is not the link to the content', hasFocus('.skip'))
    if (PAGES[key].shot) {
      await cdp.evaluate("document.querySelector('.blueprint').focus()")
      await cdp.key('Enter')
      await expect(where, 'the picture does not open', "document.querySelector('dialog').open && document.querySelector('dialog img').naturalWidth > 0")
      await cdp.key('Escape')
      await expect(where, 'Escape does not close the picture and give the focus back', `!document.querySelector('dialog').open && ${hasFocus('.blueprint')}`)
    }
    if (width < 740) {
      await cdp.evaluate("document.querySelector('.menu').focus()")
      await cdp.key('Enter')
      await expect(where, 'the menu does not open on its first link', `${shown('navigation')} && ${hasFocus('#navigation a')}`)
      await cdp.key('Escape')
      await expect(where, 'Escape does not close the menu and give the focus back', `!${shown('navigation')} && ${hasFocus('.menu')}`)
    }
    for (const error of cdp.takeErrors()) fail(where, error)
  }
}

async function checkHome(width) {
  await checkReading(openOrigin, 'with every page published, ', ['/'], width)
  const where = `the new home page at ${width}px`
  const seen = await cdp.evaluate(`(() => {
    const text = node => node.innerText.replace(/\\s+/g, ' ').trim()
    return {
      title: text(document.querySelector('h1')),
      products: [...document.querySelectorAll('.tabs strong')].map(text),
      controls: [...document.querySelectorAll('.switch')].map(text),
      sheets: document.querySelectorAll('.sheet[data-pdf]').length,
    }
  })()`)
  if (seen.title.split(' ').length > 8) fail(where, `its h1 is longer than eight words: ${seen.title}`)
  const listed = ['task', 'bot', 'factory', 'router'].map(key => PRODUCTS.find(product => product.key === key).name)
  if (seen.products.join() !== listed.join() || seen.controls.join() !== listed.join()) fail(where, `the hero and tour must both list ${listed.join(', ')}`)
  if (seen.sheets !== 3) fail(where, 'does not show all three drafts')
  await cdp.press('[data-dialog="guide"]')
  await checkSteps(where, width)
  await cdp.key('Escape')
  await cdp.evaluate('scrollTo(0, 0)')
  if (width === 1440) {
    await checkLinks(where, openOrigin)
    await checkHomeWeight()
  }
}

async function checkSteps(where, width) {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree')
  const byId = new Map(nodes.map(node => [node.nodeId, node]))
  const inside = node => (node.childIds ?? []).map(id => byId.get(id)).filter(Boolean).flatMap(child => (child.ignored ? inside(child) : [child]))
  const read = node => (node.role?.value === 'StaticText' ? node.name.value : inside(node).map(read).join(' ')).replace(/\s+/g, ' ').trim()
  const lists = nodes.filter(node => !node.ignored && node.role?.value === 'list' && node.name?.value === 'How a piece of work goes through Legan')
  if (lists.length !== 1) return fail(where, `a screen reader finds ${lists.length} lists of the five steps`)
  const { node } = await cdp.send('DOM.describeNode', { backendNodeId: lists[0].backendDOMNodeId })
  if (node.nodeName !== 'OL') fail(where, `the five steps are a ${node.nodeName}, not an ordered list`)
  const items = inside(lists[0])
  const heard = items.map(item => `${item.role?.value} ${read(item)}`)
  const listed = STEPS.map(({ who, text }, i) => `listitem ${i + 1} ${who} ${text} `)
  if (heard.length !== listed.length || listed.some((start, i) => !heard[i].startsWith(start))) fail(where, `a screen reader reads the steps as ${heard.join(' | ')}, and the product list says ${listed.join('| ')}`)
  const wrong = await cdp.evaluate(`(() => {
    const steps = [...document.querySelectorAll('.flow li')].map(step => step.getBoundingClientRect())
    return steps.slice(1).some((step, i) => step.left !== steps[i].left || step.top < steps[i].bottom - 1)
  })()`)
  if (wrong) fail(where, `the five steps are not one below the other in their order`)
}

async function checkHomeWeight() {
  const first = await homeWeight("performance.getEntriesByType('navigation')[0].loadEventStart")
  await cdp.evaluate(`(async () => {
    for (let top = 0; top < document.documentElement.scrollHeight; top += innerHeight) {
      scrollTo({ top, behavior: 'instant' })
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    }
    await Promise.all([...document.images].filter(image => image.checkVisibility()).map(image => image.decode()))
  })()`)
  const whole = await homeWeight()
  if (whole.total > HOME_WEIGHT) fail('the new home page', `loads ${whole.total} KB compressed, more than ${HOME_WEIGHT}: ${whole.files}`)
  console.log(`The new home page loads ${first.total} KB compressed before its load event and ${whole.total} KB when read to the end.`)
}

async function homeWeight(before = 'Infinity') {
  const names = await cdp.evaluate(`['/index.html', ...new Set(performance.getEntriesByType('resource').filter(e => e.startTime < ${before}).map(e => new URL(e.name).pathname))]`)
  const sizes = names.map(name => {
    const bytes = readFileSync(join(site, 'dist-open', name))
    return /\.(webp|woff2|png)$/.test(name) ? bytes.length : gzipSync(bytes).length
  })
  return { total: Math.round(sizes.reduce((sum, size) => sum + size, 0) / 1024), files: names.map((name, i) => `${name} ${sizes[i]}`).join(', ') }
}

async function checkCards() {
  for (const from of [origin, openOrigin, formerOrigin]) {
    const sitemap = await (await fetch(from + '/sitemap.xml')).text()
    const seen = new Set()
    for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const page = from + new URL(url).pathname
      const html = await (await fetch(page)).text()
      const tags = Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]+)">/g)].map(([, name, value]) => [name, value]))
      if (tags['og:url'] !== url || tags['twitter:card'] !== 'summary_large_image') fail(page, 'missing or incorrect link preview')
      for (const key of ['title', 'description', 'image', 'image:alt']) {
        if (!tags['og:' + key] || tags['og:' + key] !== tags['twitter:' + key]) fail(page, `missing or inconsistent ${key}`)
      }
      const image = new URL(tags['og:image'])
      if (image.origin !== SITE) fail(page, `unexpected image address ${image}`)
      const response = await fetch(from + image.pathname + image.search)
      const png = Buffer.from(await response.arrayBuffer())
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png') || png.length < 24 || png.toString('ascii', 1, 4) !== 'PNG') {
        fail(page, `${image} did not return a PNG`)
        continue
      }
      if (png.readUInt32BE(16) !== 1200 || png.readUInt32BE(20) !== 630 || tags['og:image:width'] !== '1200' || tags['og:image:height'] !== '630') fail(page, 'expected a 1200 by 630 card')
      const hash = hashOf(png)
      if (!image.href.includes(hash) || seen.has(hash)) fail(page, `${image} is unversioned or repeats another card`)
      seen.add(hash)
    }
    if (!seen.size) fail(from, 'no link previews')
  }
}

async function checkHeld() {
  const answer = async (from, path) => {
    const res = await fetch(from + path)
    return { status: res.status, body: await res.text() }
  }
  const unknown = await answer(origin, '/pricing')
  const [live, checked] = await Promise.all([origin, openOrigin].map(from => answer(from, '/sitemap.xml')))
  const [front, home, now, shipped] = await Promise.all([answer(openOrigin, '/'), answer(openOrigin, '/home'), answer(origin, '/home'), answer(origin, '/')])
  if (home.status !== 200 || home.body !== front.body) fail('/home with every page published', 'is not the page at /')
  if (!front.body.includes('<link rel="canonical" href="https://legan.app/">')) fail('/home with every page published', 'does not name / as its address')
  if (PUBLISHED.home ? now.status !== 200 || now.body !== shipped.body : now.status !== 404 || now.body !== unknown.body) fail('/home', `answers ${now.status} while published.mjs says home: ${PUBLISHED.home}`)
  if (live.body.includes('/home') || checked.body.includes('/home')) fail('/sitemap.xml', 'names /home, which is the page at /')
  for (const file of unusedFiles(dist)) fail(`site/dist/${file}`, 'ships, but no published page uses it')
  for (const [path, group] of [['/privacy', 'legal'], ['/terms', 'legal'], ...PRODUCT_PATHS.map(path => [path, 'products'])]) {
    const { status, body } = await answer(origin, path)
    if (PUBLISHED[group] ? status !== 200 : status !== 404 || body !== unknown.body) fail(path, `answers ${status} while published.mjs says ${group}: ${PUBLISHED[group]}`)
    if (live.body.includes(`<loc>https://legan.app${path}</loc>`) !== PUBLISHED[group]) fail('/sitemap.xml', `does not follow published.mjs for ${path}`)
    if (!checked.body.includes(`<loc>https://legan.app${path}</loc>`)) fail('/sitemap.xml with every page published', `does not name ${path}`)
  }
}

async function checkReading(from, name, paths, width, late = false) {
  for (const path of paths) {
    const where = `${name}${path} at ${width}px${late ? ' with the font late' : ''}`
    await cdp.open(from + path, { width, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
    const shift = await cdp.evaluate(SHIFT_ON_LOAD)
    if (late) drawnInFallback(where, shift)
    if (shift.total > 0.001) fail(where, shiftMessage(shift))
    const seen = await cdp.evaluate(`({
      scroll: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
      h1: document.querySelectorAll('h1').length,
      font: [...document.fonts].some(f => f.family === 'Inter Variable' && f.status === 'loaded'),
      moving: document.getAnimations().length,
      lost: [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href')).filter(href => !document.getElementById(href.slice(1))),
    })`)
    if (seen.scroll > seen.view) fail(where, `scrolls horizontally (${seen.scroll} > ${seen.view})`)
    if (seen.h1 !== 1) fail(where, `expected one h1, found ${seen.h1}`)
    if (!seen.font) fail(where, 'Inter Variable did not load')
    if (seen.moving) fail(where, `${seen.moving} animations run with reduced motion`)
    if (seen.lost.length) fail(where, `links to places that are not on it: ${seen.lost.join(', ')}`)
    await axe(where)
    for (const error of cdp.takeErrors()) if (path !== '/missing' || !error.includes('404')) fail(where, error)
  }
}

async function checkOpeningInParts(width) {
  for (const [from, name, path] of [[formerOrigin, 'the former page ', '/'], ...['/', '/privacy', '/missing', ...PRODUCT_PATHS].map(path => [openOrigin, 'with every page published, ', path])]) {
    const where = `${name}${path} at ${width}px with its opening in parts`
    await cdp.open(`${from}${path}?parts`, { width, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
    const shift = await cdp.evaluate(SHIFT_ON_LOAD)
    if (shift.total > 0.001) fail(where, shiftMessage(shift))
    for (const error of cdp.takeErrors()) if (path !== '/missing' || !error.includes('404')) fail(where, error)
  }
}

async function checkLateFont(width, from, name) {
  const where = `${name}/ at ${width}px with the font after the first paint`
  await withLateFont(async () => {
    await cdp.open(from + '/', { width, height: 900 })
    const shift = await cdp.evaluate(SHIFT_ON_LOAD)
    drawnInFallback(where, shift)
    if (shift.total > 0.001) fail(where, shiftMessage(shift))
  })
  for (const error of cdp.takeErrors()) fail(where, error)
}

function drawnInFallback(where, { fontAt, paintAt }) {
  if (!(paintAt > 0 && fontAt > paintAt)) fail(where, `the font arrived at ${Math.round(fontAt)}ms, not after the first paint at ${Math.round(paintAt)}ms, so the page was never drawn in the fallback`)
}

async function withLateFont(check) {
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.holdFonts(true)
  try {
    await check()
  } finally {
    await cdp.holdFonts(false)
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
}

async function checkAutoplay(where) {
  await cdp.evaluate("document.querySelector('.stage--inbox').scrollIntoView({ block: 'center', behavior: 'instant' })")
  const fault = await cdp.evaluate(`(async () => {
    const when = ${WHEN}
    const version = document.getElementById('v1')
    const email = document.getElementById('email')
    const selected = tab => tab.getAttribute('aria-selected') === 'true'
    if (!await when(() => selected(version), () => version.focus({ preventScroll: true }))) return 'Drafts did not show its first version'
    const [changed] = await Promise.all([when(() => selected(email)), new Promise(ok => setTimeout(ok, 2500))])
    if (!changed) return 'Inbox did not move on to Email'
    return selected(version) ? '' : 'Drafts changed while a version had keyboard focus'
  })()`)
  if (fault) fail(where, fault)
  if (await cdp.evaluate("document.querySelector('.task').hasAttribute('aria-busy')")) fail(where, 'an offscreen run started')
}

async function checkDemos(where) {
  await listenFor('.export [role="status"]', 'Exported')
  const errors = await cdp.evaluate(`(() => {
    const errors = []
    const get = selector => document.querySelector(selector)
    const click = selector => get(selector).click()
    for (const group of document.querySelectorAll('[role="tablist"]')) {
      const tabs = [...group.querySelectorAll('[role="tab"]')]
      tabs[0].focus()
      for (const [key, expected] of [['End', tabs.at(-1)], ['ArrowRight', tabs[0]], ['ArrowLeft', tabs.at(-1)], ['Home', tabs[0]]]) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
        const panel = document.getElementById(expected.getAttribute('aria-controls'))
        if (document.activeElement !== expected || expected.getAttribute('aria-selected') !== 'true' || !panel.checkVisibility() || panel.getAttribute('aria-labelledby') !== expected.id) {
          errors.push(key + ' did not activate ' + expected.id)
        }
      }
    }
    const inboxHeight = get('.thread').offsetHeight
    const workHeight = get('.task').offsetHeight
    const visible = selector => get(selector).checkVisibility({ visibilityProperty: true })
    const open = (selector, id) => {
      click(selector)
      const file = get('[aria-controls="' + id + '"]')
      if (document.activeElement !== file || file.getAttribute('aria-pressed') !== 'true' || get('#' + id).hidden) {
        errors.push(selector + ' did not open ' + id + ' in Library')
      }
    }
    click('#email')
    if (!visible('#mail-thread') || !get('#mail-thread').innerText.includes('to task@in.legan.app')) errors.push('email did not change the thread')
    if (get('.thread').offsetHeight !== inboxHeight) errors.push('email resized Inbox')
    open('.mail-doc', 'brief')
    click('#telegram')
    if (!visible('#messages') || get('#messages .presence span').textContent !== 'bot') errors.push('Telegram bot missing')
    open('.open-brief', 'brief')
    click('#v2')
    click('.highlight')
    if (get('.highlight').getAttribute('aria-pressed') !== 'false') errors.push('cannot hide edits')
    click('.highlight')
    click('#v3')
    if (get('#summary').inert || get('#summary').hidden) errors.push('latest draft stayed inactive')
    click('.edit')
    if (!get('#summary').isContentEditable) errors.push('cannot edit the selected draft')
    click('.edit')
    click('.export')
    click('#guide')
    if (!visible('#art-guide') || document.querySelectorAll('#art-guide .run-steps li').length !== 3) errors.push('guide missing steps')
    click('#diff')
    if (!visible('#art-diff') || document.querySelectorAll('.diffv .add').length !== 6 || document.querySelectorAll('.diffv .remove').length !== 2) errors.push('incorrect proposal diff')
    click('#overview')
    if (!visible('#art-overview') || get('.draft-status').textContent !== 'Proposed') errors.push('overview missing proposed draft')
    click('.as-worked')
    if (!visible('#work-steps') || get('.as-worked').getAttribute('aria-expanded') !== 'true') errors.push('step history did not expand')
    if (get('.task').offsetHeight !== workHeight) errors.push('step history resized Work')
    click('.as-worked')
    if (visible('#work-steps')) errors.push('step history did not collapse')
    open('.as-attached', 'notes')
    open('.as-widget-foot a', 'proposal')
    click('#diff')
    click('.replay')
    if (!visible('#art-overview')) errors.push('replay did not return to Overview')
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && (!visible('.as-live') || get('.draft-status').textContent !== 'Writing' || !get('.as-live [aria-label="Running"]'))) errors.push('work did not start')
    if (get('.task').offsetHeight !== workHeight) errors.push('replay resized Work')
    click('#lotus')
    if (!get('#deck').checkVisibility({ visibilityProperty: true })) errors.push('Lotus deck is missing')
    click('[aria-controls="rates"]')
    if (!get('#rates').checkVisibility({ visibilityProperty: true })) errors.push('source preview is missing')
    return errors
  })()`)
  for (const error of errors) fail(where, error)
  await heard(where, 'Exported')
  await until(where, `document.querySelector('.as-done:not([hidden])') && document.querySelector('.checks span').textContent === 'Passed'`, 15000)
  const linked = await cdp.evaluate(`(() => {
    document.querySelector('.review-draft').click()
    const file = document.querySelector('[aria-controls="proposal"]')
    return document.activeElement === file && file.getAttribute('aria-pressed') === 'true' && !document.getElementById('proposal').hidden
  })()`)
  if (!linked) fail(where, 'the generated proposal did not open its file in Library')
}

async function checkReducedMotion() {
  const where = 'the former page / with reduced motion'
  await cdp.open(formerOrigin + '/', { width: 390, height: 900 }, [{ name: 'prefers-reduced-motion', value: 'reduce' }])
  const running = await cdp.evaluate(`document.getAnimations()
    .filter(a => a.timeline instanceof DocumentTimeline && a.playState === 'running')
    .map(a => a.animationName || a.constructor.name)`)
  if (running.length) fail(where, `animations still run: ${running.join(', ')}`)
  await checkDemos(where)
  if (await cdp.evaluate('document.getAnimations().some(a => a.playState === "running")')) fail(where, 'demo interaction started an animation')
  for (const error of cdp.takeErrors()) fail(where, error)
}

async function startBackend() {
  const sessions = new Map()
  const workspaces = new Map()
  const taken = new Set(['taken-co'])
  const sent = []
  const signOuts = []
  const records = new Map()
  const streams = new Set()
  const consent = { returnsTo: '', seen: [] }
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
    const session = /(?:^|; )__Host-legan_session=(\w+)/.exec(req.headers.cookie || '')?.[1]
    const email = sessions.get(session)
    const answer = address => ({ account: { id: 'acct_' + address.split('@')[0], email: address }, workspace: workspaces.get(address) ?? null })
    const signedIn = account => {
      const id = 's' + Math.random().toString(36).slice(2)
      sessions.set(id, account)
      res.setHeader('set-cookie', `__Host-legan_session=${id}; Path=/; Secure; HttpOnly; SameSite=Lax`)
      json(res, 200, answer(account))
    }
    if (req.method === 'POST' && req.headers.origin !== req.headers['x-legan-origin']) return refuse(res, 403, 'origin_refused')
    if (req.url === '/api/auth/start') {
      sent.push(body.email)
      if (body.email === 'limited@example.com') return refuse(res, 429, 'auth_rate_limited', { 'retry-after': '42' })
      if (body.email === 'down@example.com') return refuse(res, 503, 'mail_failed')
      return json(res, 204, null)
    }
    if (req.url === '/api/auth/link') return body.token === 'good-token' ? json(res, 200, { email: 'link@example.com' }) : refuse(res, 400, 'auth_code_invalid')
    if (req.url === '/api/auth/verify') {
      if (body.token === 'good-token') return signedIn('link@example.com')
      if (body.code === '123456') return signedIn(body.email.toLowerCase())
      if (body.code === '999999') return refuse(res, 400, 'auth_too_many_tries')
      return refuse(res, 400, 'auth_code_invalid')
    }
    if (req.url === '/api/auth/session') return email ? json(res, 200, answer(email)) : refuse(res, 401, 'unauthenticated')
    if (req.url === '/api/auth/workspace' && req.method === 'POST') {
      if (!email) return refuse(res, 401, 'unauthenticated')
      const slug = body.slug ?? body.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      if (taken.has(slug)) return json(res, 409, { error: { code: 'slug_taken', message: `legan.app/${slug} is taken. Try legan.app/${slug}-2.`, suggestion: `${slug}-2` } })
      taken.add(slug)
      workspaces.set(email, { slug, name: body.name })
      return json(res, 201, answer(email))
    }
    if (req.url.startsWith('/api/sync/') && !email) return refuse(res, 401, 'unauthenticated')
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
    if (req.url.startsWith('/api/grants/')) consent.seen.push(req.url.slice(12))
    if (req.url === '/api/grants/ask') {
      const asks = new URLSearchParams(body.query).get('client_id')
      if (asks === 'closed') return refuse(res, 403, 'agents_not_open')
      if (asks === 'faulty') return json(res, 200, { fault: 'It has a mistake.', returnsTo: new URL(consent.returnsTo).origin, to: `${consent.returnsTo}?error=invalid_request&state=two` })
      return json(res, 200, { ask: 'Ab0_-'.padEnd(43, 'x') })
    }
    if (req.url === '/api/grants/open') return json(res, 200, { app: 'Agent', returnsTo: 'https://agent.example.com', level: 'act', email: 'mai@kestrel.example', workspace: 'acct_1', workspaces: [{ id: 'acct_1', name: 'Kestrel Co', slug: 'kestrel', isOpen: true }], projects: [{ id: 'portal', name: 'Client portal' }], repositories: [] })
    if (req.url === '/api/grants/answer') return json(res, 200, { to: `${consent.returnsTo}?${body.choice ? 'code=one' : 'error=access_denied'}&state=two` })
    if (req.url === '/api/auth/sign-out') {
      if (session) signOuts.push(session)
      sessions.delete(session)
      return json(res, 204, null, { 'set-cookie': '__Host-legan_session=; Path=/; Secure; Max-Age=0' })
    }
    refuse(res, 404, 'not_found')
  })
  await new Promise(ok => stub.listen(0, '127.0.0.1', ok))
  return {
    origin: `http://127.0.0.1:${stub.address().port}`,
    sent,
    signOuts,
    consent,
    close: () => {
      for (const stream of streams) stream.end()
      stub.closeAllConnections()
      stub.close()
    },
  }
}

function shiftMessage({ total, shifted }) {
  return `layout shift ${total.toFixed(4)} on load: ${shifted.join('; ') || 'no sources reported'}`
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
  return `(document.getElementById('${id}')?.textContent ?? '')`
}
function typeInto(id, value) {
  return `(() => {
    const el = document.getElementById('${id}')
    el.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new InputEvent('input', { bubbles: true }))
    return true
  })()`
}
function submit(id) {
  return `(document.getElementById('${id}').form.requestSubmit(), true)`
}
function pageErrors() {
  return cdp.takeErrors().filter(error => !/Failed to load resource: the server responded with a status of (4\d\d|5\d\d)/.test(error))
}

async function layout(where) {
  const page = await cdp.evaluate(`({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, h1: [...document.querySelectorAll('h1')].filter(h => h.checkVisibility()).length })`)
  if (page.scroll > page.view) fail(where, `scrolls horizontally (${page.scroll} > ${page.view})`)
  if (page.h1 !== 1) fail(where, `shows ${page.h1} headings instead of one`)
}

async function signInWithCode(where, email) {
  await cdp.evaluate(typeInto('email', email))
  await cdp.evaluate(submit('email'))
  await until(where, visible('code'))
  await cdp.evaluate(typeInto('code', '123456'))
}

async function here() {
  return cdp.evaluate('location.pathname + location.search + location.hash')
}

async function logOut(where) {
  const signOutsBefore = backend.signOuts.length
  await cdp.evaluate(`(document.querySelector('.rail-ws').click(), true)`)
  const item = `[...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim().startsWith('Log out'))`
  await until(where, `!!${item}`)
  await cdp.evaluate(`(${item}.click(), true)`)
  await until(where, `location.pathname === '/login'`, 10000)
  if (backend.signOuts.length !== signOutsBefore + 1) fail(where, 'Log out in the app did not end the session on the server')
}

async function checkLicences(slug, width) {
  const where = `/${slug}/settings at ${width}px`
  const link = `[...document.querySelectorAll('a')].find(a => a.textContent === 'Open-source licenses')`
  await cdp.open(origin + `/${slug}/settings`, { width, height: 900 })
  if (!await until(where, `!!${link}`, 20000)) return
  const { href, target, inside } = await cdp.evaluate(`(() => {
    const a = ${link}
    a.scrollIntoView({ block: 'center' })
    const box = a.getBoundingClientRect()
    return { href: a.href, target: a.target, inside: box.width > 0 && box.left >= 0 && box.right <= document.documentElement.clientWidth }
  })()`)
  if (!inside) fail(where, 'the licences link is cut off')
  if (target !== '_blank') fail(where, 'the licences link leaves the app')
  await cdp.open(href, { width, height: 900 })
  const file = await cdp.evaluate(`({ type: document.contentType, charset: document.characterSet, text: document.body.textContent })`)
  if (file.type !== 'text/plain' || file.charset !== 'UTF-8') fail(href, `opens as ${file.type} in ${file.charset}`)
  for (const part of ['react-dom', 'docx', 'jszip', 'António Afonso', 'The Inter Project Authors', 'The Carlito Project Authors']) if (!file.text.includes(part)) fail(href, `does not name ${part}`)
}

async function checkSignIn() {
  backendOrigin = backend.origin
  for (const width of [390, 1440]) {
    const where = `/login at ${width}px`
    const email = `ada-${width}@example.com`
    const slug = `ada${width}studio`
    await cdp.open(origin + '/login', { width, height: 900 })
    await until(where, `document.activeElement?.id === 'email'`)
    await layout(where)
    await axe(where)

    await cdp.evaluate(submit('email'))
    await until(where, `/Enter your email/.test(${text('email-error')}) && document.getElementById('email').getAttribute('aria-invalid') === 'true' && document.getElementById('email-error').getAttribute('role') === 'alert'`)
    await cdp.evaluate(typeInto('email', 'limited@example.com'))
    await cdp.evaluate(submit('email'))
    await until(where, `/Wait 42 seconds, then try again/.test(${text('email-error')})`)
    await cdp.evaluate(typeInto('email', 'down@example.com'))
    await cdp.evaluate(submit('email'))
    await until(where, `/couldn’t send the email/.test(${text('email-error')})`)

    await cdp.evaluate(typeInto('email', email.replace('ada', 'Ada')))
    await cdp.evaluate(submit('email'))
    await until(where, visible('code'))
    await until(where, `document.activeElement?.id === 'code'`)
    if (await cdp.evaluate(`document.querySelector('.auth-address').textContent`) !== email) fail(where, 'the code step does not name the address')
    await until(where, `document.getElementById('resend').disabled && /Resend code in \\d+s/.test(${text('resend')})`)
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

    const step = `${where} workspace step`
    await until(step, visible('workspace'))
    await until(step, `document.activeElement?.id === 'workspace-name'`)
    await layout(step)
    await axe(step)
    await cdp.evaluate(submit('workspace-name'))
    await until(step, `/Enter a name/.test(${text('workspace-name-error')})`)
    await cdp.evaluate(typeInto('workspace-name', 'Taken Co'))
    await until(step, `${text('workspace-name-hint')} === location.host + '/taken-co'`)
    await cdp.evaluate(submit('workspace-name'))
    await until(step, `document.getElementById('workspace-slug')?.value === 'taken-co-2' && document.activeElement?.id === 'workspace-slug'`)
    if (!/taken-co is taken/.test(await cdp.evaluate(text('workspace-slug-error')))) fail(step, 'a taken address is not named')
    if (await cdp.evaluate(`document.getElementById('workspace-slug').getAttribute('aria-invalid')`) !== 'true') fail(step, 'a taken address does not mark the field invalid')
    await layout(step + ' with the address')
    await axe(step + ' with the address')
    await cdp.evaluate(typeInto('workspace-name', `Ađa ${width} Studio`))
    await cdp.evaluate(typeInto('workspace-slug', slug))
    await cdp.evaluate(submit('workspace-name'))
    await until(step, `location.pathname.split('/')[1] === '${slug}'`)
    await until(`/${slug} at ${width}px`, appAt(slug), 20000)
    if (await cdp.evaluate(`document.querySelectorAll('.rail-ws').length`) !== 1) fail(`/${slug} at ${width}px`, 'the workspace is not drawn')

    for (const [path, expected] of [
      ['/login', `/${slug}/`],
      ['/signup', `/${slug}/`],
      ['/', `/${slug}/`],
      ['/app/#/projects', `/${slug}/projects`],
      ['/app/projects/launch-plan', `/${slug}/projects/launch-plan`],
      ['/someone-else/projects#/projects', `/${slug}/`],
      [`/${slug}#/projects?tab=all`, `/${slug}/projects?tab=all`],
    ]) {
      await cdp.open(origin + path, { width, height: 900 })
      await until(`${path} signed in at ${width}px`, appAt(slug), 20000)
      const at = await here()
      if (expected.endsWith('/') ? !at.startsWith(expected) : at !== expected) fail(`${path} signed in at ${width}px`, `landed on ${at}, expected ${expected}`)
    }

    await checkLicences(slug, width)

    await cdp.open(origin + `/${slug}/projects`, { width, height: 900 })
    await until(`/${slug}/projects at ${width}px`, appAt(slug), 20000)
    await cdp.evaluate('(location.reload(), true)')
    await new Promise(ok => setTimeout(ok, 300))
    await until(`/${slug}/projects reloaded at ${width}px`, appAt(slug), 20000)
    if (await here() !== `/${slug}/projects`) fail(`/${slug}/projects at ${width}px`, `a reload moved to ${await here()}`)
    const inApp = `/${slug}/projects link at ${width}px`
    await cdp.evaluate(`(window.stayed = true, document.querySelector('.rail a.rail-item[href="/${slug}/inbox"]').click(), true)`)
    await until(inApp, `location.pathname === '/${slug}/inbox' && window.stayed === true`)
    await cdp.evaluate('(history.back(), true)')
    await until(inApp + ' back', `location.pathname === '/${slug}/projects' && window.stayed === true && !!document.querySelector('#root .rail-ws')`)

    await logOut(where)

    await cdp.evaluate(`(sessionStorage.removeItem('legan-rendered'), true)`)
    await cdp.open(origin + `/${slug}/projects?tab=all`, { width, height: 900 })
    await until(`signed-out /${slug} at ${width}px`, `location.pathname === '/login'`, 10000)
    const flashed = await cdp.evaluate(`sessionStorage.getItem('legan-rendered')`)
    if (flashed) fail(`signed-out /${slug} at ${width}px`, `the app drew itself at ${flashed} before going to /login`)
    if (await cdp.evaluate('location.search') !== '?next=' + encodeURIComponent(`/${slug}/projects?tab=all`)) fail(`signed-out /${slug} at ${width}px`, `the sign-in page does not remember the address: ${await here()}`)
    await until(where, `document.activeElement?.id === 'email'`)
    await until(where, `[...document.querySelectorAll('.auth-help button')].some(b => b.textContent === 'Forget last sign-in method')`)
    if (await cdp.evaluate(`!!document.querySelector('.auth-last')`)) fail(where, 'the only way to log in is marked as the last used one')
    await cdp.evaluate(`document.querySelector('.auth-switch a').click()`)
    await until(where, `location.pathname === '/signup' && document.activeElement?.id === 'email'`)
    if (await cdp.evaluate(`!!document.querySelector('.auth-help')`)) fail(where, 'sign-up offers to forget the last login method')
    await signInWithCode(where + ' returning', email)
    await until(where + ' returning', appAt(slug), 20000)
    if (await here() !== `/${slug}/projects?tab=all`) fail(where + ' returning', `a returning account landed on ${await here()} instead of where it was`)
    if (await cdp.evaluate(visible('workspace')).catch(() => false)) fail(where + ' returning', 'a returning account saw the workspace step')
    await logOut(where + ' returning')
    for (const error of pageErrors()) fail(where, error)
  }

  await checkKeyboard()
  await checkTheme()

  await cdp.open(origin + '/', { width: 390, height: 900 })
  await cdp.open(origin + '/login#token=good-token', { width: 390, height: 900 })
  await pressLink('/login#token')
  await until('/login#token', visible('workspace'))
  if (await cdp.evaluate('location.hash')) fail('/login#token', 'the token stays in the address')
  await cdp.open(origin + '/', { width: 390, height: 900 })
  if (await cdp.evaluate('location.pathname') !== '/login') fail('/ signed in without a workspace', `stayed on ${await cdp.evaluate('location.pathname')}`)
  await until('/login without a workspace', visible('workspace'))
  const out = await cdp.evaluate(`fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status, e => String(e) + ' ' + location.href)`)
  if (out !== 204) fail('sign out without a workspace', String(out))

  await cdp.open(origin + '/', { width: 390, height: 900 })
  await cdp.open(origin + '/login#token=used-token', { width: 390, height: 900 })
  await until('/login#token=used', `/used or has expired/.test(${text('email-error')})`)
  if (await cdp.evaluate('location.hash')) fail('/login#token=used', 'the token stays in the address')
  for (const error of pageErrors()) fail('/login#token', error)

  backendOrigin = ''
  await cdp.open(origin + '/login', { width: 390, height: 900 })
  await cdp.evaluate(typeInto('email', 'ada@example.com'))
  await cdp.evaluate(submit('email'))
  await until('/login without a backend', `/can’t be reached/.test(${text('email-error')})`)
  await cdp.evaluate(`(sessionStorage.removeItem('legan-rendered'), true)`)
  await cdp.open(origin + '/ada390studio#/projects', { width: 390, height: 900 })
  await until('/<workspace> without a backend', `/having trouble right now/.test(document.body.innerText)`, 15000)
  if (await cdp.evaluate('location.pathname') !== '/ada390studio') fail('/<workspace> without a backend', 'left the app page')
  if (await cdp.evaluate(`document.querySelectorAll('.rail-ws').length`)) fail('/<workspace> without a backend', 'drew the workspace')
  backendOrigin = backend.origin
  await cdp.evaluate(`([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Try again').click(), true)`)
  await until('/<workspace> retry with the backend back', `location.pathname === '/login'`, 15000)
  backendOrigin = ''
  for (const error of pageErrors()) fail('without a backend', error)
}

async function focused() {
  return cdp.evaluate(`(() => { const el = document.activeElement; return el?.id || el?.getAttribute('aria-label') || el?.textContent.trim() || el?.tagName })()`)
}

async function expectFocus(where, expected) {
  const end = Date.now() + 5000
  let at = await focused()
  while (at !== expected && Date.now() < end) {
    await new Promise(ok => setTimeout(ok, 50))
    at = await focused()
  }
  if (at !== expected) fail(where, `focus is on ${at}, expected ${expected}`)
}

async function pressLink(where) {
  await until(where, visible('link') + ` && ${text('link-email')} === 'link@example.com'`)
  const session = await cdp.evaluate(`fetch('/api/auth/session').then(r => r.status)`)
  if (session !== 401) fail(where, `opening the link answered ${session} for the session before the press`)
  await cdp.evaluate(`document.getElementById('link-log-in').click()`)
}

async function checkKeyboard() {
  const where = '/login by keyboard only'
  await cdp.open(origin + '/login?next=%2Fkbstudio%2Fprojects', { width: 390, height: 900 })
  await expectFocus(where, 'email')
  await cdp.key('Tab')
  await expectFocus(where, 'continue-email')
  await cdp.key('Tab', { shift: true })
  await cdp.key('Tab', { shift: true })
  await expectFocus(where, 'Legan home')
  await cdp.key('Tab')
  await expectFocus(where, 'email')
  await cdp.type('kb@example.com')
  await cdp.key('Enter')
  await until(where, visible('code'))
  await expectFocus(where, 'code')
  await cdp.key('Tab', { shift: true })
  await expectFocus(where, 'change-email')
  await cdp.key('Enter')
  await until(where, visible('email'))
  await expectFocus(where, 'email')
  if (await cdp.evaluate(`document.getElementById('email').value`) !== 'kb@example.com') fail(where, 'Use a different email lost what was typed')
  await cdp.key('Enter')
  await until(where, visible('code'))
  await expectFocus(where, 'code')
  await cdp.type('123456')
  await until(where, visible('workspace'))
  await expectFocus(where, 'workspace-name')
  await cdp.type('Taken Co')
  await cdp.key('Enter')
  await until(where, `document.getElementById('workspace-slug')?.value === 'taken-co-2'`)
  await expectFocus(where, 'workspace-slug')
  if (!(await cdp.evaluate(`(() => { const el = document.getElementById('workspace-slug'); return el.selectionStart === 0 && el.selectionEnd === el.value.length })()`))) fail(where, 'the suggested address is not selected, so typing does not replace it')
  await cdp.type('kbstudio')
  await cdp.key('Enter')
  await until(where, appAt('kbstudio'), 20000)
  if ((await here()) !== '/kbstudio/projects') fail(where, `landed on ${await here()} instead of the next address`)
  await logOut(where)
  for (const error of pageErrors()) fail(where, error)
}

async function checkTheme() {
  for (const scheme of ['light', 'dark']) {
    const where = `/login with a ${scheme} system theme`
    await cdp.open(origin + '/login', { width: 390, height: 900 }, [{ name: 'prefers-color-scheme', value: scheme }])
    await until(where, `document.documentElement.dataset.theme === '${scheme}'`)
    await axe(where)
  }
  await cdp.open(origin + '/login', { width: 390, height: 900 }, [{ name: 'prefers-color-scheme', value: 'light' }])
}

async function checkConnectAgent() {
  const heading = title => `document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`
  const NOT_YET = 'Connecting agents to Legan isn’t open yet'
  const QUESTION = 'Connect this app to Legan?'
  backendOrigin = backend.origin
  for (const [width, scheme] of [[390, 'light'], [1440, 'dark']]) for (const [query, title] of [['?client_id=closed&state=two', NOT_YET], ['?client_id=web&state=two', QUESTION]]) {
    const where = `/oauth/authorize that shows “${title}” at ${width}px with a ${scheme} system theme`
    await cdp.open('about:blank', { width, height: 900 })
    await cdp.open(origin + '/oauth/authorize' + query, { width, height: 900 }, [{ name: 'prefers-color-scheme', value: scheme }])
    if (!await until(where, heading(title))) continue
    if (!await cdp.evaluate(`document.scripts[0].getAttribute('src') === '/assets/app/recover.js'`)) fail(where, 'does not load the recovery script first, so a deploy can leave it blank')
    await layout(where)
    await axe(where)
    for (const error of pageErrors()) fail(where, error)
  }
  await checkPressedTooSoon(heading(QUESTION))
  await checkHeldEnter(heading(QUESTION))
  await checkWaysBack(heading(QUESTION))
  backendOrigin = ''
}

function settled() {
  return new Promise(ok => setTimeout(ok, 700))
}

async function checkPressedTooSoon(isAsked) {
  const where = 'Allow and Deny on /oauth/authorize right after the page is there'
  const press = `for (const button of document.querySelectorAll('.consent-answer button')) button.click()`
  const { seen } = backend.consent
  seen.length = 0
  backend.consent.returnsTo = origin + '/404'
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    new MutationObserver((_, watcher) => {
      if (!document.querySelector('.consent-answer')) return
      watcher.disconnect()
      ${press}
      requestAnimationFrame(() => { ${press}; window.wasPressed = true })
    }).observe(document, { childList: true, subtree: true })
  ` })
  await cdp.open(origin + '/oauth/authorize?client_id=web&state=two', { width: 1000, height: 900 })
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  if (!await until(where, `window.wasPressed && ${isAsked}`)) return
  await settled()
  await cdp.evaluate(`window.dispatchEvent(new Event('focus')); ${press}`)
  await settled()
  if (seen.includes('answer') || !await cdp.evaluate(isAsked)) fail(where, 'sends an answer')
  if (!await cdp.evaluate(`document.querySelector('.consent-answer [role=status]').textContent === 'Press again to confirm.'`)) fail(where, 'does not ask for another press')
  await cdp.press('.consent-answer button:nth-of-type(1)')
  await until(where, `document.querySelector('h1')?.textContent === 'You denied this app' || location.pathname === '/404'`)
  if (seen.filter(step => step === 'answer').length !== 1) fail(where, `sends ${seen.join(', ')} once the page has been there for a moment`)
  cdp.takeErrors()
}

async function checkHeldEnter(isAsked) {
  const { seen } = backend.consent
  backend.consent.returnsTo = origin + '/404'
  for (const [n, name] of [[1, 'Deny'], [2, 'Allow']]) {
    const where = `Enter held on ${name} of /oauth/authorize`
    seen.length = 0
    await cdp.open(origin + '/oauth/authorize?client_id=web&state=two', { width: 1000, height: 900 })
    if (!await until(where, isAsked)) continue
    await settled()
    await cdp.evaluate(`document.querySelector('.consent-answer button:nth-of-type(${n})').focus(); window.dispatchEvent(new Event('focus'))`)
    await cdp.key('Enter', { heldFor: 1500 })
    if (seen.includes('answer') || !await cdp.evaluate(isAsked)) fail(where, 'sends an answer')
    if (!await cdp.evaluate(`document.querySelector('.consent-answer [role=status]')?.textContent === 'Press again to confirm.'`)) fail(where, 'does not ask for another press')
    await cdp.key('Enter')
    await until(where, `location.pathname === '/404'`)
    if (seen.filter(step => step === 'answer').length !== 1) fail(where, `sends ${seen.join(', ')} after one fresh press`)
    cdp.takeErrors()
  }
}

async function checkWaysBack(isAsked) {
  const page = body => `<!doctype html><meta charset="utf-8"><title>Agent</title><script>${body}</script>`
  const agent = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x')
    res.writeHead(200, { 'content-type': types['.html'] })
    res.end(pathname === '/start' ? page(`
      const heard = new BroadcastChannel('agent')
      heard.onmessage = ({ data }) => { window.back = data }
      window.connect = address => { window.popup = window.open(address, 'connect', 'popup,width=600,height=700'); return !!window.popup }
    `) : pathname === '/framed' ? `<!doctype html><title>Agent</title><iframe src="${origin}/oauth/authorize?client_id=web&state=two" onload="window.isFramed = true"></iframe>` : page(`new BroadcastChannel('agent').postMessage({ query: location.search, hasOpener: !!window.opener })`))
  })
  await new Promise(ok => agent.listen(0, '127.0.0.1', ok))
  const loopback = `http://127.0.0.1:${agent.address().port}`
  const https = 'https://agent.example.com'
  const requested = []
  const tab = currentTab()
  tab.tells(({ method, params }) => {
    if (method === 'Page.frameRequestedNavigation') requested.push(params.url)
    if (method === 'Fetch.requestPaused') tab.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html' }], body: Buffer.from('<!doctype html><title>Agent</title>').toString('base64') }).catch(() => {})
  })
  const size = { width: 1000, height: 900 }
  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${https}/*` }] })
    for (const [name, button, base] of [['https', 'Allow', `${https}/callback`], ['https', 'Deny', `${https}/callback`], ['loopback', 'Allow', `${loopback}/callback`], ['cursor:', 'Allow', 'cursor://agent.example/callback']]) {
      const where = `${button} on /oauth/authorize for an app that returns to ${name}`
      backend.consent.returnsTo = base
      requested.length = 0
      await cdp.open(origin + '/oauth/authorize?client_id=web&state=two', size)
      if (!await until(where, isAsked)) continue
      await settled()
      const pressed = button === 'Deny' ? 1 : 2
      await cdp.press(`.consent-answer button:nth-of-type(${pressed})`)
      const to = `${base}?${button === 'Allow' ? 'code=one' : 'error=access_denied'}&state=two`
      if (name === 'cursor:') {
        await until(where, `document.querySelector('h1')?.textContent === 'You allowed this app'`)
        const end = Date.now() + 5000
        while (!requested.includes(to) && Date.now() < end) await new Promise(ok => setTimeout(ok, 50))
        if (!requested.includes(to)) fail(where, `asks the browser to go to ${requested.join(', ') || 'nothing'} instead of ${to}`)
      } else await until(where, `location.href === ${JSON.stringify(to)}`)
      for (const error of pageErrors()) if (!/Failed to launch 'cursor:/.test(error)) fail(where, error)
    }
    await cdp.send('Fetch.disable')

    const framed = 'a page of an app with /oauth/authorize in a frame'
    backend.consent.seen.length = 0
    await cdp.open(`${loopback}/framed`, size)
    await until(framed, 'window.isFramed')
    await settled()
    if (backend.consent.seen.length) fail(framed, `opens the request: ${backend.consent.seen.join(', ')}`)
    cdp.takeErrors()

    const where = 'an app that opens /oauth/authorize in a popup'
    backend.consent.returnsTo = `${loopback}/callback`
    await cdp.open(`${loopback}/start`, size)
    const { result } = await cdp.send('Runtime.evaluate', { expression: `connect(${JSON.stringify(origin + '/oauth/authorize?client_id=faulty&state=two')})`, userGesture: true, returnByValue: true })
    if (!result.value) fail(where, 'could not open the popup')
    else if (!await browser.pressAt(origin + '/oauth/authorize', '.consent-message button')) fail(where, 'has no button that goes back')
    else if (await until(where, `!!window.back`, 15000)) {
      const seen = await cdp.evaluate(`({ ...window.back, looksClosed: window.popup.closed })`)
      console.log(`${where}: ${JSON.stringify(seen)}`)
      if (seen.query !== '?error=invalid_request&state=two') fail(where, `comes back with ${seen.query}`)
    }
    for (const error of pageErrors()) fail(where, error)
  } finally {
    tab.tells(null)
    await cdp.send('Fetch.disable')
    agent.close()
  }
}

async function checkDeploySkew() {
  const signIn = `!!document.getElementById('email')`
  const panel = kind => `(document.querySelector('#root [data-recover="${kind}"]')?.textContent ?? '')`
  const reloadFocused = `document.activeElement?.textContent === 'Reload'`
  const pages = () => served.filter(path => path === '/assets/app/login').length
  const quiet = () => { missing = () => false; unreachable = () => false }
  const settled = where => until(`${where}, before it starts`, `performance.getEntriesByType('navigation')[0].loadEventEnd > 0`, 25000)
  const fresh = async where => {
    await settled(where)
    quiet()
    await cdp.open(origin + '/login', { width: 1440, height: 900 })
    await cdp.evaluate('sessionStorage.clear(), true')
    cdp.takeErrors()
    return pages()
  }
  await cdp.send('Network.enable')
  await cdp.send('Network.clearBrowserCookies')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await settled('the deploy checks')
  await cdp.open(origin + '/login', { width: 1440, height: 900 })
  const entry = await cdp.evaluate(`document.querySelector('script[type=module]').getAttribute('src')`)
  try {
    let where = 'a deploy whose new script is missing for the first four loads'
    let before = await fresh(where)
    const asked = []
    missing = path => {
      if (path !== entry) return false
      const load = pages() - before
      asked[load] ??= performance.now()
      return load <= 4
    }
    const reach = async expression => {
      if (await until(where, expression, 25000)) return true
      const shown = await Promise.race([cdp.evaluate(`document.querySelector('#root [data-recover]')?.dataset.recover ?? 'none'`), new Promise(ok => setTimeout(ok, 1000, 'unknown'))]).catch(() => 'unknown')
      fail(where, `loaded the page ${pages() - before} times, and its recover panel is: ${shown}`)
      return false
    }
    const [, updating] = await Promise.all([
      cdp.open(origin + '/login', { width: 1440, height: 900 }),
      reach(`${panel('updating')}.startsWith('Updating Legan…')`),
    ])
    if (updating && await reach(`${signIn} && performance.getEntriesByType('navigation')[0].type === 'reload'`)) {
      const loads = pages() - before
      if (loads !== 5) fail(where, `loaded the page ${loads} times instead of once and four spaced reloads`)
      for (let load = 1; load <= 4; load++) {
        const pause = asked[load + 1] - asked[load]
        if (!(pause >= load * 1000)) fail(where, `asked for the script again after ${Math.round(pause)} ms, sooner than ${load} s after load ${load}`)
      }
    }

    where = 'a deploy whose new script stays missing'
    before = await fresh(where)
    missing = path => path === entry
    await cdp.open(origin + '/login', { width: 1440, height: 900 })
    if (await until(where, `${panel('stuck')}.startsWith('Legan didn’t finish updating') && ${reloadFocused}`, 45000)) {
      const given = pages() - before
      await new Promise(ok => setTimeout(ok, 4000))
      if (pages() - before !== given) fail(where, 'kept reloading after it gave up')
      if (given !== 8) fail(where, `loaded the page ${given} times instead of once and seven spaced reloads`)
      if (/connection/i.test(await cdp.evaluate(panel('stuck')))) fail(where, 'blames the connection for a missing file')
    }

    where = 'a page that loses the network'
    before = await fresh(where)
    unreachable = path => path === entry || path === '/version.json'
    await cdp.open(origin + '/login', { width: 1440, height: 900 })
    if (await until(where, `${panel('offline')}.startsWith('Legan can’t be reached') && ${reloadFocused}`, 10000)) {
      await new Promise(ok => setTimeout(ok, 2500))
      if (pages() - before !== 1) fail(where, `loaded the page ${pages() - before} times instead of once`)
    }

    const workspacePage = origin + '/ada1440studio/issues'
    const recoverShown = kind => `${panel(kind)} && document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('[data-recover="${kind}"]') !== null`
    await fresh('a workspace page')
    await cdp.open(workspacePage, { width: 1440, height: 900 })
    const appEntry = await cdp.evaluate(`document.querySelector('script[type=module]').getAttribute('src')`)
    if (!await cdp.evaluate(`!!document.querySelector('.boot')`)) fail('a workspace page', 'has no start-up shell to check the recover panels against')

    where = 'a workspace page whose new script is missing, with the start-up shell drawn'
    await fresh(where)
    missing = path => path === appEntry
    await cdp.open(workspacePage, { width: 1440, height: 900 })
    await until(where, `${panel('updating')}.startsWith('Updating Legan…') && ${recoverShown('updating')}`)

    where = 'a workspace page that loses the network, with the start-up shell drawn'
    await fresh(where)
    unreachable = path => path === appEntry || path === '/version.json'
    await cdp.open(workspacePage, { width: 1440, height: 900 })
    if (await until(where, recoverShown('offline'), 10000) && !(await cdp.evaluate(panel('offline'))).startsWith('Legan can’t be reached')) fail(where, 'did not say Legan can’t be reached')

    where = 'an open page whose lazy chunk is gone after a deploy'
    before = await fresh(where)
    await cdp.evaluate(`(import('/assets/app/gone-12345678.js'), true)`)
    if (await until(where, `${signIn} && performance.getEntriesByType('navigation')[0].type === 'reload'`, 8000) && pages() - before !== 1) fail(where, `loaded the page ${pages() - before} times instead of one reload`)
  } finally {
    quiet()
    cdp.takeErrors()
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
}

async function checkPageParts() {
  const slug = 'parts-studio'
  const where = 'Router when the connection drops before its settings part arrives'
  const button = `[...document.querySelectorAll('.panel button')].find(b => b.textContent.trim() === 'Reload')`
  const failed = `document.body.innerText.includes('Legan didn’t finish loading') && !!${button}`
  const drawn = `[...document.querySelectorAll('.panel button')].some(b => b.textContent.trim() === 'Add computer')`
  backendOrigin = backend.origin
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  try {
    await signInAt(where, origin, 'parts@example.com', slug)
    unreachable = path => /^\/assets\/app\/settings-[\w-]+\.js$/.test(path) || path === '/version.json'
    await visit(`${origin}/${slug}/router`)
    if (!await until(where, failed, 20000)) return
    if (await cdp.evaluate(drawn)) fail(where, 'drew the page as well as the failure')
    unreachable = () => false
    await cdp.evaluate(`(${button}.click(), true)`)
    await until(`${where}, after Reload`, `${drawn} && !(${failed})`, 20000)
    if (await here() !== `/${slug}/router`) fail(where, `Reload led to ${await here()}`)
  } finally {
    unreachable = () => false
    backendOrigin = ''
    cdp.takeErrors()
    await cdp.send('Network.clearBrowserCookies')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
}

async function visit(address) {
  await cdp.open(address, { width: 1440, height: 900 })
}

async function endsAt(where, address, ready = 'true') {
  const now = 'location.origin + location.pathname + location.search + location.hash'
  if (!await until(where, `${now} === ${JSON.stringify(address)} && ${ready}`)) fail(where, `ended at ${await cdp.evaluate(now)} instead of ${address}`)
}

async function signInAt(where, address, email, slug) {
  await visit(address + '/login')
  await signInWithCode(where, email)
  await until(where, `${visible('workspace')} || ${appAt(slug)}`)
  if (await cdp.evaluate(visible('workspace'))) {
    await cdp.evaluate(typeInto('workspace-name', slug))
    await cdp.evaluate(submit('workspace-name'))
  }
  await until(where, appAt(slug), 10000)
}

async function checkMove() {
  backendOrigin = backend.origin
  move = { SITE_ORIGIN: oldOrigin }
  const slug = 'move-studio'
  const email = 'move@example.com'
  const page = `/${slug}/inbox?a=b#c`
  const ended = () => backend.signOuts.length
  const leave = expression => cdp.evaluate(`(${expression}, true)`)
  try {
    await signInAt('signing in at the old address', oldOrigin, email, slug)
    move.TASK_MOVE = 'on'

    let where = 'an old page address'
    await visit(oldOrigin + page)
    await endsAt(where, `${taskOrigin}/login?next=${encodeURIComponent(page.split('#')[0])}`)
    await signInAt('signing in at the new address', taskOrigin, email, slug)

    for (const old of PRODUCTS.flatMap(product => (product.address === mainAddress ? product.oldAddresses : []))) {
      where = `a page at ${old}, an earlier address`
      const [same] = page.split('#')
      await visit(localOf(old) + same)
      await endsAt(where, taskOrigin + same, appAt(slug))
    }

    where = 'another website'
    let before = ended()
    await visit(`${origin}/`)
    await leave(`location.href = ${JSON.stringify(taskOrigin + '/logout')}`)
    await until(where, `location.origin === ${JSON.stringify(taskOrigin)} && ${appAt(slug)}`)
    await visit(`${origin}/`)
    await leave(`(() => {
      const form = document.createElement('form')
      form.method = 'post'
      form.action = ${JSON.stringify(taskOrigin + '/login#token=good-token')}
      document.body.append(form)
      form.submit()
    })()`)
    await until(where, `location.origin === ${JSON.stringify(taskOrigin)} && document.body.innerText === 'Method not allowed'`)

    where = 'a picture in the app that names /logout'
    await visit(`${taskOrigin}/`)
    await until(where, appAt(slug))
    await cdp.evaluate(`new Promise(ok => { const image = new Image(); image.onerror = () => ok(true); image.src = '/logout' })`)
    if (ended() !== before) fail(where, `ended ${ended() - before} sessions`)

    for (const [state, start, end] of [['on', taskOrigin, taskOrigin], ['back', oldOrigin, oldOrigin]]) {
      where = `logging out with the move ${state}`
      if (state === 'back') {
        move.TASK_MOVE = 'back'
        await signInAt(where, oldOrigin, email, slug)
        await signInAt(where, taskOrigin, email, slug)
      }
      await visit(`${start}/${slug}`)
      await until(where, appAt(slug))
      before = ended()
      await leave(`location.href = '/logout'`)
      await endsAt(where, `${end}/login?here`, visible('email'))
      if (ended() !== before + 2) fail(where, `ended ${ended() - before} sessions instead of both`)
    }

    where = 'text typed at the old address'
    move.TASK_MOVE = 'on'
    const mine = `legan.drafts.acct_${email.split('@')[0]}`
    const drafts = (name, text) => `localStorage.setItem(${JSON.stringify(name)}, ${JSON.stringify(JSON.stringify({ composerDrafts: { work: text } }))})`
    await visit(oldOrigin + '/kept')
    await leave(`${drafts(mine, 'typed before the move')}, ${drafts('legan.drafts.acct_other', 'theirs')}`)
    await signInAt(where, taskOrigin, email, slug)
    let left = ''
    for (let opened = 0; opened < 3 && left !== 'legan.drafts.acct_other'; opened++) {
      await visit(`${taskOrigin}/${slug}/work`)
      await until(where, `[...document.querySelectorAll('textarea')].some(box => box.value === 'typed before the move')`, 10000)
      await new Promise(resolve => setTimeout(resolve, 4500))
      await visit(oldOrigin + '/kept')
      left = await cdp.evaluate(`Object.keys(localStorage).filter(name => name.startsWith('legan.drafts.')).join()`)
    }
    if (left !== 'legan.drafts.acct_other') fail(where, `the old address still holds ${left || 'nothing, not even the text of another account'}`)
    await visit(`${taskOrigin}/${slug}`)
    await until(where, appAt(slug))
    await leave(`location.href = '/logout'`)
    await endsAt(where, `${taskOrigin}/login?here`, visible('email'))

    where = 'a sign-in link sent before the move'
    move.TASK_MOVE = 'on'
    await visit(`${origin}/`)
    await visit(`${oldOrigin}/login#token=good-token`)
    await pressLink(where)
    await until(where, `location.origin === ${JSON.stringify(taskOrigin)} && ${visible('workspace')}`)
  } finally {
    move = {}
  }
  for (const error of pageErrors()) fail('the move', error)
}

async function checkApi() {
  const res = await fetch(origin + '/api/health')
  const body = await res.json().catch(() => null)
  if (res.status !== 503 || body?.error?.code !== 'backend_unavailable') fail('/api/health', `answered ${res.status} ${JSON.stringify(body)}`)
  const missing = await fetch(origin + '/pricing')
  if (missing.status !== 404) fail('/pricing', `answered ${missing.status}`)
}

async function axe(where) {
  await cdp.evaluate(`Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime < 2000).map(a => a.finished.catch(() => null))).then(() => true)`)
  const { frameTree } = await cdp.send('Page.getFrameTree')
  const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: A11Y_WORLD })
  const violations = await cdp.evaluate(`axe.run(document, { resultTypes: ['violations'] })
    .then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => v.id + ': ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')))`, executionContextId)
  for (const v of violations) fail(where, 'axe ' + v)
}

async function launch() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-site-'))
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
  let tabCount = 0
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
    for (const state of sessions.values()) {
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
    if (m.method === 'Page.loadEventFired') {
      for (const waiter of state.waiters) waiter.done()
      state.waiters.clear()
    }
    state.tell?.(m)
    if (m.method === 'Fetch.requestPaused' && m.params.request.url.endsWith('.woff2')) state.fonts.hold(m.params.requestId)
    if (m.method === 'Page.lifecycleEvent' && m.params.name === 'firstContentfulPaint' && m.params.frameId === state.page) state.fonts.shown(m.params.loaderId)
    if (m.method === 'Runtime.exceptionThrown') state.errors.push('uncaught ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0])
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') state.errors.push('console.error ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') state.errors.push(m.params.entry.text + (m.params.entry.url ? ' ' + m.params.entry.url : ''))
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

  async function pressAt(address, selector) {
    for (const end = Date.now() + 15_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) {
      const { targetInfos } = await send('Target.getTargets')
      const popup = targetInfos.find(({ type, url }) => type === 'page' && url.startsWith(address))
      if (!popup) continue
      const { sessionId } = await send('Target.attachToTarget', { targetId: popup.targetId, flatten: true })
      const { result } = await send('Runtime.evaluate', { expression: `(() => { const node = document.querySelector(${JSON.stringify(selector)}); node?.click(); return !!node })()`, returnByValue: true }, sessionId)
      await send('Target.detachFromTarget', { sessionId }).catch(() => {})
      if (result.value) return true
    }
    return false
  }

  async function openTab() {
    const { browserContextId } = await send('Target.createBrowserContext')
    contexts.push(browserContextId)
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: 1440, height: 900, browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const tabSend = (method, params = {}) => send(method, params, sessionId)
    const fonts = {
      load: null,
      painted: new Set(),
      held: new Map(),
      hold(requestId) {
        fonts.held.set(requestId, setTimeout(fonts.go, PAINT_TIMEOUT, requestId))
        fonts.release()
      },
      go(requestId) {
        clearTimeout(fonts.held.get(requestId))
        fonts.held.delete(requestId)
        tabSend('Fetch.continueRequest', { requestId }).catch(() => {})
      },
      async shown(load) {
        const seen = await tabSend('Runtime.evaluate', { expression: PAINTED, awaitPromise: true }).then(() => true, () => false)
        if (seen) fonts.painted.add(load)
        fonts.release()
      },
      release() {
        if (fonts.painted.has(fonts.load)) for (const requestId of fonts.held.keys()) fonts.go(requestId)
      },
    }
    const state = { errors: [], waiters: new Set(), fonts, page: targetId }
    sessions.set(sessionId, state)
    const downloadPath = join(userDataDir, `downloads-${++tabCount}`)
    mkdirSync(downloadPath, { recursive: true })
    await tabSend('Page.enable')
    await tabSend('Page.setDownloadBehavior', { behavior: 'allow', downloadPath })
    await tabSend('Runtime.enable')
    await tabSend('Log.enable')
    await tabSend('Emulation.setFocusEmulationEnabled', { enabled: true })
    await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: `
      addEventListener('securitypolicyviolation', e => console.error('content security policy blocked', e.violatedDirective, e.blockedURI || 'inline', e.sourceFile || ''))
      new MutationObserver(() => {
        const root = document.getElementById('root')
        if (root && root.childElementCount && location.pathname !== '/login') sessionStorage.setItem('legan-rendered', location.pathname + location.hash)
      }).observe(document, { childList: true, subtree: true })
    ` })
    await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: axeSource, worldName: A11Y_WORLD })

    const waitForLoad = url => {
      let waiter
      const promise = new Promise((ok, bad) => {
        const timer = setTimeout(() => {
          state.waiters.delete(waiter)
          bad(new Error(`Page load timed out after ${LOAD_TIMEOUT}ms: ${url}`))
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
      async open(url, { width, height }, features = []) {
        await tabSend('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        await tabSend('Emulation.setEmulatedMedia', { features })
        fonts.load = null
        const loaded = waitForLoad(url)
        try {
          fonts.load = (await tabSend('Page.navigate', { url })).loaderId
          fonts.release()
        } catch (error) {
          loaded.cancel()
          throw error
        }
        await loaded.promise
      },
      async key(key, { shift = false, heldFor = 0 } = {}) {
        const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39 }
        const base = { key, code: key, windowsVirtualKeyCode: codes[key], nativeVirtualKeyCode: codes[key], modifiers: shift ? 8 : 0 }
        const down = { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) }
        await tabSend('Input.dispatchKeyEvent', down)
        for (let held = 600; held < heldFor; held += 50) {
          await new Promise(ok => setTimeout(ok, held === 600 ? 600 : 50))
          await tabSend('Input.dispatchKeyEvent', { ...down, autoRepeat: true })
        }
        await tabSend('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      },
      async press(selector) {
        const at = await this.evaluate(`(() => {
          const node = document.querySelector(${JSON.stringify(selector)})
          node.scrollIntoView({ block: 'center', behavior: 'instant' })
          const r = node.getBoundingClientRect()
          const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
          const top = document.elementFromPoint(x, y)
          return { x, y, covered: !node.contains(top) && !top?.contains(node) }
        })()`)
        if (at.covered) throw new Error(`${selector} is covered, so nobody can press it`)
        for (const type of ['mousePressed', 'mouseReleased']) await tabSend('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
      },
      async type(text) {
        for (const char of text) await tabSend('Input.dispatchKeyEvent', { type: 'char', text: char })
      },
      async evaluate(expression, contextId) {
        const r = await tabSend('Runtime.evaluate', { expression, ...(contextId ? { contextId } : {}), returnByValue: true, awaitPromise: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
        return r.result?.value
      },
      send: tabSend,
      tells: listener => { state.tell = listener },
      async holdFonts(on) {
        await tabSend('Page.setLifecycleEventsEnabled', { enabled: on })
        if (on) return tabSend('Fetch.enable', { patterns: [{ urlPattern: '*.woff2' }] })
        for (const requestId of fonts.held.keys()) fonts.go(requestId)
        await tabSend('Fetch.disable')
      },
      takeErrors: () => [...new Set(state.errors.splice(0))],
      async screenshot(name) {
        const dir = process.env.CI_ARTIFACTS_DIR
        if (!dir) return
        try {
          const shot = tabSend('Page.captureScreenshot', { format: 'png' })
          const { data } = await Promise.race([shot, new Promise((ok, bad) => setTimeout(() => bad(new Error('timeout')), 5000))])
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, `site-${name}.png`), Buffer.from(data, 'base64'))
        } catch {}
      },
      async close() {
        sessions.delete(sessionId)
        const idx = contexts.indexOf(browserContextId)
        if (idx >= 0) contexts.splice(idx, 1)
        try { await Promise.race([send('Target.disposeBrowserContext', { browserContextId }), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
      },
    }
  }

  return {
    openTab,
    pressAt,
    async close() {
      await Promise.race([Promise.allSettled(contexts.splice(0).map(browserContextId => send('Target.disposeBrowserContext', { browserContextId }))), new Promise(ok => setTimeout(ok, 1500))])
      try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
      try { ws.close() } catch {}
      await stop()
    },
  }
}
