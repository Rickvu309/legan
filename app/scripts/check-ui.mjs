import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromeForCheck, chromeStopper, defaultTabs } from './chrome.mjs'
import { validateExceptions } from './exceptions.mjs'
import { settleVisuals } from './settle.mjs'

const { values: { concurrency: concurrencyArg }, positionals } = parseArgs({
  options: { concurrency: { type: 'string', default: defaultTabs } },
  allowPositionals: true,
})
if (!/^[1-9]\d*$/.test(concurrencyArg)) throw new Error('Expected --concurrency N with N >= 1, got ' + concurrencyArg)
const concurrency = Number(concurrencyArg)
const file = resolve(positionals[0] || 'dist/index.html')
const CORE_ROUTES = [
  '/issues', '/team/mkt/issues', '/team/mkt/issues?view=board', '/issue/ADV-1', '/documents', '/document/q1-brief', '/document/q1-brief?view=layout', '/library', '/workspace',
  '/projects', '/project/q1-launch', '/initiatives', '/initiative/q1-growth', '/views', '/automations', '/members', '/teams', '/team/mkt',
  '/inbox', '/workbench', '/reviews', '/search?q=tax', '/settings', '/settings/account', '/settings/labels', '/settings/members',
  '/team/cl/documents', '/team/cl/projects', '/workspace?tab=documents', '/documents?tab=shared', '/documents/recently-deleted', '/document/invoice-policy',
  '/project/q1-launch?tab=issues', '/project/q1-launch?tab=updates', '/view/launch-by-owner', '/view/waiting-on-me',
  '/automation/new', '/automation/weekly-launch-digest', '/person/ln', '/agent', '/workbench/run-mkt1',
  '/review/ADV-1', '/review/ADV-1?view=compare', '/review/FIN-32', '/review/ADV-82',
  '/settings/preferences', '/settings/import', '/settings/import/map', '/settings/audit', '/settings/billing',
  '/settings/agents', '/settings/connections/gmail', '/settings/teams', '/settings/templates/new',
  '/design-system',
]
const pages = new URL('../src/pages/', import.meta.url)
const FEATURE_ROUTES = readdirSync(pages, { withFileTypes: true })
  .filter(dir => dir.isDirectory() && existsSync(new URL(dir.name + '/feature.json', pages)))
  .map(dir => JSON.parse(readFileSync(new URL(dir.name + '/feature.json', pages), 'utf8')).to)
  .filter(route => typeof route === 'string' && route.startsWith('/'))
  .sort()
const ROUTES = [...new Set([...CORE_ROUTES, ...FEATURE_ROUTES])]
const EXCEPTIONS = [
]

const COMMAND_TIMEOUT = 30000

