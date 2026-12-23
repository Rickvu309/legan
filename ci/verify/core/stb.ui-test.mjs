import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { readState, repo } from './runs.mjs'
import { client, familyTag, signInLocal as once } from './session.mjs'
import { prepareSource } from './source.mjs'
import { assetsFrom } from './site.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signIn(state) { for (let n = 0; ; n++) try { return await once(state) } catch (e) { if (n > 40 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const COOKIE = '__Host-legan_session'

const tell = line => { console.log(line); const d = process.env.CI_ARTIFACTS_DIR ?? tmpdir(); mkdirSync(d, { recursive: true }); appendFileSync(join(d, 'stb.log'), line + '\n') }
test('the second long run', { timeout: 44 * 60_000 }, async () => {
  const stop = setTimeout(() => { tell('STOP deadline'); process.exit(1) }, 41 * 60_000)
  try { await all() } catch (e) { tell('BROKE ' + String(e.stack).split('\n').slice(0, 6).join(' / ').replace(/\/home\/\w+/g, '~')) }
  clearTimeout(stop); setTimeout(() => process.exit(1), 1500); assert.fail('done: read the CASE lines')
})
async function all() {
  const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'three-out'); mkdirSync(out, { recursive: true })
  const pw = mkdtempSync(join(tmpdir(), 'pw-')); writeFileSync(join(pw, 'package.json'), '{}')
  spawnSync('npm', ['install', '--no-audit', '--no-fund', 'playwright@1.65.0'], { cwd: pw, stdio: 'inherit' })
  spawnSync('npx', ['playwright', 'install', '--with-deps', 'firefox'], { cwd: pw, stdio: 'inherit' })
  const { chromium, firefox } = await import(pathToFileURL(join(pw, 'node_modules/playwright/index.mjs')))
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }), state = readState(stack.run)
  const hub = state.site, task = state.task, factory = task.replace('task.', 'factory.')
  const control = (path, body) => fetch(state.control + path, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
  const OLD = '29e65473c0dae6cc098b9a1fc6f0e298252a9408', oldDir = mkdtempSync(join(tmpdir(), 'old-'))
  prepareSource({ repo, commit: OLD, into: oldDir, say: tell })
  const built = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: join(oldDir, 'site'), encoding: 'utf8' }); if (built.status !== 0) throw new Error('old build ' + (built.stdout + built.stderr).slice(-600))
  const oldWorker = (await import(pathToFileURL(join(oldDir, 'site/worker/index.js')).href)).default, oldAssets = assetsFrom(join(oldDir, 'site/dist'))
  tell('SETUP the old build is there')
  let era = 0, stand = 'never', cur = null
  const oldTabs = new Set()
  const move = async (to, { sign = true } = {}) => { const fresh = to === 'split' && stand !== 'split', held = [...oldTabs].filter(t => t.keeps); const api = u => u.pathname.startsWith('/api/'); if (fresh) for (const t of oldTabs) { t.switched = true; if (sign) await t.route(api, r => r.abort()) } const a = await control('/move', { to }); if (a.error) throw new Error(a.error); stand = to; if (fresh) { era++; await sleep(50); if (sign && cur) { await cur.w.as(cur.p); for (const t of oldTabs) await t.unroute(api) } } return a }
  async function again(p) {
    if (stand !== 'split' || p.era === era) return
    await control('/mail/later', { to: p.email }); const after = (await fetch(state.control + '/mail').then(r => r.json())).filter(m => [m.to].flat().includes(p.email)).length
    const api = client(state.site); for (let n = 0; ; n++) { const s = await api.json('POST', '/auth/start', { email: p.email }); if (s.status === 204) break; if (s.status !== 429 || n > 40) throw new Error('start again ' + s.status + JSON.stringify(s.data)); await sleep(10000) }
    const { code, error } = await control('/mail/code', { to: p.email, after }); if (!code) throw new Error(error); const v = await api.json('POST', '/auth/verify', { email: p.email, code }); if (v.status !== 200) throw new Error('verify again ' + v.status + JSON.stringify(v.data))
    p.token = api.session(); p.api = client(state.site, p.token); p.era = era
  }
  const strange = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>x</title>hello') }); await new Promise(r => strange.listen(0, '127.0.0.1', r))
  const foreign = `http://127.0.0.1:${strange.address().port}`

  tell('SETUP stack is up')
  const people = []
  async function person() {
    const a = await signIn(state); let p
    const write = async m => { const r = await p.api.json('POST', '/sync/mutations', { clientId: 'check', mutations: [{ mutationId: Math.random().toString(16).slice(2) + Date.now(), ...m }] }); if (r.data?.results?.[0]?.status !== 'applied') throw new Error('write ' + JSON.stringify(r.data).slice(0, 300)); return r.data.results[0] }
    const snap = async () => (await p.api.json('GET', '/sync/snapshot')).data.records.filter(r => !r.deleted)
    p = { ...a, era: stand === 'split' ? era : 0, api: client(state.site, a.token), write, snap, KEY: `legan.drafts.${a.account}` }; people.push(p); return p
  }
  async function browser(kind) {
    let b, c, proc
    if (kind === 'chromium') {
      const dir = mkdtempSync(join(tmpdir(), 'c-'))
      proc = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--window-size=1440,900', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
      const url = await new Promise((ok, no) => { let s = ''; proc.stderr.on('data', d => { s += d; const m = /listening on (ws:\S+)/.exec(s); if (m) ok(m[1]) }); proc.on('exit', () => no(new Error('exited'))) })
      b = await chromium.connectOverCDP(url); c = b.contexts()[0]
    } else {
      b = await firefox.launch({ firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5, 'privacy.partition.always_partition_third_party_non_cookie_storage': true, 'privacy.partition.network_state': true } }); c = await b.newContext({ viewport: { width: 1440, height: 900 } })
    }
    const quiet = await c.newPage(); let cookies = null
    const at = async (origin, fn, arg) => { await quiet.goto(origin + '/version.json'); return quiet.evaluate(fn, arg) }
    const w = {
      c, quiet, at,
      as: async p => { cur = { w, p }; await again(p); const family = '__Secure-legan_family', domain = '.' + new URL(hub).hostname
        if (kind === 'chromium') { cookies ??= await c.newCDPSession(quiet); for (const o of [hub, task, factory]) for (const x of [{ name: COOKIE, value: p.token }, { name: family, value: familyTag(p.token), domain }]) { const r = await cookies.send('Network.setCookie', { ...x, url: o + '/', secure: true, httpOnly: true, sameSite: 'Lax', path: '/' }); if (r.success === false) throw new Error('no cookie') } }
        else await c.addCookies([...[hub, task, factory].map(o => ({ name: COOKIE, value: p.token, domain: new URL(o).hostname })), { name: family, value: familyTag(p.token), domain }].map(x => ({ ...x, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }))) },
      put: (o, p, drafts, more = {}) => at(o, ([k, d, m]) => { const now = JSON.parse(localStorage.getItem(k) ?? '{}'); localStorage.setItem(k, JSON.stringify({ ...now, composerDrafts: { ...now.composerDrafts, ...d }, ...m })) }, [p.KEY, drafts, more]),
      drafts: (o, p) => at(o, k => JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}, p.KEY),
      all: async words => { const found = []; for (const o of [hub, task, factory]) if (await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) found.push(o === hub ? 'hub' : o === task ? 'task' : 'factory'); return found },
      open: async (o, p, path, { old = false } = {}) => { const t = await c.newPage(); t.problems = []
        if (old) { oldTabs.add(t); t.on('close', () => oldTabs.delete(t)); const asBefore = { ASSETS: oldAssets, BACKEND_ORIGIN: hub, TASK_ORIGIN: task, FACTORY_ORIGIN: factory, ...(o === task && { TASK_MOVE: 'on' }) }; t.served = 0
          await t.route(u => [hub, task, factory].includes(u.origin) && !u.pathname.startsWith('/api/'), async route => { try { const q = route.request(), u = new URL(q.url()); if (t.switched && q.resourceType() === 'document') return await route.continue(); const res = await oldWorker.fetch(new Request(u, { headers: { cookie: COOKIE + '=x' } }), asBefore); if (t.switched && res.status === 404) return await route.continue(); t.served++; await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) }) } catch (e) { t.problems.push('route ' + String(e.message).slice(0, 100)) } }) }
        t.on('pageerror', e => t.problems.push(String(e).slice(0, 160))); await t.goto(`${o}/${p.slug}${path}`, { waitUntil: 'commit' }); await t.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 25000 }).catch(async e => { throw new Error('not drawn at ' + t.url() + ': ' + (await t.innerText('body').catch(() => '')).slice(0, 200) + ' ' + t.problems.join(';')) }); await sleep(2500); return t },
      gone: async (words, o, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { if (!await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) return true; await sleep(700) } return false },
      stop: async () => { oldTabs.clear(); if (cur?.w === w) cur = null; await b.close().catch(() => {}); proc?.kill('SIGKILL') },
    }
    return w
  }
  const enable = async (w, p) => { const t = await w.open(task, p, '/settings/factory'); await t.getByRole('switch', { name: 'Enable the software factory' }).click(); await sleep(1500); await t.close() }
  const made = async (w, p) => { const t = await w.open(task, p, '/projects'); await t.getByRole('button', { name: 'New project', exact: true }).first().click(); await t.getByRole('textbox', { name: 'Project name' }).fill('Stock room'); await t.getByRole('button', { name: 'Create project' }).click(); await t.waitForURL(/\/project\//); await sleep(1500); await t.close() }
  await move('on')
  const setup = await browser('chromium')
  const ann = await person()
  await setup.as(ann); await enable(setup, ann)
  await made(setup, ann)
  const project = (await ann.snap()).find(r => r.collection === 'projects' && JSON.stringify(r.data).includes('Stock room')).id
  await setup.stop(); tell('SETUP project is there')
  let n = 0
  const requirement = async title => { const r = await ann.api.json('POST', '/factory/requirements', { requestId: 'check-' + ++n + Date.now(), project, title, body: [] }); if (r.status !== 200) throw new Error('requirement ' + r.status + JSON.stringify(r.data).slice(0, 300)); return r.data.requirement }
  const logOut = async (t, where) => {
    await t.getByRole('button', { name: where === 'factory' ? /^Account:/ : /Workspace menu/ }).first().click(); await t.getByRole('menuitem', { name: /Log out/ }).click()
    const dialog = t.locator('.log-out'); const says = await dialog.waitFor({ timeout: 2500 }).then(() => sleep(1800)).then(() => dialog.innerText({ timeout: 500 })).catch(() => null)
    const lose = t.getByRole('button', { name: /Log out and lose/ }); if (await lose.isVisible().catch(() => false)) await lose.click()
    await t.waitForURL(/login/, { timeout: 15000 }).catch(() => {}); return says?.replace(/\s+/g, ' ') ?? null
  }
  const title = t => t.getByRole('textbox', { name: 'Requirement title' })
  const TASK_TEXT = r => ({ work: 'TW-' + r, 'comment:E-1': 'TC-' + r }), FAC_TEXT = r => ({ ['factory:' + project]: 'FA-' + r, 'factory:reply:c1': 'FR-' + r, 'attempt:a1:answer': 'FT-' + r })
  const look = async w => { const o = {}; for (const [n, at] of Object.entries({ hub, task, factory })) o[n] = Object.values(await w.drafts(at, ann)); return o }
  const cases = {
    'three pages, old tab at task typing': async w => {
      await move('on'); await w.as(ann); const old = await w.open(task, ann, '/workbench', { old: true }); await move('split'); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.click(); const seen = { rounds: 0, lost: [], copies: 0, unread: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(); const end = Date.now() + 320000
      for (let r = 0; Date.now() < end; r++) {
        await old.bringToFront(); await box.fill(''); await sleep(700)
        for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(task, ann, FAC_TEXT(r)); await w.put(hub, ann, { 'factory:reply:c2': 'HF-' + r, 'comment:E-1': 'TC-' + r, 'comment:E-2': 'TD-' + r }); await old.bringToFront(); await box.click(); await old.keyboard.type('OLD' + r); await sleep([0, 200, 350, 500][r % 4])
        const going = Promise.all([a.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' }), b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' })]); const until = Date.now() + 2600; let n = 0; while (Date.now() < until) { await old.keyboard.type(' w' + n++); await sleep(60) } await going; await sleep(1200)
        const shown = await box.inputValue(); await a.goto('about:blank'); await b.goto('about:blank'); await sleep(200); const at = await look(w), all = Object.values(at).flat(); seen.rounds++
        if (!shown.endsWith('w' + (n - 1))) throw new Error('typing did not arrive: ' + shown.slice(-30)); if (![...at.hub, ...at.task].some(v => v.includes(shown))) seen.lost.push({ typed: shown.slice(-30), at })
        for (const t of [['TC-', 'task'], ['TD-', 'task'], ['FA-', 'factory'], ['FR-', 'factory'], ['FT-', 'factory'], ['HF-', 'factory']]) { const words = t[0] + r; const c = all.filter(v => v === words).length; if (!c) seen.lost.push({ words, at }); if (c > 1) seen.copies++; if (c && !at[t[1]].includes(words)) seen.unread++ }
      }
      return { ok: !seen.lost.length, rounds: seen.rounds, lostCount: seen.lost.length, copies: seen.copies, notTakenYet: seen.unread, served: old.served, problems: old.problems.slice(0, 3), lost: seen.lost.slice(0, 6) }
    },
    'the old tab closes while both apps are open, at legan.app': async w => {
      await move('split'); await w.as(ann); const seen = { rounds: 0, lost: [], cleaned: 0, served: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(); const end = Date.now() + 240000
      for (let r = 0; Date.now() < end; r++) {
        await a.goto('about:blank'); await b.goto('about:blank'); for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(task, ann, FAC_TEXT(r)); await w.put(hub, ann, { 'factory:reply:c2': 'HF-' + r, 'comment:E-1': 'TC-' + r, 'comment:E-2': 'TD-' + r }); const old = await w.open(hub, ann, '/workbench', { old: true }); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.click(); await old.keyboard.type('OLD' + r)
        const going = Promise.all([a.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' }), b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' })]); const until = Date.now() + 700 + (r * 370) % 2900; let n = 0; while (Date.now() < until) { await old.keyboard.type(' w' + n++); await sleep(r % 3 ? 60 : 450) } await going; const shown = await box.inputValue(); seen.served += old.served; await old.close(); await sleep(5000)
        const at = await look(w), all = Object.values(at).flat(); seen.rounds++; if (!at.hub.some(v => /^(TC|TD|HF)/.test(v)) && !at.task.some(v => /^F[ART]-/.test(v))) seen.cleaned++
        if (!all.some(v => v.includes(shown))) seen.lost.push({ typed: shown.slice(-30), at }); for (const words of ['TC-', 'TD-', 'FA-', 'FR-', 'FT-', 'HF-'].map(x => x + r)) if (!all.includes(words)) seen.lost.push({ words, at })
      }
      return { ok: !seen.lost.length, rounds: seen.rounds, lostCount: seen.lost.length, cleaned: seen.cleaned, served: seen.served, lost: seen.lost.slice(0, 6) }
    },
    'the old tab closes while both apps are open, at task': async w => {
      await move('split'); await w.as(ann); const seen = { rounds: 0, lost: [], cleaned: 0, served: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(); const end = Date.now() + 240000
      for (let r = 0; Date.now() < end; r++) {
        await a.goto('about:blank'); await b.goto('about:blank'); for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(task, ann, FAC_TEXT(r)); await w.put(hub, ann, { 'factory:reply:c2': 'HF-' + r, 'comment:E-1': 'TC-' + r, 'comment:E-2': 'TD-' + r }); const old = await w.open(task, ann, '/workbench', { old: true }); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.click(); await old.keyboard.type('OLD' + r)
        const going = Promise.all([a.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' }), b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' })]); const until = Date.now() + 700 + (r * 370) % 2900; let n = 0; while (Date.now() < until) { await old.keyboard.type(' w' + n++); await sleep(r % 3 ? 60 : 450) } await going; const shown = await box.inputValue(); seen.served += old.served; await old.close(); await sleep(5000)
        const at = await look(w), all = Object.values(at).flat(); seen.rounds++; if (!at.hub.some(v => /^(TC|TD|HF)/.test(v)) && !at.task.some(v => /^F[ART]-/.test(v))) seen.cleaned++
        if (!all.some(v => v.includes(shown))) seen.lost.push({ typed: shown.slice(-30), at }); for (const words of ['TC-', 'TD-', 'FA-', 'FR-', 'FT-', 'HF-'].map(x => x + r)) if (!all.includes(words)) seen.lost.push({ words, at })
      }
      return { ok: !seen.lost.length, rounds: seen.rounds, lostCount: seen.lost.length, cleaned: seen.cleaned, served: seen.served, lost: seen.lost.slice(0, 6) }
    },
  }
  const results = []
  for (const kind of (process.env.KINDS ?? 'chromium firefox').split(' ')) for (const [name, run] of Object.entries(cases)) {
    let r, w; try { w = await browser(kind); r = await Promise.race([run(w), sleep(440000).then(() => { throw new Error('took too long') })]) } catch (e) { r = { ok: null, broke: String(e.message).replace(/\s+/g, ' ').slice(0, 500) } }
    await w?.stop(); results.push({ kind, name, ...r }); tell('CASE ' + people.reduce((text, p, i) => text.replaceAll(p.account, 'account-' + i).replaceAll(p.slug, 'w'), JSON.stringify({ kind, name, ...r }).replaceAll(project, 'P'))  .slice(0, 4000))
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results).replaceAll(ann.account, 'ann'))
  strange.close(); await stackDown(stack.run).catch(() => {})
}
