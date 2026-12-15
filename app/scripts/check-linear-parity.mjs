// Renders every Storybook story in chrome-headless-shell over CDP and checks Linear parity on the Pages stories.
//   node scripts/check-linear-parity.mjs [storybook-static]
// Needs only Node 24 (built-in WebSocket) and chrome-headless-shell. Set CHROME to the binary if it is not in ~/.cache/ms-playwright.
// 1. Every story: no uncaught error, no console error, no failed play() (same preview probe as check-stories.mjs).
// 2. Pages/* at 1440x900: typography, frame geometry, header rhythm, Legan brand (no "Workbench", no Linear blue, green primary),
//    visual integrity (no missing icon, no control within 2px of its rounded surface edge, no broken image).
// Thresholds come from scripts/linear-spec.json (measured from Linear, see docs/LINEAR-GRID-AND-RATIOS.md).
import { createServer } from 'node:http'
import { readFile, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { extname, join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { waitForPreview } from './story-probe.mjs'

const root = resolve(process.argv[2] || 'storybook-static')
const spec = JSON.parse(await readFile(new URL('./linear-spec.json', import.meta.url), 'utf8'))
const T = spec.thresholds
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null

async function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  const base = join(homedir(), '.cache/ms-playwright')
  const dirs = existsSync(base) ? (await readdir(base)).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse() : []
  for (const d of dirs) {
    const bin = join(base, d, 'chrome-headless-shell-linux64/chrome-headless-shell')
    if (existsSync(bin)) return bin
  }
  throw new Error('chrome-headless-shell not found: set CHROME=/path/to/chrome-headless-shell')
}

// static server for storybook-static
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain' }
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = resolve(join(root, path === '/' ? 'index.html' : path))
  if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403); return res.end() }
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }); res.end(body) }
  catch { res.writeHead(404); res.end() }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://127.0.0.1:${server.address().port}`

// chrome over CDP
const profile = join(process.env.TMPDIR || '/tmp', `legan-parity-${process.pid}`)
const chrome = spawn(await findChrome(), [
  '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars',
  `--window-size=${T.viewport.width},${T.viewport.height}`, '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] })
const wsUrl = await new Promise((ok, no) => {
  let buf = ''
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) })
  chrome.once('exit', code => no(new Error(`chrome exited (${code}) before CDP was ready\n${buf}`)))
})
const ws = new WebSocket(wsUrl)
await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
let seq = 0
const pending = new Map(), handlers = new Set()
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result) }
  else for (const h of handlers) h(m)
})
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++seq; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })) })

let closed = false
async function shutdown() {
  if (closed) return
  closed = true
  try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 3000))]) } catch {}
  await new Promise(ok => { if (chrome.exitCode !== null) return ok(); chrome.once('exit', ok); setTimeout(() => { chrome.kill('SIGKILL'); ok() }, 3000) })
  try { ws.close() } catch {}
  server.close()
  await rm(profile, { recursive: true, force: true })
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await shutdown(); process.exit(130) })

const { targetInfos } = await send('Target.getTargets')
const { sessionId } = await send('Target.attachToTarget', { targetId: targetInfos.find(t => t.type === 'page').targetId, flatten: true })
const page = (method, params) => send(method, params, sessionId)
await page('Page.enable')
await page('Runtime.enable')
await page('Log.enable')
await page('Emulation.setDeviceMetricsOverride', { width: T.viewport.width, height: T.viewport.height, deviceScaleFactor: 1, mobile: false })

// console errors and uncaught exceptions for the story being checked
let errors = []
handlers.add(m => {
  if (m.sessionId !== sessionId) return
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0])
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300))
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text.slice(0, 300) + (m.params.entry.url ? ' ' + m.params.entry.url : ''))
})

const evaluate = async expr => {
  const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}

