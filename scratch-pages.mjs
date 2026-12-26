import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
const [dist, out, only] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' }
const server = createServer((q, r) => { let f = join(dist, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); r.end(readFileSync(f)) })
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const profile = mkdtempSync(join(out, 'chrome-'))
const { findChrome } = await import('./app/scripts/chrome.mjs'); const bin = await findChrome()
const chrome = spawn(bin, ['--no-sandbox', '--remote-debugging-port=0', '--font-render-hinting=none', '--hide-scrollbars', '--user-data-dir=' + profile], { stdio: ['ignore', 'ignore', 'pipe'] })
const ws = await new Promise(ok => { let b = ''; chrome.stderr.on('data', d => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) ok(m[0]) }) })
const S = new WebSocket(ws); await new Promise(ok => S.onopen = ok)
let id = 0; const wait = new Map(); S.onmessage = e => { const m = JSON.parse(e.data); if (m.id) wait.get(m.id)(m.result ?? m) }
const send = (method, params = {}, sessionId) => new Promise(ok => { wait.set(++id, ok); S.send(JSON.stringify({ id, method, params, sessionId })) })
const HEIGHT = { 1440: 360, 390: 620 }
for (const w of [1440, 390]) {
  const { browserContextId } = await send('Target.createBrowserContext')
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId }); const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true })
  const ev = async x => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, s)).result?.value
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }, s)
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, s)
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/your-computer/what-runs-where/` }, s)
  await new Promise(r => setTimeout(r, 1500)); await ev('document.fonts.ready.then(()=>1)')
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: await ev('document.documentElement.scrollHeight'), deviceScaleFactor: 1, mobile: false }, s)
  await new Promise(r => setTimeout(r, 600))
  const cards = () => ev(`(()=>{const g=[...document.querySelectorAll('.mdx-cards')].at(-1);const r=e=>{const b=e.getBoundingClientRect();return [b.x,b.y+scrollY,b.width,b.height].map(n=>Math.round(n*100)/100)};return {grid:r(g),cards:[...g.querySelectorAll('.mdx-card')].map(c=>{const t=c.querySelector('.cards-title'),a=c.querySelector('.mdx-card-arrow,.cards-arrow'),i=a?.matches('.ico')?a:a?.querySelector('.ico,svg');const k=document.createRange();k.selectNodeContents(t);return {href:c.getAttribute('href'),text:t.textContent,card:r(c),title:r(t),lines:new Set([...k.getClientRects()].filter(b=>b.width>1).map(b=>Math.round(b.bottom/6))).size,arrow:a&&{at:r(i??a),opacity:getComputedStyle(a).opacity,color:getComputedStyle(i??a).color,transform:getComputedStyle(a).transform},target:c.target,rel:c.rel}})}})()`)
  const take = async name => { const { grid } = await cards(); const x = Math.max(0, Math.floor(grid[0]) - 16); const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x, y: Math.floor(grid[1]) - 16, width: Math.min(w - x, Math.ceil(grid[2]) + 32), height: HEIGHT[w], scale: 1 }, captureBeyondViewport: true }, s); writeFileSync(join(out, name + '.png'), Buffer.from(data, 'base64')) }
  const report = { rest: await cards() }
  await take(`cards-${w}-rest`)
  for (const [i, card] of report.rest.cards.entries()) {
    const [x, y, cw, ch] = card.card
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x + cw / 2), y: Math.round(y + ch / 2) }, s); await new Promise(r => setTimeout(r, 700))
    await take(`cards-${w}-hover-${i + 1}`); report[`hover${i + 1}`] = (await cards()).cards[i]
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }, s); await new Promise(r => setTimeout(r, 500))
  }
  writeFileSync(join(out, `cards-${w}.json`), JSON.stringify(report, null, 1))
  await send('Target.disposeBrowserContext', { browserContextId })
}
chrome.kill(); await new Promise(r => chrome.once('close', r)); server.close(); rmSync(profile, { recursive: true, force: true }); process.exit()
