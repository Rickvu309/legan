// UI checks that run in a real browser against a built copy of the app.
//   npm run check:ui
// 1. hover-contrast: every :hover background must read darker than the surface under it.
// 2. edge: a control may not touch or cross the rounded edge of the surface that contains it.
// Exceptions live in EXCEPTIONS below, each with a reason, an expiry date and who approved it.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const file = resolve(process.argv[2] || 'dist/index.html')
const session = 'legan-check-ui'
const ROUTES = [
  '/issues', '/team/mkt/issues', '/team/mkt/issues?view=board', '/issue/MKT-1', '/documents', '/document/q1-brief', '/document/q1-brief?view=layout', '/library', '/workspace',
  '/projects', '/project/q1-launch', '/initiatives', '/views', '/automations', '/members', '/teams', '/team/mkt',
  '/inbox', '/workbench', '/reviews', '/search?q=launch', '/settings', '/settings/account', '/settings/labels', '/settings/members',
  '/design-system',
]
const EXCEPTIONS = [
  // { check: 'edge', match: '.some-class', reason: '...', expires: '2027-03-01', approvedBy: 'Quan' },
]

const ab = (...args) => execFileSync('agent-browser', ['--session', session, ...args], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim()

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
  // insert each copy right after its original so later rules (selected, current) still win as they do on real hover
  for (const r of rules) {
    const host = r.parentRule || r.parentStyleSheet
    const i = [...host.cssRules].indexOf(r)
    try { host.insertRule(r.cssText.replaceAll(':hover', '.__h'), i + 1) } catch {}
  }
  for (const r of rules) for (const part of r.selectorText.split(',')) {
    if (!part.includes(':hover')) continue
    const subject = part.slice(0, part.lastIndexOf(':hover')).replace(/:hover/g, '').trim()
    const target = part.replaceAll(':hover', '.__h').trim()
    let hosts; try { hosts = [...document.querySelectorAll(subject)].filter(visible).slice(0, 3) } catch { continue }
    for (const h of hosts) {
      const chain = []; for (let n = h; n && n.nodeType === 1; n = n.parentElement) chain.push(n)
      let targets; try { chain.forEach(n => n.classList.add('__h')); targets = [...document.querySelectorAll(target)].filter(t => t === h || h.contains(t)) } catch { targets = [] }
      chain.forEach(n => n.classList.remove('__h'))
      for (const t of targets) {
        const before = surface(t)
        chain.forEach(n => n.classList.add('__h')); const after = surface(t); const around = surface(t.parentElement); chain.forEach(n => n.classList.remove('__h'))
        const d = lum(before) - lum(after)
        // a selected or current item may keep its color on hover, but must never get lighter
        const current = t.closest('[aria-current=page], [aria-selected=true], [aria-pressed=true], .selected, .on') === t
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

ab('set', 'viewport', '1440', '900')
const found = new Map()
for (const route of ROUTES) {
  ab('open', `file://${file}?in#${route}`)
  execFileSync('sleep', ['0.6'])
  for (const v of JSON.parse(JSON.parse(ab('eval', probe)))) {
    const key = v.check + ' ' + (v.rule || v.el) + ' ' + v.el
    if (EXCEPTIONS.some(x => x.check === v.check && key.includes(x.match) && x.expires >= new Date().toISOString().slice(0, 10))) continue
    if (!found.has(key)) found.set(key, { ...v, route })
  }
}
// Cover the debounce boundary and page splits with a temporary edit in this browser session.
ab('open', `file://${file}?in#/document/q1-brief`)
const documentCheck = ab('eval', `(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    await frame()
    const paragraph = document.querySelector('.ws-editor [data-block].p')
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
ab('close')
if (JSON.parse(documentCheck) !== 'ok') throw new Error(documentCheck)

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