// Measure the composed page. A demo can look right while a page wrapper
// changes a column width, or a real key binding still opens a different menu.
async function boardAndMenus({ board, overlays }) {
  const issues = []
  const element = selector => {
    const node = document.querySelector(selector)
    if (!node) throw new Error('Missing ' + selector + ' on the marketing board')
    return node
  }
  const rect = selector => element(selector).getBoundingClientRect()
  const check = (what, actual, expected) => {
    if (Math.abs(actual - expected) > .5) issues.push(what + ' is ' + actual + 'px, expected ' + expected + 'px')
  }
  const first = rect('.board-col')
  const card = rect('.board-card')
  const title = rect('.board-card-title')
  check('column width', first.width, board.columnWidth)
  check('column pitch', rect('.il-drop:nth-child(2) .board-col').left - first.left, board.columnPitch)
  check('column header', rect('.board-col-head').height, board.columnHeadHeight)
  check('card width', card.width, board.card.width)
  check('card radius', parseFloat(getComputedStyle(element('.board-card')).borderRadius), board.card.radius)
  check('card inset', title.left - card.left, board.card.padding)
  check('title gap', title.top - rect('.board-card-top').bottom, board.card.idToTitle)
  check('chip gap', rect('.board-card-chips').top - title.bottom, board.card.titleToChips)
  check('card chip', rect('.board-card-chips .chip').height, board.card.chipHeight)
  check('hidden column', rect('.board-hidden-chip').height, board.hiddenColumns.itemHeight)

  const key = (key, code, ctrlKey = false) => document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key, code, ctrlKey, bubbles: true, cancelable: true }))
  async function settle() {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const animations = document.getAnimations().filter(a => a.effect.getComputedTiming().endTime <= 500)
    await Promise.allSettled(animations.map(a => a.finished))
  }
  const trigger = element('.board-col-btn[aria-haspopup=menu]')
  trigger.click()
  await settle()
  if (trigger.getAttribute('aria-expanded') !== 'true') issues.push('column options missing expanded state')
  const menu = rect('.menu-popup')
  check('menu width', menu.width, overlays.menu.width)
  check('space below trigger', menu.top - trigger.getBoundingClientRect().bottom, overlays.anchorGap)
  check('menu item', rect('.menu-item').height, overlays.menu.rowHeight)
  key('Escape', 'Escape')
  await settle()
  if (document.querySelector('.menu-popup')) issues.push('column options remained open after Escape')

  key('k', 'KeyK', true)
  await settle()
  const command = rect('.cmdm')
  const expected = overlays.commandMenu
  for (const field of ['width', 'height', 'top', 'left']) check('command menu ' + field, command[field], expected[field])
  check('command search', rect('.cmdm-input').height, expected.inputHeight)
  check('command group', rect('.cmdm-heading').height, expected.groupLabelHeight)
  check('command item', rect('.cmdm-item').height, expected.rowHeight)
  check('keycap', rect('.cmdm-keys .kbd').height, overlays.kbd.height)
  key('Escape', 'Escape')
  await settle()
  if (document.querySelector('.cmdm')) issues.push('command menu remained open after Escape')
  return issues
}

