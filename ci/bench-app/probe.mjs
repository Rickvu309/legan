import { withDeadline } from '../../app/scripts/chrome.mjs'

export const PROBE = `(() => {
  if (window.__b) return
  const B = window.__b = { longtasks: [], frames: [], events: [] }
  const watch = (type, into, options = {}) => { try { new PerformanceObserver(l => into.push(...l.getEntries().map(e => [e.startTime, e.duration, e.name]))).observe({ type, buffered: true, ...options }) } catch {} }
  watch('longtask', B.longtasks)
  watch('long-animation-frame', B.frames)
  watch('event', B.events, { durationThreshold: 16 })
  const afterPaint = () => new Promise(res => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => res(performance.now()); c.port2.postMessage(0) }))
  const field = el => el.matches('textarea, input, [contenteditable=true]')
  const shown = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && (field(el) || (el.textContent || '').trim().length > 0) }
  B.placed = sel => [...document.querySelectorAll(sel)].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight })
  B.shown = sel => [...document.querySelectorAll(sel)].some(shown)
  B.ready = (path, sel) => new RegExp(path).test(location.pathname + location.search) && B.shown(sel)
  B.until = (test, limit = 30000) => new Promise((res, rej) => {
    const t0 = performance.now()
    const tick = () => {
      let ok = false
      try { ok = test() } catch {}
      if (ok) return afterPaint().then(res)
      if (performance.now() - t0 > limit) return rej(new Error('not ready after ' + limit + ' ms'))
      requestAnimationFrame(tick)
    }
    tick()
  })
  B.untilShown = (path, sel, limit) => B.until(() => B.ready(path, sel), limit)
  B.arm = (type, path, sel, limit) => { B.result = new Promise((res, rej) => {
    const h = e => { removeEventListener(type, h, true); const start = e.timeStamp; B.untilShown(path, sel, limit).then(t => res(t - start), rej) }
    addEventListener(type, h, true)
  }); B.result.catch(() => {}) }
  B.armType = sel => { B.result = new Promise((res, rej) => {
    const el = () => document.querySelector(sel)
    const before = (el()?.textContent || '').length
    const h = e => { removeEventListener('keydown', h, true); const start = e.timeStamp; B.until(() => (el()?.textContent || '').length > before, 5000).then(t => res(t - start), rej) }
    addEventListener('keydown', h, true)
  }); B.result.catch(() => {}) }
  B.busyAfter = (from, gap = 500) => { const tasks = B.longtasks.slice().sort((a, b) => a[0] - b[0]); let end = from
    for (const [start, length] of tasks) { if (start + length <= end) continue; if (start - end >= gap) break; end = start + length }
    return end }
  B.mark = () => ({ longtasks: B.longtasks.length, frames: B.frames.length, events: B.events.length })
  B.since = m => ({ longtasks: B.longtasks.slice(m.longtasks), frames: B.frames.slice(m.frames), events: B.events.slice(m.events) })
})()`

export async function primed(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE })
}

export async function load(page, url, { path, ready, limit = 45_000 }) {
  const loaded = new Promise(ok => page.on('Page.domContentEventFired', ok))
  await page.send('Page.navigate', { url })
  await withDeadline(loaded, limit)
  await page.evaluate(PROBE)
  const at = await page.evaluate(`__b.untilShown(${JSON.stringify(path)}, ${JSON.stringify(ready)}, ${limit})`)
  const timing = await page.evaluate(`(() => { const n = performance.getEntriesByType('navigation')[0]; const p = performance.getEntriesByName('first-contentful-paint')[0]; return { ttfb: n ? n.responseStart : null, fcp: p ? p.startTime : null, resources: performance.getEntriesByType('resource').length } })()`)
  const settled = await settle(page, at)
  return { ms: at, settled, ...timing }
}

async function settle(page, at) {
  await new Promise(ok => setTimeout(ok, 700))
  return page.evaluate(`__b.busyAfter(${at})`)
}

export async function centre(page, selector, { across = 40, last = false } = {}) {
  const box = await page.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].${last ? 'findLast' : 'find'}(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight }); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + (Math.min(r.width / 2, ${across})), y: r.y + r.height / 2 } })()`)
  if (!box) throw new Error(`nothing on screen matches ${selector}`)
  return box
}

export async function click(page, selector, { path, ready, across, last, limit = 30_000 }) {
  await page.evaluate(`__b.until(() => __b.placed(${JSON.stringify(selector)}), 10000)`)
  const { x, y } = await centre(page, selector, { across, last })
  await page.evaluate(`__b.arm('mousedown', ${JSON.stringify(path)}, ${JSON.stringify(ready)}, ${limit})`)
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  return page.evaluate('__b.result')
}

export async function type(page, selector, text, { gap = 60 } = {}) {
  const times = []
  for (const ch of text) {
    await page.evaluate(`__b.armType(${JSON.stringify(selector)})`)
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch })
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch })
    times.push(await page.evaluate('__b.result'))
    await new Promise(ok => setTimeout(ok, gap))
  }
  return times
}

export async function press(page, key, code = key, keyCode = 0) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode })
}
