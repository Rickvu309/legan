// UI checks that run in a real browser against a built copy of the app.
//   npm run check:ui
// 1. hover-contrast: every :hover background must read darker than the surface under it.
// 2. edge: a control may not touch or cross the rounded edge of the surface that contains it.
// Exceptions live in EXCEPTIONS below, each with a reason, an expiry date and who approved it.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const file = resolve(process.argv[2] || 'dist/index.html')
const session = 'legan-check-ui'
const ROUTES = [
  '/issues', '/team/mkt/issues', '/team/mkt/issues?view=board', '/issue/MKT-1', '/documents', '/document/q1-brief', '/document/q1-brief?view=layout', '/library', '/workspace',
  '/projects', '/project/q1-launch', '/initiatives', '/initiative/q1-growth', '/views', '/automations', '/members', '/teams', '/team/mkt',
  '/inbox', '/workbench', '/reviews', '/search?q=launch', '/settings', '/settings/account', '/settings/labels', '/settings/members',
  '/team/cl/documents', '/team/cl/projects', '/workspace?tab=documents', '/documents?tab=shared', '/documents/recently-deleted', '/document/invoice-policy',
  '/project/q1-launch?tab=issues', '/project/q1-launch?tab=updates', '/view/launch-by-owner', '/view/waiting-on-me',
  '/automation/new', '/automation/weekly-launch-digest', '/person/ln', '/agent', '/workbench/run-mkt1',
  '/review/MKT-1', '/review/MKT-1?view=compare', '/review/FIN-32', '/review/MKT-82',
  '/settings/preferences', '/settings/import', '/settings/import/map', '/settings/audit', '/settings/billing',
  '/settings/agents', '/settings/connections/gmail', '/settings/teams', '/settings/templates/new',
  '/design-system',
]
const EXCEPTIONS = [
  // { check: 'edge', match: '.some-class', reason: '...', expires: '2027-03-01', approvedBy: 'Quan' },
]

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  const base = join(homedir(), '.cache/ms-playwright')
  const dirs = existsSync(base) ? readdirSync(base).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse() : []
  for (const d of dirs) {
    const bin = join(base, d, 'chrome-headless-shell-linux64/chrome-headless-shell')
    if (existsSync(bin)) return bin
  }
  throw new Error('chrome-headless-shell not found (install agent-browser or set CHROME=/path/to/chrome-headless-shell)')
}

async function createCdpDriver() {
  const userDir = join(process.env.TMPDIR || '/tmp', `legan-check-ui-${process.pid}`)
  const chrome = spawn(findChrome(), [
    '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars',
    '--window-size=1440,900', '--user-data-dir=' + userDir, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const wsUrl = await new Promise((ok, no) => {
    let buf = ''
    chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) })
    chrome.once('exit', code => no(new Error(`chrome exited (${code})\n${buf}`)))
  })
  const port = new URL(wsUrl).port
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json())
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
  let seq = 0
  const pending = new Map()
  let exception
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data)
    if (m.method === 'Runtime.exceptionThrown') {
      const details = m.params.exceptionDetails
      exception = details.exception?.description || details.text
    }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id)
      m.error ? p.no(new Error(m.error.message)) : p.ok(m.result)
    }
  })
  const send = (method, params = {}) => new Promise((ok, no) => { const id = ++seq; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })) })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  return {
    async resize(width, height) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    },
    async open(url) {
      exception = null
      await send('Page.navigate', { url })
      await new Promise(r => setTimeout(r, 700))
      const route = new URL(url).hash
      if (exception) throw new Error(route + ' failed to render. ' + exception)
      if (!await this.eval("document.querySelector('#root')?.childElementCount")) {
        throw new Error(route + ' left the application empty')
      }
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result?.value
    },
    async close() {
      try { await Promise.race([send('Browser.close'), new Promise(r => setTimeout(r, 2000))]) } catch {}
      try { ws.close() } catch {}
      if (chrome.exitCode === null) chrome.kill('SIGTERM')
      rmSync(userDir, { recursive: true, force: true })
    },
  }
}

const probe = `(() => {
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
  for (const [index, r] of rules.entries()) {
    const host = r.parentRule || r.parentStyleSheet
    const i = [...host.cssRules].indexOf(r)
    try {
      const marker = '--probe-hover-' + index
      host.insertRule(r.cssText.replaceAll(':hover', '.__h'), i + 1)
      host.cssRules[i + 1].style.setProperty(marker, '1')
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
  return JSON.stringify(out)
})()`

const browser = await createCdpDriver()
const found = new Map()
async function inspectRoute(route, width) {
  await browser.open(`file://${file}?in#${route}`)
  for (const v of JSON.parse(await browser.eval(probe))) {
    const key = v.check + ' ' + (v.rule || v.el) + ' ' + v.el
    if (EXCEPTIONS.some(x => x.check === v.check && key.includes(x.match) && x.expires >= new Date().toISOString().slice(0, 10))) continue
    if (!found.has(key)) found.set(key, { ...v, route: route + ' at ' + width + 'px' })
  }
}

let documentCheck
try {
  for (const route of ROUTES) await inspectRoute(route, 1440)
  // Cover the debounce boundary and page splits with a temporary edit in this browser session.
  await browser.open(`file://${file}?in#/document/q1-brief`)
  documentCheck = await browser.eval(`(async () => {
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
  })()`)

  // A mobile editor can still hide controls inside a horizontally scrolling panel.
  await browser.resize(390, 844)
  for (const route of ['/issue/MKT-1', '/document/q1-brief', '/project/q1-launch', '/initiative/q1-growth']) {
    await inspectRoute(route, 390)
    const problems = await browser.eval(`(async () => {
      const issues = []
      const panel = document.querySelector('.panel-body')
      const title = panel?.querySelector('textarea.type-title')
      if (!panel || !title) return ['editor missing']
      // Type through the native setter, so React also processes the wrapped line.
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
        const rect = action.getBoundingClientRect()
        if (rect.width && (rect.left < 0 || rect.right > innerWidth)) issues.push('unreachable ' + action.getAttribute('aria-label'))
      }
      return issues
    })()`)
    if (problems.length) throw new Error(route + ' at 390px. ' + problems.join(', '))
  }
  for (const route of ['/settings/account', '/settings/labels', '/settings/teams', '/settings/members', '/settings/templates', '/members', '/teams', '/views', '/automations']) {
    await inspectRoute(route, 390)
    const problems = await browser.eval(`(() => {
      const issues = []
      // Personal settings open as a modal over the last page, so look inside the modal, not at the page under it.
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
    })()`)
    if (problems.length) throw new Error(route + ' at 390px. ' + problems.join(', '))
  }
} finally {
  await browser.close()
}
if (documentCheck !== 'ok') throw new Error(documentCheck)

if (found.size) {
  console.error(`check-ui: ${found.size} problem(s)\n`)
  for (const v of found.values()) {
    console.error(`  [${v.check}] ${v.route}  ${v.el}${v.rule ? '  rule: ' + v.rule : ''}${v.surface ? '  in ' + v.surface : ''}\n    ${v.detail}`)
  }
  console.error(`\nFix: hover backgrounds use var(--hover-row) (rows, nav) or var(--hover-control) (controls); var(--hover-raised) only on white raised surfaces;
an opaque control on a tinted row uses color-mix(in srgb, <surface var>, #0D1016 7%). A small control (24px or less) inside a hoverable
row only changes color on hover. Keep controls 2px+ inside a rounded surface
with the surface's padding, not a negative margin.`)
  process.exit(1)
}
console.log('check-ui: ok')