async function launchChrome() {
  const userDir = join(process.env.TMPDIR || '/tmp', `legan-check-ui-${process.pid}`)
  const chrome = spawn(await chromeForCheck(), [
    '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars',
    '--window-size=1440,900', '--user-data-dir=' + userDir, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const stop = chromeStopper(chrome, userDir)
  const wsUrl = await new Promise((ok, no) => {
    let buf = ''
    chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) })
    chrome.once('exit', code => no(new Error(`chrome exited (${code})\n${buf}`)))
  })
  const ws = new WebSocket(wsUrl)
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
  let seq = 0
  const pending = new Map()
  const listeners = new Map()
  ws.addEventListener('close', () => {
    for (const p of pending.values()) p.no(new Error('Chromium connection closed'))
    pending.clear()
  })
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id)
      m.error ? p.no(new Error(m.error.message)) : p.ok(m.result)
    } else listeners.get(m.sessionId)?.(m)
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++seq; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })) })

  async function openTab() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: 1440, height: 900 })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    let stuck = false
    const page = (method, params) => new Promise((ok, no) => {
      const timer = setTimeout(() => {
        stuck = true
        no(new Error(`${method} got no answer from the page in ${COMMAND_TIMEOUT / 1000}s`))
      }, COMMAND_TIMEOUT)
      send(method, params, sessionId).then(ok, no).finally(() => clearTimeout(timer))
    })
    let exception
    let used = false
    let loaded = () => {}
    listeners.set(sessionId, m => {
      if (m.method === 'Runtime.exceptionThrown') {
        const details = m.params.exceptionDetails
        exception = details.exception?.description || details.text
      }
      if (m.method === 'Page.loadEventFired') loaded()
    })
    await page('Page.enable')
    await page('Runtime.enable')
    await page('Emulation.setFocusEmulationEnabled', { enabled: true })
    let size = [1440, 900]
    let at = null
    await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    const tab = {
      get stuck() { return stuck },
      async close() {
        listeners.delete(sessionId)
        await Promise.race([send('Target.closeTarget', { targetId }), new Promise(r => setTimeout(r, 2000))]).catch(() => {})
      },
      async resize(width, height) {
        if (size[0] === width && size[1] === height) return
        size = [width, height]
        await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      },
      async open(route, { fresh = false } = {}) {
        exception = null
        if (fresh || at === null) {
          if (used) await page('Page.navigate', { url: 'about:blank' })
          used = true
          const load = new Promise(ok => { loaded = ok })
          await page('Page.navigate', { url: `file://${file}?in#${route}` })
          await Promise.race([load, new Promise(ok => setTimeout(ok, 10000))])
        } else {
          await tab.eval(`new Promise(ok => {
            const hash = ${JSON.stringify('#' + route)}
            if (location.hash === hash) return ok()
            addEventListener('hashchange', () => ok(), { once: true })
            location.hash = hash
          })`)
        }
        at = route
        const end = Date.now() + 10000
        let ready = false
        while (!exception && !ready && Date.now() < end) {
          ready = await tab.eval(`!!document.querySelector('#root > :not(.boot-panel)')`).catch(error => {
            if (stuck) throw error
            return false
          })
          if (!ready) await new Promise(r => setTimeout(r, 20))
        }
        const unsettled = ready && !exception ? await tab.eval(`(${settleVisuals})()`) : ''
        if (exception) {
          at = null
          throw new Error(route + ' failed to render. ' + exception)
        }
        if (!ready) {
          at = null
          throw new Error(route + ' left the application empty')
        }
        if (unsettled) {
          at = null
          throw new Error(route + ' never settled. ' + unsettled)
        }
      },
      async capture(clip) {
        const { data } = await page('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
        return data
      },
      async scheme(value) {
        await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] })
      },
      async eval(expression) {
        const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
        return r.result?.value
      },
      async screenshot(name) {
        const dir = process.env.CI_ARTIFACTS_DIR
        if (!dir) return
        try {
          const shot = page('Page.captureScreenshot', { format: 'png' })
          const { data } = await Promise.race([shot, new Promise((ok, no) => setTimeout(() => no(new Error('timeout')), 5000))])
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'ui-' + name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') + '.png'), Buffer.from(data, 'base64'))
        } catch {}
      },
    }
    return tab
  }
  return {
    openTab,
    async close() {
      try { await Promise.race([send('Browser.close'), new Promise(r => setTimeout(r, 2000))]) } catch {}
      try { ws.close() } catch {}
      await stop()
    },
  }
}