// Linear parity and brand checks, run inside a Pages story.
const parity = `(() => {
  const T = ${JSON.stringify(T)}, B = ${JSON.stringify(spec.brand)}
  const parse = c => {
    if (!c) return null
    const s = c.match(/color\\(srgb ([^)]+)\\)/)
    if (s) { const [r, g, b, a = 1] = s[1].split(/[ \\/]+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a } }
    const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null
    const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a }
  }
  const near = (c, ref) => { const a = parse(c), b = parse(ref); return a && b && a.a > 0.05 && Math.abs(a.r - b.r) <= T.colorTolerance && Math.abs(a.g - b.g) <= T.colorTolerance && Math.abs(a.b - b.b) <= T.colorTolerance }
  const visible = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && cs.visibility !== 'hidden' && cs.opacity !== '0' }
  const name = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.') : '') + (el.getAttribute('aria-label') ? '[' + el.getAttribute('aria-label') + ']' : '') + (!el.getAttribute('aria-label') && el.textContent.trim() ? ' "' + el.textContent.trim().slice(0, 24) + '"' : '')
  const out = { frame: [], rhythm: [], brand: [], integrity: [], info: {} }
  const px = v => Math.round(v * 10) / 10

  // frame geometry
  const rail = [...document.querySelectorAll('.rail')].find(visible)
  if (rail) { const w = rail.getBoundingClientRect().width; out.info.rail = px(w); if (w < T.railWidth.min || w > T.railWidth.max) out.frame.push('rail width ' + px(w) + 'px, want ' + T.railWidth.min + '-' + T.railWidth.max) }
  for (const p of [...document.querySelectorAll('.panel')].filter(visible)) {
    const r = parseFloat(getComputedStyle(p).borderTopLeftRadius); out.info.panelRadius = r
    if (r < T.panelRadius.min) out.frame.push(name(p) + ' radius ' + r + 'px, want >= ' + T.panelRadius.min)
  }
  const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  if (sw > innerWidth + T.horizontalOverflowTolerance) out.frame.push('page scrolls horizontally: ' + sw + 'px wide in a ' + innerWidth + 'px viewport')

  // Type sits alongside geometry in the measured spec. Check the first visible
  // example of each role so a large list reports each mismatch once.
  const type = ${JSON.stringify(spec.measured.typography)}
  const body = getComputedStyle(document.body)
  if (body.textRendering !== type.reference.textRendering || body.webkitFontSmoothing !== type.reference.fontSmoothing) {
    out.rhythm.push('body text rendering ' + body.textRendering + ', smoothing ' + body.webkitFontSmoothing)
  }
  for (const [selector, role] of [
    ['.panel-title', type.pageTitle], ['.issue-row .title', type.ui], ['.issue-key', type.id],
    ['.board-card-id', { ...type.id, size: type.caption.size, letterSpacing: -.24 }],
    ['.iss-title', type.documentTitle], ['.ws-doc-title', type.documentTitle],
    ['.ws-ptitle, .ws-dtitle', type.documentTitle], ['.ws-psub, .ws-dsummary', type.summary],
    ['.iss-desc', type.body], ['.ws-doc-panel .ws-b.p', type.body], ['.ws-pdesc2, .ws-ddesc', type.body],
    ['.ws-doc-panel .ws-b.wx-h', type.editorHeading], ['.actfeed-title', type.sectionHeading],
    ['.actfeed-event', type.caption],
    ['.issue-row .date', type.caption], ['.list-head:not(.s-table *) .count', type.count],
    ['.s-table .list-head .count', { ...type.count, size: type.caption.size }], ['.board-col-count', type.count],
  ]) {
    const node = [...document.querySelectorAll(selector)].find(visible)
    if (!node) continue
    const css = getComputedStyle(node)
    if (!css.fontFamily.split(',')[0].includes(type.family)) out.rhythm.push(selector + ' font ' + css.fontFamily)
    if (role.opticalSize && css.fontVariationSettings !== '"opsz" ' + role.opticalSize) {
      out.rhythm.push(selector + ' optical size ' + css.fontVariationSettings + ', want ' + role.opticalSize)
    }
    if (role.features) {
      const features = css.fontFeatureSettings.split(',').map(f => f.trim().replaceAll('"', '')).sort()
      if (features.join() !== [...role.features].sort().join()) {
        out.rhythm.push(selector + ' font features ' + features.join() + ', want ' + role.features.join())
      }
      if (css.textRendering !== type.reference.textRendering) out.rhythm.push(selector + ' text rendering ' + css.textRendering)
    }
    if (parseFloat(css.fontSize) !== role.size || +css.fontWeight !== role.weight) {
      out.rhythm.push(selector + ' ' + css.fontSize + '/' + css.fontWeight + ', want ' + role.size + 'px/' + role.weight)
    }
    if (role.letterSpacing != null && Math.abs((parseFloat(css.letterSpacing) || 0) - role.letterSpacing) > .01) {
      out.rhythm.push(selector + ' tracking ' + css.letterSpacing + ', want ' + role.letterSpacing + 'px')
    }
    if (role.lineHeight && Math.abs((parseFloat(css.lineHeight) || 0) - role.lineHeight) > .1) {
      out.rhythm.push(selector + ' line height ' + css.lineHeight + ', want ' + role.lineHeight + 'px')
    }
    if (role.numeric === 'tabular-nums' && !css.fontVariantNumeric.includes('tabular-nums')) {
      out.rhythm.push(selector + ' must use tabular numbers')
    }
  }

  for (const key of document.querySelectorAll('.issue-row .issue-key')) {
    if (visible(key) && key.scrollWidth > key.clientWidth + 1) {
      out.rhythm.push(name(key) + ' clips the issue ID')
      break
    }
  }

  // Measure from the top of the scrollable content so a story may focus a
  // lower control without changing the result. Inline sizes can reflow.
  const detail = ${JSON.stringify(spec.measured.detail)}
  const editor = document.querySelector('.ws-doc-col .ws-editor')
  if (editor) {
    const width = editor.getBoundingClientRect().width
    if (Math.abs(width - detail.document.demoReadingWidth) > 1) {
      out.frame.push('document editor width ' + px(width) + 'px, want ' + detail.document.demoReadingWidth + 'px')
    }
  }
  for (const [selector, target] of [
    ['.iss-title', detail.issue], ['.ws-doc-title', detail.document],
    ['.ws-ptitle', detail.project], ['.ws-dtitle', detail.initiative],
  ]) {
    const field = document.querySelector(selector)
    if (!field) continue
    const top = field.getBoundingClientRect().top + (field.closest('.panel-body')?.scrollTop ?? 0)
    if (Math.abs(top - target.titleTop) > 1) out.rhythm.push(selector + ' top ' + px(top) + 'px, want ' + target.titleTop + 'px')
  }
  for (const [selector, height] of [
    ['.issue-row', ${spec.measured.list.row.height}], ['.iss-sub', detail.issue.subIssueRow.height],
    ['.iss-side .proplist-row', detail.issue.propertyRow.height],
  ]) {
    const row = [...document.querySelectorAll(selector)].find(visible)
    if (row && Math.abs(row.getBoundingClientRect().height - height) > .5) {
      out.rhythm.push(selector + ' height ' + px(row.getBoundingClientRect().height) + 'px, want ' + height + 'px')
    }
  }

  // header and toolbar rhythm
  for (const h of [...document.querySelectorAll('.panel-head')].filter(visible)) {
    const hh = h.getBoundingClientRect().height; out.info.panelHead = px(hh)
    if (hh < T.panelHeaderHeight.min || hh > T.panelHeaderHeight.max) out.rhythm.push(name(h) + ' height ' + px(hh) + 'px, want ' + T.panelHeaderHeight.min + '-' + T.panelHeaderHeight.max)
  }
  const controls = [...document.querySelectorAll('.panel-head, .panel-tools')].flatMap(bar => [...bar.querySelectorAll('button, [role=button], [role=tab], a.btn, input:not([type=hidden]):not([type=checkbox]):not([type=radio])')]).filter(visible)
  for (const c of new Set(controls)) {
    if (c.parentElement.closest('button, [role=button], [role=tab]')) continue
    // a borderless inline field (search text in a header) is text, not a control box
    if (c.matches('input, textarea')) { const cs = getComputedStyle(c), bg = parse(cs.backgroundColor); if (!(bg && bg.a > 0) && !(parseFloat(cs.borderTopWidth) > 0) && cs.boxShadow === 'none') continue }
    const ch = c.getBoundingClientRect().height
    if (ch < T.controlHeight.min || ch > T.controlHeight.max) out.rhythm.push(name(c) + ' height ' + px(ch) + 'px, want ' + T.controlHeight.min + '-' + T.controlHeight.max)
  }

  // brand: visible text, Linear blue, green primary
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n; (n = walker.nextNode());) {
    const host = n.parentElement
    if (!host || host.closest('script, style, noscript')) continue
    for (const word of B.forbiddenText) if (new RegExp('\\\\b' + word + '\\\\b').test(n.textContent) && visible(host)) out.brand.push('visible text "' + word + '" in ' + name(host) + ' (Legan says "' + ${JSON.stringify(spec.legan.rename.to)} + '")')
  }
  for (const el of document.querySelectorAll('[aria-label], [title]')) {
    if (!visible(el)) continue
    for (const word of B.forbiddenText) for (const a of ['aria-label', 'title']) if (new RegExp('\\\\b' + word + '\\\\b').test(el.getAttribute(a) || '')) out.brand.push(a + ' "' + el.getAttribute(a) + '" on ' + name(el))
  }
  const ctlSel = 'button, a, [role=button], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], input, select, textarea, .btn, .chip'
  const ctls = [...document.querySelectorAll(ctlSel)].filter(visible)
  const blue = new Set()
  for (const c of ctls) for (const el of [c, ...c.querySelectorAll('*')]) {
    const cs = getComputedStyle(el)
    for (const prop of ['backgroundColor', 'color', 'borderTopColor', 'borderBottomColor', 'outlineColor', 'fill', 'stroke']) {
      if (prop.startsWith('border') && parseFloat(cs[prop.replace('Color', 'Width')]) === 0) continue
      if (prop === 'outlineColor' && cs.outlineStyle === 'none') continue
      if (B.forbiddenColors.some(f => near(cs[prop], f))) blue.add(name(c) + ' ' + prop.replace('Color', '') + ' ' + cs[prop])
    }
  }
  for (const b of blue) out.brand.push('Linear blue on ' + b)
  const primaries = [...document.querySelectorAll(B.primarySelector)].filter(visible)
  out.info.primaries = primaries.length
  for (const p of primaries) { const bg = getComputedStyle(p).backgroundColor; if (!near(bg, B.accent) && !near(bg, B.accentHover)) out.brand.push('primary action ' + name(p) + ' is ' + bg + ', want Legan Green ' + B.accent) }
  out.info.accentUses = [...document.querySelectorAll('body *')].filter(el => { const cs = getComputedStyle(el); return near(cs.backgroundColor, B.accent) || near(cs.color, B.accent) || near(cs.fill, B.accent) }).length

  // visual integrity
  for (const ic of document.querySelectorAll('span.ico')) if (!ic.innerHTML.trim() && visible(ic)) out.integrity.push('missing icon in ' + name(ic.closest('button, a, [role=button], div') || ic))
  for (const img of document.querySelectorAll('img')) if (visible(img) && img.complete && img.naturalWidth === 0) out.integrity.push('broken image ' + (img.getAttribute('src') || '').slice(0, 80))
  for (const c of document.querySelectorAll('button, a, [role=button]')) {
    if (!visible(c)) continue
    let s = c.parentElement
    while (s && s !== document.body) { const cs = getComputedStyle(s); const bg = parse(cs.backgroundColor); if (bg && bg.a > 0 && parseFloat(cs.borderTopLeftRadius) >= 6) break; s = s.parentElement }
    if (!s || s === document.body) continue
    let scrolls = false
    for (let n = c.parentElement; n && n !== s; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY + getComputedStyle(n).overflowX)) scrolls = true
    if (scrolls) continue
    const a = c.getBoundingClientRect(), b = s.getBoundingClientRect()
    if (a.width >= b.width - 4 || a.height >= b.height - 2) continue
    const gaps = { left: a.left - b.left, right: b.right - a.right, top: a.top - b.top, bottom: b.bottom - a.bottom }
    const bad = Object.entries(gaps).filter(([, v]) => v < T.edgeInset)
    if (bad.length) out.integrity.push(name(c) + ' within ' + T.edgeInset + 'px of the edge of ' + name(s) + ': ' + bad.map(([k, v]) => k + ' ' + v.toFixed(1) + 'px').join(', '))
  }
  return out
})()`

