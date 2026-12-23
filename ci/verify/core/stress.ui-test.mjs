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
import { FAMILY_COOKIE, client, cookiesOf, signInLocal as once } from './session.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signIn(state, more) { for (let n = 0; ; n++) try { return await once(state, more) } catch (e) { if (n > 40 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const OLD_CODE = `(() => { const locks = navigator.locks; const real = locks.request.bind(locks); locks.request = (name, ...rest) => (String(name).startsWith('legan.new.') ? new Promise(() => {}) : name === 'legan.text' ? Promise.resolve(rest.at(-1)({ name })) : real(name, ...rest)); const add = window.addEventListener.bind(window); window.addEventListener = (type, fn, ...rest) => add(type, type === 'storage' ? event => (event.key?.startsWith('legan.drafts.') ? undefined : fn(event)) : fn, ...rest) })()`
const STRESS = 40000
const COOKIE = '__Host-legan_session'

const tell = line => { console.log(line); const d = process.env.CI_ARTIFACTS_DIR ?? tmpdir(); mkdirSync(d, { recursive: true }); appendFileSync(join(d, 'both.log'), line + '\n') }
test('old tabs and new ones', { timeout: 55 * 60_000 }, async () => {
  const stop = setTimeout(() => { tell('STOP deadline'); process.exit(1) }, 38 * 60_000)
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
  const move = to => control('/move', { to })
  const strange = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>x</title>hello') }); await new Promise(r => strange.listen(0, '127.0.0.1', r))
  const foreign = `http://127.0.0.1:${strange.address().port}`

  tell('SETUP stack is up')
  const people = []
  async function person() {
    const a = await signIn(state), api = client(state.site, a.token)
    const write = async m => { const r = await api.json('POST', '/sync/mutations', { clientId: 'check', mutations: [{ mutationId: Math.random().toString(16).slice(2) + Date.now(), ...m }] }); if (r.data?.results?.[0]?.status !== 'applied') throw new Error('write ' + JSON.stringify(r.data).slice(0, 300)); return r.data.results[0] }
    const snap = async () => (await api.json('GET', '/sync/snapshot')).data.records.filter(r => !r.deleted)
    const p = { ...a, api, write, snap, KEY: `legan.drafts.${a.account}` }; people.push(p); return p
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
      as: async p => { const { token, family } = cookiesOf(p.token); const parent = new URL(hub).hostname; for (const o of [hub, task, factory]) for (const [name, value, domain] of [[COOKIE, token, null], [FAMILY_COOKIE, family, '.' + parent]]) if (kind === 'chromium') { cookies ??= await c.newCDPSession(quiet); const r = await cookies.send('Network.setCookie', { name, value, url: o + '/', secure: true, httpOnly: true, sameSite: 'Lax', path: '/', ...(domain && { domain }) }); if (r.success === false) throw new Error('no cookie') } else await c.addCookies([{ name, value, domain: domain ?? new URL(o).hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]) },
      put: (o, p, drafts, more = {}) => at(o, ([k, d, m]) => { const now = JSON.parse(localStorage.getItem(k) ?? '{}'); localStorage.setItem(k, JSON.stringify({ ...now, composerDrafts: { ...now.composerDrafts, ...d }, ...m })) }, [p.KEY, drafts, more]),
      drafts: (o, p) => at(o, k => JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}, p.KEY),
      all: async words => { const found = []; for (const o of [hub, task, factory]) if (await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) found.push(o === hub ? 'hub' : o === task ? 'task' : 'factory'); return found },
      open: async (o, p, path, asOld = false) => { const t = await c.newPage(); if (asOld) await t.addInitScript(OLD_CODE); t.problems = []; t.on('pageerror', e => t.problems.push(String(e).slice(0, 160))); await t.goto(`${o}/${p.slug}${path}`, { waitUntil: 'commit' }); await t.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 25000 }).catch(async e => { throw new Error('not drawn at ' + t.url() + ': ' + (await t.innerText('body').catch(() => '')).slice(0, 200) + ' ' + t.problems.join(';')) }); await sleep(2500); return t },
      stop: async () => { await b.close().catch(() => {}); proc?.kill('SIGKILL') },
    }
    return w
  }
  const enable = async (w, p) => { const t = await w.open(task, p, '/settings/factory'); await t.getByRole('switch', { name: 'Enable the software factory' }).click(); await sleep(1500); await t.close() }
  const made = async (w, p) => { const t = await w.open(task, p, '/projects'); await t.getByRole('button', { name: 'New project', exact: true }).first().click(); await t.getByRole('textbox', { name: 'Project name' }).fill('Stock room'); await t.getByRole('button', { name: 'Create project' }).click(); await t.waitForURL(/\/project\//); await sleep(1500); await t.close() }
  let ann, project, signed
  const prepare = async () => {
    await move('on')
    const setup = await browser('chromium')
    ann = signed = await person()
    await setup.as(ann); await enable(setup, ann)
    await made(setup, ann)
    project = (await ann.snap()).find(r => r.collection === 'projects' && JSON.stringify(r.data).includes('Stock room')).id
    await setup.stop(); tell('SETUP project is there')
  }
  let n = 0
  const again = async () => ({ ...ann, token: (await signIn(state, { email: ann.email })).token })
  const requirement = async title => { const r = await ann.api.json('POST', '/factory/requirements', { requestId: 'check-' + ++n + Date.now(), project, title, body: [] }); if (r.status !== 200) throw new Error('requirement ' + r.status + JSON.stringify(r.data).slice(0, 300)); return r.data.requirement }
  const logOut = async (t, where) => {
    await t.getByRole('button', { name: where === 'factory' ? /^Account:/ : /Workspace menu/ }).first().click(); await t.getByRole('menuitem', { name: /Log out/ }).click()
    const dialog = t.locator('.log-out'); const says = await dialog.waitFor({ timeout: 2500 }).then(() => sleep(1800)).then(() => dialog.innerText({ timeout: 500 })).catch(() => null)
    const lose = t.getByRole('button', { name: /Log out and lose/ }); if (await lose.isVisible().catch(() => false)) await lose.click()
    await t.waitForURL(/login/, { timeout: 15000 }).catch(() => {}); return says?.replace(/\s+/g, ' ') ?? null
  }
  const title = t => t.getByRole('textbox', { name: 'Requirement title' })
  const settle = async (o, p) => { let last = ''; for (let i = 0; i < 24; i++) { const now = JSON.stringify(await w0.at(o, k => localStorage.getItem(k), p.KEY)); if (now === last && i > 8) return; last = now; await sleep(250) } }
  let w0
  const TASK_TEXT = r => ({ work: 'TW-' + r, 'comment:E-1': 'TC-' + r }), FAC_TEXT = r => ({ ['factory:' + project]: 'FA-' + r, 'factory:reply:c1': 'FR-' + r, 'attempt:a1:answer': 'FT-' + r })
  const look = async w => { const o = {}; for (const [n, at] of Object.entries({ hub, task, factory })) o[n] = Object.values(await w.drafts(at, ann)); return o }
  const cases = {
    'both apps start while an old tab at legan.app keeps typing': async w => {
      w0 = w; await move('off'); const before = signed; await w.as(before); const old = await w.open(hub, before, '/workbench', true); await old.route('**/api/**', route => route.abort()); await move('split'); const now = await again(); signed = now; await w.as(now); const held = await old.evaluate(async () => (await navigator.locks.query()).held.map(l => l.name.replace(/acct_\w+/, 'acct').replace(/\d+-\d+-\d+/, 'n'))); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.click(); const seen = { rounds: 0, lost: [], twice: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(); const end = Date.now() + Number(process.env.STRESS_MS ?? STRESS)
      for (let r = 0; Date.now() < end; r++) {
        await a.goto(task + '/version.json'); await b.goto(factory + '/version.json'); await old.bringToFront(); await box.fill(''); await sleep(700)
        for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(task, ann, FAC_TEXT(r)); await w.put(hub, ann, { 'factory:reply:c2': 'HF-' + r, 'comment:E-1': 'TC-' + r, 'comment:E-2': 'TD-' + r }); await old.bringToFront(); await box.click(); let text = 'OLD' + r; await old.keyboard.type(text); await sleep([0, 200, 350, 500][r % 4])
        const going = Promise.all([a.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' }), b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' })]); const until = Date.now() + 2600; let n = 0; while (Date.now() < until) { await old.keyboard.type(' w' + n++); await sleep(60) } await going; await sleep(1200)
        const shown = await box.inputValue(); await a.goto('about:blank'); await b.goto('about:blank'); await sleep(200); const at = await look(w), all = Object.values(at).flat(); seen.rounds++
        if (!shown.endsWith('w' + (n - 1))) throw new Error('typing did not arrive: ' + shown.slice(-30)); if (![...at.hub, ...at.task].some(v => v.includes(shown))) seen.lost.push({ shown: shown.slice(-30), at })
        for (const t of ['TC-', 'TD-', 'FA-', 'FR-', 'FT-', 'HF-'].map(x => x + r)) { const c = all.filter(v => v === t).length; if (!c) seen.lost.push({ t, at }); if (c > 1) seen.twice++ }
      }
      return { held, ok: !seen.lost.length && seen.rounds > 0, rounds: seen.rounds, lostCount: seen.lost.length, twice: seen.twice, kinds: seen.lost.reduce((all, x) => { const k = x.shown ? 'typed in the old tab' : x.t.startsWith('T') ? 'taken over by Task' : x.t.startsWith('H') ? 'taken over by the Factory from legan.app' : 'taken over by the Factory from task'; all[k] = (all[k] ?? 0) + 1; return all }, {}), lost: seen.lost.slice(0, 6) }
    },
    'two tabs of one app start while an old tab at legan.app keeps typing': async w => {
      w0 = w; await move('off'); const before = signed; await w.as(before); const old = await w.open(hub, before, '/workbench', true); await old.route('**/api/**', route => route.abort()); await move('split'); const now = await again(); signed = now; await w.as(now); const held = await old.evaluate(async () => (await navigator.locks.query()).held.map(l => l.name.replace(/acct_\w+/, 'acct').replace(/\d+-\d+-\d+/, 'n'))); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.click(); const seen = { rounds: 0, lost: [], twice: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(), a2 = await w.c.newPage(); const end = Date.now() + Number(process.env.STRESS_MS ?? STRESS)
      for (let r = 0; Date.now() < end; r++) {
        await a.goto(task + '/version.json'); await b.goto(factory + '/version.json'); await old.bringToFront(); await box.fill(''); await sleep(700)
        for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(task, ann, FAC_TEXT(r)); await w.put(hub, ann, { 'factory:reply:c2': 'HF-' + r, 'comment:E-1': 'TC-' + r, 'comment:E-2': 'TD-' + r }); await old.bringToFront(); await box.click(); let text = 'OLD' + r; await old.keyboard.type(text); await sleep([0, 200, 350, 500][r % 4])
        const going = Promise.all([a.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' }), b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' }), r % 2 ? a2.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' }) : a2.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' })]); const until = Date.now() + 2600; let n = 0; while (Date.now() < until) { await old.keyboard.type(' w' + n++); await sleep(60) } await going; await sleep(1200)
        const shown = await box.inputValue(); await a.goto('about:blank'); await b.goto('about:blank'); await a2.goto('about:blank'); await sleep(200); const at = await look(w), all = Object.values(at).flat(); seen.rounds++
        if (!shown.endsWith('w' + (n - 1))) throw new Error('typing did not arrive: ' + shown.slice(-30)); if (![...at.hub, ...at.task].some(v => v.includes(shown))) seen.lost.push({ shown: shown.slice(-30), at })
        for (const t of ['TC-', 'TD-', 'FA-', 'FR-', 'FT-', 'HF-'].map(x => x + r)) { const c = all.filter(v => v === t).length; if (!c) seen.lost.push({ t, at }); if (c > 1) seen.twice++ }
      }
      return { held, ok: !seen.lost.length && seen.rounds > 0, rounds: seen.rounds, lostCount: seen.lost.length, twice: seen.twice, kinds: seen.lost.reduce((all, x) => { const k = x.shown ? 'typed in the old tab' : x.t.startsWith('T') ? 'taken over by Task' : x.t.startsWith('H') ? 'taken over by the Factory from legan.app' : 'taken over by the Factory from task'; all[k] = (all[k] ?? 0) + 1; return all }, {}), lost: seen.lost.slice(0, 6) }
    },
    'a Task tab with the new code keeps typing while the Factory starts': async w => {
      w0 = w; await move('off'); await move('split'); const now = await again(); signed = now; await w.as(now); const seen = { rounds: 0, lost: [], twice: 0 }; const a = await w.c.newPage(), b = await w.c.newPage(); const end = Date.now() + STRESS
      for (let r = 0; Date.now() < end; r++) {
        await a.goto('about:blank'); await b.goto('about:blank'); await sleep(200)
        for (const o of [hub, task, factory]) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken/.test(k)) localStorage.removeItem(k) })
        await w.put(hub, ann, { 'comment:E-1': 'TC-' + r }); await a.bringToFront(); await a.goto(task + '/' + ann.slug + '/workbench', { waitUntil: 'commit' }); const box = a.getByRole('textbox', { name: 'Message Legan' }); await box.click({ timeout: 20000 })
        await w.put(task, ann, FAC_TEXT(r)); await a.bringToFront(); await box.click(); await a.keyboard.type('NEW' + r); await sleep([0, 200, 350, 500][r % 4])
        const going = b.goto(factory + '/' + ann.slug + '/factory/' + project, { waitUntil: 'commit' }); const until = Date.now() + 2600; let n = 0; while (Date.now() < until) { await a.keyboard.type(' w' + n++); await sleep(60) } await going; await sleep(1200)
        const shown = await box.inputValue(); await a.goto('about:blank'); await b.goto('about:blank'); await sleep(200); const at = await look(w), all = Object.values(at).flat(); seen.rounds++
        if (!shown.endsWith('w' + (n - 1))) throw new Error('typing did not arrive: ' + shown.slice(-30)); if (!at.task.some(v => v.includes(shown))) seen.lost.push({ shown: shown.slice(-30), at })
        for (const t of ['TC-', 'FA-', 'FR-', 'FT-'].map(x => x + r)) { const c = all.filter(v => v === t).length; if (!c) seen.lost.push({ t, at }); if (c > 1) seen.twice++ }
      }
      return { ok: !seen.lost.length && seen.rounds > 0, rounds: seen.rounds, lostCount: seen.lost.length, twice: seen.twice, kinds: seen.lost.reduce((all, x) => { const k = x.shown ? 'typed in the new tab' : 'taken over ' + x.t.slice(0, 2); all[k] = (all[k] ?? 0) + 1; return all }, {}), lost: seen.lost.slice(0, 6) }
    },
  }
  const results = []
  for (const kind of ['chromium', 'firefox']) for (const [at, [name, run]] of Object.entries(cases).entries()) {
    if (!at) await prepare()
    let r, w; try { w = await browser(kind); r = await Promise.race([run(w), sleep(420000).then(() => { throw new Error('took too long') })]) } catch (e) { r = { ok: null, broke: String(e.message).replace(/\s+/g, ' ').slice(0, 500) } }
    await w?.stop(); results.push({ kind, name, ...r }); tell('CASE ' + people.reduce((text, p, i) => text.replaceAll(p.account, 'account-' + i).replaceAll(p.slug, 'w'), JSON.stringify({ kind, name, ...r }).replaceAll(project, 'P')).slice(0, 4000))
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results).replaceAll(ann.account, 'ann'))
  strange.close(); await stackDown(stack.run).catch(() => {})
}