const probe = cleanup => `(cleanup => {
  const parse = c => {
    const s = c.match(/color\\(srgb ([^)]+)\\)/)
    if (s) { const [r, g, b, a = 1] = s[1].split(/[ \\/]+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a } }
    const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null
    const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a }
  }
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 })
  const lum = c => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255
  const surface = el => { const stack = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) stack.push(c) } return stack.reverse().reduce((acc, c) => over(c, acc), { r: 255, g: 255, b: 255, a: 1 }) }
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden' }
  const name = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + (el.getAttribute('aria-label') ? '[' + el.getAttribute('aria-label') + ']' : '')
  const out = []

  // hover-contrast: copy every :hover rule onto a .__h class, then hover chains by hand
  const rules = []
  const walk = list => { for (const r of list) { if (r.cssRules && !(r instanceof CSSStyleRule)) walk(r.cssRules); else if (r instanceof CSSStyleRule && r.selectorText.includes(':hover') && (r.style.backgroundColor || r.style.background)) rules.push(r) } }
  for (const s of document.styleSheets) { try { walk(s.cssRules) } catch {} }
  const extra = new CSSStyleSheet()
  extra.insertRule('*, *::before, *::after { transition: none !important; animation: none !important; }')
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, extra]
  // Insert the copy next to the original. A marker in the same rule lets the
  // browser apply media and container conditions before we measure a target.
  const markers = new Map()
  const inserted = []
  for (const [index, r] of rules.entries()) {
    const host = r.parentRule || r.parentStyleSheet
    const i = [...host.cssRules].indexOf(r)
    try {
      const marker = '--probe-hover-' + index
      host.insertRule(r.cssText.replaceAll(':hover', '.__h'), i + 1)
      host.cssRules[i + 1].style.setProperty(marker, '1')
      inserted.push([host, host.cssRules[i + 1]])
      markers.set(r, marker)
    } catch {}
  }
  for (const r of rules) for (const part of r.selectorText.split(',')) {
    if (!part.includes(':hover')) continue
    const subject = part.slice(0, part.lastIndexOf(':hover')).replace(/:hover/g, '').trim()
    const target = part.replaceAll(':hover', '.__h').trim()
    let hosts; try { hosts = [...document.querySelectorAll(subject)].filter(visible).slice(0, 3) } catch { continue }
    for (const h of hosts) {
      const chain = []; for (let n = h; n && n.nodeType === 1; n = n.parentElement) chain.push(n)
      let targets
      try {
        chain.forEach(n => n.classList.add('__h'))
        const marker = markers.get(r)
        targets = [...document.querySelectorAll(target)].filter(t =>
          (t === h || h.contains(t)) && (!marker || getComputedStyle(t).getPropertyValue(marker) === '1'))
      } catch { targets = [] }
      chain.forEach(n => n.classList.remove('__h'))
      for (const t of targets) {
        const before = surface(t)
        chain.forEach(n => n.classList.add('__h')); const after = surface(t); const around = surface(t.parentElement); chain.forEach(n => n.classList.remove('__h'))
        const d = lum(before) - lum(after)
        // a selected or current item may keep its color on hover, but must never get lighter; a chosen radio is selected too
        const current = t.closest('[aria-current=page], [aria-selected=true], [aria-pressed=true], [role=radio][aria-checked=true], .selected, .on') === t
        // a tiny control inside a row that is itself hoverable (a nav link, a head) changes color only; the row carries the hover
        const own = () => { const v = parse(getComputedStyle(t).backgroundColor); return v && v.a > 0 ? v : null }
        const host = t.parentElement && t.parentElement.closest('button, a, [role=button]')
        const box = t.getBoundingClientRect()
        if (host && box.width <= 24 && box.height <= 24) {
          const b0 = own(); chain.forEach(n => n.classList.add('__h')); const b1 = own(); chain.forEach(n => n.classList.remove('__h'))
          if (b1 && (!b0 || Math.abs(lum(b0) - lum(b1)) > 0.002)) { out.push({ check: 'nested-hover', rule: part.trim(), el: name(t), detail: 'a small control inside a hoverable row gets its own hover background; change its color only' }); continue }
        }
        if (current ? d < -0.002 : d < 0.012) out.push({ check: 'hover-contrast', rule: part.trim(), el: name(t), detail: d < 0 ? 'hover is lighter than the surface' : 'hover is too close to the surface (' + d.toFixed(3) + ')' })
        // while hovered, the control must still stand out from what surrounds it (its row may be hovered too)
        else if (!current && t !== h.closest('.row, [role=row]') && Math.abs(lum(after) - lum(around)) < 0.012) out.push({ check: 'hover-contrast', rule: part.trim(), el: name(t), detail: 'hovered, it blends into its hovered surroundings (' + Math.abs(lum(after) - lum(around)).toFixed(3) + ')' })
      }
    }
  }

  // edge: controls stay clear of the rounded edge of their surface
  for (const c of document.querySelectorAll('button, a, [role=button]')) {
    if (!visible(c)) continue
    let s = c.parentElement
    while (s && s !== document.body) { const cs = getComputedStyle(s); const bg = parse(cs.backgroundColor); if ((bg && bg.a > 0) && parseFloat(cs.borderTopLeftRadius) >= 6) break; s = s.parentElement }
    if (!s || s === document.body) continue
    let scrolls = false
    for (let n = c.parentElement; n && n !== s; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY + getComputedStyle(n).overflowX)) scrolls = true
    if (scrolls) continue
    const a = c.getBoundingClientRect(), b = s.getBoundingClientRect()
    if (a.width >= b.width - 4 || a.height >= b.height - 2) continue
    const gaps = { left: a.left - b.left, right: b.right - a.right, top: a.top - b.top, bottom: b.bottom - a.bottom }
    const bad = Object.entries(gaps).filter(([, v]) => v < 2)
    if (bad.length) out.push({ check: 'edge', el: name(c), surface: name(s), detail: bad.map(([k, v]) => k + ' ' + v.toFixed(1) + 'px').join(', ') })
  }
  // missing-icon: an Icon whose name is not registered renders as an empty box
  for (const ic of document.querySelectorAll('span.ico')) {
    if (!ic.innerHTML.trim() && visible(ic)) out.push({ check: 'missing-icon', el: name(ic.closest('button, a, [role=button], div') || ic), detail: 'an icon name that no icons.js or registerIcons defines' })
  }
  // centered: an icon-only round control keeps its icon in the middle (a parent rule can push it, as .list-head .ico once did)
  for (const c of document.querySelectorAll('button, a, [role=button]')) {
    if (!visible(c) || c.textContent.trim()) continue
    const icons = c.querySelectorAll(':scope > .ico, :scope > svg')
    if (icons.length !== 1) continue
    const cs = getComputedStyle(c)
    if (!(parseFloat(cs.borderTopLeftRadius) >= Math.min(c.offsetWidth, c.offsetHeight) / 2 - 1)) continue
    const a = c.getBoundingClientRect(), i = icons[0].getBoundingClientRect()
    const dx = (i.left + i.width / 2) - (a.left + a.width / 2), dy = (i.top + i.height / 2) - (a.top + a.height / 2)
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) out.push({ check: 'centered', el: name(c), detail: 'icon is off-center by ' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px' })
  }
  if (cleanup) {
    for (const [host, rule] of inserted.reverse()) { const at = [...host.cssRules].indexOf(rule); if (at >= 0) host.deleteRule(at) }
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== extra)
  }
  return JSON.stringify(out)
})(${cleanup})`

