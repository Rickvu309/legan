import { createServer } from 'node:http'
import { pageRequest } from './page-request.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { extname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { CHROME_ARGS, chromeForCheck, chromeStopper } from './chrome.mjs'
import { waitForPreview } from './story-probe.mjs'
import { narrow, readSelection, report } from './story-selection.mjs'
import { readFactorySpec, readTable, resolveLooks } from './linear-roles.mjs'
import { MISSING_ICON, iconsDrawn, readAgainForIcons, settleVisuals } from './settle.mjs'
import { noteShaky, onceMore } from './retry-once.mjs'
import { checkInTabs, keepBuilt, openStory, storyTabs } from './story-tabs.mjs'

const { values: { shard: shardArg, concurrency: concurrencyArg }, positionals } = parseArgs({
  options: { shard: { type: 'string' }, concurrency: { type: 'string', default: storyTabs } },
  allowPositionals: true,
})
const shard = shardArg?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number)
if (shardArg !== undefined && !(shard && shard[0] >= 1 && shard[0] <= shard[1])) throw new Error('Expected --shard k/n with 1 <= k <= n, got ' + shardArg)
if (!/^[1-9]\d*$/.test(concurrencyArg)) throw new Error('Expected --concurrency N with N >= 1, got ' + concurrencyArg)
const concurrency = Number(concurrencyArg)
const root = resolve(positionals[0] || 'storybook-static')
const spec = JSON.parse(await readFile(new URL('./linear-spec.json', import.meta.url), 'utf8'))
const T = spec.thresholds
const looks = resolveLooks(spec, await readFactorySpec(), await readTable())
const roles = Object.values(looks).flatMap(look => look.roles)
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain' }
const server = createServer(pageRequest(async (path, res) => {
  const file = resolve(join(root, path === '/' ? 'index.html' : path))
  if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403); return res.end() }
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', ...keepBuilt(path) }); res.end(body) }
  catch { res.writeHead(404); res.end() }
}))
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const origin = `http://127.0.0.1:${server.address().port}`

const profile = join(process.env.TMPDIR || '/tmp', `legan-parity-${process.pid}`)
const chrome = spawn(await chromeForCheck(), [
  ...CHROME_ARGS, '--disable-gpu', '--hide-scrollbars',
  `--window-size=${T.viewport.width},${T.viewport.height}`, '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] })
const stopChrome = chromeStopper(chrome, profile)
const COMMAND_TIMEOUT = 45000
const wsUrl = await new Promise((ok, no) => {
  let buf = ''
  const timer = setTimeout(() => no(new Error(`chrome CDP startup timed out after 15s\n${buf}`)), 15000)
  const done = (fn, v) => { clearTimeout(timer); fn(v) }
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) done(ok, m[1]) })
  chrome.once('exit', code => done(no, new Error(`chrome exited (${code}) before CDP was ready\n${buf}`)))
})
const ws = new WebSocket(wsUrl)
await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
let seq = 0
const pending = new Map()
ws.addEventListener('close', () => {
  for (const p of pending.values()) { clearTimeout(p.timer); p.no(new Error('Chromium connection closed')) }
  pending.clear()
})
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id)
    pending.delete(m.id)
    clearTimeout(p.timer)
    m.error ? p.no(new Error(m.error.message)) : p.ok(m.result)
  }
})
const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const id = ++seq
  const timer = setTimeout(() => {
    if (!pending.delete(id)) return
    no(new Error(`CDP ${method} timed out after ${COMMAND_TIMEOUT}ms`))
  }, COMMAND_TIMEOUT)
  pending.set(id, { ok, no, timer })
  ws.send(JSON.stringify({ id, method, params, sessionId }))
})

const contexts = []
let closed = false
async function shutdown() {
  if (closed) return
  closed = true
  await Promise.race([Promise.allSettled(contexts.splice(0).map(browserContextId => send('Target.disposeBrowserContext', { browserContextId }))), new Promise(ok => setTimeout(ok, 3000))])
  try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 3000))]) } catch {}
  try { ws.close() } catch {}
  server.close()
  await stopChrome()
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await shutdown(); process.exit(130) })

