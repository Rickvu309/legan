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
const shot = async (path, w, scheme, name) => {
  const { browserContextId } = await send('Target.createBrowserContext')
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId }); const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true })
  const ev = async x => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, s)).result?.value
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s)
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, s)
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}${path}` }, s)
  await new Promise(r => setTimeout(r, 1500)); await ev('document.fonts.ready.then(()=>1)')
  await ev(`(()=>{const b=[...document.querySelectorAll('.mdx-accordion-trigger')].find(x=>x.textContent.includes('The uninstall left something'));if(b)b.click();return 1})()`); await new Promise(r => setTimeout(r, 900))
  const h = Math.max(900, await ev('document.documentElement.scrollHeight'))
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, s)
  await ev('Promise.all([...document.images].map(i => { i.loading = "eager"; return i.decode().catch(() => 1) })).then(() => 1)')
  await new Promise(r => setTimeout(r, 600))
  const take = async (y, tall, file) => { const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y, width: w, height: tall, scale: 1 }, captureBeyondViewport: true }, s); writeFileSync(join(out, file + '.png'), Buffer.from(data, 'base64')) }
  await take(0, h, name)
  if (w === 390) console.log('blocks', name, JSON.stringify(await ev(`(async()=>{const o=[];let t='';Object.defineProperty(navigator,'clipboard',{value:{writeText:async x=>{t=x}}});for(const b of document.querySelectorAll('.cblock')){b.querySelector('.cblock-copy').click();await new Promise(r=>setTimeout(r,30));const p=b.querySelector('pre');o.push({lang:b.dataset.language,wrap:b.dataset.wrap,over:p.scrollWidth-p.clientWidth,copied:t})}return o})()`)))
  for (let y = 0, n = 1; y < h; y += 1500, n++) await take(y, Math.min(1500, h - y), `${name}-part-${n}`)
  console.log('entry', name, JSON.stringify(await ev(`(()=>{const b=[...document.querySelectorAll('.mdx-accordion')].find(x=>x.textContent.includes('The uninstall left something'));if(!b)return null;const r=b.getBoundingClientRect();return{y:Math.round(r.top+scrollY),h:Math.round(r.height),open:b.querySelector('button').ariaExpanded,wide:[...b.querySelectorAll('code')].some(c=>c.getBoundingClientRect().right>innerWidth)}})()`)))
  console.log('no-picture', await ev('[...document.images].filter(i => !i.naturalWidth && i.offsetParent).length'))
  console.log(name, w + 'x' + h, 'theme', await ev('document.documentElement.dataset.theme'), 'sideways', await ev('document.documentElement.scrollWidth-innerWidth'), '|', await ev('document.title'))
  await send('Target.disposeBrowserContext', { browserContextId })
}
const pages = [['troubleshooting','/your-computer/troubleshooting/'],['install','/your-computer/install/'],['conversation','/channels/your-conversation/'],['brief','/use-cases/one-page-brief-from-a-long-file/'],['reply','/use-cases/reply-to-a-client-email/'],['weekly','/use-cases/weekly-status-report/'],['research','/use-cases/research-brief/'],['contract','/use-cases/tidy-a-contract-draft/']]
await Promise.all(pages.flatMap(([n, p]) => [1440, 390].flatMap(w => ['light', 'dark'].map(c => shot(p, w, c, `docs-${n}-${w}-${c}`)))))
chrome.kill(); await new Promise(r => chrome.once('close', r)); server.close(); rmSync(profile, { recursive: true, force: true }); process.exit()