const documentCheck = `(async () => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  await frame()
  const paragraph = document.querySelector('.ws-editor [data-block].p')
  if (!paragraph) return 'Missing .ws-editor [data-block].p'
  const text = 'Kiểm tra bản in. '.repeat(800) + 'End of document'
  const id = paragraph.dataset.block
  paragraph.textContent = text
  paragraph.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await frame()
  document.querySelector('[data-id="layout"]').click()
  await frame()
  const sheets = document.querySelectorAll('.dl-sheet')
  const copy = () => Array.from(document.querySelectorAll('[data-block]')).filter(n => n.dataset.block === id).map(n => n.textContent).join('')
  if (sheets.length < 2 || copy() !== text) return 'Layout lost text at a page break'
  document.querySelector('[aria-label="Zoom in"]').click()
  await frame()
  if (document.querySelectorAll('.dl-sheet').length !== sheets.length) return 'Zoom changed pagination'
  document.querySelector('[data-id="reading"]').click()
  await frame()
  if (!document.querySelector('.ws-editor') || copy() !== text) return 'Reading lost the most recent edit'
  return 'ok'
})()`

const narrowEditor = `(async () => {
  const issues = []
  const panel = document.querySelector('.panel-body')
  const title = panel?.querySelector('textarea.type-title')
  if (!panel || !title) return ['editor missing']
  const sample = 'Thiết kế giao diện cho dự án mới. Review the launch plan and confirm the delivery date'
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(title, sample)
  title.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await document.fonts.ready
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
  if (title.value !== sample || title.clientHeight < 2 * parseFloat(getComputedStyle(title).lineHeight)) issues.push('title failed to wrap')
  if (panel.scrollWidth > panel.clientWidth + 1) issues.push('editor needs horizontal scrolling')
  if (title.clientWidth < panel.clientWidth * .7) issues.push('title squeezed to ' + title.clientWidth + 'px')
  for (const field of panel.querySelectorAll('textarea.type-title, textarea.type-reading')) {
    if (field.scrollWidth > field.clientWidth + 1 || field.scrollHeight > field.clientHeight + 1) issues.push('clipped ' + field.getAttribute('aria-label'))
  }
  for (const action of document.querySelectorAll('.panel-head button, .panel-tools button, .iss-tools button')) {
    const strip = action.closest('[role=tablist]')
    const rect = (strip && ['auto', 'scroll'].includes(getComputedStyle(strip).overflowX) ? strip : action).getBoundingClientRect()
    const page = action.closest('.iss-page')?.getBoundingClientRect()
    const left = Math.max(0, page?.left ?? 0) - 0.5
    const right = Math.min(innerWidth, page?.right ?? innerWidth) + 0.5
    if (rect.width && (rect.left < left || rect.right > right)) issues.push('unreachable ' + (action.getAttribute('aria-label') || action.textContent.trim()))
  }
  return issues
})()`

