import test from 'node:test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    const left = async origin => { await probe.go(origin + '/version.json'); const d = await probe.device(); return [...Object.keys(d.local).filter(k => /legan\.(drafts|left|taken)/.test(k)).map(k => k.replace(a.account, 'acct')), ...Object.entries(d.idb).filter(([, v]) => v).map(([k]) => 'IndexedDB ' + k)] }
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
  const clean = where => { const marks = Object.fromEntries(Object.entries(where).map(([k, v]) => [k, v.filter(x => !/^legan\.left\./.test(x))])); return Object.values(marks).every(v => !v.length) }
  const FAC = { 'attempt:a-1:answer': 'MARK answer' }
  const REST = { work: 'MARK message' }
  const APPS = { task: { at: task, path: '/workbench', text: REST, where: 'in Task' }, factory: { at: factory, path: '/factory', text: FAC, where: 'in the Factory' } }
  const cases = {}
  cases['control: one sign-in at legan.app opens both apps, and the sessions end together on the server'] = async w => { const t = await w.open(task, '/issues'); const f = await w.open(factory, '/factory'); const before = [await w.alive(hub), await w.alive(task), await w.alive(factory)]; await press(t); const a = await atLogin(t); await sleep(500); const after = [await w.alive(hub), await w.alive(task), await w.alive(factory)]; return { ok: before.every(s => s === 200) && !!a && after.every(s => s !== 200), before, after, errors: [...t.errors, ...f.errors] } }
  for (const [me, them] of [['task', 'factory'], ['factory', 'task']]) {
    const [M, T] = [APPS[me], APPS[them]]
    cases[`${me} logs out, ${them} open, nothing unsaved`] = async w => { const o = await w.open(T.at, T.path); const t = await w.open(M.at, M.path); await o.js('window.__watch = true'); await press(t); const a = await atLogin(t); const b = await atLogin(o, 8000); await sleep(800); const where = await w.everywhere(); return { ok: !!a && !!b && clean(where), ms: a && a - t.pressed, otherMs: b && b - t.pressed, where, saw: [...new Set(o.frames.map(f => f.dialog).filter(Boolean))], errors: [...t.errors, ...o.errors] } }
    cases[`${me} logs out, unsent text in an open ${them} tab: named, stay keeps it, lose deletes it`] = async w => { await w.put(T.at, T.text); const o = await w.open(T.at, T.path); const t = await w.open(M.at, M.path); await press(t); const asked = await asks(t); if (!asked) return { ok: false, asked, page: await t.js('location.pathname'), where: await w.everywhere() }; const other = await covered(o); await answer(t, 'stay'); await sleep(1500); const back = [await usable(t), await usable(o)]; const kept = await w.drafts(T.at); await press(t); await asks(t); await answer(t, 'lose'); const a = await atLogin(t); const b = await atLogin(o, 8000); await sleep(800); const where = await w.everywhere(); return { ok: asked.includes(T.where) && back.every(Boolean) && Object.values(kept)[0] === Object.values(T.text)[0] && !!a && !!b && clean(where), asked, other, back, kept, a: !!a, b: !!b, where } }
    cases[`${me} logs out, unsent text in ${them}, which is not open`] = async w => { await w.put(T.at, T.text); const t = await w.open(M.at, M.path); await press(t); const asked = await asks(t); if (asked) await answer(t, 'lose'); const a = await atLogin(t); await sleep(800); const where = await w.everywhere(); return { ok: !!asked?.includes(T.where) && !!a && clean(where), asked, where } }
  }
  cases['a tab of the other app that only just typed is asked before its text is stored'] = async w => { const o = await w.open(task, '/workbench'); const t = await w.open(factory, '/factory'); await o.click('textbox', 'Message Legan'); await o.type('MARK just typed'); await press(t); const asked = await asks(t); if (asked) await answer(t, 'lose'); const a = await atLogin(t); const b = await atLogin(o, 8000); await sleep(800); const where = await w.everywhere(); return { ok: !!asked && !!a && !!b && clean(where), asked, a: !!a, b: !!b, where } }
  cases['both apps log out at the same moment'] = async w => { const o = await w.open(task, '/issues'); const t = await w.open(factory, '/factory'); await Promise.all([press(t), press(o)]); const [a, b] = await Promise.all([atLogin(t, 20000), atLogin(o, 20000)]); await sleep(800); const where = await w.everywhere(); return { ok: !!a && !!b && clean(where), ms: [a && a - t.pressed, b && b - o.pressed], where } }
  cases['the server refuses: both apps go on, nothing is lost'] = async w => { await w.put(factory, FAC); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); let n = 0; await t.rule(OUT, { pick: () => (n++ ? null : { delay: 1500, status: 500 }) }); await press(t); const asked = await asks(t); if (asked) await answer(t, 'lose'); await sleep(900); const during = await covered(o); await sleep(4500); const back = [await usable(t), await usable(o)]; const kept = await w.drafts(factory); const marks = (await w.left(factory)).filter(k => /left/.test(k)); return { ok: !!asked && during && back.every(Boolean) && same(kept, FAC) && !marks.length, asked, during, back, kept, marks } }
  cases['the tab that logs out closes halfway: the other app asks the server and is free again or out'] = async w => { const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await t.rule(OUT, { hold: true }); await press(t); await sleep(900); const during = await covered(o); await t.cdp('Page.navigate', { url: 'about:blank' }).catch(() => {}); const free = await o.until(`!(${LEAVING}) || location.pathname === '/login'`, 25000).then(() => true, () => false); const status = await w.alive(factory); return { ok: during && free && (status === 200 ? await usable(o) : true), during, free, status } }
  cases['a tab of the other app that sleeps is out when it wakes, and its stored text was in the question'] = async w => { await w.put(factory, FAC); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await o.cdp('Page.setWebLifecycleState', { state: 'frozen' }); await press(t); const asked = await asks(t); if (asked) await answer(t, 'lose'); const a = await atLogin(t); const ms = a && a - t.pressed; await o.cdp('Page.setWebLifecycleState', { state: 'active' }); const b = await atLogin(o, 8000); await sleep(800); const where = await w.everywhere(); return { ok: !!asked && !!a && !!b && clean(where), asked, ms, b: !!b, where } }
  cases['the frame of the other address does not load: the logout goes on, and the text there stays'] = async w => { await w.put(factory, FAC); const t = await w.tab(); await t.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{ const { set } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src'); Object.defineProperty(HTMLIFrameElement.prototype, 'src', { set() { set.call(this, 'http://127.0.0.1:9/kept') } }) }` }); await t.go(task + '/' + w.a.slug + '/issues'); await t.until('window.__drawn', 25000); await sleep(2600); await press(t); await sleep(400); const early = [await says(t), await t.js('location.pathname')]; const a = await atLogin(t); const kept = await w.drafts(factory); return { ok: !!a && a - t.pressed < 5000 && same(kept, FAC), ms: a && a - t.pressed, kept, early, late: await says(t), path: await t.js('location.href').catch(e => String(e)), focus: await t.js('document.hasFocus()').catch(() => null), sent: t.sent.slice(-5).map(x => x.method + ' ' + x.path + ' ' + (x.status ?? x.failed ?? 'none')), errors: t.errors } }
  cases['the text of another account at the other address stays'] = async w => { await w.put(factory, { 'attempt:a-2:answer': 'THEIRS' }, 'acct_other'); const o = await w.open(factory, '/factory'); const t = await w.open(task, '/issues'); await press(t); const a = await atLogin(t); await atLogin(o, 6000); await w.probe.go(factory + '/version.json'); const theirs = await w.probe.js(`localStorage.getItem('legan.drafts.acct_other')`); return { ok: !!a && /THEIRS/.test(theirs ?? ''), theirs } }
  const same = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort())
  for (const [name, fn] of Object.entries(cases).filter(([name]) => name.includes(ONLY))) { let r; let w; try { w = await world(); r = await fn(w) } catch (e) { r = { ok: null, broke: String(e.message).slice(0, 400) } } await w?.b.stop().catch(() => {}); results.push({ name, ...r }); console.log('CASE ' + JSON.stringify({ name, ...r }).slice(0, 900)) }
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results }, null, 2)); await stackDown(stack.run).catch(() => {})
}
test('two apps log out', { timeout: 50 * 60_000 }, async () => { await main() })
