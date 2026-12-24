import test from 'node:test'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { readState, repo } from './runs.mjs'
import { FAMILY_COOKIE, client, cookiesOf, signInLocal as signInOnce } from './session.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

async function signInLocal(...args) { for (let n = 0; ; n++) try { return await signInOnce(...args) } catch (e) { if (n > 60 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const COOKIE = '__Host-legan_session'

async function chrome() {
  const profile = mkdtempSync(join(tmpdir(), 'leave-chrome-'))
  const child = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900', '--force-prefers-reduced-motion', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const url = await new Promise((ok, no) => { let s = ''; child.stderr.on('data', c => { s += c; const m = /listening on (ws:\S+)/.exec(s); if (m) ok(m[1]) }); child.on('exit', () => no(new Error('chrome exited'))) })
  const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r, { once: true }))
  let id = 0; const waiting = new Map(); const hear = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w?.no(new Error(m.error.message)) : w?.ok(m.result) } else hear.get(m.sessionId)?.(m.method, m.params) })
  const send = (sessionId, method, params = {}) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })) })
  const tab = async newWindow => {
    const { targetId } = await send(null, 'Target.createTarget', { url: 'about:blank', ...(newWindow && { newWindow: true }) })
    const { sessionId } = await send(null, 'Target.attachToTarget', { targetId, flatten: true })
    const cdp = (m, p) => send(sessionId, m, p)
    const t = { targetId, cdp, sent: [], errors: [], frames: [], rules: [], held: [], online: true }
    hear.set(sessionId, (method, p) => {
      if (method === 'Network.requestWillBeSent' && /\/api\//.test(p.request.url)) t.sent.push({ at: Date.now(), id: p.requestId, method: p.request.method, path: new URL(p.request.url).pathname, body: p.request.postData ?? '', status: null })
      if (method === 'Network.responseReceived') { const r = t.sent.find(x => x.id === p.requestId); if (r) { r.status = p.response.status; r.answered = Date.now() } }
      if (method === 'Network.loadingFailed') { const r = t.sent.find(x => x.id === p.requestId); if (r) r.failed = p.errorText }
      if (method === 'Runtime.exceptionThrown') t.errors.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).split('\n').slice(0, 2).join(' ').slice(0, 220))
      if (method === 'Runtime.bindingCalled') t.frames.push({ at: Date.now(), ...JSON.parse(p.payload) })
      if (method === 'Fetch.requestPaused') void shape(t, p).catch(() => {})
    })
    for (const d of ['Page', 'Runtime', 'Network', 'DOM', 'Accessibility']) await cdp(d + '.enable')
    await cdp('Runtime.addBinding', { name: '__seen' })
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH })
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    t.js = async (expression, awaitPromise = true) => { const read = () => cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }); const r = await read().catch(async e => { if (!/navigated or closed|context was destroyed|Cannot find context/.test(e.message)) throw e; await sleep(400); return read() }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value }
    t.go = async u => { await cdp('Page.navigate', { url: u }); await t.until('document.readyState === "complete"', 15000) }
    t.block = () => t.js(`(() => { const f = window.fetch; window.fetch = (u, i) => /\\/save$/.test(String(u?.url ?? u)) ? Promise.reject(new TypeError('Failed to fetch')) : f(u, i) })()`)
    t.until = async (expr, ms = 10000, what = expr) => { const end = Date.now() + ms; for (;;) { if (await t.js(`!!(${expr})`).catch(() => false)) return true; if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what.slice(0, 160)}; page: ${String(await t.js('document.body.innerText.slice(0, 300)').catch(() => '')).replace(/\s+/g, ' ')}`); await sleep(50) } }
    t.nodes = async (role, name) => { const { root } = await cdp('DOM.getDocument', { depth: 0 }); let nodes; if (name.startsWith('~')) nodes = (await cdp('Accessibility.getFullAXTree')).nodes.filter(n => n.role?.value === role && String(n.name?.value).includes(name.slice(1))); else nodes = (await cdp('Accessibility.queryAXTree', { nodeId: root.nodeId, accessibleName: name, role })).nodes; return nodes.filter(n => !n.ignored && n.backendDOMNodeId) }
    t.find = async (role, name, ms = 10000) => { const end = Date.now() + ms; for (;;) { const [n] = await t.nodes(role, name).catch(() => []); if (n) return n.backendDOMNodeId; if (Date.now() > end) throw new Error(`no ${role} "${name}"; page: ${String(await t.js('document.body.innerText.slice(0, 300)')).replace(/\s+/g, ' ')}`); await sleep(80) } }
    t.click = async (role, name, ms) => { const backendNodeId = await t.find(role, name, ms); await cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {}); const { model } = await cdp('DOM.getBoxModel', { backendNodeId }); const [x1, y1, , , x3, y3] = model.border; const at = { x: (x1 + x3) / 2, y: Math.min((y1 + y3) / 2, y1 + 12), button: 'left', clickCount: 1 }; await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }); await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...at }); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at }) }
    t.type = text => cdp('Input.insertText', { text })
    t.key = async (key, code = key, keyCode = 0, modifiers = 0, text) => { await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(text && { text }) }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }) }
    t.rule = async (match, how) => { t.rules.unshift({ match, how }); await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }, { urlPattern: '*/api/auth/sign-out*', requestStage: 'Response' }] }) }
    t.net = async on => { t.online = on; await cdp('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }) }
    t.shot = async file => writeFileSync(file, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    t.close = () => send(null, 'Target.closeTarget', { targetId })
    t.device = () => t.js(DUMP)
    return t
  }
  async function shape(t, p) {
    const path = new URL(p.request.url).pathname; const late = p.responseStatusCode !== undefined
    const rule = t.rules.find(r => r.match.test(`${p.request.method} ${path}`) && !!r.how.late === late)
    const go = () => t.cdp('Fetch.continueRequest', { requestId: p.requestId })
    if (!rule) return go()
    const how = typeof rule.how.pick === 'function' ? rule.how.pick() : rule.how
    if (!how) return go()
    if (how.delay) await sleep(how.delay)
    if (how.hold) { t.held.push(go); return }
    if (how.fail) return t.cdp('Fetch.failRequest', { requestId: p.requestId, errorReason: how.fail })
    if (how.status) return t.cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: how.status, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ error: { code: how.code ?? 'internal', message: how.message ?? '' } })).toString('base64') })
    return go()
  }
  return { tab, setCookie: async (t, site, value) => { const { token, family } = cookiesOf(value); for (const more of [{ name: COOKIE, value: token }, { name: FAMILY_COOKIE, value: family, domain: '.' + new URL(site).hostname }]) await t.cdp('Network.setCookie', { ...more, url: site + '/', secure: true, httpOnly: true, sameSite: 'Lax', path: '/' }) }, stop: async () => { ws.close(); child.kill('SIGKILL'); await sleep(200); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }) } }
}

const WATCH = `(() => { let last = ''; const look = () => { try { if (window.__watch) {
  const dlg = document.querySelector('.log-out'); const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const n = walk.currentNode; const el = n.parentElement; const s = n.data.trim(); if (!s || !el || dlg?.contains(el) || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue; out.push(s) }
  const text = JSON.stringify({ leaving: 'leaving' in document.documentElement.dataset, title: document.title, dialog: dlg ? dlg.innerText : null, behind: dlg || 'leaving' in document.documentElement.dataset ? out.join(' | ').slice(0, 300) : null, focus: document.activeElement?.innerText?.slice(0, 40) ?? '' });
  if (text !== last) { last = text; __seen(text) } } } catch {} requestAnimationFrame(look) }; requestAnimationFrame(look) })()`
const DUMP = `(async () => { const idb = {}; for (const { name, version } of await indexedDB.databases()) { const db = await new Promise((ok, no) => { const r = indexedDB.open(name, version); r.onsuccess = () => ok(r.result); r.onerror = no; r.onblocked = no }); for (const s of db.objectStoreNames) { const st = db.transaction(s).objectStore(s); const keys = await new Promise(ok => { const r = st.getAllKeys(); r.onsuccess = () => ok(r.result) }); const vals = await new Promise(ok => { const r = st.getAll(); r.onsuccess = () => ok(r.result) }); if (keys.length) idb[name + '/' + s] = keys.map((k, i) => String(k).replace(/acct_\\w+/, 'acct').replace('\\0', '') + ' ' + JSON.stringify(vals[i])).join('\\n') } db.close() } return { path: location.pathname, local: { ...localStorage }, session: { ...sessionStorage }, idb } })()`

const SEEN = `(() => { const look = () => { if (window.__drawn) return; const root = document.querySelector('#root'); if (root && !document.querySelector('.boot') && root.innerText.trim().length > 20) { window.__drawn = performance.now(); return } requestAnimationFrame(look) }; look() })()`
const ONLY = ''
const BASE_AT = '950015b69d57d884e704aab4bbfc3244118af671', GROUP = 'doc'
async function main() {
  const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'apps-out'); mkdirSync(out, { recursive: true })
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }); const state = readState(stack.run)
  const hub = state.site, task = state.task, factory = state.factory ?? task.replace('task.', 'factory.')
  const move = to => fetch(`${state.control}/move`, { method: 'POST', body: JSON.stringify({ to }) }).then(r => r.json())
  const SPLITS = existsSync(join(repo, 'app/src/lib/places/places.ts'))
  const results = []
  await move('split'); await sleep(1500)
  const HUB = { ...state, site: hub }
  const DLG = 'document.querySelector(".log-out")'
  const LEAVING = `'leaving' in document.documentElement.dataset`
  const OUT = /POST .*\/auth\/sign-out$/
  async function world() {
    const a = await signInLocal(HUB); const b = await chrome()
    const tab = async () => { const t = await b.tab(true); await t.cdp('Page.addScriptToEvaluateOnNewDocument', { source: SEEN }); return t }
    const probe = await tab(); await b.setCookie(probe, hub, a.token)
    const KEY = `legan.drafts.${a.account}`
    const drafts = async origin => { await probe.go(origin + '/version.json'); return probe.js(`JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}) ?? '{}').composerDrafts ?? {}`) }
    const put = async (origin, more, account = a.account) => { await probe.go(origin + '/version.json'); await probe.js(`(() => { const key = 'legan.drafts.' + ${JSON.stringify(account)}; const now = JSON.parse(localStorage.getItem(key) ?? '{}'); localStorage.setItem(key, JSON.stringify({ ...now, composerDrafts: { ...now.composerDrafts, ...${JSON.stringify(more)} } })) })()`) }
    const open = async (origin, path) => { const t = await tab(); await t.go(origin + '/' + a.slug + path); await t.until(`location.origin === ${JSON.stringify(origin)} && window.__drawn`, 25000, `the app at ${origin}${path}`); await sleep(2600); return t }
    const alive = async origin => { const all = (await probe.cdp('Network.getCookies', { urls: [origin + '/'] })).cookies; const jar = all.find(c => c.name === COOKIE); const family = all.find(c => c.name === FAMILY_COOKIE); return jar ? (await client(origin, jar.value + (family ? `; ${FAMILY_COOKIE}=${family.value}` : '')).json('GET', '/auth/session')).status : 'no cookie' }
    const left = async origin => { await probe.go(origin + '/version.json'); const d = await probe.device(); return [...Object.keys(d.local).filter(k => /legan\.(drafts|left|taken)/.test(k)).map(k => k.replace(a.account, 'acct')), ...Object.entries(d.idb).filter(([, v]) => v).map(([k, v]) => v.split('\n').every(l => l.startsWith('last ')) ? 'counter ' + v : 'IndexedDB ' + k)] }
    const everywhere = async () => ({ hub: await left(hub), task: await left(task), factory: await left(factory) })
    return { a, b, tab, probe, drafts, put, open, alive, left, everywhere }
  }
  const press = async t => { await t.js('document.activeElement?.blur()').catch(() => {}); t.pressed = Date.now(); await t.key('Q', 'KeyQ', 81, 9).catch(() => {}) }
  const atLogin = (t, ms = 15000) => t.until('location.pathname === "/login"', ms).then(() => t.js('Math.round(performance.timeOrigin)'), () => null)
  const says = t => t.js(`${DLG}?.innerText.replace(/\\s+/g, ' ') ?? null`).catch(() => null)
  const asks = (t, ms = 6000) => t.until(`${DLG}?.innerText.includes('Log out and lose')`, ms).then(() => says(t), () => null)
  const answer = (t, how) => t.js(`[...${DLG}.querySelectorAll('button')].find(b => b.innerText.includes(${JSON.stringify(how === 'lose' ? 'Log out and lose' : 'Stay logged in')})).click()`)
  const covered = t => t.js(`${LEAVING} && !!${DLG}`).catch(() => null)
  const usable = t => t.js(`!(${LEAVING}) && !${DLG} && location.pathname !== '/login'`).catch(() => false)
  const clean = where => { const marks = Object.fromEntries(Object.entries(where).map(([k, v]) => [k, v.filter(x => !/^(legan\.left\.|counter )/.test(x))])); return Object.values(marks).every(v => !v.length) }
  const FAC = { 'attempt:a-1:answer': 'MARK answer' }
  const REST = { work: 'MARK message' }
  const APPS = { task: { at: task, path: '/workbench', text: REST, where: 'in Task' }, factory: { at: factory, path: '/factory', text: FAC, where: 'in the Factory' } }

  const cases = {}
  const med = xs => { const s = xs.filter(x => x !== null).sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null }
  const control = (path, body) => fetch(`${state.control}${path}`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
  const holdKept = held => control('/kept', { held })
  const texts = w => Promise.all([w.drafts(task), w.drafts(factory)].map(async (p, i) => i ? p : p)).catch(() => null)
  const both = async w => ({ task: await w.drafts(task), factory: await w.drafts(factory) })
  const marked = (w, o) => w.left(o)
  const say = (t, key, text) => t.js(`(() => { const key = 'legan.drafts.'; })()`)
  const typeIn = async (t, text) => { await t.click('textbox', 'Message Legan'); await t.type(text) }
  const end = async (w, t) => ({ page: await t.js('location.href').catch(String), where: await w.everywhere() })
  const freeze = (t, on) => t.cdp('Page.setWebLifecycleState', { state: on ? 'frozen' : 'active' })
  const signInAs = async (w, email) => { const p = await signInLocal(HUB, email ? { email } : {}); await w.b.setCookie(w.probe, hub, p.token); return p }
  const at = async (w, origin, path, person) => { const t = await w.tab(); await t.go(origin + '/' + person.slug + path); await t.until(`location.origin === ${JSON.stringify(origin)} && window.__drawn`, 25000); await sleep(2600); return t }

  if (GROUP === 'rules' || GROUP === 'more') {
    cases['control: storage of a frame is its own under a foreign site and shared under ours; a foreign page cannot open or ask /kept'] = async w => {
      const s = createServer((q, r) => { const u = new URL(q.url, 'http://x'); r.setHeader('content-type', 'text/html'); r.end(u.pathname === '/store' ? `<script>if (location.search === '?set') localStorage.x = 'here'; parent.postMessage({ x: localStorage.x ?? null }, '*'); document.title = localStorage.x ?? 'none'</script>` : `<script>window.heard = []; addEventListener('message', e => heard.push(JSON.stringify(e.data)))</script><iframe id=f src="${u.searchParams.get('f')}"></iframe>`) }); await new Promise(r => s.listen(0, r)); const P = s.address().port
      const t = await w.tab(); await t.go(`http://legan.localhost:${P}/store?set`)
      const via = async (top, f) => { await t.go(`http://${top}:${P}/?f=${encodeURIComponent(f)}`); await sleep(1200); return t.js('window.heard') }
      const foreign = await via('evil.localhost', `http://legan.localhost:${P}/store`), ours = await via('task.legan.localhost', `http://legan.localhost:${P}/store`)
      await w.put(factory, FAC); const kept = await via('evil.localhost', factory + '/kept')
      await t.js(`(() => { for (const type of ['list','visit','held','lock','mark','forget','tell']) document.querySelector('#f').contentWindow.postMessage({ type, id: 'a', account: ${JSON.stringify(w.a.account)}, tab: '1-2-3', on: true, app: 'factory', places: [], message: { type: 'over' }, lock: 'l1', name: 'legan.leaving.' + ${JSON.stringify(w.a.account)} }, '*') })()`); await sleep(1000)
      const asked = await t.js('window.heard'); const head = await fetch(factory + '/kept').then(r => r.headers.get('content-security-policy')).catch(String); s.close(); const still = await w.drafts(factory); const marks = (await w.left(factory)).filter(k => /left/.test(k))
      return { ok: foreign[0] === '{"x":null}' && ours[0] === '{"x":"here"}' && !kept.length && !asked.length && same(still, FAC) && !marks.length, foreign, ours, kept, asked, marks, head } }
    cases['a chat reply stored in the Factory, which is closed, when Task logs out'] = async w => { await w.put(factory, { 'session:s1': 'REPLY' }); const t = await w.open(task, '/issues'); await press(t); const asked = await asks(t, 3000); if (asked) await answer(t, 'lose'); const a = await atLogin(t); await sleep(600); const where = await w.everywhere(); return { ok: !!a && !!asked && clean(where), asked, where, kept: await w.drafts(factory) } }
    cases['a chat reply stored in the Factory, which is open, when Task logs out'] = async w => { await w.put(factory, { 'session:s1': 'REPLY' }); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await press(t); const asked = await asks(t, 3000); if (asked) await answer(t, 'lose'); const a = await atLogin(t); await atLogin(o, 8000); await sleep(600); const where = await w.everywhere(); return { ok: !!a && !!asked && clean(where), asked, where, kept: await w.drafts(factory) } }
    cases['only the comment is named, the page closes while its sign-out is on the way, then the Factory is opened: the reply is still there'] = async w => { await w.put(factory, { 'session:s1': 'REPLY', ...FAC }); const f = await w.open(factory, '/factory'); await f.close(); const t = await w.open(task, '/issues'); await t.rule(OUT, { pick: () => ({ delay: 1200 }), late: true }); await press(t); const asked = await asks(t, 3000); if (asked) await answer(t, 'lose'); await sleep(700); await t.close(); await sleep(1500); const mid = await w.drafts(factory); const o = await w.tab(); await o.go(factory + '/' + w.a.slug + '/factory'); await sleep(4000); const kept = await w.drafts(factory); return { ok: /reply|message|chat/i.test(asked ?? '') || !!kept['session:s1'], asked, mid, kept, status: await w.alive(factory) } }
    cases['typed on in the other app while the question is open: the question follows, stay keeps it all'] = async w => { await w.put(factory, FAC); const o = await w.open(task, '/workbench'); const t = await w.open(factory, '/factory'); await press(t); const one = await asks(t); await typeIn(o, 'MARK meanwhile'); await sleep(1500); const two = await says(t); await answer(t, 'stay'); await sleep(1500); const kept = await both(w); return { ok: /in Task/.test(two ?? '') && !/in Task/.test(one ?? '') && JSON.stringify(kept.task).includes('meanwhile') && !!kept.factory['attempt:a-1:answer'] && await usable(o) && await usable(t), one, two, kept } }
    cases['text written at the other address after the question was shown is not deleted'] = async w => { await w.put(factory, FAC); const t = await w.open(task, '/issues'); await press(t); const one = await asks(t); await w.put(factory, { 'factory-chat:p-9': 'LATE' }); await sleep(300); await answer(t, 'lose'); const a = await atLogin(t, 9000); await sleep(600); const kept = await w.drafts(factory); const page = a ? null : await says(t); return { ok: !!kept['factory-chat:p-9'] || /chat|message/i.test(page ?? ''), one, page, kept, a: !!a } }
    cases['both log out, one stays, the other goes on'] = async w => { await w.put(factory, FAC); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await Promise.all([press(t), press(o)]); const q = [await asks(t, 9000), await asks(o, 9000)]; await answer(o, 'stay'); await sleep(1500); const free = await usable(o); await answer(t, 'lose'); const a = await atLogin(t); const b = await atLogin(o, 9000); await sleep(600); const where = await w.everywhere(); return { ok: q.every(Boolean) && !!a && !!b && clean(where), q, free, a: !!a, b: !!b, where } }
    cases['both log out at once, the server refuses one: nobody is stuck'] = async w => { const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await t.rule(OUT, { status: 500 }); await Promise.all([press(t), press(o)]); await sleep(16000); const now = [await usable(t), await usable(o), await t.js('location.pathname'), await o.js('location.pathname')]; const out1 = /login/.test(now[2]), out2 = /login/.test(now[3]); return { ok: (now[0] || out1) && (now[1] || out2) && out1 === out2, now, alive: await w.alive(task) } }
    cases['a tab of the other app opens and another reloads during a slow logout'] = async w => { const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await t.rule(OUT, { delay: 2500 }); await press(t); await sleep(500); const n = await w.tab(); await Promise.all([n.go(factory + '/' + w.a.slug + '/factory').catch(() => {}), o.cdp('Page.reload')]); const a = await atLogin(t); const b = await atLogin(o, 16000); const c = await atLogin(n, 16000); await sleep(800); const where = await w.everywhere(); return { ok: !!a && !!b && !!c && clean(where), a: !!a, b: !!b, c: !!c, where } }
    cases['the page that logs out falls asleep with the question open: the other app goes on, and after waking it logs out'] = async w => { await w.put(factory, FAC); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await press(t); const q = await asks(t); await freeze(t, true); await sleep(14000); const free = await usable(o); await freeze(t, false); await sleep(1000); await answer(t, 'lose'); const a = await atLogin(t); const b = await atLogin(o, 9000); await sleep(600); const where = await w.everywhere(); return { ok: !!q && free && !!a && !!b && clean(where), free, a: !!a, b: !!b, where } }
    cases['a tab of the other app sleeps through the logout, somebody else signs in and types, it wakes: they keep session and text and see nothing'] = async w => { await w.put(factory, FAC); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await freeze(o, true); await press(t); if (await asks(t)) await answer(t, 'lose'); const a = await atLogin(t); const p = await signInAs(w); await w.put(factory, { 'factory-chat:p-1': 'THEIRS' }, p.account); await w.put(task, { work: 'THEIRS' }, p.account); const n = await at(w, factory, '/factory', p); await freeze(o, false); await sleep(5000); const theirs = [await w.alive(factory), await usable(n), await w.probe.js(`localStorage.getItem('legan.drafts.${p.account}')`)]; const path = await o.js('location.pathname'); const text = await n.js('document.body.innerText'); const old = await w.drafts(factory); return { ok: !!a && theirs[0] === 200 && theirs[1] && /THEIRS/.test(theirs[2] ?? '') && !/MARK/.test(text) && !Object.keys(old).length, theirs, path, old } }
    cases['three tabs of each app'] = async w => { const all = []; for (let i = 0; i < 3; i++) { all.push(await w.open(task, '/issues'), await w.open(factory, '/factory')) } await press(all[0]); const outs = await Promise.all(all.map(t => atLogin(t, 9000))); await sleep(600); const where = await w.everywhere(); return { ok: outs.every(Boolean) && clean(where), ms: outs.map(x => x && x - all[0].pressed), where } }
    cases['the menu in one app and the shortcut in the other'] = async w => { const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await t.click('button', '~Workspace menu').catch(() => {}); await sleep(400); const [n] = await t.nodes('menuitem', '~Log out').catch(() => []); t.pressed = Date.now(); if (!n) return { ok: null, broke: 'no menu ' + (await t.js('document.body.innerText.slice(0,200)')) }; await Promise.all([t.click('menuitem', '~Log out'), press(o)]); const [a, b] = await Promise.all([atLogin(t, 20000), atLogin(o, 20000)]); await sleep(800); const where = await w.everywhere(); return { ok: !!a && !!b && clean(where), ms: [a && a - t.pressed, b && b - o.pressed], where } }
  }
  if (GROUP === 'more') for (const n of Object.keys(cases)) if (!/only the comment|chat reply/.test(n)) delete cases[n]
  if (GROUP === 'doc') {
    for (const k of Object.keys(cases)) delete cases[k]
    const doc = async (w, { from, gap, second = true, off = false }) => {
      const FOUND = `document.querySelector('[contenteditable="true"]')`
      const d = await w.open(task, '/documents'); await d.click('button', 'New document'); await d.click('menuitem', '~New document'); await d.until(`/\\/document\\//.test(location.pathname) && ${FOUND}`, 15000); await sleep(4000)
      const other = second ? await w.open(task, '/issues') : null; const f = from === 'factory' ? await w.open(factory, '/factory') : other
      await d.cdp('Page.bringToFront')
      if (off) for (const x of [d, other]) await x?.rule(/\/save$/, { status: 503 })
      const box = JSON.parse(await d.js(`JSON.stringify((() => { const all = [...document.querySelectorAll('[contenteditable="true"]')]; const e = all.at(-1); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + Math.min(20, r.height / 2), n: all.length } })())`))
      for (const type of ['mousePressed', 'mouseReleased']) await d.cdp('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
      await d.type('MARK document text'); await sleep(gap)
      const shown = await d.js(`document.body.innerText.includes('MARK document text')`); const sent = d.sent.filter(x => /POST|PUT|PATCH/.test(x.method)).slice(-3).map(x => x.method + ' ' + x.path + ' ' + x.status)
      const holds = await d.js(`document.activeElement?.getAttribute('aria-label') + ' ' + document.activeElement?.className`); const id = (await d.js('location.pathname')).split('/').at(-1); const server = async () => JSON.stringify((await client(task, w.a.token).json('GET', '/sync/snapshot'))).includes('MARK document text')
      await d.close(); await sleep(6000)
      const stored = await w.left(task); const saved = await server(); const raws = await w.probe.js(`Object.keys(localStorage).filter(k => localStorage[k].includes('MARK document text')).map(k => k.split('.').slice(0, 3).join('.'))`); const saves = (other?.sent ?? []).filter(x => /save$/.test(x.path)).map(x => x.status); await sleep(6000)
      await press(f); const q = await asks(f, 8000); if (q) await answer(f, 'lose'); const a = await atLogin(f); await sleep(2500)
      const raw = o => w.probe.go(o + '/version.json').then(() => w.probe.js(`Object.entries(localStorage).filter(([k, v]) => /legan.drafts/.test(k) && v.includes('MARK document text')).map(([k]) => k.split('.').slice(0, 3).join('.'))`))
      const text = await raw(task); return { ok: shown && !!a && !text.length && (saved || !!q), saved, raws, saves, holds, q, text, shown, sent, out: !!a, text, where: await w.everywhere() }
    }
    for (const gap of [100, 3000]) cases[`document tab closed ${gap} ms after typing, another Task tab open, the Factory logs out`] = w => doc(w, { from: 'factory', gap })
    cases['document cannot be saved, its tab closed, the Factory logs out'] = w => doc(w, { from: 'factory', gap: 700, off: true, second: false })
    cases['document cannot be saved, its tab closed, the other Task tab logs out'] = w => doc(w, { from: 'task', gap: 700, off: true })
    cases['document cannot be saved, its tab closed, another Task tab open, the Factory logs out'] = w => doc(w, { from: 'factory', gap: 700, off: true })
  }
  if (GROUP === 'times') {
    const measure = async (how, me, them) => { const w = await world(); try { const [M, T] = [APPS[me], APPS[them]]; let o = null; if (how === 'open' || how === 'asleep') o = await w.open(T.at, T.path); const t = await w.tab(); if (how === 'down') await t.cdp('Network.setBlockedURLs', { urls: ['*/kept'] }); if (how === 'hung') await holdKept(true); const go = Date.now(); await t.go(M.at + '/' + w.a.slug + M.path); await t.until('window.__drawn', 25000); const drawn = Math.round(await t.js('window.__drawn')); await sleep(2600); if (how === 'asleep') await freeze(o, true); await press(t); const a = await atLogin(t, 20000); const kept = await t.js('0'); return { out: a && a - t.pressed, drawn } } finally { if (how === 'hung') await holdKept(false); await w.b.stop().catch(() => {}) } }
    for (const [me, them] of [['task', 'factory'], ['factory', 'task']]) for (const how of ['closed', 'open', 'asleep', 'down', 'hung']) cases[`time ${me} logs out, ${them} ${how}`] = async () => { const all = []; for (let i = 0; i < 3; i++) all.push(await measure(how, me, them)); return { ok: all.every(x => x.out), out: all.map(x => x.out), drawn: all.map(x => x.drawn) } }
  }
  if (GROUP === 'down') {
    const see = t => t.js(`({ path: location.pathname, dialog: document.querySelector('.log-out')?.innerText ?? null, leaving: 'leaving' in document.documentElement.dataset, frames: [...document.querySelectorAll('iframe')].map(f => f.src), focus: document.activeElement?.tagName + ' ' + document.hasFocus() })`).catch(String)
    const ways = {
      'blocked in the tab': (t, other) => t.cdp('Network.setBlockedURLs', { urls: ['*/kept'] }),
      'only the other app blocked in the tab': (t, other) => t.cdp('Network.setBlockedURLs', { urls: [other + '/kept'] }),
      'refuses the connection': (t, other) => t.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{ const { set } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src'); Object.defineProperty(HTMLIFrameElement.prototype, 'src', { set(v) { set.call(this, v.startsWith(${JSON.stringify(other)}) ? 'http://127.0.0.1:9/kept' : v) } }) }` }),
      'nothing blocked': () => {},
    }
    for (const [me, them] of [['task', 'factory'], ['factory', 'task']]) for (const [way, how] of Object.entries(ways)) cases[`down: ${me} logs out, ${them} ${way}`] = async w => { const M = APPS[me]; const t = await w.tab(); await how(t, APPS[them].at); await t.go(M.at + '/' + w.a.slug + M.path); await t.until('window.__drawn', 25000); await sleep(2600); const before = await see(t); await press(t); const seen = []; for (const ms of [500, 1500, 3000, 5000, 11000]) { await sleep(ms); seen.push(await see(t)) } const a = await atLogin(t, 100); return { ok: !!a, ms: a && a - t.pressed, before, seen, sent: t.sent.slice(-4).map(x => x.method + ' ' + x.path + ' ' + (x.status ?? x.failed ?? 'none')), errors: t.errors } }
  }
  if (GROUP === 'again' || GROUP === 'again-on') {
    if (GROUP === 'again-on') { await move('on'); await sleep(1000) }
    const lose = t => t.js(`(() => { const b = [...document.querySelectorAll('.log-out button')].find(b => /^Log out/.test(b.innerText)); b?.click(); return b?.innerText ?? null })()`).catch(() => null)
    const begin = async w => { if (GROUP === 'again-on') await w.b.setCookie(w.probe, task, w.a.token) }
    for (const text of [false, true]) cases[`no connection at all, ${text ? 'unsent text' : 'nothing unsent'}: Log out ends`] = async w => { await begin(w); if (text) await w.put(task, REST); const t = await w.open(task, '/issues'); await t.rule(/./, { fail: 'ConnectionRefused' }); await press(t); await sleep(7000); const steps = []; for (let i = 0; i < 4; i++) { const now = await says(t); const at = await t.js('location.href').catch(() => 'gone'); if (/login|chrome-error|gone/.test(at)) { steps.push('left'); break } steps.push([now, await lose(t)]); await sleep(4000) } const at = await t.js('location.href').catch(() => 'gone'); await t.close(); await w.probe.go(task + '/version.json'); const where = await w.left(task); return { ok: steps.at(-1) === 'left' && clean({ where }), steps, at, where } }
    if (GROUP === 'again') {
      cases['cannot be reached, text typed in another tab meanwhile, reachable again, Log out: it is asked about first'] = async w => { const o = await w.open(task, '/workbench'); const t = await w.open(task, '/issues'); let down = true; await t.rule(OUT, { pick: () => down ? { fail: 'ConnectionRefused' } : null }); await press(t); await t.until(`${DLG} && !/Saving|Logging/.test(${DLG}.innerText)`, 9000); const one = await says(t); await typeIn(o, 'MARK meanwhile'); await sleep(1500); down = false; await lose(t); await sleep(3500); const two = await says(t); const kept = await w.drafts(task); return { ok: JSON.stringify(kept).includes('meanwhile'), one, two, kept } }
      cases['the question is open in one Factory tab, a second one logs out, Task closed: no workspace copy stays'] = async w => { await w.put(task, REST); const f = await w.open(task, '/issues'); await f.close(); const a1 = await w.open(factory, '/factory'); const b1 = await w.open(factory, '/factory'); await press(a1); const q = await asks(a1); await press(b1); const q2 = await asks(b1); await answer(b1, 'lose'); const x = await atLogin(b1), y = await atLogin(a1, 9000); await sleep(800); const where = await w.everywhere(); return { ok: !!q && !!q2 && !!x && !!y && clean(where), where } }
      cases['a Task title that cannot be saved, Task open, the Factory logs out: named, and gone after the yes'] = async w => { const api = client(task, w.a.token); const o = await w.open(task, '/issues'); await o.click('button', 'New issue'); await o.click('textbox', 'Issue title'); await o.type('MARK title'); await o.rule(/mutations|save/, { status: 503 }); await o.click('button', 'Create issue'); await sleep(1200); const t = await w.open(factory, '/factory'); await press(t); const q = await asks(t, 9000); if (q) await answer(t, 'lose'); const a = await atLogin(t), b = await atLogin(o, 9000); await sleep(800); const where = await w.everywhere(); return { ok: !!q && !!a && !!b && clean(where), q, where } }
    }
  }
  if (GROUP === 'old') {
    const src = join(tmpdir(), 'parent-tree'); execFileSync('git', ['worktree', 'add', '--detach', src, BASE_AT], { cwd: repo, stdio: 'ignore' }); for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(src, dir)], { stdio: 'inherit' }); const built = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: join(src, 'site'), encoding: 'utf8' }); if (built.status) throw new Error('parent build: ' + built.stderr.slice(-400))
    const live = join(state.scratch, 'dist'), now = join(tmpdir(), 'new-dist'); cpSync(live, now, { recursive: true }); const use = which => cpSync(which === 'old' ? join(src, 'site/dist') : now, live, { recursive: true })
    const NEW = t => t.js(`[...document.querySelectorAll('script[src]')].map(s => s.src.split('/').at(-1)).join()`)
    for (const [me, them] of [['task', 'factory'], ['factory', 'task']]) { const [M, T] = [APPS[me], APPS[them]]
      const openOld = async (w, o) => { use('old'); const t = await w.open(o.at, o.path); use('new'); return t }
      cases[`old ${them} tab left open, ${me} is new and logs out, nothing unsaved`] = async w => { const o = await openOld(w, T); const t = await w.open(M.at, M.path); const builds = [await NEW(o), await NEW(t)]; await press(t); const a = await atLogin(t); const b = await atLogin(o, 9000); await sleep(800); const where = await w.everywhere(); return { ok: builds[0] !== builds[1] && !!a && !!b && clean(where), builds, ms: [a && a - t.pressed, b && b - t.pressed], where } }
      cases[`old ${them} tab with unsent text, ${me} is new: named, stay keeps, lose deletes`] = async w => { await w.put(T.at, T.text); const o = await openOld(w, T); const t = await w.open(M.at, M.path); await press(t); const q = await asks(t); if (!q) return { ok: false, where: await w.everywhere() }; await answer(t, 'stay'); await sleep(1500); const back = [await usable(t), await usable(o)]; const kept = await w.drafts(T.at); await press(t); await asks(t); await answer(t, 'lose'); const a = await atLogin(t); const b = await atLogin(o, 9000); await sleep(800); const where = await w.everywhere(); return { ok: q.includes(T.where) && back.every(Boolean) && Object.values(kept).length > 0 && !!a && !!b && clean(where), q, back, kept, where } }
      cases[`old ${them} tab asleep, ${me} is new`] = async w => { await w.put(T.at, T.text); const o = await openOld(w, T); const t = await w.open(M.at, M.path); await freeze(o, true); await press(t); const q = await asks(t); if (q) await answer(t, 'lose'); const a = await atLogin(t); await sleep(13000); await freeze(o, false); const b = await atLogin(o, 9000); await sleep(800); const where = await w.everywhere(); return { ok: !!q && !!a && !!b && clean(where), q, where } }
      cases[`old ${me} tab logs out while a new ${them} tab is open: no text lost, nobody stuck`] = async w => { await w.put(T.at, T.text); const t = await openOld(w, M); const o = await w.open(T.at, T.path); await press(t); const a = await atLogin(t); await sleep(3000); const kept = await w.drafts(T.at); return { ok: !!a && Object.values(kept).length > 0, kept, o: await o.js('location.pathname') } }
    } }
  if (GROUP === 'on') {
    await move('on'); await sleep(1000)
    cases['outside the split: no frame is opened for the other app, and the logout is as fast'] = async () => { const out = []; let frames, w; for (let i = 0; i < 5; i++) { w = await world(); await w.b.setCookie(w.probe, task, w.a.token); const t = await w.open(task, '/issues'); frames = await t.js(`[...document.querySelectorAll('iframe')].map(f => new URL(f.src).host.replace(/:.*/, '') + new URL(f.src).pathname)`); await press(t); const a = await atLogin(t); out.push(a && a - t.pressed); await w.b.stop() } return { ok: out.every(Boolean), out, frames } }
    cases['outside the split: two people one after the other'] = async w => { await w.b.setCookie(w.probe, task, w.a.token); await w.put(task, REST); const t = await w.open(task, '/issues'); await press(t); if (await asks(t)) await answer(t, 'lose'); const a = await atLogin(t); const p = await signInLocal(HUB); await w.b.setCookie(w.probe, task, p.token); const n = await at(w, task, '/workbench', p); return { ok: !!a && !Object.keys(await w.drafts(task)).length && !/MARK/.test(await n.js('document.body.innerText')) } }
  }
  const same = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort())
  for (const [name, fn] of Object.entries(cases)) { let r; let w; try { w = fn.length ? await world() : null; r = await fn(w) } catch (e) { r = { ok: null, broke: String(e.message).slice(0, 400) } } await w?.b.stop().catch(() => {}); results.push({ name, ...r }); console.log('CASE ' + JSON.stringify({ name, ...r }).slice(0, 900)) }
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results }, null, 2)); await stackDown(stack.run).catch(() => {})
}
test('my logout cases', { timeout: 50 * 60_000 }, async () => { await main() })