const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
const stories = Object.values(index.entries).filter(e => e.type === 'story' && (!only || only.test(e.id)))
const SECTIONS = ['Introduction', 'Foundations', 'Atoms', 'Molecules', 'Organisms', 'Templates', 'Pages']
const sectionOf = s => s.title.split('/')[0]
const results = []

try {
  if (!stories.length) throw new Error('No matching stories in ' + root)
  for (const s of stories) {
    errors = []
    const r = { id: s.id, section: sectionOf(s), problems: [] }
    await page('Page.navigate', { url: `${origin}/iframe.html?id=${encodeURIComponent(s.id)}&viewMode=story` })
    const res = await waitForPreview(evaluate, s, { timeout: T.storyTimeoutMs, settle: r.section === 'Pages' ? T.settleMs : 0 })
    if (res.error) r.problems.push(['render', res.error])
    if (res.play) r.problems.push(['play', res.play])
    if (res.timeout) r.problems.push(['render', 'storyRendered never fired'])
    if (r.section === 'Pages' && !res.error) {
      try {
        await evaluate('document.fonts ? document.fonts.ready.then(() => 1) : 1')
        const p = await evaluate(parity)
        if (s.id === 'pages--marketing-board') {
          const measured = { board: spec.measured.board, overlays: spec.measured.overlays }
          const issues = await evaluate(`(${boardAndMenus})(${JSON.stringify(measured)})`)
          p.rhythm.push(...issues)
        }
        r.info = p.info
        for (const k of ['frame', 'rhythm', 'brand', 'integrity']) for (const msg of p[k]) r.problems.push([k, msg])
      } catch (e) { r.problems.push(['parity', 'probe failed: ' + e.message.split('\n')[0]]) }
    }
    for (const e of [...new Set(errors)]) r.problems.push(['console', e])
    results.push(r)
    process.stdout.write(r.problems.length ? 'x' : '.')
  }
} finally {
  await shutdown()
}