const narrowTable = `(() => {
  const issues = []
  const root = document.querySelector('[role=dialog][aria-modal=true]') || document
  const visible = root.querySelectorAll('.setlist-page-actions button, .s-fieldbox input, .dtable .dtable-more, .dtable-sort')
  const table = root.querySelector('.dtable-table')
  if (location.hash.endsWith('/account') ? !root.querySelector('.s-fieldbox input') : !table) issues.push('missing form or table')
  if (table && table.scrollWidth > table.parentElement.clientWidth + 1) issues.push('table overflows its container')
  for (const control of visible) {
    const rect = control.getBoundingClientRect()
    if (!rect.width || rect.left < -1 || rect.right > innerWidth + 1)
      issues.push('unreachable ' + (control.getAttribute('aria-label') || control.textContent))
  }
  return issues
})()`

const selectedEdges = `(() => {
  const name = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + (el.textContent.trim() ? ' "' + el.textContent.trim().slice(0, 24) + '"' : '')
  const strips = []
  for (const el of document.querySelectorAll('[aria-current=page], [aria-current=true], [aria-selected=true]')) {
    const style = getComputedStyle(el)
    const fill = style.backgroundColor.match(/[\\d.]+/g)
    if (!fill || (fill.length > 3 && Number(fill[3]) < 0.05) || style.visibility === 'hidden') continue
    const r = el.getBoundingClientRect()
    if (r.height < 16 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue
    const inset = Math.max(parseFloat(style.borderTopLeftRadius) || 0, parseFloat(style.borderTopRightRadius) || 0, 4) + 2
    const x = Math.ceil(r.left + inset), width = Math.floor(r.right - inset) - x
    const top = Math.ceil(r.top) + 2, bottom = Math.floor(r.bottom) - 3
    if (width < 8 || bottom - top < 8) continue
    const range = document.createRange()
    range.selectNodeContents(el)
    const content = [...range.getClientRects()].filter(b => b.width > 0 && b.height > 0)
    if (content.some(b => (b.top <= top + 1 && b.bottom >= top) || (b.top <= bottom + 1 && b.bottom >= bottom))) continue
    const mid = x + width / 2
    const hits = [top, bottom].map(y => document.elementFromPoint(mid, y + 0.5))
    if (hits.some(hit => !hit || !(hit === el || el.contains(hit)))) continue
    strips.push({ el: name(el), x, width, top, bottom })
  }
  return strips
})()`

const DARK_ROUTES = ['/issues', '/inbox', '/reviews', '/workbench', '/settings']

const TASKS = [
  ...ROUTES.map(route => ({ route, width: 1440, probe: true, edges: true })),
  ...DARK_ROUTES.map(route => ({ route, width: 1440, fresh: true, dark: true, edges: true })),
  { route: '/document/q1-brief', width: 1440, fresh: true, check: documentCheck },
  ...['/issue/ADV-1', '/document/q1-brief', '/project/q1-launch', '/initiative/q1-growth']
    .map(route => ({ route, width: 390, fresh: true, probe: true, check: narrowEditor })),
  { route: '/issue/ADV-1', width: 320, fresh: true, check: narrowEditor },
  ...['/settings/account', '/settings/labels', '/settings/teams', '/settings/members', '/settings/templates', '/members', '/teams', '/views', '/automations']
    .map(route => ({ route, width: 390, fresh: true, probe: true, check: narrowTable })),
]