async function openTab() {
  const { browserContextId } = await send('Target.createBrowserContext')
  contexts.push(browserContextId)
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: T.viewport.width, height: T.viewport.height, browserContextId })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const page = (method, params) => send(method, params, sessionId)
  await page('Page.enable')
  await page('Runtime.enable')
  await page('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page('Emulation.setDeviceMetricsOverride', { width: T.viewport.width, height: T.viewport.height, deviceScaleFactor: 1, mobile: false })
  const evaluate = async expr => {
    const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  return { page, evaluate }
}

async function saveFailure(tab, id) {
  const dir = process.env.CI_ARTIFACTS_DIR
  if (!dir) return
  try {
    const shot = tab.page('Page.captureScreenshot', { format: 'png' })
    const { data } = await Promise.race([shot, new Promise((ok, no) => setTimeout(() => no(new Error('timeout')), 5000))])
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'parity-' + id.replace(/[^\w.-]+/g, '-') + '.png'), Buffer.from(data, 'base64'))
  } catch {}
}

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

const parity = `(story => {
  const LOOKS = ${JSON.stringify(looks)}, B = ${JSON.stringify(spec.brand)}
  const lookName = document.documentElement.dataset.look ?? ''
  const LOOK = LOOKS[lookName] ?? LOOKS[''], T = LOOK.thresholds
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
  if (LOOKS[lookName] !== LOOK) out.integrity.push('data-look is ' + lookName + ', which has no measured values')
  if (lookName !== 'factory' && [...document.querySelectorAll('.fac-switch')].some(visible)) out.integrity.push('the Factory sidebar is shown without data-look=factory on the root')
  out.info.look = LOOK.source

  const rail = [...document.querySelectorAll('.rail')].find(visible)
  if (rail && !T.railWidth) out.frame.push('the icon strip of the task app is on a ' + LOOK.source + ' page')
  else if (rail) { const w = rail.getBoundingClientRect().width; out.info.rail = px(w); if (w < T.railWidth.min || w > T.railWidth.max) out.frame.push('rail width ' + px(w) + 'px, want ' + T.railWidth.min + '-' + T.railWidth.max) }
  for (const p of [...document.querySelectorAll('.panel')].filter(visible)) {
    const r = parseFloat(getComputedStyle(p).borderTopLeftRadius); out.info.panelRadius = r
    if (r < T.panelRadius.min || r > (T.panelRadius.max ?? Infinity)) out.frame.push(name(p) + ' radius ' + r + 'px, want ' + (T.panelRadius.max === undefined ? '>= ' + T.panelRadius.min : T.panelRadius.min + '-' + T.panelRadius.max))
  }
  const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  if (sw > innerWidth + T.horizontalOverflowTolerance) out.frame.push('page scrolls horizontally: ' + sw + 'px wide in a ' + innerWidth + 'px viewport')

  const type = LOOK.typography
  const body = getComputedStyle(document.body)
  if (body.textRendering !== type.reference.textRendering || body.webkitFontSmoothing !== type.reference.fontSmoothing) {
    out.rhythm.push('body text rendering ' + body.textRendering + ', smoothing ' + body.webkitFontSmoothing)
  }

  const typeIssues = (want, css) => {
    const found = []
    if (!css.fontFamily.split(',')[0].includes(type.family)) found.push(['font', css.fontFamily, type.family])
    if (want.opticalSize && css.fontVariationSettings !== '"opsz" ' + want.opticalSize) found.push(['optical size', css.fontVariationSettings, '"opsz" ' + want.opticalSize])
    if (want.features) {
      const features = css.fontFeatureSettings.split(',').map(f => f.trim().replaceAll('"', '')).sort()
      if (features.join() !== [...want.features].sort().join()) found.push(['font features', features.join(), want.features.join()])
      if (css.textRendering !== type.reference.textRendering) found.push(['text rendering', css.textRendering, type.reference.textRendering])
    }
    if (parseFloat(css.fontSize) !== want.size || +css.fontWeight !== want.weight) found.push(['size/weight', css.fontSize + '/' + css.fontWeight, want.size + 'px/' + want.weight])
    if (want.letterSpacing != null && Math.abs((parseFloat(css.letterSpacing) || 0) - want.letterSpacing) > .01) found.push(['tracking', css.letterSpacing, want.letterSpacing + 'px'])
    if (want.lineHeight && Math.abs((parseFloat(css.lineHeight) || 0) - want.lineHeight) > .1) found.push(['line height', css.lineHeight, want.lineHeight + 'px'])
    if (want.numeric === 'tabular-nums' && !css.fontVariantNumeric.includes('tabular-nums')) found.push(['numbers', css.fontVariantNumeric, 'tabular-nums'])
    return found
  }
  const boxIssues = (role, node) => {
    const rect = node.getBoundingClientRect()
    const actual = role.check === 'height' ? rect.height : role.check === 'width' ? rect.width
      : rect.top + (node.closest('.panel-body')?.scrollTop ?? 0)
    return Math.abs(actual - role.expected) > (role.check === 'height' ? .5 : 1) ? [[role.check, px(actual) + 'px', role.expected + 'px']] : []
  }
  const owned = {}, reported = new Set()
  out.info.roles = 0
  out.info.elements = 0
  for (const role of LOOK.roles) {
    const all = [...document.querySelectorAll(role.selector)]
    const shown = role.check === 'top' ? all.slice(0, 1) : all.filter(visible)
    if (!shown.length) {
      if (story === role.witness) out.integrity.push(role.selector + ' (' + role.check + ') matched no visible element in its witness story. Use ' + role.use + ', or move the witness in scripts/linear-roles.json to a story that shows ' + role.part)
      continue
    }
    const owner = owned[role.check] ??= new Set()
    const nodes = shown.filter(node => !owner.has(node))
    if (nodes.length && role.expected != null) out.info.roles++
    for (const node of nodes) {
      owner.add(node)
      if (role.expected == null) continue
      out.info.elements++
      const issues = role.check === 'type' ? typeIssues(role.expected, getComputedStyle(node)) : boxIssues(role, node)
      for (const [what, actual, want] of issues) {
        const key = role.selector + '|' + role.check + '|' + what + '|' + actual
        if (reported.has(key)) continue
        reported.add(key)
        out.rhythm.push(name(node) + ' as ' + role.part + ' (' + role.selector + '): ' + what + ' ' + actual + ', want ' + want + ' (' + LOOK.source + ' ' + role.label + '). Use ' + role.use)
      }
    }
  }

  for (const key of document.querySelectorAll('.issue-row .issue-key')) {
    if (visible(key) && key.scrollWidth > key.clientWidth + 1) {
      out.rhythm.push(name(key) + ' clips the issue ID')
      break
    }
  }

  for (const h of [...document.querySelectorAll('.panel-head')].filter(visible)) out.info.panelHead = px(h.getBoundingClientRect().height)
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
  const dark = document.documentElement.dataset.theme === 'dark'
  const accent = dark ? B.accentDark : B.accent, accentHover = dark ? B.accentHoverDark : B.accentHover
  for (const p of primaries) { const bg = getComputedStyle(p).backgroundColor; if (!near(bg, accent) && !near(bg, accentHover)) out.brand.push('primary action ' + name(p) + ' is ' + bg + ', want Legan Green ' + accent) }
  if (${!!process.env.VERBOSE}) out.info.accentUses = [...document.querySelectorAll('body *')].filter(el => { const cs = getComputedStyle(el); return near(cs.backgroundColor, accent) || near(cs.color, accent) || near(cs.fill, accent) }).length

  // visual integrity
  for (const ic of document.querySelectorAll('span.ico')) if (!ic.innerHTML.trim() && visible(ic)) out.integrity.push('${MISSING_ICON} in ' + name(ic.closest('button, a, [role=button], div') || ic))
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
})`