// summary
const kinds = ['render', 'play', 'console', 'frame', 'rhythm', 'brand', 'integrity']
const rows = [...SECTIONS, ...new Set(results.map(r => r.section).filter(s => !SECTIONS.includes(s)))].map(sec => {
  const rs = results.filter(r => r.section === sec)
  const count = k => rs.reduce((n, r) => n + r.problems.filter(p => p[0] === k || (k === 'render' && p[0] === 'parity')).length, 0)
  return [sec, `${rs.filter(r => !r.problems.length).length}/${rs.length}`, ...kinds.map(k => sec !== 'Pages' && ['frame', 'rhythm', 'brand', 'integrity'].includes(k) ? '-' : String(count(k)))]
}).filter(r => r[1] !== '0/0')
const head = ['Section', 'Passed', ...kinds]
const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)))
const line = cells => '  ' + cells.map((c, i) => i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i])).join('  ')
console.log('\n\n' + line(head) + '\n' + line(widths.map(w => '-'.repeat(w))))
for (const r of rows) console.log(line(r))

if (process.env.VERBOSE) for (const r of results.filter(r => r.info)) console.log(`  ${r.id.padEnd(32)} ${JSON.stringify(r.info)}`)
const failed = results.filter(r => r.problems.length)
console.log(`\n${results.length - failed.length}/${results.length} stories passed`)
for (const f of failed) {
  console.error(`\n  ${f.id}`)
  for (const [k, msg] of f.problems.slice(0, 12)) console.error(`    [${k}] ${msg}`)
  if (f.problems.length > 12) console.error(`    … ${f.problems.length - 12} more`)
}
if (failed.length) console.error(`\nSpec: docs/LINEAR-GRID-AND-RATIOS.md, thresholds in scripts/linear-spec.json.`)
process.exit(failed.length ? 1 : 0)