async function runTask(tab, { route, width, fresh, dark, probe: inspect, edges, check }) {
  const at = route + ' at ' + width + 'px' + (dark ? ' in dark' : '')
  const result = { violations: [], problem: null }
  try {
    await tab.resize(width, width === 1440 ? 900 : 844)
    if (dark) await tab.scheme('dark')
    await tab.open(route, { fresh })
    if (edges) {
      for (const strip of await tab.eval(selectedEdges)) {
        const shot = y => tab.capture({ x: strip.x, y, width: strip.width, height: 1 })
        const top = await shot(strip.top), bottom = await shot(strip.bottom)
        if (top !== bottom && top === await shot(strip.top)) result.violations.push({ check: 'selected-edge', el: strip.el, detail: 'the top edge of this selected row draws differently from its bottom edge at rest, so a fade, mask or overlay paints over it. Fade a scroll edge with .scroll-fade from src/design-system/foundations/scroll-fade.css; it draws only once content has scrolled past the edge' })
      }
    }
    if (inspect) result.violations.push(...JSON.parse(await tab.eval(probe(!fresh))))
    if (check === documentCheck) {
      const outcome = await tab.eval(check)
      if (outcome !== 'ok') result.problem = outcome
    } else if (check) {
      const problems = await tab.eval(check)
      if (problems.length) result.problem = at + '. ' + problems.join(', ')
    }
  } catch (error) {
    result.problem = at + '. ' + error.message.split('\n')[0]
  }
  if (result.problem || result.violations.length) await tab.screenshot(route + '-' + width + (dark ? '-dark' : ''))
  if (dark) await tab.scheme('light').catch(() => {})
  return result
}

const browser = await launchChrome()
const results = []
try {
  const tabs = []
  for (let i = 0; i < Math.min(concurrency, TASKS.length); i++) tabs.push(await browser.openTab())
  let next = 0
  await Promise.all(tabs.map(async tab => {
    while (next < TASKS.length) {
      const i = next++
      results[i] = await runTask(tab, TASKS[i])
      if (tab.stuck) {
        await tab.close()
        tab = await browser.openTab()
      }
    }
  }))
} finally {
  await browser.close()
}

const today = new Date().toISOString().slice(0, 10)
const usedExceptions = new Set()
const found = new Map()
for (const [i, { violations }] of results.entries()) {
  for (const v of violations) {
    const key = v.check + ' ' + (v.rule || v.el) + ' ' + v.el
    const hit = EXCEPTIONS.findIndex(x => x.check === v.check && key.includes(x.match) && x.expires >= today)
    if (hit >= 0) { usedExceptions.add(hit); continue }
    if (!found.has(key)) found.set(key, { ...v, route: TASKS[i].route + ' at ' + TASKS[i].width + 'px' + (TASKS[i].dark ? ' in dark' : '') })
  }
}
const exceptionErrors = validateExceptions(EXCEPTIONS, {
  today,
  required: ['check', 'match', 'reason', 'expires', 'approvedBy'],
  file: 'scripts/check-ui.mjs',
  used: usedExceptions,
  strict: true,
})
for (const e of exceptionErrors) {
  found.set(`exception:${e.message}`, { check: e.rule, route: e.file, el: 'EXCEPTIONS', detail: e.message })
}
const problems = results.map(r => r.problem).filter(Boolean)
if (problems.length) {
  console.error(`check-ui: ${problems.length} page(s) failed\n\n  ${problems.join('\n  ')}\n`)
}

if (found.size) {
  console.error(`check-ui: ${found.size} problem(s)\n`)
  for (const v of found.values()) {
    console.error(`  [${v.check}] ${v.route}  ${v.el}${v.rule ? '  rule: ' + v.rule : ''}${v.surface ? '  in ' + v.surface : ''}\n    ${v.detail}`)
  }
  console.error(`\nFix: hover backgrounds use var(--hover-row) (rows, nav) or var(--hover-control) (controls); var(--hover-raised) only on white raised surfaces;
an opaque control on a tinted row uses color-mix(in srgb, <surface var>, #0D1016 7%). A small control (24px or less) inside a hoverable
row only changes color on hover. Keep controls 2px+ inside a rounded surface
with the surface's padding, not a negative margin. Nothing paints over a selected row at rest: fade a scroll
edge with .scroll-fade from src/design-system/foundations/scroll-fade.css.`)
  process.exit(1)
}
if (problems.length) process.exit(1)
console.log(`check-ui: ok, ${TASKS.length} checks across ${ROUTES.length} routes`)