const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
const SECTIONS = ['Introduction', 'Foundations', 'Atoms', 'Molecules', 'Organisms', 'Templates', 'Pages']
const sectionOf = s => s.title.split('/')[0]
const selection = readSelection()
const candidates = Object.values(index.entries).filter(e => e.type === 'story' && (only ? only.test(e.id) : sectionOf(e) === 'Pages'))
const selected = narrow(candidates, selection)
const stories = shard
  ? selected.sort((a, b) => a.id < b.id ? -1 : 1).filter((_, i) => i % shard[1] === shard[0] - 1)
  : selected
const results = []
const leftToStories = new Set()

async function checkStory(tab, s) {
  const { result: r, shaky } = await onceMore(() => probeStory(tab, s), r => r.problems.length || r.owned)
  if (r.owned) leftToStories.add(s.id)
  if (shaky && !shaky.owned) noteShaky({ lane: 'parity', name: s.id, files: [join('app', s.importPath)], error: shaky.problems.map(([k, msg]) => `[${k}] ${msg}`).join('\n') })
  results[stories.indexOf(s)] = r
  if (r.problems.length) await saveFailure(tab, s.id)
  process.stdout.write(r.problems.length ? 'x' : '.')
}

async function probeStory(tab, s) {
  const r = { id: s.id, section: sectionOf(s), problems: [] }
  await openStory(tab.page, `${origin}/iframe.html?id=${encodeURIComponent(s.id)}&viewMode=story`)
  const res = await waitForPreview(tab.evaluate, s, { timeout: T.storyTimeoutMs })
  if (res.error || res.play || res.timeout) return { ...r, owned: true }
  if (r.section === 'Pages') {
    try {
      const read = async () => {
        await tab.evaluate(`(${iconsDrawn})()`)
        const unsettled = await tab.evaluate(`(${settleVisuals})()`)
        if (unsettled) throw new Error(unsettled)
        return tab.evaluate(`${parity}(${JSON.stringify(s.id)})`)
      }
      const p = await readAgainForIcons(read)
      if (s.id === 'pages--marketing-board') {
        const measured = { board: spec.measured.board, overlays: spec.measured.overlays }
        const issues = await tab.evaluate(`(${boardAndMenus})(${JSON.stringify(measured)})`)
        p.rhythm.push(...issues)
      }
      r.info = p.info
      for (const k of ['frame', 'rhythm', 'brand', 'integrity']) for (const msg of p[k]) r.problems.push([k, msg])
    } catch (e) { r.problems.push(['probe', 'failed: ' + e.message.split('\n')[0]]) }
  }
  return r
}

