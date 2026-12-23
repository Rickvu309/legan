import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readState, repo } from './runs.mjs'
import { FAMILY_COOKIE, SESSION_COOKIE, cookiesOf, signInLocal as once } from './session.mjs'
import { stackDown, stackUp } from './stack-control.mjs'
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signInLocal(...a) { for (let n = 0; ; n++) try { return await once(...a) } catch (e) { if (n > 60 || !/429/.test(e.message)) throw e; await sleep(10000) } }
async function main() {
  const out = process.env.CI_ARTIFACTS_DIR ?? mkdtempSync(join(tmpdir(), 'ff-')); mkdirSync(out, { recursive: true })
  const pw = mkdtempSync(join(tmpdir(), 'pw-')); writeFileSync(join(pw, 'package.json'), '{}')
  for (const args of [['npm', 'i', 'playwright@1.65.0'], ['npx', 'playwright', 'install', '--with-deps', 'firefox']]) { const r = spawnSync(args[0], args.slice(1), { cwd: pw, encoding: 'utf8' }); if (r.status) throw new Error(args.join(' ') + r.stderr.slice(-500)) }
  const { firefox } = createRequire(join(pw, 'x.js'))('playwright')
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }); const state = readState(stack.run); const { site: hub, task, factory } = state
  await fetch(`${state.control}/move`, { method: 'POST', body: '{"to":"split"}' }); await sleep(1500)
  const APPS = { task: { at: task, path: '/workbench', text: { work: 'MARK message' }, where: 'in Task' }, factory: { at: factory, path: '/factory', text: { 'attempt:a-1:answer': 'MARK answer' }, where: 'in the Factory' } }
  const world = async () => {
    const a = await signInLocal({ ...state, site: hub }); const b = await firefox.launch({ firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5, 'privacy.partition.always_partition_third_party_non_cookie_storage': true } }); const c = await b.newContext({ viewport: { width: 1440, height: 900 } })
    const { token, family } = cookiesOf(a.token); const base = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' }
    await c.addCookies([{ ...base, name: SESSION_COOKIE, value: token, domain: new URL(hub).hostname }, { ...base, name: FAMILY_COOKIE, value: family, domain: '.' + new URL(hub).hostname }])
    const probe = await c.newPage()
    const on = async (o, fn, arg) => { await probe.goto(o + '/version.json'); return probe.evaluate(fn, arg) }
    const KEY = `legan.drafts.${a.account}`
    return { a, b, c, probe,
      put: (o, more) => on(o, ([k, m]) => localStorage.setItem(k, JSON.stringify({ composerDrafts: m })), [KEY, more]),
      drafts: o => on(o, k => JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}, KEY),
      left: async o => on(o, async () => { const keys = Object.keys(localStorage).filter(k => /^legan\.drafts/.test(k)); for (const { name } of await indexedDB.databases()) { const db = await new Promise(ok => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result) }); for (const s of db.objectStoreNames) { const k = await new Promise(ok => { const r = db.transaction(s).objectStore(s).getAllKeys(); r.onsuccess = () => ok(r.result) }); if (k.length) keys.push('copy ' + k.length) } db.close() } return keys }),
      open: async ({ at, path }) => { const p = await c.newPage(); await p.goto(at + '/' + a.slug + path); await p.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 30000 }); await sleep(3000); return p } }
  }
  const press = async p => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('Alt+Shift+KeyQ') }
  const atLogin = (p, ms = 15000) => p.waitForURL(u => u.pathname === '/login', { timeout: ms }).then(() => Date.now(), () => null)
  const asks = (p, ms = 7000) => p.locator('.log-out', { hasText: 'Log out and lose' }).waitFor({ timeout: ms }).then(() => p.locator('.log-out').innerText(), () => null)
  const answer = (p, how) => p.locator('.log-out button', { hasText: how === 'lose' ? 'Log out and lose' : 'Stay logged in' }).click()
  const clean = async w => { const l = { task: await w.left(task), factory: await w.left(factory) }; return { clean: !l.task.length && !l.factory.length, l } }
  const cases = {}
  cases['control: a foreign frame has its own storage, one of ours shares it'] = async w => { const s = createServer((q, r) => { const u = new URL(q.url, 'http://x'); r.setHeader('content-type', 'text/html'); r.end(u.pathname === '/store' ? `<script>if (location.search === '?set') localStorage.x = 'here'; let x; try { x = localStorage.x ?? null } catch { x = 'refused' } parent.postMessage({ x }, '*')</script>` : `<script>window.heard = []; addEventListener('message', e => heard.push(JSON.stringify(e.data)))</script><iframe src="${u.searchParams.get('f')}"></iframe>`) }); await new Promise(r => s.listen(0, r)); const P = s.address().port; await w.probe.goto(`http://legan.localhost:${P}/store?set`); const via = async (top, f) => { await w.probe.goto(`http://${top}:${P}/?f=${encodeURIComponent(f)}`); await sleep(1200); return w.probe.evaluate(() => window.heard) }; const foreign = await via('evil.localhost', `http://legan.localhost:${P}/store`); const ours = await via('task.legan.localhost', `http://legan.localhost:${P}/store`); const kept = await via('evil.localhost', factory + '/kept'); s.close(); return { ok: !/here/.test(foreign[0]) && /here/.test(ours[0]) && !kept.length, foreign, ours, kept } }
  for (const [me, them] of [['task', 'factory'], ['factory', 'task']]) { const [M, T] = [APPS[me], APPS[them]]
    cases[`${me} logs out, ${them} open, nothing unsaved`] = async w => { const o = await w.open(T), t = await w.open(M); await t.bringToFront(); const at = Date.now(); await press(t); const [a, b] = await Promise.all([atLogin(t), atLogin(o)]); await sleep(600); const l = await clean(w); return { ok: !!a && !!b && l.clean, ms: a && a - at, other: b && b - at, l } }
    for (const open of [true, false]) cases[`${me} logs out, unsent text in ${them}, ${open ? 'open' : 'closed'}: named, stay keeps, lose deletes`] = async w => { await w.put(T.at, T.text); const o = open ? await w.open(T) : null, t = await w.open(M); await t.bringToFront(); await press(t); const q = await asks(t); if (!q) return { ok: false, url: t.url(), l: await clean(w) }; await answer(t, 'stay'); await sleep(1500); const kept = await w.drafts(T.at); await t.bringToFront(); await press(t); await asks(t); await answer(t, 'lose'); const a = await atLogin(t), b = o ? await atLogin(o) : 1; await sleep(600); const l = await clean(w); return { ok: q.includes(T.where) && Object.keys(kept).length > 0 && !!a && !!b && l.clean, q, kept, a: !!a, b: !!b, l } } }
  cases['both log out at once'] = async w => { const o = await w.open(APPS.factory), t = await w.open(APPS.task); const at = Date.now(); await Promise.all([press(o), press(t)]); const [a, b] = await Promise.all([atLogin(t, 20000), atLogin(o, 20000)]); await sleep(600); const l = await clean(w); return { ok: !!a && !!b && l.clean, ms: [a && a - at, b && b - at], l } }
  const results = []
  for (const [name, fn] of Object.entries(cases)) { let w, r; try { w = await world(); r = await fn(w) } catch (e) { r = { ok: null, broke: String(e.message).slice(0, 400) } } await w?.b.close().catch(() => {}); results.push({ name, ...r }); console.log('CASE ' + JSON.stringify(results.at(-1)).slice(0, 700)) }
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results })); await stackDown(stack.run).catch(() => {})
}
test('my logout cases', { timeout: 40 * 60_000 }, async () => { await main() })