try {
  if (!candidates.length) throw new Error('No matching stories in ' + root)
  const lost = roles.filter(r => !index.entries[r.witness] && !r.witness.startsWith('pages-feature-'))
  if (lost.length) throw new Error(lost.map(r => `${r.selector} (${r.check}) names witness story ${r.witness}, which is not in ${root}/index.json; pick a Pages story that shows ${r.part} in scripts/linear-roles.json`).join('\n'))
  report({ lane: 'parity', shard: shardArg, ran: stories.length, picked: selected.length, total: candidates.length, selection })
  if (!stories.length) {
    const empty = shard ? `Shard ${shardArg} is empty: ${selected.length} selected for ${shard[1]} shards` : 'No story is selected, so nothing to check'
    await new Promise(ok => process.stderr.write(empty + '\n', ok))
    await shutdown()
    process.exit(0)
  }
  const SEQUENTIAL = new Set(['pages--marketing-board'])
  const pooled = stories.filter(s => !SEQUENTIAL.has(s.id))
  const tabs = []
  for (let i = 0; i < Math.max(1, Math.min(concurrency, pooled.length)); i++) tabs.push(await openTab())
  await checkInTabs({ lane: 'parity', tabs, entries: pooled, check: checkStory, send: (tab, method) => tab.page(method) })
  for (const s of stories.filter(s => SEQUENTIAL.has(s.id))) await checkStory(tabs[0], s)
} finally {
  await shutdown()
}
results.splice(0, results.length, ...results.filter(Boolean))

const kinds = ['probe', 'frame', 'rhythm', 'brand', 'integrity']
const rows = [...SECTIONS, ...new Set(results.map(r => r.section).filter(s => !SECTIONS.includes(s)))].map(sec => {
  const rs = results.filter(r => r.section === sec)
  const count = k => rs.reduce((n, r) => n + r.problems.filter(p => p[0] === k).length, 0)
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
if (leftToStories.size) console.log(`Left ${leftToStories.size} ${leftToStories.size === 1 ? 'story' : 'stories'} to the stories lane, which reports their render, play and console failures: ${[...leftToStories].join(', ')}.`)
for (const f of failed) {
  console.error('')
  for (const [k, msg] of f.problems.slice(0, 12)) console.error(`  ${f.id} [${k}] ${msg}`)
  if (f.problems.length > 12) console.error(`  ${f.id} … ${f.problems.length - 12} more`)
}
if (failed.length) console.error(`\nValues in scripts/linear-spec.json, for the Factory's look in scripts/factory-spec.json, checked classes in scripts/linear-roles.json (node cli parity lists them).`)
process.exit(failed.length ? 1 : 0)
